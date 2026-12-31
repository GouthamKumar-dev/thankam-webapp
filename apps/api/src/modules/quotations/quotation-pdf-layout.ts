import { BadRequestException, InternalServerErrorException } from '@nestjs/common';
import * as fs from 'fs';
import * as path from 'path';
import { A4_GEOMETRY, DOCUMENT_COLORS } from './quotation-document-tokens';

export type NotoFontSet = {
  regular: string;
  medium: string;
  semiBold: string;
  bold: string;
};

export type FontWeightName = 'NotoRegular' | 'NotoMedium' | 'NotoSemiBold' | 'NotoBold';

export type PdfTableColumn = {
  header: string;
  width: number;
  align?: 'left' | 'right' | 'center';
};

export type PdfLayoutDiagnostics = {
  pageCount: number;
  tableContinuations: number;
  oversizedTextFragments: number;
  oversizedTableRows: number;
  headingPageBreaks: number;
  headerHeightPt: number;
  footerHeightPt: number;
  bodyBottomYPt: number;
  continuationTopYPt: number;
};

const FONT_FILES = {
  regular: 'NotoSans-Regular.ttf',
  medium: 'NotoSans-Medium.ttf',
  semiBold: 'NotoSans-SemiBold.ttf',
  bold: 'NotoSans-Bold.ttf',
} as const;

const TTF_SIG_V1 = Buffer.from([0x00, 0x01, 0x00, 0x00]);
const OTF_SIG = Buffer.from('OTTO', 'ascii');
const GRAPHEME_SEGMENTER = new Intl.Segmenter('en', { granularity: 'grapheme' });

function validateFontFile(filePath: string, realRoot: string): string {
  const realFile = fs.realpathSync(filePath);
  const rel = path.relative(realRoot, realFile);
  if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) {
    throw new InternalServerErrorException('Font asset path escapes approved directory');
  }
  const stat = fs.statSync(realFile);
  if (!stat.isFile() || stat.size < 1024) {
    throw new InternalServerErrorException(`Invalid font asset file: ${path.basename(realFile)}`);
  }
  const fd = fs.openSync(realFile, 'r');
  try {
    const header = Buffer.alloc(4);
    fs.readSync(fd, header, 0, 4, 0);
    if (!header.equals(TTF_SIG_V1) && !header.equals(OTF_SIG)) {
      throw new InternalServerErrorException(`Unsupported font binary signature: ${path.basename(realFile)}`);
    }
  } finally {
    fs.closeSync(fd);
  }
  return realFile;
}

/** Internal test seam for verifying missing/invalid font directory handling without exposing fontDir in public options. */
export function resolveNotoSansFromDirectory(dir: string): NotoFontSet {
  if (!fs.existsSync(dir)) {
    throw new InternalServerErrorException('Required Noto Sans document font assets could not be located');
  }
  const realRoot = fs.realpathSync(dir);
  if (!fs.statSync(realRoot).isDirectory()) {
    throw new InternalServerErrorException('Required Noto Sans document font assets could not be located');
  }
  const allExist = Object.values(FONT_FILES).every(f => fs.existsSync(path.join(realRoot, f)));
  if (!allExist) {
    throw new InternalServerErrorException('Required Noto Sans document font assets could not be located');
  }
  return {
    regular: validateFontFile(path.join(realRoot, FONT_FILES.regular), realRoot),
    medium: validateFontFile(path.join(realRoot, FONT_FILES.medium), realRoot),
    semiBold: validateFontFile(path.join(realRoot, FONT_FILES.semiBold), realRoot),
    bold: validateFontFile(path.join(realRoot, FONT_FILES.bold), realRoot),
  };
}

