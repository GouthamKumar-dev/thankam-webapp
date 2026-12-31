import { execFileSync } from 'child_process';
import { createHash } from 'crypto';
import { inflateSync } from 'zlib';
import type { PdfTextRun } from './quotation-semantic-parity';

export interface ParsedPdfObject {
  id: string;
  dict: string;
  rawStream: Buffer | null;
  decodedStream: string | null;
}

export interface PdfImagePlacement {
  page: number;
  xObjectKey: string;
  objId: string | null;
  widthPt: number;
  heightPt: number;
  xPt: number;
  yBottomPt: number;
}

export interface SafePdfExtraction {
  readable: boolean;
  hasPdfHeader: boolean;
  hasEof: boolean;
  catalogPresent: boolean;
  pagesNodePresent: boolean;
  declaredPageCount: number | null;
  physicalPageCount: number;
  pageDimensionsPt: Array<{ page: number; widthPt: number; heightPt: number }>;
  embeddedFonts: string[];
  fontKeyToWeight: Map<string, 'Regular' | 'Medium' | 'SemiBold' | 'Bold' | 'Unknown'>;
  runs: Array<PdfTextRun & { weight: 'Regular' | 'Medium' | 'SemiBold' | 'Bold' | 'Unknown' }>;
  imageXObjectIds: string[];
  imagePlacements: PdfImagePlacement[];
  securityClean: boolean;
  securityFindings: string[];
  infoMetadata: Record<string, string>;
  objects: Map<string, ParsedPdfObject>;
}

export interface LogoComparisonEvidence {
  status: 'VERIFIED' | 'FAILED' | 'UNVERIFIED';
  expectedLogoPresent: boolean;
  sourceFormat: 'png' | 'jpeg' | null;
  sourceDimensions: { width: number; height: number } | null;
  sourceRgbaSha256: string | null;
  pdfImageXObjectCount: number;
  pdfImageDimensions: { width: number; height: number } | null;
  pdfColorSpace: string | null;
  pdfHasSoftMask: boolean;
  pdfRgbaSha256: string | null;
  dimensionsMatch: boolean;
  rgbaPixelMatch: boolean;
  mismatchPixelCount: number;
  paintedInBrandingHeader: boolean;
  placement: PdfImagePlacement | null;
  failureReason: string | null;
}

function parseLengthToken(dict: string, objects?: Map<string, string>): number | null {
  const direct = /\/Length\s+(\d+)\b/.exec(dict);
  if (direct) return Number(direct[1]);
  const indirect = /\/Length\s+(\d+)\s+0\s+R\b/.exec(dict);
  if (indirect && objects) {
    const body = objects.get(indirect[1]);
    const numM = body ? /^\s*(\d+)\s*$/.exec(body.trim()) : null;
    if (numM) return Number(numM[1]);
  }
  return null;
}

/**
 * Stream-aware PDF object scanner: skips exact stream byte lengths when /Length is known,
 * preventing compressed zlib bytes containing literal "endobj" from truncating objects.
 */
export function parsePdfObjectsSafe(pdf: Buffer): Map<string, ParsedPdfObject> {
  const objects = new Map<string, ParsedPdfObject>();
  const raw = pdf.toString('latin1');

  // First pass: record simple scalar objects (e.g. indirect /Length numbers)
  const scalarObjects = new Map<string, string>();
  for (const m of raw.matchAll(/(\d+)\s+0\s+obj\s+(\d+)\s+endobj\b/g)) {
    scalarObjects.set(m[1], m[2]);
  }

  let pos = 0;
  const objHeaderRe = /(\d+)\s+0\s+obj\b/g;
  while (pos < raw.length) {
    objHeaderRe.lastIndex = pos;
    const m = objHeaderRe.exec(raw);
    if (!m) break;
    const objId = m[1];
    const bodyStart = m.index + m[0].length;
    const nextStreamIdx = raw.indexOf('stream', bodyStart);
    const nextEndObjIdx = raw.indexOf('endobj', bodyStart);
    if (nextEndObjIdx < 0) break;

    if (nextStreamIdx >= 0 && nextStreamIdx < nextEndObjIdx) {
      // Confirm "stream" is followed by newline (\r\n or \n) and sits right after the object dict >>
      const dict = raw.slice(bodyStart, nextStreamIdx);
      const afterStreamKeyword = raw.slice(nextStreamIdx, nextStreamIdx + 8);
      if (dict.includes('>>') && /^stream(?:\r\n|\n|\r)/.test(afterStreamKeyword)) {
        const nlLen = afterStreamKeyword.startsWith('stream\r\n') ? 8 : 7;
        const streamDataStart = nextStreamIdx + nlLen;
        const knownLen = parseLengthToken(dict, scalarObjects);
        let streamDataEnd = -1;
        if (knownLen !== null && streamDataStart + knownLen <= raw.length) {
          streamDataEnd = streamDataStart + knownLen;
        } else {
          const esIdx = raw.indexOf('endstream', streamDataStart);
          streamDataEnd = esIdx >= 0 ? esIdx : nextEndObjIdx;
        }
        const rawStream = Buffer.from(pdf.subarray(streamDataStart, streamDataEnd));
        let decodedStream: string | null = null;
        if (dict.includes('/FlateDecode')) {
          try {
            decodedStream = inflateSync(rawStream).toString('latin1');
          } catch {
            decodedStream = null;
          }
        }
        objects.set(objId, { id: objId, dict, rawStream, decodedStream });
        const afterStreamEndObj = raw.indexOf('endobj', streamDataEnd);
        pos = afterStreamEndObj >= 0 ? afterStreamEndObj + 6 : streamDataEnd + 6;
        continue;
      }
    }

    const dictOnly = raw.slice(bodyStart, nextEndObjIdx);
    objects.set(objId, { id: objId, dict: dictOnly, rawStream: null, decodedStream: null });
    pos = nextEndObjIdx + 6;
  }
  return objects;
}

