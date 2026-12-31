import type PDFKitTypes from 'pdfkit';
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
  type DocumentBranding,
  formatDocumentDate,
  formatInrString,
  type QuotationApplicableTermsOption,
  resolveQuotationTermsDisplay,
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

export type StructuredPdfRenderOptions = {
  sampleNotice?: string;
  diagnosticsOut?: PdfLayoutDiagnostics;
  imageAssetsBySha256?: ReadonlyMap<string, ResolvedReferenceAssetData>;
  applicableTerms?: QuotationApplicableTermsOption | null;
};

type PackageRecord = CustomerQuotationPresentationV1['commercialPackages'][number];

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
  const rightH = doc.heightOfString(`Quotation ${reference}  ·  Continued`, { width: rightW, lineGap: 1.5 });
  return 20 + Math.max(leftH, rightH) + 6;
}

function drawContinuationHeader(
  doc: any,
  companyDisplay: string,
  reference: string,
  headerBottomY: number,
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
    .text(`Quotation ${reference}  ·  Continued`, m + w - rightW, 20, {
      width: rightW,
      align: 'right',
      lineGap: 1.5,
    });
  doc.rect(m, headerBottomY - 4, w, 0.75).fill(DOCUMENT_COLORS.borderSubtle);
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
  const indentW = layout.contentWidth - 8;
  const desc = cleanOptionalText(details.description);
  if (desc) {
    return Math.min(layout.measureText(desc, 'NotoRegular', DOCUMENT_TYPOGRAPHY.bodyPt, indentW, 2.5), 32);
  }
  if (details.specifications.length > 0) {
    const cols: PdfTableColumn[] = [
      { header: 'Specification', width: layout.contentWidth * 0.34, align: 'left' },
      { header: 'Details', width: layout.contentWidth * 0.66, align: 'left' },
    ];
    return (
      layout.measureHeading('SPECIFICATIONS', { font: 'NotoSemiBold', size: 9, spaceBefore: 4, spaceAfter: 3 }) +
      layout.measureTableMinHeight(cols, details.specifications.map(s => [s.label, s.value]))
    );
  }
  if (details.components.length > 0) {
    const { cols, rows } = buildComponentColumns(layout, details.components);
    return (
      layout.measureHeading('INCLUDED COMPONENTS', { font: 'NotoSemiBold', size: 9, spaceBefore: 4, spaceAfter: 3 }) +
      layout.measureTableMinHeight(cols, rows)
    );
  }
  if (details.inclusions.length > 0) {
    return (
      layout.measureHeading('INCLUSIONS', { font: 'NotoSemiBold', size: 9, spaceBefore: 4, spaceAfter: 2 }) +
      layout.measureText(`•  ${details.inclusions[0]}`, 'NotoRegular', 9.5, indentW, 1.5)
    );
  }
  if (details.exclusions.length > 0) {
    return (
      layout.measureHeading('EXCLUSIONS', { font: 'NotoSemiBold', size: 9, spaceBefore: 4, spaceAfter: 2 }) +
      layout.measureText(`•  ${details.exclusions[0]}`, 'NotoRegular', 9.5, indentW, 1.5)
    );
  }
  const custNotes = cleanOptionalText(details.customerNotes);
  if (custNotes) {
    return (
      layout.measureHeading('NOTES', { font: 'NotoSemiBold', size: 9, spaceBefore: 4, spaceAfter: 2 }) +
      Math.min(layout.measureText(custNotes, 'NotoRegular', 9.5, indentW, 2.5), 28)
    );
  }
  return 0;
}

