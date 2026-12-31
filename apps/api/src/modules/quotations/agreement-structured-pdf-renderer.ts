import { BadRequestException } from '@nestjs/common';
import type PDFKitTypes from 'pdfkit';
import type { AgreementPresentationV1 } from './agreement-snapshot-v2';
import type {
  CustomerPresentationEntry,
  CustomerPresentationSection,
  CustomerQuotationPresentationV1,
  CustomerServiceDetails,
} from './quotation-customer-presentation';
import {
  A4_GEOMETRY,
  assertStructuredProjection,
  assertValidLogoDataUri,
  cleanOptionalText,
  DOCUMENT_COLORS,
  DOCUMENT_TYPOGRAPHY,
  formatDocumentDate,
  formatInrString,
} from './quotation-document-tokens';
import {
  assertSupportedPdfGlyphs,
  PdfLayoutEngine,
  type PdfLayoutDiagnostics,
  type PdfTableColumn,
  resolveApprovedNotoSansFonts,
} from './quotation-pdf-layout';
import {
  loadVerifiedProjectionImages,
  measureReferenceImagesFirstHeight,
  renderReferenceImagesPdf,
  type ResolvedReferenceAssetData,
} from './quotation-reference-render-helper';

// eslint-disable-next-line @typescript-eslint/no-require-imports
const PDFDocument: typeof PDFKitTypes = require('pdfkit');

export interface StructuredAgreementPdfOptions {
  /** Development/sample-harness banner only; never used for business data overrides. */
  sampleNotice?: string;
  diagnosticsOut?: PdfLayoutDiagnostics;
  imageAssetsBySha256?: ReadonlyMap<string, ResolvedReferenceAssetData>;
}

type PackageRecord = CustomerQuotationPresentationV1['commercialPackages'][number];