function parseToUnicodeCmap(cmapText: string | null): Map<string, string> {
  const map = new Map<string, string>();
  if (!cmapText) return map;
  for (const blk of cmapText.matchAll(/beginbfchar([\s\S]*?)endbfchar/g)) {
    for (const l of blk[1].matchAll(/<([0-9a-fA-F]+)>\s*<([0-9a-fA-F\s]+)>/g)) {
      const cid = l[1].toUpperCase().padStart(4, '0');
      const code = Buffer.from(l[2].replace(/\s+/g, ''), 'hex');
      let str = '';
      for (let i = 0; i + 1 < code.length; i += 2) {
        str += String.fromCharCode((code[i] << 8) | code[i + 1]);
      }
      map.set(cid, str);
    }
  }
  for (const blk of cmapText.matchAll(/beginbfrange([\s\S]*?)endbfrange/g)) {
    for (const l of blk[1].matchAll(/<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]+)>\s*(?:\[([^\]]+)\]|<([0-9a-fA-F\s]+)>)/g)) {
      const start = parseInt(l[1], 16);
      const end = parseInt(l[2], 16);
      if (l[3]) {
        const hexes = [...l[3].matchAll(/<([0-9a-fA-F\s]+)>/g)].map(x => x[1].replace(/\s+/g, ''));
        for (let c = start, idx = 0; c <= end && idx < hexes.length; c++, idx++) {
          const code = Buffer.from(hexes[idx], 'hex');
          let str = '';
          for (let i = 0; i + 1 < code.length; i += 2) {
            str += String.fromCharCode((code[i] << 8) | code[i + 1]);
          }
          map.set(c.toString(16).toUpperCase().padStart(4, '0'), str);
        }
      } else if (l[4]) {
        let dst = parseInt(l[4].replace(/\s+/g, ''), 16);
        for (let c = start; c <= end; c++, dst++) {
          map.set(c.toString(16).toUpperCase().padStart(4, '0'), String.fromCodePoint(dst));
        }
      }
    }
  }
  return map;
}

function resolvePageOrder(objects: Map<string, ParsedPdfObject>): {
  catalogPresent: boolean;
  pagesNodePresent: boolean;
  declaredPageCount: number | null;
  pageObjectIds: string[];
} {
  let catalogObj: ParsedPdfObject | undefined;
  for (const obj of objects.values()) {
    if (/\/Type\s*\/Catalog\b/.test(obj.dict)) {
      catalogObj = obj;
      break;
    }
  }
  const pagesRef = catalogObj ? /\/Pages\s+(\d+)\s+0\s+R\b/.exec(catalogObj.dict)?.[1] : undefined;
  const rootPagesObj = pagesRef ? objects.get(pagesRef) : undefined;
  const declaredCountM = rootPagesObj ? /\/Count\s+(\d+)\b/.exec(rootPagesObj.dict) : null;
  const declaredPageCount = declaredCountM ? Number(declaredCountM[1]) : null;

  const pageObjectIds: string[] = [];
  const collectKids = (nodeId: string, visited = new Set<string>()) => {
    if (visited.has(nodeId)) return;
    visited.add(nodeId);
    const obj = objects.get(nodeId);
    if (!obj) return;
    if (/\/Type\s*\/Page\b/.test(obj.dict)) {
      pageObjectIds.push(nodeId);
      return;
    }
    const kidsM = /\/Kids\s*\[([\s\S]*?)\]/.exec(obj.dict);
    if (kidsM) {
      for (const km of kidsM[1].matchAll(/(\d+)\s+0\s+R/g)) {
        collectKids(km[1], visited);
      }
    }
  };

  if (pagesRef) collectKids(pagesRef);
  if (pageObjectIds.length === 0) {
    for (const obj of objects.values()) {
      if (/\/Type\s*\/Page\b/.test(obj.dict)) pageObjectIds.push(obj.id);
    }
  }

  return {
    catalogPresent: Boolean(catalogObj),
    pagesNodePresent: Boolean(rootPagesObj),
    declaredPageCount,
    pageObjectIds,
  };
}