function renderServiceDetailsPdf(layout: PdfLayoutEngine, details: CustomerServiceDetails | null | undefined): void {
  if (!details) return;
  const indentX = layout.marginLeft + 8;
  const indentW = layout.contentWidth - 8;

  const desc = cleanOptionalText(details.description);
  if (desc) {
    layout.drawWrappedText(desc, { font: 'NotoRegular', size: DOCUMENT_TYPOGRAPHY.bodyPt, x: indentX, width: indentW });
    layout.y += 4;
  }

  if (details.specifications.length > 0) {
    const cols: PdfTableColumn[] = [
      { header: 'Specification', width: layout.contentWidth * 0.34, align: 'left' },
      { header: 'Details', width: layout.contentWidth * 0.66, align: 'left' },
    ];
    const rows = details.specifications.map(s => [s.label, s.value]);
    layout.drawHeadingWithKeep('SPECIFICATIONS', {
      font: 'NotoSemiBold',
      size: 9,
      color: DOCUMENT_COLORS.primaryNavy,
      spaceBefore: 4,
      spaceAfter: 3,
      keepWithNextHeight: layout.measureTableMinHeight(cols, rows),
    });
    layout.drawMeasuredTable(cols, rows, {
      headerBg: DOCUMENT_COLORS.surfaceWarm,
      headerColor: DOCUMENT_COLORS.primaryNavy,
      zebraBg: DOCUMENT_COLORS.surfaceWarm,
    });
  }

  if (details.components.length > 0) {
    const { cols, rows } = buildComponentColumns(layout, details.components);
    layout.drawHeadingWithKeep('INCLUDED COMPONENTS', {
      font: 'NotoSemiBold',
      size: 9,
      color: DOCUMENT_COLORS.primaryNavy,
      spaceBefore: 4,
      spaceAfter: 3,
      keepWithNextHeight: layout.measureTableMinHeight(cols, rows),
    });
    layout.drawMeasuredTable(cols, rows, {
      headerBg: DOCUMENT_COLORS.surfaceWarm,
      headerColor: DOCUMENT_COLORS.primaryNavy,
      zebraBg: DOCUMENT_COLORS.surfaceWarm,
    });
  }

  if (details.inclusions.length > 0) {
    const firstH = Math.min(layout.measureText(`•  ${details.inclusions[0]}`, 'NotoRegular', 9.5, indentW, 1.5), 28);
    layout.drawHeadingWithKeep('INCLUSIONS', {
      font: 'NotoSemiBold',
      size: 9,
      color: DOCUMENT_COLORS.primaryNavy,
      spaceBefore: 4,
      spaceAfter: 2,
      keepWithNextHeight: firstH,
    });
    for (const inc of details.inclusions) {
      layout.drawWrappedText(`•  ${inc}`, { font: 'NotoRegular', size: 9.5, x: indentX, width: indentW, lineGap: 1.5 });
      layout.y += 2;
    }
  }

  if (details.exclusions.length > 0) {
    const firstH = Math.min(layout.measureText(`•  ${details.exclusions[0]}`, 'NotoRegular', 9.5, indentW, 1.5), 28);
    layout.drawHeadingWithKeep('EXCLUSIONS', {
      font: 'NotoSemiBold',
      size: 9,
      color: DOCUMENT_COLORS.primaryNavy,
      spaceBefore: 4,
      spaceAfter: 2,
      keepWithNextHeight: firstH,
    });
    for (const exc of details.exclusions) {
      layout.drawWrappedText(`•  ${exc}`, { font: 'NotoRegular', size: 9.5, x: indentX, width: indentW, lineGap: 1.5 });
      layout.y += 2;
    }
  }

  const custNotes = cleanOptionalText(details.customerNotes);
  if (custNotes) {
    const firstH = Math.min(layout.measureText(custNotes, 'NotoRegular', 9.5, indentW, 2.5), 28);
    layout.drawHeadingWithKeep('NOTES', {
      font: 'NotoSemiBold',
      size: 9,
      color: DOCUMENT_COLORS.inkMuted,
      spaceBefore: 4,
      spaceAfter: 2,
      keepWithNextHeight: firstH,
    });
    layout.drawWrappedText(custNotes, {
      font: 'NotoRegular',
      size: 9.5,
      color: DOCUMENT_COLORS.inkDark,
      x: indentX,
      width: indentW,
    });
    layout.y += 4;
  }
}