/** Resolves the bundled licensed Noto Sans static TTF fonts exclusively from approved application-owned roots. */
export function resolveApprovedNotoSansFonts(): NotoFontSet {
  const approvedRoots = [
    path.resolve(__dirname, '../../../assets/document-fonts/noto-sans'),
    path.resolve(__dirname, '../../../../assets/document-fonts/noto-sans'),
    path.resolve(__dirname, '../../assets/document-fonts/noto-sans'),
    path.resolve(process.cwd(), 'assets/document-fonts/noto-sans'),
    path.resolve(process.cwd(), 'apps/api/assets/document-fonts/noto-sans'),
  ];

  for (const dir of approvedRoots) {
    try {
      if (!fs.existsSync(dir)) continue;
      return resolveNotoSansFromDirectory(dir);
    } catch {
      continue;
    }
  }
  throw new InternalServerErrorException('Required Noto Sans document font assets could not be located');
}

/** Verifies every visible non-whitespace code point is supported by the active PDFKit font. */
export function assertSupportedPdfGlyphs(doc: any, text: string, font: FontWeightName): void {
  doc.font(font);
  const fontObj = doc._font?.font;
  if (!fontObj || typeof fontObj.hasGlyphForCodePoint !== 'function') return;
  for (const ch of text) {
    const cp = ch.codePointAt(0);
    if (cp === undefined || cp === 0x0a || cp === 0x0d || cp === 0x09 || cp === 0x20 || cp === 0x00a0) continue;
    if (!fontObj.hasGlyphForCodePoint(cp)) {
      throw new BadRequestException(
        `Document text contains character U+${cp.toString(16).toUpperCase().padStart(4, '0')} unsupported by bundled Noto Sans font`,
      );
    }
  }
}

export class PdfLayoutEngine {
  public y: number = A4_GEOMETRY.marginTopPt;
  public readonly continuationTopY: number;
  public readonly bodyBottomY: number;
  public readonly footerLineY: number;
  public readonly footerTextY: number;
  public readonly diagnostics: PdfLayoutDiagnostics;

  constructor(
    public readonly doc: any,
    private readonly continuationHeaderHeight: number,
    private readonly footerHeight: number,
    private readonly onContinuationHeader: (doc: any) => void,
  ) {
    this.continuationTopY = Math.max(A4_GEOMETRY.marginTopPt, Math.ceil(continuationHeaderHeight) + 12);
    const reservedFooter = Math.max(A4_GEOMETRY.marginBottomPt, Math.ceil(footerHeight) + 18);
    this.footerLineY = A4_GEOMETRY.heightPt - reservedFooter + 10;
    this.footerTextY = this.footerLineY + 6;
    this.bodyBottomY = this.footerLineY - 12;
    this.diagnostics = {
      pageCount: 1,
      tableContinuations: 0,
      oversizedTextFragments: 0,
      oversizedTableRows: 0,
      headingPageBreaks: 0,
      headerHeightPt: continuationHeaderHeight,
      footerHeightPt: footerHeight,
      bodyBottomYPt: this.bodyBottomY,
      continuationTopYPt: this.continuationTopY,
    };
  }

  get marginLeft(): number {
    return A4_GEOMETRY.marginLeftPt;
  }

  get contentWidth(): number {
    return A4_GEOMETRY.contentWidthPt;
  }

  get remainingHeight(): number {
    return this.bodyBottomY - this.y;
  }

  get fullContinuationHeight(): number {
    return this.bodyBottomY - this.continuationTopY;
  }

  nextPage(): void {
    this.doc.addPage();
    this.diagnostics.pageCount += 1;
    this.onContinuationHeader(this.doc);
    this.y = this.continuationTopY;
  }

  ensureSpace(height: number): boolean {
    if (this.y + height <= this.bodyBottomY) return false;
    this.nextPage();
    return true;
  }

  measureText(text: string, font: FontWeightName, size: number, width: number, lineGap = 2): number {
    this.doc.font(font).fontSize(size);
    return this.doc.heightOfString(text, { width, lineGap });
  }