function formatUtcTimestamp(iso: string): string {
  const d = new Date(iso);
  if (!Number.isFinite(d.getTime())) {
    throw new BadRequestException('Invalid agreement issuedAt timestamp');
  }
  const yyyy = d.getUTCFullYear();
  const mm = String(d.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(d.getUTCDate()).padStart(2, '0');
  const hh = String(d.getUTCHours()).padStart(2, '0');
  const mi = String(d.getUTCMinutes()).padStart(2, '0');
  const ss = String(d.getUTCSeconds()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd} ${hh}:${mi}:${ss} UTC`;
}

function assertValidAgreementPresentation(agreement: AgreementPresentationV1): void {
  if (!agreement || typeof agreement !== 'object') {
    throw new BadRequestException('AgreementPresentationV1 is required');
  }
  if (agreement.schemaVersion !== 1 || agreement.documentType !== 'AGREEMENT') {
    throw new BadRequestException('Unsupported agreement presentation contract');
  }
  if (
    !agreement.identity ||
    typeof agreement.identity.agreementId !== 'string' ||
    !agreement.identity.agreementId.trim() ||
    typeof agreement.identity.quotationReference !== 'string' ||
    !agreement.identity.quotationReference.trim() ||
    !Number.isInteger(agreement.identity.commercialVersion) ||
    agreement.identity.commercialVersion < 1 ||
    typeof agreement.identity.issuedAt !== 'string' ||
    !Number.isFinite(new Date(agreement.identity.issuedAt).getTime())
  ) {
    throw new BadRequestException('Malformed agreement identity');
  }
  assertStructuredProjection(agreement.presentation);
  if (!agreement.branding || typeof agreement.branding.name !== 'string' || !agreement.branding.name.trim()) {
    throw new BadRequestException('Frozen branding name is required');
  }
  if (agreement.branding.logoDataUri !== null) {
    assertValidLogoDataUri(agreement.branding.logoDataUri);
  }
  if (
    !agreement.applicableTerms ||
    agreement.applicableTerms.schemaVersion !== 1 ||
    !['SAVED_QUOTATION_TERMS', 'EXPLICIT_APPROVED_TERMS', 'EXPLICIT_NONE'].includes(agreement.applicableTerms.source) ||
    typeof agreement.applicableTerms.content !== 'string'
  ) {
    throw new BadRequestException('Malformed applicableTerms');
  }
  if (agreement.applicableTerms.source === 'EXPLICIT_NONE' && agreement.applicableTerms.content !== '') {
    throw new BadRequestException('EXPLICIT_NONE terms must be empty');
  }
}

function decodeLogoBuffer(dataUri: string | null): Buffer | null {
  if (!dataUri) return null;
  const idx = dataUri.indexOf(';base64,');
  if (idx < 0) return null;
  return Buffer.from(dataUri.slice(idx + 8), 'base64');
}

function measureContinuationHeaderHeight(doc: any, companyDisplay: string, reference: string): number {
  const w = A4_GEOMETRY.contentWidthPt;
  const leftW = w * 0.54;
  const rightW = w * 0.44;
  doc.font('NotoMedium').fontSize(8);
  const leftH = doc.heightOfString(companyDisplay, { width: leftW, lineGap: 1.5 });
  const rightH = doc.heightOfString(`Agreement ${reference}  ·  Continued`, { width: rightW, lineGap: 1.5 });
  // Reserve 14pt below divider for optional service/section continuation context label
  return 20 + Math.max(leftH, rightH) + 6 + 14;
}

function drawContinuationHeader(
  doc: any,
  companyDisplay: string,
  reference: string,
  headerBottomY: number,
  activeContextLabel: string | null,
): void {
  const m = A4_GEOMETRY.marginLeftPt;
  const w = A4_GEOMETRY.contentWidthPt;
  const leftW = w * 0.54;
  const rightW = w * 0.44;
  doc.font('NotoMedium').fontSize(8).fillColor(DOCUMENT_COLORS.inkMuted).text(companyDisplay, m, 20, {
    width: leftW,
    lineGap: 1.5,
  });
  doc
    .font('NotoMedium')
    .fontSize(8)
    .fillColor(DOCUMENT_COLORS.primaryNavy)
    .text(`Agreement ${reference}  ·  Continued`, m + w - rightW, 20, {
      width: rightW,
      align: 'right',
      lineGap: 1.5,
    });
  const dividerY = headerBottomY - 18;
  doc.rect(m, dividerY, w, 0.75).fill(DOCUMENT_COLORS.borderSubtle);
  if (activeContextLabel) {
    doc
      .font('NotoMedium')
      .fontSize(8)
      .fillColor(DOCUMENT_COLORS.accentGold)
      .text(activeContextLabel, m, dividerY + 3, {
        width: w,
        lineBreak: false,
      });
  }
}

function buildComponentColumns(
  layout: PdfLayoutEngine,
  components: CustomerServiceDetails['components'],
): { cols: PdfTableColumn[]; rows: string[][] } {
  const hasQty = components.some(c => c.quantity !== null || cleanOptionalText(c.unit) !== null);
  const hasDesc = components.some(c => cleanOptionalText(c.description) !== null);
  const hasNotes = components.some(c => cleanOptionalText(c.notes) !== null);

  const cols: PdfTableColumn[] = [];
  const totalW = layout.contentWidth;
  if (!hasQty && !hasDesc && !hasNotes) {
    cols.push({ header: 'Component', width: totalW, align: 'left' });
  } else {
    const qtyW = hasQty ? 95 : 0;
    const descW = hasDesc ? (hasNotes ? 150 : 210) : 0;
    const notesW = hasNotes ? (hasDesc ? 130 : 190) : 0;
    const nameW = totalW - qtyW - descW - notesW;
    cols.push({ header: 'Component', width: nameW, align: 'left' });
    if (hasQty) cols.push({ header: 'Quantity & Unit', width: qtyW, align: 'left' });
    if (hasDesc) cols.push({ header: 'Description', width: descW, align: 'left' });
    if (hasNotes) cols.push({ header: 'Notes', width: notesW, align: 'left' });
  }

  const rows = components.map(comp => {
    const r: string[] = [comp.name];
    if (hasQty) {
      const qtyUnit = [comp.quantity, cleanOptionalText(comp.unit)].filter(v => v !== null && v !== '').join(' ');
      r.push(qtyUnit);
    }
    if (hasDesc) r.push(comp.description ?? '');
    if (hasNotes) r.push(comp.notes ?? '');
    return r;
  });
  return { cols, rows };
}

function measureServiceDetailsFirstHeight(
  layout: PdfLayoutEngine,
  details: CustomerServiceDetails | null | undefined,
): number {
  if (!details) return 0;
  const desc = cleanOptionalText(details.description);
  if (desc) {
    const lines = layout.splitVisualLines(desc, 'NotoRegular', 9.5, layout.contentWidth - 8);
    return Math.min(lines.length, 2) * 14 + 4;
  }
  if (details.specifications.length > 0) {
    const cols: PdfTableColumn[] = [
      { header: 'Specification', width: 165, align: 'left' },
      { header: 'Details', width: layout.contentWidth - 165, align: 'left' },
    ];
    return 18 + layout.measureTableMinHeight(cols, [[details.specifications[0].label, details.specifications[0].value]]);
  }
  if (details.components.length > 0) {
    const { cols, rows } = buildComponentColumns(layout, details.components);
    return 18 + layout.measureTableMinHeight(cols, [rows[0]]);
  }
  if (details.inclusions.length > 0) return 34;
  if (details.exclusions.length > 0) return 34;
  if (cleanOptionalText(details.customerNotes)) return 32;
  return 0;
}

function renderServiceDetailsPdf(
  layout: PdfLayoutEngine,
  details: CustomerServiceDetails | null | undefined,
  ownerName: string,
  setActiveContext: (label: string | null) => void,
): void {
  if (!details) return;
  setActiveContext(`${ownerName} — continued`);
  try {
    const desc = cleanOptionalText(details.description);
    if (desc) {
      layout.drawWrappedText(desc, {
        font: 'NotoRegular',
        size: 9.5,
        color: DOCUMENT_COLORS.inkDark,
        x: layout.marginLeft + 6,
        width: layout.contentWidth - 6,
      });
      layout.y += 4;
    }

    if (details.specifications.length > 0) {
      const specCols: PdfTableColumn[] = [
        { header: 'Specification', width: 165, align: 'left' },
        { header: 'Details', width: layout.contentWidth - 165, align: 'left' },
      ];
      const specRows = details.specifications.map(s => [s.label, s.value]);
      layout.drawHeadingWithKeep('SPECIFICATIONS', {
        font: 'NotoSemiBold',
        size: 8.5,
        color: DOCUMENT_COLORS.primaryNavy,
        spaceBefore: 3,
        spaceAfter: 2,
        keepWithNextHeight: layout.measureTableMinHeight(specCols, specRows),
      });
      layout.drawMeasuredTable(specCols, specRows, {
        headerBg: DOCUMENT_COLORS.surfaceWarm,
        headerColor: DOCUMENT_COLORS.primaryNavy,
      });
    }

    if (details.components.length > 0) {
      const { cols, rows } = buildComponentColumns(layout, details.components);
      layout.drawHeadingWithKeep('INCLUDED COMPONENTS', {
        font: 'NotoSemiBold',
        size: 8.5,
        color: DOCUMENT_COLORS.primaryNavy,
        spaceBefore: 3,
        spaceAfter: 2,
        keepWithNextHeight: layout.measureTableMinHeight(cols, rows),
      });
      layout.drawMeasuredTable(cols, rows, {
        headerBg: DOCUMENT_COLORS.surfaceWarm,
        headerColor: DOCUMENT_COLORS.primaryNavy,
      });
    }

    if (details.inclusions.length > 0) {
      const firstH = layout.measureText(`• ${details.inclusions[0]}`, 'NotoRegular', 9.5, layout.contentWidth - 12, 2);
      layout.drawHeadingWithKeep('INCLUSIONS', {
        font: 'NotoSemiBold',
        size: 8.5,
        color: DOCUMENT_COLORS.primaryNavy,
        spaceBefore: 3,
        spaceAfter: 2,
        keepWithNextHeight: firstH + 4,
      });
      for (const inc of details.inclusions) {
        layout.drawWrappedText(`• ${inc}`, {
          font: 'NotoRegular',
          size: 9.5,
          x: layout.marginLeft + 8,
          width: layout.contentWidth - 8,
        });
        layout.y += 2;
      }
    }

    if (details.exclusions.length > 0) {
      const firstH = layout.measureText(`• ${details.exclusions[0]}`, 'NotoRegular', 9.5, layout.contentWidth - 12, 2);
      layout.drawHeadingWithKeep('EXCLUSIONS', {
        font: 'NotoSemiBold',
        size: 8.5,
        color: DOCUMENT_COLORS.primaryNavy,
        spaceBefore: 3,
        spaceAfter: 2,
        keepWithNextHeight: firstH + 4,
      });
      for (const exc of details.exclusions) {
        layout.drawWrappedText(`• ${exc}`, {
          font: 'NotoRegular',
          size: 9.5,
          x: layout.marginLeft + 8,
          width: layout.contentWidth - 8,
        });
        layout.y += 2;
      }
    }

    const note = cleanOptionalText(details.customerNotes);
    if (note) {
      const noteFirstH = Math.min(layout.measureText(note, 'NotoRegular', 9.5, layout.contentWidth - 12, 2), 28);
      layout.drawHeadingWithKeep('CUSTOMER NOTES', {
        font: 'NotoSemiBold',
        size: 8.5,
        color: DOCUMENT_COLORS.accentGold,
        spaceBefore: 3,
        spaceAfter: 2,
        keepWithNextHeight: noteFirstH + 4,
      });
      layout.drawWrappedText(note, {
        font: 'NotoRegular',
        size: 9.5,
        x: layout.marginLeft + 8,
        width: layout.contentWidth - 8,
      });
      layout.y += 4;
    }
  } finally {
    setActiveContext(null);
  }
}

function renderDishBatchPdf(
  layout: PdfLayoutEngine,
  dishes: CustomerPresentationEntry[],
  packagesById: Map<string, PackageRecord>,
  multiPackage: boolean,
  sectionContextLabel: string | null,
  setActiveContext: (label: string | null) => void,
): void {
  const labels = dishes.map(dish => {
    const pkg = dish.packageId ? packagesById.get(dish.packageId) : undefined;
    const badge = multiPackage && pkg ? ` [${pkg.displayReference}]` : '';
    return `• ${dish.name}${badge}`;
  });
  for (const l of labels) assertSupportedPdfGlyphs(layout.doc, l, 'NotoRegular');

  const colW = (layout.contentWidth - 16) / 2;
  const twoColOk = labels.every(l => layout.measureText(l, 'NotoRegular', DOCUMENT_TYPOGRAPHY.menuEntryPt, colW, 2) <= 28);

  if (sectionContextLabel) setActiveContext(`${sectionContextLabel} — continued`);
  try {
    if (!twoColOk) {
      for (const l of labels) {
        layout.drawWrappedText(l, {
          font: 'NotoRegular',
          size: DOCUMENT_TYPOGRAPHY.menuEntryPt,
          x: layout.marginLeft + 6,
          width: layout.contentWidth - 6,
        });
        layout.y += 2;
      }
      return;
    }

    for (let i = 0; i < labels.length; i += 2) {
      const left = labels[i];
      const right = labels[i + 1];
      const leftH = layout.measureText(left, 'NotoRegular', DOCUMENT_TYPOGRAPHY.menuEntryPt, colW, 2);
      const rightH = right ? layout.measureText(right, 'NotoRegular', DOCUMENT_TYPOGRAPHY.menuEntryPt, colW, 2) : 0;
      const rowH = Math.max(leftH, rightH) + 3;
      layout.ensureSpace(rowH);
      layout.doc
        .font('NotoRegular')
        .fontSize(DOCUMENT_TYPOGRAPHY.menuEntryPt)
        .fillColor(DOCUMENT_COLORS.inkDark)
        .text(left, layout.marginLeft + 6, layout.y, { width: colW, lineGap: 2 });
      if (right) {
        layout.doc
          .font('NotoRegular')
          .fontSize(DOCUMENT_TYPOGRAPHY.menuEntryPt)
          .fillColor(DOCUMENT_COLORS.inkDark)
          .text(right, layout.marginLeft + 6 + colW + 10, layout.y, { width: colW, lineGap: 2 });
      }
      layout.y += rowH;
    }
    layout.y += 4;
  } finally {
    setActiveContext(null);
  }
}

function measureEntryFirstHeight(
  layout: PdfLayoutEngine,
  entry: CustomerPresentationEntry | undefined,
  packagesById: Map<string, PackageRecord>,
  multiPackage: boolean,
): number {
  if (!entry) return 0;
  if (entry.kind === 'INCLUDED_DISH') {
    const pkg = entry.packageId ? packagesById.get(entry.packageId) : undefined;
    const badge = multiPackage && pkg ? ` [${pkg.displayReference}]` : '';
    return layout.measureText(`• ${entry.name}${badge}`, 'NotoRegular', DOCUMENT_TYPOGRAPHY.menuEntryPt, layout.contentWidth - 6, 2) + 4;
  }
  const pkg = entry.packageId ? packagesById.get(entry.packageId) : undefined;
  const badge = multiPackage && pkg ? ` [${pkg.displayReference}]` : '';
  const modeTag = pkg ? (pkg.pricingMode === 'FIXED' ? ' (Fixed Package)' : ' (Per-Person Package)') : '';
  const titleH = layout.measureHeading(`${entry.name}${badge}${modeTag}`, {
    font: 'NotoSemiBold',
    size: DOCUMENT_TYPOGRAPHY.serviceNamePt,
    spaceBefore: 4,
    spaceAfter: 2,
  });
  const details = entry.kind === 'PACKAGE' ? pkg?.serviceDetails : entry.serviceDetails;
  return titleH + measureServiceDetailsFirstHeight(layout, details);
}

function renderEntriesPdf(
  layout: PdfLayoutEngine,
  entries: CustomerPresentationEntry[],
  packagesById: Map<string, PackageRecord>,
  multiPackage: boolean,
  renderedPackageScopeIds: Set<string>,
  sectionContextLabel: string | null,
  setActiveContext: (label: string | null) => void,
  resolvedImages: ReadonlyMap<string, ResolvedReferenceAssetData>,
): void {
  let hasPrecedingServiceScope = false;
  let i = 0;
  while (i < entries.length) {
    const entry = entries[i];
    if (entry.kind === 'INCLUDED_DISH') {
      const batch: CustomerPresentationEntry[] = [];
      while (i < entries.length && entries[i].kind === 'INCLUDED_DISH') {
        batch.push(entries[i]);
        i++;
      }
      if (hasPrecedingServiceScope) {
        layout.drawHeadingWithKeep('INCLUDED DISHES', {
          font: 'NotoSemiBold',
          size: 8.5,
          color: DOCUMENT_COLORS.primaryNavy,
          underlineColor: DOCUMENT_COLORS.borderWarm,
          spaceBefore: 8,
          spaceAfter: 4,
          keepWithNextHeight: 20,
        });
      }
      renderDishBatchPdf(layout, batch, packagesById, multiPackage, sectionContextLabel, setActiveContext);
      continue;
    }
    const entryPkg = entry.packageId ? packagesById.get(entry.packageId) : undefined;
    if (entry.kind === 'SERVICE' || Boolean(entry.serviceDetails) || (entry.kind === 'PACKAGE' && Boolean(entryPkg?.serviceDetails))) {
      hasPrecedingServiceScope = true;
    }

    if (entry.kind === 'PACKAGE') {
      const pkg = entry.packageId ? packagesById.get(entry.packageId) : undefined;
      const badge = multiPackage && pkg ? ` [${pkg.displayReference}]` : '';
      const modeTag = pkg ? (pkg.pricingMode === 'FIXED' ? ' (Fixed Package)' : ' (Per-Person Package)') : '';
      const renderScope = Boolean(
        pkg && (pkg.serviceDetails || (pkg.referenceImages?.length ?? 0) > 0) && !renderedPackageScopeIds.has(pkg.id),
      );
      const keepH = renderScope && pkg
        ? (measureServiceDetailsFirstHeight(layout, pkg.serviceDetails) ||
          measureReferenceImagesFirstHeight(layout, pkg.referenceImages, 6))
        : 0;
      layout.drawHeadingWithKeep(`${entry.name}${badge}${modeTag}`, {
        font: 'NotoSemiBold',
        size: DOCUMENT_TYPOGRAPHY.serviceNamePt,
        color: DOCUMENT_COLORS.primaryNavy,
        spaceBefore: 6,
        spaceAfter: 3,
        keepWithNextHeight: keepH,
      });
      if (renderScope && pkg) {
        renderedPackageScopeIds.add(pkg.id);
        renderServiceDetailsPdf(layout, pkg.serviceDetails, entry.name, setActiveContext);
        if ((pkg.referenceImages?.length ?? 0) > 0) {
          setActiveContext(`${entry.name} — continued`);
          try {
            renderReferenceImagesPdf(layout, pkg.referenceImages, resolvedImages, 6);
          } finally {
            setActiveContext(null);
          }
        }
      }
      i++;
      continue;
    }

    const detailsH = measureServiceDetailsFirstHeight(layout, entry.serviceDetails);
    layout.drawHeadingWithKeep(entry.name, {
      font: 'NotoSemiBold',
      size: DOCUMENT_TYPOGRAPHY.serviceNamePt,
      color: DOCUMENT_COLORS.primaryNavy,
      spaceBefore: 6,
      spaceAfter: 3,
      keepWithNextHeight: detailsH || measureReferenceImagesFirstHeight(layout, entry.referenceImages, 6),
    });
    renderServiceDetailsPdf(layout, entry.serviceDetails, entry.name, setActiveContext);
    if ((entry.referenceImages?.length ?? 0) > 0) {
      setActiveContext(`${entry.name} — continued`);
      try {
        renderReferenceImagesPdf(layout, entry.referenceImages, resolvedImages, 6);
      } finally {
        setActiveContext(null);
      }
    }
    i++;
  }
}

function renderSectionPdf(
  layout: PdfLayoutEngine,
  section: CustomerPresentationSection,
  level: 1 | 2,
  packagesById: Map<string, PackageRecord>,
  multiPackage: boolean,
  renderedPackageScopeIds: Set<string>,
  setActiveContext: (label: string | null) => void,
  resolvedImages: ReadonlyMap<string, ResolvedReferenceAssetData>,
): void {
  const desc = cleanOptionalText(section.description);
  let keepH = 0;
  if (desc) {
    keepH = Math.min(layout.measureText(desc, 'NotoRegular', 9.5, layout.contentWidth, 2), 28);
  } else if ((section.referenceImages?.length ?? 0) > 0) {
    keepH = measureReferenceImagesFirstHeight(layout, section.referenceImages, 0);
  } else if (section.entries.length > 0) {
    keepH = measureEntryFirstHeight(layout, section.entries[0], packagesById, multiPackage);
  } else if (section.children.length > 0) {
    keepH = layout.measureHeading(section.children[0].title, {
      font: 'NotoBold',
      size: DOCUMENT_TYPOGRAPHY.childHeadingPt,
      spaceBefore: 8,
      spaceAfter: 3,
    });
  }

  layout.drawHeadingWithKeep(section.title, {
    font: 'NotoBold',
    size: level === 1 ? DOCUMENT_TYPOGRAPHY.rootHeadingPt : DOCUMENT_TYPOGRAPHY.childHeadingPt,
    color: DOCUMENT_COLORS.primaryNavy,
    underlineColor: level === 1 ? DOCUMENT_COLORS.accentGold : undefined,
    spaceBefore: level === 1 ? 12 : 8,
    spaceAfter: 4,
    keepWithNextHeight: keepH,
  });

  if (desc) {
    layout.drawWrappedText(desc, {
      font: 'NotoRegular',
      size: 9.5,
      color: DOCUMENT_COLORS.inkMuted,
    });
    layout.y += 4;
  }

  if ((section.referenceImages?.length ?? 0) > 0) {
    setActiveContext(`${section.title} — continued`);
    try {
      renderReferenceImagesPdf(layout, section.referenceImages, resolvedImages, 0);
    } finally {
      setActiveContext(null);
    }
  }
  renderEntriesPdf(layout, section.entries, packagesById, multiPackage, renderedPackageScopeIds, section.title, setActiveContext, resolvedImages);
  for (const child of section.children) {
    renderSectionPdf(layout, child, 2, packagesById, multiPackage, renderedPackageScopeIds, setActiveContext, resolvedImages);
  }
}

function drawMetaCard(
  layout: PdfLayoutEngine,
  items: Array<[string, string]>,
): void {
  const colW = (layout.contentWidth - 28) / 2;
  const rows: Array<Array<[string, string]>> = [];
  for (let i = 0; i < items.length; i += 2) {
    rows.push(items.slice(i, i + 2));
  }
  const rowHeights = rows.map(pair =>
    Math.max(
      ...pair.map(([, val]) => 12 + layout.measureText(val, 'NotoSemiBold', 9.5, colW, 1.5)),
    ),
  );
  const cardH = 14 + rowHeights.reduce((a, b) => a + b + 6, 0);
  layout.ensureSpace(cardH + 8);

  const cardTop = layout.y;
  layout.doc.rect(layout.marginLeft, cardTop, layout.contentWidth, cardH).fill(DOCUMENT_COLORS.surfaceWarm);
  layout.doc.rect(layout.marginLeft, cardTop, layout.contentWidth, cardH).stroke(DOCUMENT_COLORS.borderWarm);
  layout.doc.rect(layout.marginLeft, cardTop, 3, cardH).fill(DOCUMENT_COLORS.primaryNavy);

  let ry = cardTop + 9;
  rows.forEach((pair, rIdx) => {
    pair.forEach(([lbl, val], cIdx) => {
      assertSupportedPdfGlyphs(layout.doc, val, 'NotoSemiBold');
      const cx = layout.marginLeft + 11 + cIdx * (colW + 10);
      layout.doc
        .font('NotoMedium')
        .fontSize(7.5)
        .fillColor(DOCUMENT_COLORS.inkMuted)
        .text(lbl.toUpperCase(), cx, ry, { width: colW, lineBreak: false });
      layout.doc
        .font('NotoSemiBold')
        .fontSize(9.5)
        .fillColor(DOCUMENT_COLORS.inkDark)
        .text(val, cx, ry + 10, { width: colW, lineGap: 1.5 });
    });
    ry += rowHeights[rIdx] + 6;
  });

  layout.y = cardTop + cardH + 10;
}

/**
 * Pure, deterministic, native PDFKit Agreement renderer consuming `AgreementPresentationV1`.
 * Does not query the database, load current settings, invent payment schedules, or embed acceptance evidence.
 */
export async function renderStructuredAgreementPdf(
  agreement: AgreementPresentationV1,
  options?: StructuredAgreementPdfOptions,
): Promise<Buffer> {
  assertValidAgreementPresentation(agreement);

  const fonts = resolveApprovedNotoSansFonts();
  const { identity, presentation: p, branding, applicableTerms } = agreement;

  const companyDisplay = cleanOptionalText(branding.name) ?? 'Thankam Events';
  const rawLegal = cleanOptionalText(branding.legalName);
  const legalName = rawLegal && rawLegal !== companyDisplay ? rawLegal : null;
  const tagline = cleanOptionalText(branding.tagline);
  const contactLine = [
    cleanOptionalText(branding.address),
    cleanOptionalText(branding.contact),
    cleanOptionalText(branding.altContact),
    cleanOptionalText(branding.email),
    cleanOptionalText(branding.website),
    cleanOptionalText(branding.gstNumber) ? `GSTIN: ${cleanOptionalText(branding.gstNumber)}` : null,
  ]
    .filter((v): v is string => v !== null)
    .join(' · ');

  const footerLeft = [companyDisplay, cleanOptionalText(branding.contact), cleanOptionalText(branding.website), `Agreement ID: ${identity.agreementId}`]
    .filter((v): v is string => v !== null)
    .join(' · ');

  const issuedFormatted = formatUtcTimestamp(identity.issuedAt);
  const issuedDateObj = new Date(identity.issuedAt);
  const logoBuffer = decodeLogoBuffer(branding.logoDataUri);

  return new Promise<Buffer>((resolve, reject) => {
    const doc = new PDFDocument({
      size: 'A4',
      margins: {
        top: A4_GEOMETRY.marginTopPt,
        bottom: A4_GEOMETRY.marginBottomPt,
        left: A4_GEOMETRY.marginLeftPt,
        right: A4_GEOMETRY.marginRightPt,
      },
      bufferPages: true,
      info: {
        Title: `Service Agreement — ${identity.quotationReference} (${identity.agreementId})`,
        Author: companyDisplay,
        Subject: `Service Agreement for ${p.customer.name}`,
        Creator: 'Thankam Events Agreement Renderer',
        CreationDate: issuedDateObj,
        ModDate: issuedDateObj,
      },
    });

    const chunks: Buffer[] = [];
    doc.on('data', (chunk: Buffer) => chunks.push(chunk));
    doc.on('error', (err: unknown) => reject(err));

    try {
      doc.registerFont('NotoRegular', fonts.regular);
      doc.registerFont('NotoMedium', fonts.medium);
      doc.registerFont('NotoSemiBold', fonts.semiBold);
      doc.registerFont('NotoBold', fonts.bold);
    } catch (err) {
      reject(err);
      return;
    }

    let activeContextLabel: string | null = null;
    const setActiveContext = (label: string | null) => {
      activeContextLabel = label;
    };

    const contHeaderBottomY = measureContinuationHeaderHeight(doc, companyDisplay, identity.quotationReference);
    doc.font('NotoRegular').fontSize(DOCUMENT_TYPOGRAPHY.footerPt);
    const footerH = footerLeft
      ? doc.heightOfString(footerLeft, { width: A4_GEOMETRY.contentWidthPt - 105, lineGap: 1.5 })
      : 12;

    const layout = new PdfLayoutEngine(
      doc,
      contHeaderBottomY,
      footerH,
      d => drawContinuationHeader(d, companyDisplay, identity.quotationReference, contHeaderBottomY, activeContextLabel),
    );

    doc.on('end', () => {
      if (options?.diagnosticsOut) {
        Object.assign(options.diagnosticsOut, layout.diagnostics);
      }
      resolve(Buffer.concat(chunks));
    });

    try {
      assertSupportedPdfGlyphs(doc, companyDisplay, 'NotoBold');
      assertSupportedPdfGlyphs(doc, identity.quotationReference, 'NotoBold');
      assertSupportedPdfGlyphs(doc, p.customer.name, 'NotoSemiBold');
      if (footerLeft) assertSupportedPdfGlyphs(doc, footerLeft, 'NotoRegular');

      // Optional internal sample banner
      const sampleNotice = cleanOptionalText(options?.sampleNotice);
      if (sampleNotice) {
        assertSupportedPdfGlyphs(doc, sampleNotice, 'NotoBold');
        const noticeH = layout.measureText(sampleNotice, 'NotoBold', 9, layout.contentWidth - 16, 1.5) + 10;
        doc.rect(layout.marginLeft, layout.y, layout.contentWidth, noticeH).fill('#FEF3C7');
        doc.rect(layout.marginLeft, layout.y, layout.contentWidth, noticeH).stroke('#F59E0B');
        doc.font('NotoBold').fontSize(9).fillColor('#92400E').text(sampleNotice, layout.marginLeft + 8, layout.y + 5, {
          width: layout.contentWidth - 16,
          align: 'center',
        });
        layout.y += noticeH + 10;
      }

      // First-page header
      const headerStartY = layout.y;
      const rightColW = 195;
      const leftGap = 12;
      let textX = layout.marginLeft;
      let logoH = 0;

      if (logoBuffer) {
        try {
          doc.image(logoBuffer, layout.marginLeft, headerStartY, { fit: [84, 54] });
          textX = layout.marginLeft + 94;
          logoH = 54;
        } catch {
          throw new BadRequestException('Frozen agreement logo image could not be decoded by PDFKit');
        }
      }

      const brandTextW = layout.contentWidth - rightColW - leftGap - (textX - layout.marginLeft);
      let brandY = headerStartY;
      const nameH = layout.measureText(companyDisplay, 'NotoBold', 15, brandTextW, 1.5);
      doc.font('NotoBold').fontSize(15).fillColor(DOCUMENT_COLORS.primaryNavy).text(companyDisplay, textX, brandY, {
        width: brandTextW,
        lineGap: 1.5,
      });
      brandY += nameH + 2;

      if (legalName) {
        assertSupportedPdfGlyphs(doc, legalName, 'NotoRegular');
        const legH = layout.measureText(legalName, 'NotoRegular', 9, brandTextW, 1.5);
        doc.font('NotoRegular').fontSize(9).fillColor(DOCUMENT_COLORS.inkMuted).text(legalName, textX, brandY, {
          width: brandTextW,
          lineGap: 1.5,
        });
        brandY += legH + 2;
      }

      if (tagline) {
        assertSupportedPdfGlyphs(doc, tagline, 'NotoSemiBold');
        const tagH = layout.measureText(tagline, 'NotoSemiBold', 9, brandTextW, 1.5);
        doc.font('NotoSemiBold').fontSize(9).fillColor(DOCUMENT_COLORS.accentGold).text(tagline, textX, brandY, {
          width: brandTextW,
          lineGap: 1.5,
        });
        brandY += tagH + 2;
      }

      if (contactLine) {
        assertSupportedPdfGlyphs(doc, contactLine, 'NotoRegular');
        const contactH = layout.measureText(contactLine, 'NotoRegular', 8, brandTextW, 1.5);
        doc.font('NotoRegular').fontSize(8).fillColor(DOCUMENT_COLORS.inkMuted).text(contactLine, textX, brandY, {
          width: brandTextW,
          lineGap: 1.5,
        });
        brandY += contactH;
      }

      const rightX = layout.marginLeft + layout.contentWidth - rightColW;
      let rightY = headerStartY;
      doc.font('NotoBold').fontSize(DOCUMENT_TYPOGRAPHY.docTitlePt).fillColor(DOCUMENT_COLORS.primaryNavy).text('AGREEMENT', rightX, rightY, {
        width: rightColW,
        align: 'right',
      });
      rightY += 24;
      const refH = layout.measureText(identity.quotationReference, 'NotoBold', 9.5, rightColW, 1.5);
      doc.font('NotoBold').fontSize(9.5).fillColor(DOCUMENT_COLORS.accentGold).text(identity.quotationReference, rightX, rightY, {
        width: rightColW,
        align: 'right',
      });
      rightY += refH + 2;
      const issuedLine = `Issued: ${issuedFormatted}`;
      const issH = layout.measureText(issuedLine, 'NotoRegular', 8.5, rightColW, 1.5);
      doc.font('NotoRegular').fontSize(8.5).fillColor(DOCUMENT_COLORS.inkMuted).text(issuedLine, rightX, rightY, {
        width: rightColW,
        align: 'right',
      });
      rightY += issH;

      layout.y = Math.max(brandY, rightY, headerStartY + logoH) + 8;
      doc.rect(layout.marginLeft, layout.y, layout.contentWidth, 2).fill(DOCUMENT_COLORS.accentGold);
      layout.y += 12;

      // Agreement Identity Card
      drawMetaCard(layout, [
        ['Agreement ID', identity.agreementId],
        ['Quotation Reference', identity.quotationReference],
        ['Commercial Version', `v${identity.commercialVersion}`],
        ['Issued At', issuedFormatted],
      ]);

      // Customer & Event Details Card
      const eventDate = formatDocumentDate(p.event.date);
      const eventItems: Array<[string, string]> = [
        ['Customer', p.customer.name],
        ['Event Type', p.event.type],
      ];
      if (eventDate) eventItems.push(['Event Date', eventDate]);
      const venueClean = cleanOptionalText(p.event.venue);
      if (venueClean) eventItems.push(['Venue', venueClean]);
      eventItems.push(['Guest Count', String(p.event.guestCount)]);
      drawMetaCard(layout, eventItems);

      // Event Scope
      const packagesById = new Map<string, PackageRecord>(p.commercialPackages.map(pkg => [pkg.id, pkg]));
      const multiPackage = p.commercialPackages.length > 1;
      const renderedPackageScopeIds = new Set<string>();
      const resolvedImages = loadVerifiedProjectionImages(p, options?.imageAssetsBySha256);

      for (const sec of p.sections) {
        renderSectionPdf(layout, sec, 1, packagesById, multiPackage, renderedPackageScopeIds, setActiveContext, resolvedImages);
      }

      if (p.unsectionedEntries.length > 0) {
        if (p.sections.length > 0) {
          layout.drawHeadingWithKeep('Additional Items & Services', {
            font: 'NotoBold',
            size: DOCUMENT_TYPOGRAPHY.rootHeadingPt,
            color: DOCUMENT_COLORS.primaryNavy,
            underlineColor: DOCUMENT_COLORS.accentGold,
            spaceBefore: 12,
            spaceAfter: 4,
            keepWithNextHeight: measureEntryFirstHeight(layout, p.unsectionedEntries[0], packagesById, multiPackage),
          });
        }
        renderEntriesPdf(
          layout,
          p.unsectionedEntries,
          packagesById,
          multiPackage,
          renderedPackageScopeIds,
          p.sections.length > 0 ? 'Additional Items & Services' : null,
          setActiveContext,
          resolvedImages,
        );
      }

      const fallbackPackages = p.commercialPackages.filter(
        pkg => (pkg.serviceDetails != null || (pkg.referenceImages?.length ?? 0) > 0) && !renderedPackageScopeIds.has(pkg.id),
      );
      if (fallbackPackages.length > 0) {
        const firstPkg = fallbackPackages[0];
        const firstBadge = multiPackage ? ` [${firstPkg.displayReference}]` : '';
        const firstSubH = layout.measureHeading(`${firstPkg.name}${firstBadge}`, {
          font: 'NotoSemiBold',
          size: DOCUMENT_TYPOGRAPHY.serviceNamePt,
          spaceBefore: 6,
          spaceAfter: 3,
        });
        layout.drawHeadingWithKeep('Package Scope Details', {
          font: 'NotoBold',
          size: DOCUMENT_TYPOGRAPHY.rootHeadingPt,
          color: DOCUMENT_COLORS.primaryNavy,
          underlineColor: DOCUMENT_COLORS.accentGold,
          spaceBefore: 12,
          spaceAfter: 4,
          keepWithNextHeight: firstSubH + (measureServiceDetailsFirstHeight(layout, firstPkg.serviceDetails) || measureReferenceImagesFirstHeight(layout, firstPkg.referenceImages, 6)),
        });
        for (const pkg of fallbackPackages) {
          renderedPackageScopeIds.add(pkg.id);
          const badge = multiPackage ? ` [${pkg.displayReference}]` : '';
          layout.drawHeadingWithKeep(`${pkg.name}${badge}`, {
            font: 'NotoSemiBold',
            size: DOCUMENT_TYPOGRAPHY.serviceNamePt,
            color: DOCUMENT_COLORS.primaryNavy,
            spaceBefore: 6,
            spaceAfter: 3,
            keepWithNextHeight: measureServiceDetailsFirstHeight(layout, pkg.serviceDetails) || measureReferenceImagesFirstHeight(layout, pkg.referenceImages, 6),
          });
          renderServiceDetailsPdf(layout, pkg.serviceDetails, pkg.name, setActiveContext);
          renderReferenceImagesPdf(layout, pkg.referenceImages, resolvedImages, 6);
        }
      }

      if (multiPackage) {
        const firstPkg = p.commercialPackages[0];
        const firstUnit = cleanOptionalText(firstPkg.unit);
        const firstLine = `[${firstPkg.displayReference}]  ${firstPkg.name} (${firstUnit ? `${firstPkg.quantity} ${firstUnit}` : firstPkg.quantity} · ${firstPkg.pricingMode === 'FIXED' ? 'Fixed' : 'Per person'})`;
        layout.drawHeadingWithKeep('Package Reference Guide', {
          font: 'NotoSemiBold',
          size: 10,
          color: DOCUMENT_COLORS.primaryNavy,
          spaceBefore: 8,
          spaceAfter: 3,
          keepWithNextHeight: layout.measureText(firstLine, 'NotoRegular', 9, layout.contentWidth - 6, 2) + 2,
        });
        for (const pkg of p.commercialPackages) {
          const unitText = cleanOptionalText(pkg.unit);
          const qtyUnit = unitText ? `${pkg.quantity} ${unitText}` : pkg.quantity;
          const mode = pkg.pricingMode === 'FIXED' ? 'Fixed' : 'Per person';
          layout.drawWrappedText(`[${pkg.displayReference}]  ${pkg.name} (${qtyUnit} · ${mode})`, {
            font: 'NotoRegular',
            size: 9,
            color: DOCUMENT_COLORS.inkMuted,
            x: layout.marginLeft + 6,
            width: layout.contentWidth - 6,
          });
          layout.y += 2;
        }
      }

      // Authoritative Commercial Summary + Totals coordination
      const summary = p.commercialSummary;
      const hasDiscount = Number(summary.discount) > 0;
      const hasExtra = Number(summary.extraCharges) > 0;
      const hasGst = Number(summary.gst) > 0 || Number(summary.gstPercent) > 0;
      const totalsLines: Array<[string, string]> = [['Subtotal', formatInrString(summary.subtotal)]];
      if (hasDiscount) totalsLines.push(['Discount', `− ${formatInrString(summary.discount)}`]);
      if (hasExtra) totalsLines.push(['Additional Charges', `+ ${formatInrString(summary.extraCharges)}`]);
      if (hasDiscount || hasExtra) totalsLines.push(['Taxable Amount', formatInrString(summary.taxable)]);
      if (hasGst) totalsLines.push([`GST (${summary.gstPercent}%)`, formatInrString(summary.gst)]);

      const grandTotalFormatted = formatInrString(summary.total);
      assertSupportedPdfGlyphs(doc, grandTotalFormatted, 'NotoBold');
      const totalsBoxW = 265;
      const grandValH = layout.measureText(grandTotalFormatted, 'NotoBold', DOCUMENT_TYPOGRAPHY.grandTotalPt, 145, 1.5);
      const grandH = Math.max(32, grandValH + 14);
      const totalsH = totalsLines.length * 18 + 6 + grandH;

      const commercialCols: PdfTableColumn[] = [
        { header: 'Particulars', width: 233.28, align: 'left' },
        { header: 'Qty', width: 55, align: 'right' },
        { header: 'Unit', width: 55, align: 'left' },
        { header: 'Rate', width: 85, align: 'right' },
        { header: 'Amount', width: 95, align: 'right' },
      ];
      const commercialRows = summary.rows.map(row => {
        const pkg = row.packageId ? packagesById.get(row.packageId) : undefined;
        const badge = multiPackage && pkg ? ` [${pkg.displayReference}]` : '';
        const fixedNote = pkg?.pricingMode === 'FIXED' ? ' (Fixed)' : '';
        return [
          `${row.name}${badge}${fixedNote}`,
          row.quantity,
          cleanOptionalText(row.unit) ?? '',
          formatInrString(row.rate),
          formatInrString(row.amount),
        ];
      });

      const tableMinH = layout.measureTableMinHeight(commercialCols, commercialRows);
      layout.drawHeadingWithKeep('Commercial Summary', {
        font: 'NotoBold',
        size: DOCUMENT_TYPOGRAPHY.rootHeadingPt,
        color: DOCUMENT_COLORS.primaryNavy,
        underlineColor: DOCUMENT_COLORS.accentGold,
        spaceBefore: 14,
        spaceAfter: 6,
        keepWithNextHeight: commercialRows.length === 1 ? Math.min(tableMinH + 6 + totalsH, layout.fullContinuationHeight - 30) : tableMinH,
      });

      layout.drawMeasuredTable(commercialCols, commercialRows, {
        headerBg: DOCUMENT_COLORS.primaryNavy,
        headerColor: DOCUMENT_COLORS.paper,
        zebraBg: DOCUMENT_COLORS.surfaceWarm,
        keepFinalRowWithHeight: totalsH,
      });

      const totalsX = layout.marginLeft + layout.contentWidth - totalsBoxW;
      layout.ensureSpace(totalsH);

      for (const [label, val] of totalsLines) {
        assertSupportedPdfGlyphs(doc, val, 'NotoMedium');
        doc.font('NotoRegular').fontSize(9.5).fillColor(DOCUMENT_COLORS.inkDark).text(label, totalsX, layout.y, {
          width: 130,
          align: 'left',
        });
        doc.font('NotoMedium').fontSize(9.5).fillColor(DOCUMENT_COLORS.inkDark).text(val, totalsX + 130, layout.y, {
          width: totalsBoxW - 130,
          align: 'right',
        });
        layout.y += 15;
        doc.rect(totalsX, layout.y, totalsBoxW, 0.5).fill(DOCUMENT_COLORS.borderWarm);
        layout.y += 3;
      }

      layout.y += 4;
      doc.rect(totalsX, layout.y, totalsBoxW, grandH).fill(DOCUMENT_COLORS.primaryNavy);
      doc.rect(totalsX, layout.y, 4, grandH).fill(DOCUMENT_COLORS.accentGold);
      doc.font('NotoBold').fontSize(10).fillColor(DOCUMENT_COLORS.paper).text('AGREEMENT TOTAL', totalsX + 12, layout.y + (grandH - 13) / 2, {
        width: 110,
        align: 'left',
      });
      doc
        .font('NotoBold')
        .fontSize(DOCUMENT_TYPOGRAPHY.grandTotalPt)
        .fillColor(DOCUMENT_COLORS.goldHighlight)
        .text(grandTotalFormatted, totalsX + 122, layout.y + (grandH - grandValH) / 2, {
          width: totalsBoxW - 130,
          align: 'right',
        });
      layout.y += grandH + 12;

      // Customer Notes & Applicable Agreement Terms (keep short combined block together rather than splitting Customer Notes from short terms)
      const notesClean = cleanOptionalText(p.terms.notes);
      const hasApplicableTerms = applicableTerms.source !== 'EXPLICIT_NONE' && applicableTerms.content.trim().length > 0;
      if (notesClean || hasApplicableTerms) {
        const rootNotesH = layout.measureHeading('Notes & Applicable Agreement Terms', {
          font: 'NotoBold',
          size: DOCUMENT_TYPOGRAPHY.rootHeadingPt,
          spaceBefore: 10,
          spaceAfter: 5,
        });
        const custNotesBlockH = notesClean
          ? layout.measureHeading('Customer Notes', { font: 'NotoSemiBold', size: 9.5, spaceBefore: 2, spaceAfter: 2 }) +
            layout.measureText(notesClean, 'NotoRegular', 9.5, layout.contentWidth, 2.5) +
            6
          : 0;
        const appTermsBlockH = hasApplicableTerms
          ? layout.measureHeading('Applicable Terms & Conditions', { font: 'NotoSemiBold', size: 9.5, spaceBefore: 2, spaceAfter: 2 }) +
            layout.measureText(applicableTerms.content, 'NotoRegular', 9.5, layout.contentWidth, 2.5) +
            6
          : 0;
        const totalNotesTermsH = rootNotesH + custNotesBlockH + appTermsBlockH;
        if (notesClean && hasApplicableTerms && totalNotesTermsH <= layout.fullContinuationHeight && totalNotesTermsH > layout.remainingHeight) {
          layout.nextPage();
        }

        const firstSubTitle = notesClean ? 'Customer Notes' : 'Applicable Terms & Conditions';
        const firstBody = notesClean ?? applicableTerms.content;
        const subH = layout.measureHeading(firstSubTitle, { font: 'NotoSemiBold', size: 9.5, spaceBefore: 2, spaceAfter: 2 });
        const firstBodyMinH = Math.min(layout.measureText(firstBody, 'NotoRegular', 9.5, layout.contentWidth, 2.5), 28);

        layout.drawHeadingWithKeep('Notes & Applicable Agreement Terms', {
          font: 'NotoBold',
          size: DOCUMENT_TYPOGRAPHY.rootHeadingPt,
          color: DOCUMENT_COLORS.primaryNavy,
          underlineColor: DOCUMENT_COLORS.accentGold,
          spaceBefore: 10,
          spaceAfter: 5,
          keepWithNextHeight: subH + firstBodyMinH,
        });
        if (notesClean) {
          layout.drawHeadingWithKeep('Customer Notes', {
            font: 'NotoSemiBold',
            size: 9.5,
            color: DOCUMENT_COLORS.primaryNavy,
            spaceBefore: 2,
            spaceAfter: 2,
            keepWithNextHeight: Math.min(layout.measureText(notesClean, 'NotoRegular', 9.5, layout.contentWidth, 2.5), 28),
          });
          layout.drawWrappedText(notesClean, { font: 'NotoRegular', size: 9.5 });
          layout.y += 6;
        }
        if (hasApplicableTerms) {
          setActiveContext('Applicable Terms & Conditions — continued');
          try {
            layout.drawHeadingWithKeep('Applicable Terms & Conditions', {
              font: 'NotoSemiBold',
              size: 9.5,
              color: DOCUMENT_COLORS.primaryNavy,
              spaceBefore: 2,
              spaceAfter: 2,
              keepWithNextHeight: Math.min(layout.measureText(applicableTerms.content, 'NotoRegular', 9.5, layout.contentWidth, 2.5), 28),
            });
            layout.drawWrappedText(applicableTerms.content, { font: 'NotoRegular', size: 9.5 });
            layout.y += 6;
          } finally {
            setActiveContext(null);
          }
        }
      }

      // Two-pass footers with exact Page X of Y
      layout.finalizeFooters(footerLeft);

      doc.end();
    } catch (err) {
      reject(err);
    }
  });
}