function measureEntryFirstHeight(
  layout: PdfLayoutEngine,
  entry: CustomerPresentationEntry,
  packagesById: Map<string, PackageRecord>,
  multiPackage: boolean,
): number {
  if (entry.kind === 'INCLUDED_DISH') {
    const pkg = entry.packageId ? packagesById.get(entry.packageId) : undefined;
    const badge = multiPackage && pkg ? ` [${pkg.displayReference}]` : '';
    return layout.measureText(`•  ${entry.name}${badge}`, 'NotoRegular', DOCUMENT_TYPOGRAPHY.menuEntryPt, layout.contentWidth - 6, 1.5) + 4;
  }
  if (entry.kind === 'PACKAGE') {
    const pkg = entry.packageId ? packagesById.get(entry.packageId) : undefined;
    const badge = multiPackage && pkg ? ` [${pkg.displayReference}]` : '';
    const modeLabel = pkg?.pricingMode === 'FIXED' ? 'Fixed Package' : pkg ? 'Per-Person Package' : '';
    const title = modeLabel ? `${entry.name}${badge}  (${modeLabel})` : `${entry.name}${badge}`;
    return layout.measureHeading(title, { font: 'NotoSemiBold', size: DOCUMENT_TYPOGRAPHY.serviceNamePt, spaceBefore: 6, spaceAfter: 3 });
  }
  return (
    layout.measureHeading(entry.name, { font: 'NotoSemiBold', size: DOCUMENT_TYPOGRAPHY.serviceNamePt, spaceBefore: 6, spaceAfter: 3 }) +
    measureServiceDetailsFirstHeight(layout, entry.serviceDetails)
  );
}

function measureSectionFirstHeight(
  layout: PdfLayoutEngine,
  section: CustomerPresentationSection,
  level: 1 | 2,
  packagesById: Map<string, PackageRecord>,
  multiPackage: boolean,
): number {
  const title = level === 1 ? section.title.toUpperCase() : section.title;
  const headingH = layout.measureHeading(title, {
    font: level === 1 ? 'NotoBold' : 'NotoSemiBold',
    size: level === 1 ? DOCUMENT_TYPOGRAPHY.rootHeadingPt : DOCUMENT_TYPOGRAPHY.childHeadingPt,
    underlineColor: level === 1 ? DOCUMENT_COLORS.accentGold : undefined,
    spaceBefore: level === 1 ? 12 : 8,
    spaceAfter: 4,
  });
  const desc = cleanOptionalText(section.description);
  if (desc) {
    return headingH + Math.min(layout.measureText(desc, 'NotoRegular', DOCUMENT_TYPOGRAPHY.bodyPt, layout.contentWidth, 2.5), 32);
  }
  if (section.entries.length > 0) {
    return headingH + measureEntryFirstHeight(layout, section.entries[0], packagesById, multiPackage);
  }
  if (section.children.length > 0) {
    return headingH + measureSectionFirstHeight(layout, section.children[0], 2, packagesById, multiPackage);
  }
  return headingH;
}

function renderDishGridPdf(
  layout: PdfLayoutEngine,
  dishes: CustomerPresentationEntry[],
  packagesById: Map<string, PackageRecord>,
  multiPackage: boolean,
): void {
  const gap = 16;
  const colW = (layout.contentWidth - gap) / 2;
  const labels = dishes.map(dish => {
    const pkg = dish.packageId ? packagesById.get(dish.packageId) : undefined;
    const badge = multiPackage && pkg ? ` [${pkg.displayReference}]` : '';
    const text = `•  ${dish.name}${badge}`;
    assertSupportedPdfGlyphs(layout.doc, text, 'NotoRegular');
    return text;
  });

  let i = 0;
  while (i < labels.length) {
    const leftText = labels[i];
    const leftH = layout.measureText(leftText, 'NotoRegular', DOCUMENT_TYPOGRAPHY.menuEntryPt, colW - 6, 1.5);
    const singleLineThreshold = layout.measureText('Ag\nAg', 'NotoRegular', DOCUMENT_TYPOGRAPHY.menuEntryPt, colW - 6, 1.5) + 4;

    if (leftH > singleLineThreshold || i + 1 >= labels.length) {
      layout.drawWrappedText(leftText, {
        font: 'NotoRegular',
        size: DOCUMENT_TYPOGRAPHY.menuEntryPt,
        x: layout.marginLeft + 6,
        width: layout.contentWidth - 6,
        lineGap: 1.5,
      });
      layout.y += 2.5;
      i += 1;
      continue;
    }

    const rightText = labels[i + 1];
    const rightH = layout.measureText(rightText, 'NotoRegular', DOCUMENT_TYPOGRAPHY.menuEntryPt, colW, 1.5);
    if (rightH > singleLineThreshold) {
      layout.drawWrappedText(leftText, {
        font: 'NotoRegular',
        size: DOCUMENT_TYPOGRAPHY.menuEntryPt,
        x: layout.marginLeft + 6,
        width: layout.contentWidth - 6,
        lineGap: 1.5,
      });
      layout.y += 2.5;
      i += 1;
      continue;
    }

    const rowH = Math.max(leftH, rightH) + 3;
    layout.ensureSpace(rowH);
    layout.doc
      .font('NotoRegular')
      .fontSize(DOCUMENT_TYPOGRAPHY.menuEntryPt)
      .fillColor(DOCUMENT_COLORS.inkDark)
      .text(leftText, layout.marginLeft + 6, layout.y, { width: colW - 6, lineGap: 1.5 });
    layout.doc
      .font('NotoRegular')
      .fontSize(DOCUMENT_TYPOGRAPHY.menuEntryPt)
      .fillColor(DOCUMENT_COLORS.inkDark)
      .text(rightText, layout.marginLeft + colW + gap, layout.y, { width: colW, lineGap: 1.5 });
    layout.y += rowH;
    i += 2;
  }
  layout.y += 4;
}