export function extractPdfStructuredSafe(pdf: Buffer): SafePdfExtraction {
  const raw = pdf.toString('latin1');
  const hasPdfHeader = raw.startsWith('%PDF-');
  const hasEof = raw.trimEnd().endsWith('%%EOF');
  const objects = parsePdfObjectsSafe(pdf);

  const fontWeightsByObj = new Map<string, 'Regular' | 'Medium' | 'SemiBold' | 'Bold' | 'Unknown'>();
  const fontCmapsByObj = new Map<string, Map<string, string>>();
  const embeddedFonts = new Set<string>();
  const imageXObjectIds: string[] = [];
  const infoMetadata: Record<string, string> = {};

  for (const obj of objects.values()) {
    const bfM = /\/BaseFont\s*\/([A-Za-z0-9_+-]+)/.exec(obj.dict);
    if (bfM) {
      const bf = bfM[1];
      embeddedFonts.add(bf);
      if (bf.includes('SemiBold')) fontWeightsByObj.set(obj.id, 'SemiBold');
      else if (bf.includes('Bold')) fontWeightsByObj.set(obj.id, 'Bold');
      else if (bf.includes('Medium')) fontWeightsByObj.set(obj.id, 'Medium');
      else if (bf.includes('Regular')) fontWeightsByObj.set(obj.id, 'Regular');
      else fontWeightsByObj.set(obj.id, 'Unknown');
    }
    const tuM = /\/ToUnicode\s+(\d+)\s+0\s+R/.exec(obj.dict);
    if (tuM) {
      fontCmapsByObj.set(obj.id, parseToUnicodeCmap(objects.get(tuM[1])?.decodedStream ?? null));
    }
    if (/\/Subtype\s*\/Image\b/.test(obj.dict)) {
      imageXObjectIds.push(obj.id);
    }
    if (/\/(Title|Author|Subject|Creator|CreationDate|ModDate)\b/.test(obj.dict) && !/\/Type\s*\//.test(obj.dict)) {
      for (const km of obj.dict.matchAll(/\/(Title|Author|Subject|Creator|Producer|CreationDate|ModDate)\s*\(([^)]*)\)/g)) {
        let val = km[2];
        if (val.startsWith('þÿ')) {
          val = Buffer.from(val.slice(2), 'latin1').swap16().toString('utf16le');
        }
        infoMetadata[km[1]] = val;
      }
    }
  }

  // Filter out any image XObject referenced purely as an SMask of another image
  const smaskIds = new Set<string>();
  for (const obj of objects.values()) {
    const sm = /\/SMask\s+(\d+)\s+0\s+R/.exec(obj.dict);
    if (sm) smaskIds.add(sm[1]);
  }
  const primaryImageIds = imageXObjectIds.filter(id => !smaskIds.has(id));

  const securityFindings: string[] = [];
  for (const obj of objects.values()) {
    for (const token of ['/JS', '/JavaScript', '/Launch', '/OpenAction', '/AA', '/EmbeddedFiles', '/AcroForm']) {
      if (new RegExp(`${token}\\b`).test(obj.dict)) {
        securityFindings.push(`Disallowed PDF action/structure token ${token} in object ${obj.id}`);
      }
    }
  }

  const pageTree = resolvePageOrder(objects);
  const fontKeyToWeight = new Map<string, 'Regular' | 'Medium' | 'SemiBold' | 'Bold' | 'Unknown'>();
  const runs: SafePdfExtraction['runs'] = [];
  const pageDimensionsPt: SafePdfExtraction['pageDimensionsPt'] = [];
  const imagePlacements: PdfImagePlacement[] = [];

  pageTree.pageObjectIds.forEach((pageObjId, idx) => {
    const pageNum = idx + 1;
    const pageObj = objects.get(pageObjId);
    if (!pageObj) return;

    const mbM = /\/MediaBox\s*\[\s*([\d.-]+)\s+([\d.-]+)\s+([\d.-]+)\s+([\d.-]+)\s*\]/.exec(pageObj.dict);
    if (mbM) {
      pageDimensionsPt.push({
        page: pageNum,
        widthPt: Number(mbM[3]) - Number(mbM[1]),
        heightPt: Number(mbM[4]) - Number(mbM[2]),
      });
    }

    const resRef = /\/Resources\s+(\d+)\s+0\s+R/.exec(pageObj.dict)?.[1];
    const resDict = resRef ? (objects.get(resRef)?.dict ?? pageObj.dict) : pageObj.dict;

    const pageFontMap = new Map<string, Map<string, string>>();
    for (const fm of resDict.matchAll(/\/(F\d+)\s+(\d+)\s+0\s+R/g)) {
      const cm = fontCmapsByObj.get(fm[2]);
      if (cm) pageFontMap.set(fm[1], cm);
      const w = fontWeightsByObj.get(fm[2]);
      if (w) fontKeyToWeight.set(fm[1], w);
    }

    const xobjMap = new Map<string, string>();
    for (const xm of resDict.matchAll(/\/(I\d+|Im\d+|X\d+)\s+(\d+)\s+0\s+R/g)) {
      xobjMap.set(xm[1], xm[2]);
    }

    const contentsMatch = /\/Contents\s+(?:\[([^\]]+)\]|(\d+)\s+0\s+R)/.exec(pageObj.dict);
    const contentIds = contentsMatch
      ? contentsMatch[1]
        ? [...contentsMatch[1].matchAll(/(\d+)\s+0\s+R/g)].map(m => m[1])
        : [contentsMatch[2]]
      : [];

    for (const cid of contentIds) {
      const s = objects.get(cid)?.decodedStream;
      if (!s) continue;

      // Extract image placements (PDFKit writes "w 0 0 h tx ty cm\n/I1 Do")
      for (const im of s.matchAll(/([\d.-]+)\s+0\s+0\s+([\d.-]+)\s+([\d.-]+)\s+([\d.-]+)\s+cm[\s\r\n]*\/(I\d+|Im\d+|X\d+)\s+Do\b/g)) {
        imagePlacements.push({
          page: pageNum,
          xObjectKey: im[5],
          objId: xobjMap.get(im[5]) ?? null,
          widthPt: Number(im[1]),
          heightPt: Number(im[2]),
          xPt: Number(im[3]),
          yBottomPt: Number(im[4]),
        });
      }

      if (!s.includes('TJ')) continue;
      let curFont = '';
      let curFontSize = 0;
      let curX = 0;
      let curY = 0;
      const pageHeight = pageDimensionsPt[pageDimensionsPt.length - 1]?.heightPt ?? 841.89;
      for (const tok of s.matchAll(/1\s+0\s+0\s+-?1\s+([\d.-]+)\s+([\d.-]+)\s+Tm|\/(F\d+)\s+([\d.]+)\s+Tf|\[([^\]]*)\]\s*TJ/g)) {
        if (tok[1] !== undefined) {
          curX = Number(tok[1]);
          curY = pageHeight - Number(tok[2]);
          continue;
        }
        if (tok[3] !== undefined) {
          curFont = tok[3];
          curFontSize = Number(tok[4]);
          continue;
        }
        const cmap = pageFontMap.get(curFont);
        let runStr = '';
        for (const hex of tok[5].matchAll(/<([0-9a-fA-F]+)>/g)) {
          const h = hex[1].toUpperCase();
          if (cmap) {
            for (let i = 0; i + 3 < h.length; i += 4) runStr += cmap.get(h.slice(i, i + 4)) ?? '';
          } else {
            runStr += Buffer.from(h, 'hex').toString('latin1');
          }
        }
        if (runStr.length > 0) {
          runs.push({
            page: pageNum,
            x: curX,
            y: curY,
            fontName: curFont,
            fontSize: curFontSize,
            text: runStr,
            weight: fontKeyToWeight.get(curFont) ?? 'Unknown',
          });
        }
      }
    }
  });

  const readable = hasPdfHeader && hasEof && pageTree.catalogPresent && pageTree.pagesNodePresent && pageTree.pageObjectIds.length > 0;
  return {
    readable,
    hasPdfHeader,
    hasEof,
    catalogPresent: pageTree.catalogPresent,
    pagesNodePresent: pageTree.pagesNodePresent,
    declaredPageCount: pageTree.declaredPageCount,
    physicalPageCount: pageTree.pageObjectIds.length,
    pageDimensionsPt,
    embeddedFonts: [...embeddedFonts],
    fontKeyToWeight,
    runs,
    imageXObjectIds: primaryImageIds,
    imagePlacements,
    securityClean: securityFindings.length === 0,
    securityFindings,
    infoMetadata,
    objects,
  };
}