  /** Splits a string into grapheme-safe visual lines that fit within maxWidth, never splitting grapheme clusters. */
  splitVisualLines(text: string, font: FontWeightName, size: number, maxWidth: number): string[] {
    this.doc.font(font).fontSize(size);
    const paragraphs = text.split(/\r?\n/);
    const lines: string[] = [];
    for (const para of paragraphs) {
      if (para === '') {
        lines.push('');
        continue;
      }
      const words = para.split(/(\s+)/).filter(w => w.length > 0);
      let current = '';
      for (const token of words) {
        const candidate = current + token;
        if (this.doc.widthOfString(candidate) <= maxWidth) {
          current = candidate;
          continue;
        }
        if (current.trim().length > 0) {
          lines.push(current.trimEnd());
          current = token.trimStart();
          if (this.doc.widthOfString(current) <= maxWidth) continue;
        }
        // Token exceeds maxWidth: segment by Unicode grapheme clusters
        let chunk = '';
        for (const { segment } of GRAPHEME_SEGMENTER.segment(current || token)) {
          if (this.doc.widthOfString(chunk + segment) > maxWidth && chunk.length > 0) {
            lines.push(chunk);
            chunk = segment;
          } else {
            chunk += segment;
          }
        }
        current = chunk;
      }
      if (current.length > 0) lines.push(current.trimEnd());
    }
    return lines.length > 0 ? lines : [''];
  }

  /**
   * Draws wrapped text using all available space on the current page when at least a meaningful
   * fragment fits, continuing across pages with widow/orphan control and zero silent truncation.
   */
  drawWrappedText(
    text: string,
    opts: {
      font?: FontWeightName;
      size?: number;
      color?: string;
      x?: number;
      width?: number;
      lineGap?: number;
      align?: 'left' | 'right' | 'center';
    } = {},
  ): void {
    const font = opts.font ?? 'NotoRegular';
    const size = opts.size ?? 10;
    const color = opts.color ?? DOCUMENT_COLORS.inkDark;
    const x = opts.x ?? this.marginLeft;
    const width = opts.width ?? this.contentWidth;
    const lineGap = opts.lineGap ?? 2.5;
    const align = opts.align ?? 'left';

    assertSupportedPdfGlyphs(this.doc, text, font);

    const fullH = this.measureText(text, font, size, width, lineGap);
    if (fullH <= this.remainingHeight) {
      this.doc.font(font).fontSize(size).fillColor(color).text(text, x, this.y, { width, lineGap, align });
      this.y += fullH;
      return;
    }

    const lines = this.splitVisualLines(text, font, size, width);
    const singleLineH = this.measureText('Ag', font, size, width, lineGap) + lineGap;
    if (singleLineH > this.fullContinuationHeight) {
      throw new BadRequestException('Text line height exceeds printable page height');
    }

    const minMeaningfulLines = Math.min(2, lines.length);
    if (this.remainingHeight < singleLineH * minMeaningfulLines) {
      this.nextPage();
    }

    let idx = 0;
    while (idx < lines.length) {
      if (this.remainingHeight < singleLineH) this.nextPage();
      const avail = this.remainingHeight;
      const chunkLines: string[] = [];
      let chunkH = 0;
      while (idx < lines.length) {
        const nextLine = lines[idx];
        const nextH = this.measureText(nextLine || ' ', font, size, width, lineGap) + lineGap;
        if (chunkLines.length > 0 && chunkH + nextH > avail) break;
        chunkLines.push(nextLine);
        chunkH += nextH;
        idx++;
        if (chunkH >= avail) break;
      }
      // Widow control: if exactly 1 line remains and current chunk has >= 3 lines, move 1 line to next page
      if (lines.length - idx === 1 && chunkLines.length >= 3) {
        chunkLines.pop();
        idx -= 1;
      }
      if (chunkLines.length === 0) {
        throw new InternalServerErrorException('Pagination made zero progress on oversized text');
      }
      const fragment = chunkLines.join('\n');
      const renderedH = this.measureText(fragment, font, size, width, lineGap);
      this.doc.font(font).fontSize(size).fillColor(color).text(fragment, x, this.y, { width, lineGap, align });
      this.y += renderedH + (idx < lines.length ? lineGap : 0);
      if (idx < lines.length || lines.length > chunkLines.length) {
        this.diagnostics.oversizedTextFragments += 1;
      }
    }
  }