function renderEntriesPdf(
  layout: PdfLayoutEngine,
  entries: CustomerPresentationEntry[],
  packagesById: Map<string, PackageRecord>,
  multiPackage: boolean,
  renderedPackageScopeIds: Set<string>,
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
          size: 9,
          color: DOCUMENT_COLORS.primaryNavy,
          underlineColor: DOCUMENT_COLORS.borderWarm,
          spaceBefore: 8,
          spaceAfter: 4,
          keepWithNextHeight: 20,
        });
      }
      renderDishGridPdf(layout, batch, packagesById, multiPackage);
      continue;
    }
    const entryPkg = entry.packageId ? packagesById.get(entry.packageId) : undefined;
    if (entry.kind === 'SERVICE' || Boolean(entry.serviceDetails) || (entry.kind === 'PACKAGE' && Boolean(entryPkg?.serviceDetails))) {
      hasPrecedingServiceScope = true;
    }

    if (entry.kind === 'PACKAGE') {
      const pkg = entry.packageId ? packagesById.get(entry.packageId) : undefined;
      const badge = multiPackage && pkg ? ` [${pkg.displayReference}]` : '';
      const modeLabel = pkg?.pricingMode === 'FIXED' ? 'Fixed Package' : pkg ? 'Per-Person Package' : '';
      const title = modeLabel ? `${entry.name}${badge}  (${modeLabel})` : `${entry.name}${badge}`;
      const willRenderScope = pkg && !renderedPackageScopeIds.has(pkg.id);
      const keepH = willRenderScope
        ? (measureServiceDetailsFirstHeight(layout, pkg.serviceDetails) ||
          measureReferenceImagesFirstHeight(layout, pkg.referenceImages, 8))
        : 16;
      layout.drawHeadingWithKeep(title, {
        font: 'NotoSemiBold',
        size: DOCUMENT_TYPOGRAPHY.serviceNamePt,
        color: DOCUMENT_COLORS.primaryNavy,
        spaceBefore: 6,
        spaceAfter: 3,
        keepWithNextHeight: keepH,
      });
      if (willRenderScope) {
        renderedPackageScopeIds.add(pkg.id);
        renderServiceDetailsPdf(layout, pkg.serviceDetails);
        renderReferenceImagesPdf(layout, pkg.referenceImages, resolvedImages, 8);
      }
      i++;
      continue;
    }

    // ITEM or SERVICE
    const detailsH = measureServiceDetailsFirstHeight(layout, entry.serviceDetails);
    const keepH = detailsH || measureReferenceImagesFirstHeight(layout, entry.referenceImages, 8);
    layout.drawHeadingWithKeep(entry.name, {
      font: 'NotoSemiBold',
      size: DOCUMENT_TYPOGRAPHY.serviceNamePt,
      color: DOCUMENT_COLORS.primaryNavy,
      spaceBefore: 6,
      spaceAfter: 3,
      keepWithNextHeight: keepH,
    });
    renderServiceDetailsPdf(layout, entry.serviceDetails);
    renderReferenceImagesPdf(layout, entry.referenceImages, resolvedImages, 8);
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
  resolvedImages: ReadonlyMap<string, ResolvedReferenceAssetData>,
): void {
  const title = level === 1 ? section.title.toUpperCase() : section.title;
  const desc = cleanOptionalText(section.description);
  let keepH = 16;
  if (desc) {
    keepH = Math.min(layout.measureText(desc, 'NotoRegular', DOCUMENT_TYPOGRAPHY.bodyPt, layout.contentWidth, 2.5), 32);
  } else if ((section.referenceImages?.length ?? 0) > 0) {
    keepH = measureReferenceImagesFirstHeight(layout, section.referenceImages, 0);
  } else if (section.entries.length > 0) {
    keepH = measureEntryFirstHeight(layout, section.entries[0], packagesById, multiPackage);
  } else if (section.children.length > 0) {
    keepH = measureSectionFirstHeight(layout, section.children[0], 2, packagesById, multiPackage);
  }

  layout.drawHeadingWithKeep(title, {
    font: level === 1 ? 'NotoBold' : 'NotoSemiBold',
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
      size: DOCUMENT_TYPOGRAPHY.bodyPt,
      color: DOCUMENT_COLORS.inkMuted,
    });
    layout.y += 4;
  }

  renderReferenceImagesPdf(layout, section.referenceImages, resolvedImages, 0);
  renderEntriesPdf(layout, section.entries, packagesById, multiPackage, renderedPackageScopeIds, resolvedImages);
  for (const child of section.children) {
    renderSectionPdf(layout, child, 2, packagesById, multiPackage, renderedPackageScopeIds, resolvedImages);
  }
}