function paethPredictor(a: number, b: number, c: number): number {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  if (pa <= pb && pa <= pc) return a;
  if (pb <= pc) return b;
  return c;
}

/** Pure TypeScript PNG decoder returning canonical 8-bit RGBA pixels. */
export function decodePngToRgba(png: Buffer): { width: number; height: number; rgba: Buffer } {
  const PNG_SIG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  if (png.length < 33 || !png.subarray(0, 8).equals(PNG_SIG)) {
    throw new Error('Invalid PNG signature');
  }
  let offset = 8;
  let width = 0;
  let height = 0;
  let bitDepth = 0;
  let colorType = 0;
  let interlace = 0;
  const idatChunks: Buffer[] = [];
  let palette: Buffer | null = null;
  let trns: Buffer | null = null;

  while (offset + 12 <= png.length) {
    const len = png.readUInt32BE(offset);
    const type = png.subarray(offset + 4, offset + 8).toString('ascii');
    const data = png.subarray(offset + 8, offset + 8 + len);
    offset += 12 + len;
    if (type === 'IHDR') {
      width = data.readUInt32BE(0);
      height = data.readUInt32BE(4);
      bitDepth = data[8];
      colorType = data[9];
      interlace = data[12];
    } else if (type === 'PLTE') {
      palette = Buffer.from(data);
    } else if (type === 'tRNS') {
      trns = Buffer.from(data);
    } else if (type === 'IDAT') {
      idatChunks.push(data);
    } else if (type === 'IEND') {
      break;
    }
  }

  if (width <= 0 || height <= 0 || bitDepth !== 8 || interlace !== 0) {
    throw new Error(`Unsupported PNG format (width=${width}, height=${height}, bitDepth=${bitDepth}, interlace=${interlace})`);
  }

  const channels = colorType === 6 ? 4 : colorType === 2 ? 3 : colorType === 4 ? 2 : colorType === 0 || colorType === 3 ? 1 : 0;
  if (channels === 0) throw new Error(`Unsupported PNG colorType=${colorType}`);

  const raw = inflateSync(Buffer.concat(idatChunks));
  const stride = width * channels;
  const unfilt = Buffer.alloc(height * stride);

  for (let y = 0; y < height; y++) {
    const rowStart = y * (stride + 1);
    const filter = raw[rowStart];
    const outRow = y * stride;
    const prevRow = (y - 1) * stride;
    for (let x = 0; x < stride; x++) {
      const val = raw[rowStart + 1 + x];
      const a = x >= channels ? unfilt[outRow + x - channels] : 0;
      const b = y > 0 ? unfilt[prevRow + x] : 0;
      const c = y > 0 && x >= channels ? unfilt[prevRow + x - channels] : 0;
      let recon = val;
      if (filter === 1) recon = (val + a) & 0xff;
      else if (filter === 2) recon = (val + b) & 0xff;
      else if (filter === 3) recon = (val + ((a + b) >> 1)) & 0xff;
      else if (filter === 4) recon = (val + paethPredictor(a, b, c)) & 0xff;
      unfilt[outRow + x] = recon;
    }
  }

  const rgba = Buffer.alloc(width * height * 4);
  const pxCount = width * height;
  for (let i = 0; i < pxCount; i++) {
    const dst = i * 4;
    if (colorType === 6) {
      unfilt.copy(rgba, dst, i * 4, i * 4 + 4);
    } else if (colorType === 2) {
      rgba[dst] = unfilt[i * 3];
      rgba[dst + 1] = unfilt[i * 3 + 1];
      rgba[dst + 2] = unfilt[i * 3 + 2];
      rgba[dst + 3] = 255;
    } else if (colorType === 4) {
      const g = unfilt[i * 2];
      rgba[dst] = g;
      rgba[dst + 1] = g;
      rgba[dst + 2] = g;
      rgba[dst + 3] = unfilt[i * 2 + 1];
    } else if (colorType === 0) {
      const g = unfilt[i];
      rgba[dst] = g;
      rgba[dst + 1] = g;
      rgba[dst + 2] = g;
      rgba[dst + 3] = 255;
    } else if (colorType === 3 && palette) {
      const idx = unfilt[i];
      rgba[dst] = palette[idx * 3] ?? 0;
      rgba[dst + 1] = palette[idx * 3 + 1] ?? 0;
      rgba[dst + 2] = palette[idx * 3 + 2] ?? 0;
      rgba[dst + 3] = trns && idx < trns.length ? trns[idx] : 255;
    }
  }
  return { width, height, rgba };
}