  /** Measures the exact height of a heading (title + optional underline + spacing). */
  measureHeading(
    title: string,
    opts: {
      font?: FontWeightName;
      size: number;
      underlineColor?: string;
      spaceBefore?: number;
      spaceAfter?: number;
    },
  ): number {
    const font = opts.font ?? 'NotoBold';
    const spaceBefore = opts.spaceBefore ?? 10;
    const spaceAfter = opts.spaceAfter ?? 5;
    const titleH = this.measureText(title, font, opts.size, this.contentWidth, 2);
    const underlineH = opts.underlineColor ? 4 : 0;
    return spaceBefore + titleH + underlineH + spaceAfter;
  }

  /** Draws a heading only if heading + measured first content height fit; otherwise advances page. */
  drawHeadingWithKeep(
    title: string,
    opts: {
      font?: FontWeightName;
      size: number;
      color?: string;
      underlineColor?: string;
      spaceBefore?: number;
      spaceAfter?: number;
      keepWithNextHeight: number;
    },
  ): void {
    const font = opts.font ?? 'NotoBold';
    const color = opts.color ?? DOCUMENT_COLORS.primaryNavy;
    const spaceBefore = opts.spaceBefore ?? 10;
    const spaceAfter = opts.spaceAfter ?? 5;
    assertSupportedPdfGlyphs(this.doc, title, font);
    const titleH = this.measureText(title, font, opts.size, this.contentWidth, 2);
    const underlineH = opts.underlineColor ? 4 : 0;
    const totalNeeded = spaceBefore + titleH + underlineH + spaceAfter + opts.keepWithNextHeight;

    if (this.y + totalNeeded > this.bodyBottomY && this.y > this.continuationTopY + 4) {
      this.nextPage();
      this.diagnostics.headingPageBreaks += 1;
    } else {
      this.y += spaceBefore;
    }

    this.doc.font(font).fontSize(opts.size).fillColor(color).text(title, this.marginLeft, this.y, {
      width: this.contentWidth,
      lineGap: 2,
    });
    this.y += titleH;
    if (opts.underlineColor) {
      this.y += 3;
      this.doc.rect(this.marginLeft, this.y, this.contentWidth, 1).fill(opts.underlineColor);
      this.y += 1;
    }
    this.y += spaceAfter;
  }

  /** Measures table header height + minimum first-row (or first-fragment) height to prevent orphaned headers. */
  measureTableMinHeight(
    columns: PdfTableColumn[],
    rows: string[][],
    opts: { headerSize?: number; cellSize?: number; padX?: number; padY?: number } = {},
  ): number {
    if (rows.length === 0) return 0;
    const headerSize = opts.headerSize ?? 9;
    const cellSize = opts.cellSize ?? 9.5;
    const padX = opts.padX ?? 6;
    const padY = opts.padY ?? 5;
    const lineGap = 1.5;
    const headerH =
      Math.max(...columns.map(col => this.measureText(col.header, 'NotoSemiBold', headerSize, col.width - padX * 2, lineGap))) +
      padY * 2;
    const firstRow = rows[0];
    const firstRowH =
      Math.max(
        ...columns.map((col, cIdx) => this.measureText(firstRow[cIdx] ?? '', 'NotoRegular', cellSize, col.width - padX * 2, lineGap)),
        cellSize + 2,
      ) +
      padY * 2;
    const maxRowPerPage = this.fullContinuationHeight - headerH - 4;
    const lineStep = this.measureText('Ag', 'NotoRegular', cellSize, 100, lineGap) + lineGap;
    const minRowH = firstRowH <= maxRowPerPage ? firstRowH : lineStep + padY * 2;
    return headerH + 0.75 + minRowH;
  }