/** Pure structured PDF quotation renderer using PDFKit and bundled Noto Sans Unicode fonts. */
export async function renderStructuredQuotationPdf(
  projection: CustomerQuotationPresentationV1,
  branding: DocumentBranding,
  options?: StructuredPdfRenderOptions,
): Promise<Buffer> {
  assertStructuredProjection(projection);
  const logoDataUri = assertValidLogoDataUri(branding.logoDataUri);
  const logoBuffer = decodeLogoBuffer(logoDataUri);
  const resolvedImages = loadVerifiedProjectionImages(projection, options?.imageAssetsBySha256);
  const fonts = resolveApprovedNotoSansFonts();

  const companyDisplay = cleanOptionalText(branding.legalName) ?? cleanOptionalText(branding.name) ?? 'Thankam Events';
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

  const footerLeft = [companyDisplay, cleanOptionalText(branding.website), cleanOptionalText(branding.contact)]
    .filter((v): v is string => v !== null)
    .join(' · ');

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
        Title: `Quotation ${projection.quotation.reference}`,
        Author: companyDisplay,
        Subject: `Quotation for ${projection.customer.name}`,
        CreationDate: new Date(0),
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

    const contHeaderBottomY = measureContinuationHeaderHeight(doc, companyDisplay, projection.quotation.reference);
    doc.font('NotoRegular').fontSize(DOCUMENT_TYPOGRAPHY.footerPt);
    const footerH = footerLeft
      ? doc.heightOfString(footerLeft, { width: A4_GEOMETRY.contentWidthPt - 105, lineGap: 1.5 })
      : 12;

    const layout = new PdfLayoutEngine(
      doc,
      contHeaderBottomY,
      footerH,
      d => drawContinuationHeader(d, companyDisplay, projection.quotation.reference, contHeaderBottomY),
    );

    doc.on('end', () => {
      if (options?.diagnosticsOut) {
        Object.assign(options.diagnosticsOut, layout.diagnostics);
      }
      resolve(Buffer.concat(chunks));
    });

    try {
      assertSupportedPdfGlyphs(doc, companyDisplay, 'NotoBold');
      assertSupportedPdfGlyphs(doc, projection.quotation.reference, 'NotoBold');
      assertSupportedPdfGlyphs(doc, projection.customer.name, 'NotoSemiBold');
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
      const rightColW = 165;
      const leftGap = 12;
      let textX = layout.marginLeft;
      let logoH = 0;

      if (logoBuffer) {
        try {
          doc.image(logoBuffer, layout.marginLeft, headerStartY, { fit: [100, 44] });
          textX = layout.marginLeft + 108;
          logoH = 44;
        } catch {
          textX = layout.marginLeft;
        }
      }

      const brandTextW = layout.contentWidth - rightColW - leftGap - (textX - layout.marginLeft);
      let brandY = headerStartY;
      const nameH = layout.measureText(companyDisplay, 'NotoBold', 14, brandTextW, 1.5);
      doc.font('NotoBold').fontSize(14).fillColor(DOCUMENT_COLORS.primaryNavy).text(companyDisplay, textX, brandY, {
        width: brandTextW,
        lineGap: 1.5,
      });
      brandY += nameH + 2;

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
        const contactH = layout.measureText(contactLine, 'NotoRegular', 8.5, brandTextW, 1.5);
        doc.font('NotoRegular').fontSize(8.5).fillColor(DOCUMENT_COLORS.inkMuted).text(contactLine, textX, brandY, {
          width: brandTextW,
          lineGap: 1.5,
        });
        brandY += contactH;
      }

      const rightX = layout.marginLeft + layout.contentWidth - rightColW;
      let rightY = headerStartY;
      doc.font('NotoBold').fontSize(DOCUMENT_TYPOGRAPHY.docTitlePt).fillColor(DOCUMENT_COLORS.primaryNavy).text('QUOTATION', rightX, rightY, {
        width: rightColW,
        align: 'right',
      });
      rightY += 24;
      const refH = layout.measureText(projection.quotation.reference, 'NotoBold', 10, rightColW, 1.5);
      doc.font('NotoBold').fontSize(10).fillColor(DOCUMENT_COLORS.accentGold).text(projection.quotation.reference, rightX, rightY, {
        width: rightColW,
        align: 'right',
      });
      rightY += refH + 2;
      const quoteDate = formatDocumentDate(projection.quotation.date);
      if (quoteDate) {
        doc.font('NotoRegular').fontSize(9).fillColor(DOCUMENT_COLORS.inkMuted).text(`Date: ${quoteDate}`, rightX, rightY, {
          width: rightColW,
          align: 'right',
        });
        rightY += 13;
      }

      layout.y = Math.max(headerStartY + logoH, brandY, rightY) + 10;
      doc.rect(layout.marginLeft, layout.y, layout.contentWidth, 2).fill(DOCUMENT_COLORS.primaryNavy);
      layout.y += 12;

      // Customer & Event Information Card
      const eventDate = formatDocumentDate(projection.event.date);
      const metaItems: Array<[string, string]> = [['Prepared For', projection.customer.name]];
      if (cleanOptionalText(projection.event.type)) metaItems.push(['Event', projection.event.type]);
      if (eventDate) metaItems.push(['Event Date', eventDate]);
      if (cleanOptionalText(projection.event.venue)) metaItems.push(['Venue', projection.event.venue]);
      if (typeof projection.event.guestCount === 'number' && Number.isFinite(projection.event.guestCount)) {
        metaItems.push(['Guests', String(projection.event.guestCount)]);
      }

      const cardPad = 10;
      const colGap = 16;
      const metaColW = (layout.contentWidth - cardPad * 2 - colGap) / 2;
      const singleCol = metaItems.some(([, val]) => layout.measureText(val, 'NotoSemiBold', 9.5, metaColW, 1.5) > 28);

      for (const [, val] of metaItems) assertSupportedPdfGlyphs(doc, val, 'NotoSemiBold');

      if (!singleCol) {
        let cardH = cardPad * 2;
        const rowPairs: Array<Array<[string, string]>> = [];
        for (let idx = 0; idx < metaItems.length; idx += 2) {
          const pair = metaItems.slice(idx, idx + 2);
          rowPairs.push(pair);
          const pairH = Math.max(
            ...pair.map(
              ([lbl, val]) =>
                layout.measureText(lbl, 'NotoMedium', 8.5, metaColW, 1) +
                layout.measureText(val, 'NotoSemiBold', 9.5, metaColW, 1.5) +
                6,
            ),
          );
          cardH += pairH;
        }
        layout.ensureSpace(cardH + 10);
        const cardY = layout.y;
        doc.rect(layout.marginLeft, cardY, layout.contentWidth, cardH).fill(DOCUMENT_COLORS.surfaceWarm);
        doc.rect(layout.marginLeft, cardY, layout.contentWidth, cardH).stroke(DOCUMENT_COLORS.borderWarm);
        doc.rect(layout.marginLeft, cardY, 3, cardH).fill(DOCUMENT_COLORS.accentGold);

        let cy = cardY + cardPad;
        for (const pair of rowPairs) {
          let maxH = 0;
          pair.forEach(([lbl, val], cIdx) => {
            const cx = layout.marginLeft + cardPad + cIdx * (metaColW + colGap);
            const lh = layout.measureText(lbl, 'NotoMedium', 8.5, metaColW, 1);
            const vh = layout.measureText(val, 'NotoSemiBold', 9.5, metaColW, 1.5);
            doc.font('NotoMedium').fontSize(8.5).fillColor(DOCUMENT_COLORS.inkMuted).text(lbl, cx, cy, { width: metaColW });
            doc.font('NotoSemiBold').fontSize(9.5).fillColor(DOCUMENT_COLORS.inkDark).text(val, cx, cy + lh + 1, { width: metaColW, lineGap: 1.5 });
            maxH = Math.max(maxH, lh + vh + 6);
          });
          cy += maxH;
        }
        layout.y = cardY + cardH + 10;
      } else {
        for (const [lbl, val] of metaItems) {
          layout.drawWrappedText(`${lbl}: ${val}`, { font: 'NotoSemiBold', size: 9.5 });
          layout.y += 2;
        }
        layout.y += 8;
      }

      // Event Scope
      const packagesById = new Map<string, PackageRecord>(projection.commercialPackages.map(pkg => [pkg.id, pkg]));
      const multiPackage = projection.commercialPackages.length > 1;
      const renderedPackageScopeIds = new Set<string>();

      for (const sec of projection.sections) {
        renderSectionPdf(layout, sec, 1, packagesById, multiPackage, renderedPackageScopeIds, resolvedImages);
      }

      if (projection.unsectionedEntries.length > 0) {
        if (projection.sections.length > 0) {
          layout.drawHeadingWithKeep('ADDITIONAL ITEMS & SERVICES', {
            font: 'NotoBold',
            size: DOCUMENT_TYPOGRAPHY.rootHeadingPt,
            color: DOCUMENT_COLORS.primaryNavy,
            underlineColor: DOCUMENT_COLORS.accentGold,
            spaceBefore: 12,
            spaceAfter: 4,
            keepWithNextHeight: measureEntryFirstHeight(layout, projection.unsectionedEntries[0], packagesById, multiPackage),
          });
        }
        renderEntriesPdf(layout, projection.unsectionedEntries, packagesById, multiPackage, renderedPackageScopeIds, resolvedImages);
      }

      const fallbackPackages = projection.commercialPackages.filter(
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
        layout.drawHeadingWithKeep('PACKAGE SCOPE DETAILS', {
          font: 'NotoBold',
          size: DOCUMENT_TYPOGRAPHY.rootHeadingPt,
          color: DOCUMENT_COLORS.primaryNavy,
          underlineColor: DOCUMENT_COLORS.accentGold,
          spaceBefore: 12,
          spaceAfter: 4,
          keepWithNextHeight: firstSubH + (measureServiceDetailsFirstHeight(layout, firstPkg.serviceDetails) || measureReferenceImagesFirstHeight(layout, firstPkg.referenceImages, 8)),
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
            keepWithNextHeight: measureServiceDetailsFirstHeight(layout, pkg.serviceDetails) || measureReferenceImagesFirstHeight(layout, pkg.referenceImages, 8),
          });
          renderServiceDetailsPdf(layout, pkg.serviceDetails);
          renderReferenceImagesPdf(layout, pkg.referenceImages, resolvedImages, 8);
        }
      }

      if (multiPackage) {
        const firstPkg = projection.commercialPackages[0];
        const firstUnit = cleanOptionalText(firstPkg.unit);
        const firstLine = `[${firstPkg.displayReference}]  ${firstPkg.name} (${firstUnit ? `${firstPkg.quantity} ${firstUnit}` : firstPkg.quantity} · ${firstPkg.pricingMode === 'FIXED' ? 'Fixed' : 'Per person'})`;
        layout.drawHeadingWithKeep('PACKAGE REFERENCE GUIDE', {
          font: 'NotoSemiBold',
          size: 10,
          color: DOCUMENT_COLORS.primaryNavy,
          spaceBefore: 8,
          spaceAfter: 3,
          keepWithNextHeight: layout.measureText(firstLine, 'NotoRegular', 9, layout.contentWidth - 6, 2) + 2,
        });
        for (const pkg of projection.commercialPackages) {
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

      // Authoritative Commercial Summary + Totals coordination (C-04 & C-08)
      const summary = projection.commercialSummary;
      const showDiscount = !/^0(?:\.0+)?$/.test(summary.discount.trim());
      const showExtra = !/^0(?:\.0+)?$/.test(summary.extraCharges.trim());
      const showGst = !/^0(?:\.0+)?$/.test(summary.gst.trim()) || !/^0(?:\.0+)?$/.test(summary.gstPercent.trim());
      const totalsLines: Array<[string, string]> = [['Subtotal', formatInrString(summary.subtotal)]];
      if (showDiscount) totalsLines.push(['Discount', `-${formatInrString(summary.discount)}`]);
      if (showExtra) totalsLines.push(['Additional Charges', formatInrString(summary.extraCharges)]);
      if (showDiscount || showExtra || showGst) totalsLines.push(['Taxable Amount', formatInrString(summary.taxable)]);
      if (showGst) totalsLines.push([`GST (${summary.gstPercent}%)`, formatInrString(summary.gst)]);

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
      layout.drawHeadingWithKeep('COMMERCIAL SUMMARY', {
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
      doc.font('NotoBold').fontSize(10).fillColor(DOCUMENT_COLORS.paper).text('GRAND TOTAL', totalsX + 12, layout.y + (grandH - 13) / 2, {
        width: 100,
        align: 'left',
      });
      doc
        .font('NotoBold')
        .fontSize(DOCUMENT_TYPOGRAPHY.grandTotalPt)
        .fillColor(DOCUMENT_COLORS.goldHighlight)
        .text(grandTotalFormatted, totalsX + 112, layout.y + (grandH - grandValH) / 2, {
          width: totalsBoxW - 120,
          align: 'right',
        });
      layout.y += grandH + 12;

      // Customer-visible Notes & Applicable Payment Terms with chained heading continuity (C-02)
      const notesText = cleanOptionalText(projection.terms.notes);
      const termsDisplay = resolveQuotationTermsDisplay(projection.terms.terms, options?.applicableTerms);
      const pdfTermBlocks: Array<{ title: string; body: string }> = [];
      if (notesText) {
        pdfTermBlocks.push({ title: 'Customer Notes', body: notesText });
      }
      if (termsDisplay.mode === 'RAW_TERMS' && termsDisplay.termsText) {
        pdfTermBlocks.push({ title: 'Terms & Conditions', body: termsDisplay.termsText });
      } else if (termsDisplay.mode === 'APPROVED') {
        if (termsDisplay.paymentSchedule && termsDisplay.contractualTerms) {
          pdfTermBlocks.push({ title: 'Applicable Payment Schedule', body: termsDisplay.paymentSchedule });
          pdfTermBlocks.push({ title: 'Contractual & Event Terms', body: termsDisplay.contractualTerms });
        } else if (termsDisplay.paymentSchedule) {
          pdfTermBlocks.push({ title: 'Applicable Payment & Agreement Terms', body: termsDisplay.paymentSchedule });
        }
      } else if (termsDisplay.mode === 'UNRESOLVED') {
        pdfTermBlocks.push({ title: 'Payment Schedule Status', body: termsDisplay.notice });
      }

      if (pdfTermBlocks.length > 0) {
        const firstSub = pdfTermBlocks[0];
        const subH = layout.measureHeading(firstSub.title, { font: 'NotoSemiBold', size: 9.5, spaceBefore: 2, spaceAfter: 2 });
        const firstBodyMinH = Math.min(layout.measureText(firstSub.body, 'NotoRegular', 9.5, layout.contentWidth, 2.5), 28);

        layout.drawHeadingWithKeep(options?.applicableTerms ? 'NOTES & APPLICABLE PAYMENT TERMS' : 'NOTES & TERMS', {
          font: 'NotoBold',
          size: DOCUMENT_TYPOGRAPHY.rootHeadingPt,
          color: DOCUMENT_COLORS.primaryNavy,
          underlineColor: DOCUMENT_COLORS.accentGold,
          spaceBefore: 10,
          spaceAfter: 5,
          keepWithNextHeight: subH + firstBodyMinH,
        });
        for (const blk of pdfTermBlocks) {
          layout.drawHeadingWithKeep(blk.title, {
            font: 'NotoSemiBold',
            size: 9.5,
            color: DOCUMENT_COLORS.primaryNavy,
            spaceBefore: 2,
            spaceAfter: 2,
            keepWithNextHeight: Math.min(layout.measureText(blk.body, 'NotoRegular', 9.5, layout.contentWidth, 2.5), 28),
          });
          layout.drawWrappedText(blk.body, { font: 'NotoRegular', size: 9.5 });
          layout.y += 6;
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