/**
 * Verifies embedded PDF logo against the frozen source logoDataUri at decoded RGBA pixel level
 * and validates placement in the page 1 branding header.
 */
export function verifyEmbeddedPdfLogoEquivalence(
  ext: SafePdfExtraction,
  expectedLogoDataUri: string | null,
): LogoComparisonEvidence {
  if (!expectedLogoDataUri) {
    if (ext.imageXObjectIds.length > 0 || ext.imagePlacements.length > 0) {
      return {
        status: 'FAILED',
        expectedLogoPresent: false,
        sourceFormat: null,
        sourceDimensions: null,
        sourceRgbaSha256: null,
        pdfImageXObjectCount: ext.imageXObjectIds.length,
        pdfImageDimensions: null,
        pdfColorSpace: null,
        pdfHasSoftMask: false,
        pdfRgbaSha256: null,
        dimensionsMatch: false,
        rgbaPixelMatch: false,
        mismatchPixelCount: 0,
        paintedInBrandingHeader: ext.imagePlacements.length > 0,
        placement: ext.imagePlacements[0] ?? null,
        failureReason: `Unexpected image XObject (${ext.imageXObjectIds.length}) present when snapshot has no frozen logo`,
      };
    }
    return {
      status: 'VERIFIED',
      expectedLogoPresent: false,
      sourceFormat: null,
      sourceDimensions: null,
      sourceRgbaSha256: null,
      pdfImageXObjectCount: 0,
      pdfImageDimensions: null,
      pdfColorSpace: null,
      pdfHasSoftMask: false,
      pdfRgbaSha256: null,
      dimensionsMatch: true,
      rgbaPixelMatch: true,
      mismatchPixelCount: 0,
      paintedInBrandingHeader: false,
      placement: null,
      failureReason: null,
    };
  }

  const m = /^data:image\/(png|jpeg);base64,([A-Za-z0-9+/=]+)$/.exec(expectedLogoDataUri.trim());
  if (!m) {
    return {
      status: 'FAILED',
      expectedLogoPresent: true,
      sourceFormat: null,
      sourceDimensions: null,
      sourceRgbaSha256: null,
      pdfImageXObjectCount: ext.imageXObjectIds.length,
      pdfImageDimensions: null,
      pdfColorSpace: null,
      pdfHasSoftMask: false,
      pdfRgbaSha256: null,
      dimensionsMatch: false,
      rgbaPixelMatch: false,
      mismatchPixelCount: 0,
      paintedInBrandingHeader: false,
      placement: null,
      failureReason: 'Invalid source logo data URI',
    };
  }

  const sourceFormat = m[1] as 'png' | 'jpeg';
  const sourceBytes = Buffer.from(m[2], 'base64');

  if (ext.imageXObjectIds.length !== 1) {
    return {
      status: 'FAILED',
      expectedLogoPresent: true,
      sourceFormat,
      sourceDimensions: null,
      sourceRgbaSha256: null,
      pdfImageXObjectCount: ext.imageXObjectIds.length,
      pdfImageDimensions: null,
      pdfColorSpace: null,
      pdfHasSoftMask: false,
      pdfRgbaSha256: null,
      dimensionsMatch: false,
      rgbaPixelMatch: false,
      mismatchPixelCount: 0,
      paintedInBrandingHeader: false,
      placement: null,
      failureReason: `Expected 1 embedded logo image XObject missing/mismatched (found ${ext.imageXObjectIds.length})`,
    };
  }

  const imgObj = ext.objects.get(ext.imageXObjectIds[0]);
  if (!imgObj || !imgObj.rawStream) {
    return {
      status: 'FAILED',
      expectedLogoPresent: true,
      sourceFormat,
      sourceDimensions: null,
      sourceRgbaSha256: null,
      pdfImageXObjectCount: 1,
      pdfImageDimensions: null,
      pdfColorSpace: null,
      pdfHasSoftMask: false,
      pdfRgbaSha256: null,
      dimensionsMatch: false,
      rgbaPixelMatch: false,
      mismatchPixelCount: 0,
      paintedInBrandingHeader: false,
      placement: null,
      failureReason: 'Embedded PDF image XObject stream missing',
    };
  }

  const pdfW = Number(/\/Width\s+(\d+)/.exec(imgObj.dict)?.[1] ?? 0);
  const pdfH = Number(/\/Height\s+(\d+)/.exec(imgObj.dict)?.[1] ?? 0);
  const csM = /\/ColorSpace\s+\/([A-Za-z0-9]+)/.exec(imgObj.dict);
  const pdfColorSpace = csM ? csM[1] : null;
  const smaskId = /\/SMask\s+(\d+)\s+0\s+R/.exec(imgObj.dict)?.[1] ?? null;
  const pdfHasSoftMask = Boolean(smaskId);

  // Check placement in Page 1 branding header (top-down PDFKit coords: x in [30..80], yBottom in [50..185], non-zero size)
  const p1Placements = ext.imagePlacements.filter(p => p.page === 1 && p.objId === imgObj.id);
  const placement = p1Placements[0] ?? null;
  const paintedInBrandingHeader = Boolean(
    placement &&
      placement.xPt >= 30 &&
      placement.xPt <= 80 &&
      placement.yBottomPt >= 50 &&
      placement.yBottomPt <= 185 &&
      Math.abs(placement.widthPt) > 0 &&
      Math.abs(placement.heightPt) > 0,
  );

  if (!paintedInBrandingHeader) {
    return {
      status: 'FAILED',
      expectedLogoPresent: true,
      sourceFormat,
      sourceDimensions: null,
      sourceRgbaSha256: null,
      pdfImageXObjectCount: 1,
      pdfImageDimensions: { width: pdfW, height: pdfH },
      pdfColorSpace,
      pdfHasSoftMask,
      pdfRgbaSha256: null,
      dimensionsMatch: false,
      rgbaPixelMatch: false,
      mismatchPixelCount: 0,
      paintedInBrandingHeader: false,
      placement,
      failureReason: 'Embedded logo image XObject is not painted in the page 1 branding header region',
    };
  }

  // Decode source + PDF image to canonical RGBA
  let srcDecoded: { width: number; height: number; rgba: Buffer };
  try {
    if (sourceFormat === 'png') {
      srcDecoded = decodePngToRgba(sourceBytes);
    } else {
      // JPEG: PDFKit embeds DCTDecode stream directly; check exact bytes first
      if (imgObj.dict.includes('/DCTDecode') && Buffer.compare(imgObj.rawStream, sourceBytes) === 0) {
        const jpgSha = createHash('sha256').update(sourceBytes).digest('hex');
        return {
          status: 'VERIFIED',
          expectedLogoPresent: true,
          sourceFormat: 'jpeg',
          sourceDimensions: { width: pdfW, height: pdfH },
          sourceRgbaSha256: jpgSha,
          pdfImageXObjectCount: 1,
          pdfImageDimensions: { width: pdfW, height: pdfH },
          pdfColorSpace,
          pdfHasSoftMask: false,
          pdfRgbaSha256: jpgSha,
          dimensionsMatch: true,
          rgbaPixelMatch: true,
          mismatchPixelCount: 0,
          paintedInBrandingHeader,
          placement,
          failureReason: null,
        };
      }
      return {
        status: 'FAILED',
        expectedLogoPresent: true,
        sourceFormat: 'jpeg',
        sourceDimensions: null,
        sourceRgbaSha256: null,
        pdfImageXObjectCount: 1,
        pdfImageDimensions: { width: pdfW, height: pdfH },
        pdfColorSpace,
        pdfHasSoftMask,
        pdfRgbaSha256: null,
        dimensionsMatch: false,
        rgbaPixelMatch: false,
        mismatchPixelCount: 0,
        paintedInBrandingHeader,
        placement,
        failureReason: 'Embedded JPEG stream does not match frozen JPEG source bytes',
      };
    }
  } catch (err: any) {
    return {
      status: 'FAILED',
      expectedLogoPresent: true,
      sourceFormat,
      sourceDimensions: null,
      sourceRgbaSha256: null,
      pdfImageXObjectCount: 1,
      pdfImageDimensions: { width: pdfW, height: pdfH },
      pdfColorSpace,
      pdfHasSoftMask,
      pdfRgbaSha256: null,
      dimensionsMatch: false,
      rgbaPixelMatch: false,
      mismatchPixelCount: 0,
      paintedInBrandingHeader,
      placement,
      failureReason: `Source logo decode failed: ${err?.message ?? String(err)}`,
    };
  }

  const srcRgbaSha = createHash('sha256').update(srcDecoded.rgba).digest('hex');
  const dimensionsMatch = pdfW === srcDecoded.width && pdfH === srcDecoded.height;
  if (!dimensionsMatch) {
    return {
      status: 'FAILED',
      expectedLogoPresent: true,
      sourceFormat,
      sourceDimensions: { width: srcDecoded.width, height: srcDecoded.height },
      sourceRgbaSha256: srcRgbaSha,
      pdfImageXObjectCount: 1,
      pdfImageDimensions: { width: pdfW, height: pdfH },
      pdfColorSpace,
      pdfHasSoftMask,
      pdfRgbaSha256: null,
      dimensionsMatch: false,
      rgbaPixelMatch: false,
      mismatchPixelCount: srcDecoded.width * srcDecoded.height,
      paintedInBrandingHeader,
      placement,
      failureReason: `Embedded logo dimensions mismatch: expected ${srcDecoded.width}x${srcDecoded.height}, got ${pdfW}x${pdfH}`,
    };
  }

  // Inflate PDF RGB/Gray color pixels + optional SMask alpha channel
  const colorPixels = inflateSync(imgObj.rawStream);
  let alphaPixels: Buffer | null = null;
  if (smaskId) {
    const smObj = ext.objects.get(smaskId);
    if (smObj?.rawStream) alphaPixels = inflateSync(smObj.rawStream);
  }

  const pxCount = pdfW * pdfH;
  const pdfRgba = Buffer.alloc(pxCount * 4);
  if (pdfColorSpace === 'DeviceRGB' && colorPixels.length === pxCount * 3) {
    for (let i = 0; i < pxCount; i++) {
      pdfRgba[i * 4] = colorPixels[i * 3];
      pdfRgba[i * 4 + 1] = colorPixels[i * 3 + 1];
      pdfRgba[i * 4 + 2] = colorPixels[i * 3 + 2];
      pdfRgba[i * 4 + 3] = alphaPixels ? alphaPixels[i] : 255;
    }
  } else if (pdfColorSpace === 'DeviceGray' && colorPixels.length === pxCount) {
    for (let i = 0; i < pxCount; i++) {
      const g = colorPixels[i];
      pdfRgba[i * 4] = g;
      pdfRgba[i * 4 + 1] = g;
      pdfRgba[i * 4 + 2] = g;
      pdfRgba[i * 4 + 3] = alphaPixels ? alphaPixels[i] : 255;
    }
  } else {
    return {
      status: 'UNVERIFIED',
      expectedLogoPresent: true,
      sourceFormat,
      sourceDimensions: { width: srcDecoded.width, height: srcDecoded.height },
      sourceRgbaSha256: srcRgbaSha,
      pdfImageXObjectCount: 1,
      pdfImageDimensions: { width: pdfW, height: pdfH },
      pdfColorSpace,
      pdfHasSoftMask,
      pdfRgbaSha256: null,
      dimensionsMatch: true,
      rgbaPixelMatch: false,
      mismatchPixelCount: pxCount,
      paintedInBrandingHeader,
      placement,
      failureReason: `Unsupported PDF image encoding (${pdfColorSpace}, bytes=${colorPixels.length})`,
    };
  }

  const pdfRgbaSha = createHash('sha256').update(pdfRgba).digest('hex');
  let mismatchPixelCount = 0;
  for (let i = 0; i < pxCount; i++) {
    const off = i * 4;
    if (
      pdfRgba[off] !== srcDecoded.rgba[off] ||
      pdfRgba[off + 1] !== srcDecoded.rgba[off + 1] ||
      pdfRgba[off + 2] !== srcDecoded.rgba[off + 2] ||
      pdfRgba[off + 3] !== srcDecoded.rgba[off + 3]
    ) {
      mismatchPixelCount++;
    }
  }
  const rgbaPixelMatch = mismatchPixelCount === 0;

  return {
    status: rgbaPixelMatch ? 'VERIFIED' : 'FAILED',
    expectedLogoPresent: true,
    sourceFormat,
    sourceDimensions: { width: srcDecoded.width, height: srcDecoded.height },
    sourceRgbaSha256: srcRgbaSha,
    pdfImageXObjectCount: 1,
    pdfImageDimensions: { width: pdfW, height: pdfH },
    pdfColorSpace,
    pdfHasSoftMask,
    pdfRgbaSha256: pdfRgbaSha,
    dimensionsMatch: true,
    rgbaPixelMatch,
    mismatchPixelCount,
    paintedInBrandingHeader,
    placement,
    failureReason: rgbaPixelMatch ? null : `Embedded PDF logo RGBA pixel mismatch (${mismatchPixelCount} differing pixels)`,
  };
}