  /** Renders a measured table with repeated headers, no orphaned headers, and optional final-row+totals coordination. */
  drawMeasuredTable(
    columns: PdfTableColumn[],
    rows: string[][],
    opts: {
      headerBg?: string;
      headerColor?: string;
      headerSize?: number;
      cellSize?: number;
      zebraBg?: string;
      padX?: number;
      padY?: number;
      keepFinalRowWithHeight?: number;
    } = {},
  ): void {
    if (rows.length === 0) return;
    const headerBg = opts.headerBg ?? DOCUMENT_COLORS.primaryNavy;
    const headerColor = opts.headerColor ?? DOCUMENT_COLORS.paper;
    const headerSize = opts.headerSize ?? 9;
    const cellSize = opts.cellSize ?? 9.5;
    const padX = opts.padX ?? 6;
    const padY = opts.padY ?? 5;
    const lineGap = 1.5;

    for (const col of columns) assertSupportedPdfGlyphs(this.doc, col.header, 'NotoSemiBold');
    for (const row of rows) {
      for (const cell of row) assertSupportedPdfGlyphs(this.doc, cell ?? '', 'NotoRegular');
    }

    const headerHeights = columns.map(col =>
      this.measureText(col.header, 'NotoSemiBold', headerSize, col.width - padX * 2, lineGap),
    );
    const headerH = Math.max(...headerHeights) + padY * 2;
    const maxRowPerPage = this.fullContinuationHeight - headerH - 4;
    const lineStep = this.measureText('Ag', 'NotoRegular', cellSize, 100, lineGap) + lineGap;

    const measureRowH = (row: string[]) =>
      Math.max(
        ...columns.map((col, cIdx) => this.measureText(row[cIdx] ?? '', 'NotoRegular', cellSize, col.width - padX * 2, lineGap)),
        cellSize + 2,
      ) +
      padY * 2;

    const drawHeader = () => {
      let cx = this.marginLeft;
      this.doc.rect(this.marginLeft, this.y, this.contentWidth, headerH).fill(headerBg);
      for (const col of columns) {
        this.doc
          .font('NotoSemiBold')
          .fontSize(headerSize)
          .fillColor(headerColor)
          .text(col.header, cx + padX, this.y + padY, {
            width: col.width - padX * 2,
            align: col.align ?? 'left',
            lineGap,
          });
        cx += col.width;
      }
      this.y += headerH;
      this.doc.rect(this.marginLeft, this.y, this.contentWidth, 0.75).fill(DOCUMENT_COLORS.borderWarm);
      this.y += 0.75;
    };

    // Prevent orphaned table header: ensure header + actual first row (or first fragment) fits
    const firstRowH = measureRowH(rows[0]);
    const minFirstRowH = firstRowH <= maxRowPerPage ? firstRowH : lineStep + padY * 2;
    const singleRowKeep =
      rows.length === 1 && opts.keepFinalRowWithHeight && firstRowH + 6 + opts.keepFinalRowWithHeight <= maxRowPerPage
        ? firstRowH + 6 + opts.keepFinalRowWithHeight
        : minFirstRowH;
    if (this.remainingHeight < headerH + 0.75 + singleRowKeep) {
      this.nextPage();
    }
    drawHeader();

    for (let rIdx = 0; rIdx < rows.length; rIdx++) {
      const row = rows[rIdx];
      const rowH = measureRowH(row);
      const isLast = rIdx === rows.length - 1;
      const extraFinalKeep =
        isLast && opts.keepFinalRowWithHeight && rowH + 6 + opts.keepFinalRowWithHeight <= maxRowPerPage
          ? 6 + opts.keepFinalRowWithHeight
          : 0;

      if (rowH <= maxRowPerPage) {
        if (this.y + rowH + extraFinalKeep > this.bodyBottomY) {
          this.nextPage();
          this.diagnostics.tableContinuations += 1;
          drawHeader();
        }
        this.drawTableRowBox(columns, row, rowH, cellSize, padX, padY, lineGap, rIdx % 2 === 1 ? opts.zebraBg : undefined);
        continue;
      }

      // Oversized row: split cell-by-cell into visual line slices across pages
      this.diagnostics.oversizedTableRows += 1;
      const cellLines = columns.map((col, cIdx) =>
        this.splitVisualLines(row[cIdx] ?? '', 'NotoRegular', cellSize, col.width - padX * 2),
      );
      const maxLinesTotal = Math.max(...cellLines.map(l => l.length));
      let cursor = 0;
      let isFirstSlice = true;
      while (cursor < maxLinesTotal) {
        if (this.remainingHeight < lineStep + padY * 2) {
          this.nextPage();
          this.diagnostics.tableContinuations += 1;
          drawHeader();
        }
        const availForText = Math.max(lineStep, this.remainingHeight - padY * 2);
        const linesPerSlice = Math.max(1, Math.floor(availForText / lineStep));
        const sliceRow = cellLines.map((lines, cIdx) => {
          const slice = lines.slice(cursor, cursor + linesPerSlice);
          if (!isFirstSlice && cIdx === 0 && slice.length === 0 && row[0]) return '(cont.)';
          return slice.join('\n');
        });
        const sliceHeights = columns.map((col, cIdx) =>
          this.measureText(sliceRow[cIdx] ?? '', 'NotoRegular', cellSize, col.width - padX * 2, lineGap),
        );
        const sliceH = Math.max(...sliceHeights, lineStep) + padY * 2;
        this.drawTableRowBox(columns, sliceRow, sliceH, cellSize, padX, padY, lineGap, rIdx % 2 === 1 ? opts.zebraBg : undefined);
        cursor += linesPerSlice;
        isFirstSlice = false;
      }
    }
    this.y += 6;
  }