/** Optional independent Windows WinRT PDF parser check for sample batch verification (no production dep). */
export function runIndependentWinRtPdfCheck(pdfPaths: string[]): Array<{ file: string; readable: boolean; pageCount: number; widthPt: number; heightPt: number; error: string | null }> {
  const psScript = `
Add-Type -AssemblyName System.Runtime.WindowsRuntime
$null = [Windows.Data.Pdf.PdfDocument, Windows.Data.Pdf, ContentType=WindowsRuntime]
$null = [Windows.Storage.StorageFile, Windows.Storage, ContentType=WindowsRuntime]
$asTaskGeneric = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object { $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation\`1' })[0]
function Await($WinRtTask, $ResultType) {
  $asTask = $asTaskGeneric.MakeGenericMethod($ResultType)
  $netTask = $asTask.Invoke($null, @($WinRtTask))
  $netTask.Wait(-1) | Out-Null
  $netTask.Result
}
$paths = @(${pdfPaths.map(p => `'${p.replace(/'/g, "''")}'`).join(',')})
$out = @()
foreach ($p in $paths) {
  try {
    $sf = Await ([Windows.Storage.StorageFile]::GetFileFromPathAsync($p)) ([Windows.Storage.StorageFile])
    $doc = Await ([Windows.Data.Pdf.PdfDocument]::LoadFromFileAsync($sf)) ([Windows.Data.Pdf.PdfDocument])
    $pg = $doc.GetPage(0)
    $sz = $pg.Size
    $pg.Dispose()
    $out += [PSCustomObject]@{ file = [System.IO.Path]::GetFileName($p); readable = $true; pageCount = [int]$doc.PageCount; widthPt = [Math]::Round($sz.Width, 2); heightPt = [Math]::Round($sz.Height, 2); error = $null }
  } catch {
    $out += [PSCustomObject]@{ file = [System.IO.Path]::GetFileName($p); readable = $false; pageCount = 0; widthPt = 0; heightPt = 0; error = $_.Exception.Message }
  }
}
$out | ConvertTo-Json -Compress
`;
  const raw = execFileSync('powershell.exe', ['-NoProfile', '-Command', psScript], { encoding: 'utf8' });
  const parsed = JSON.parse(raw);
  return Array.isArray(parsed) ? parsed : [parsed];
}