  private drawTableRowBox(
    columns: PdfTableColumn[],
    row: string[],
    rowH: number,
    cellSize: number,
    padX: number,
    padY: number,
    lineGap: number,
    bg?: string,
  ): void {
    if (bg) {
      this.doc.rect(this.marginLeft, this.y, this.contentWidth, rowH).fill(bg);
    }
    let cx = this.marginLeft;
    for (let cIdx = 0; cIdx < columns.length; cIdx++) {
      const col = columns[cIdx];
      this.doc
        .font('NotoRegular')
        .fontSize(cellSize)
        .fillColor(DOCUMENT_COLORS.inkDark)
        .text(row[cIdx] ?? '', cx + padX, this.y + padY, {
          width: col.width - padX * 2,
          align: col.align ?? 'left',
          lineGap,
        });
      cx += col.width;
    }
    this.y += rowH;
    this.doc.rect(this.marginLeft, this.y, this.contentWidth, 0.5).fill(DOCUMENT_COLORS.borderWarm);
    this.y += 0.5;
  }

  /** Two-pass footer rendering across buffered pages with measured wrapping and zero trailing blank pages. */
  finalizeFooters(footerLeftText: string): void {
    const range = this.doc.bufferedPageRange();
    this.diagnostics.pageCount = range.count;
    const leftW = this.contentWidth - 105;
    for (let i = 0; i < range.count; i++) {
      this.doc.switchToPage(range.start + i);
      this.doc.page.margins.bottom = 0;
      this.doc.rect(this.marginLeft, this.footerLineY, this.contentWidth, 0.5).fill(DOCUMENT_COLORS.borderSubtle);
      if (footerLeftText) {
        this.doc
          .font('NotoRegular')
          .fontSize(8)
          .fillColor(DOCUMENT_COLORS.inkMuted)
          .text(footerLeftText, this.marginLeft, this.footerTextY, {
            width: leftW,
            align: 'left',
            lineGap: 1.5,
          });
      }
      this.doc
        .font('NotoMedium')
        .fontSize(8)
        .fillColor(DOCUMENT_COLORS.inkMuted)
        .text(`Page ${i + 1} of ${range.count}`, this.marginLeft + leftW, this.footerTextY, {
          width: 105,
          align: 'right',
          lineBreak: false,
        });
    }
    this.doc.page.margins.bottom = 0;
    this.doc.y = this.continuationTopY;
  }
}
