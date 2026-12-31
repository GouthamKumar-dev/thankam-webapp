import type {
  CustomerCommercialRow,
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
  escapeHtml,
  formatDocumentDate,
  formatInrString,
  type QuotationApplicableTermsOption,
  resolveQuotationTermsDisplay,
} from './quotation-document-tokens';
import {
  loadVerifiedProjectionImages,
  REFERENCE_IMAGE_HTML_CSS,
  renderReferenceImagesHtml,
  type ResolvedReferenceAssetData,
} from './quotation-reference-render-helper';

export type StructuredHtmlRenderOptions = {
  sampleNotice?: string;
  imageAssetsBySha256?: ReadonlyMap<string, ResolvedReferenceAssetData>;
  applicableTerms?: QuotationApplicableTermsOption | null;
};

type PackageRecord = CustomerQuotationPresentationV1['commercialPackages'][number];

function renderPlainParagraphs(text: string | null | undefined, className = 'plain-text'): string {
  const cleaned = cleanOptionalText(text);
  if (!cleaned) return '';
  return `<p class="${className}">${escapeHtml(cleaned)}</p>`;
}

function renderServiceDetailsHtml(details: CustomerServiceDetails | null | undefined): string {
  if (!details) return '';
  const parts: string[] = [];
  if (cleanOptionalText(details.description)) {
    parts.push(renderPlainParagraphs(details.description, 'service-desc'));
  }
  if (details.specifications.length > 0) {
    const rows = details.specifications
      .map(
        spec =>
          `<tr><th scope="row" class="spec-label">${escapeHtml(spec.label)}</th><td class="spec-value">${escapeHtml(spec.value)}</td></tr>`,
      )
      .join('');
    parts.push(
      `<div class="scope-block"><div class="scope-label">Specifications</div><div class="table-scroll"><table class="scope-table spec-table"><thead><tr><th>Specification</th><th>Details</th></tr></thead><tbody>${rows}</tbody></table></div></div>`,
    );
  }
  if (details.components.length > 0) {
    const hasQty = details.components.some(c => c.quantity !== null || cleanOptionalText(c.unit) !== null);
    const hasDesc = details.components.some(c => cleanOptionalText(c.description) !== null);
    const hasNotes = details.components.some(c => cleanOptionalText(c.notes) !== null);
    const headers = [
      '<th>Component</th>',
      hasQty ? '<th>Quantity &amp; Unit</th>' : '',
      hasDesc ? '<th>Description</th>' : '',
      hasNotes ? '<th>Notes</th>' : '',
    ].join('');
    const rows = details.components
      .map(comp => {
        const qtyUnit = [comp.quantity, cleanOptionalText(comp.unit)].filter(v => v !== null && v !== '').join(' ');
        return `<tr><td>${escapeHtml(comp.name)}</td>${hasQty ? `<td>${qtyUnit ? escapeHtml(qtyUnit) : ''}</td>` : ''}${hasDesc ? `<td>${comp.description ? escapeHtml(comp.description) : ''}</td>` : ''}${hasNotes ? `<td>${comp.notes ? escapeHtml(comp.notes) : ''}</td>` : ''}</tr>`;
      })
      .join('');
    parts.push(
      `<div class="scope-block"><div class="scope-label">Included Components</div><div class="table-scroll"><table class="scope-table"><thead><tr>${headers}</tr></thead><tbody>${rows}</tbody></table></div></div>`,
    );
  }
  if (details.inclusions.length > 0 || details.exclusions.length > 0) {
    const inc = details.inclusions.length
      ? `<div class="inc-box"><div class="scope-label">Inclusions</div><ul class="bullet-list">${details.inclusions.map(item => `<li>${escapeHtml(item)}</li>`).join('')}</ul></div>`
      : '';
    const exc = details.exclusions.length
      ? `<div class="exc-box"><div class="scope-label">Exclusions</div><ul class="bullet-list">${details.exclusions.map(item => `<li>${escapeHtml(item)}</li>`).join('')}</ul></div>`
      : '';
    const gridClass = details.inclusions.length > 0 && details.exclusions.length > 0 ? 'inc-exc-grid' : 'inc-exc-single';
    parts.push(`<div class="${gridClass}">${inc}${exc}</div>`);
  }
  if (cleanOptionalText(details.customerNotes)) {
    parts.push(
      `<div class="customer-note-callout"><span class="scope-label">Notes</span>${renderPlainParagraphs(details.customerNotes, 'plain-text')}</div>`,
    );
  }
  return parts.length > 0 ? `<div class="service-details">${parts.join('')}</div>` : '';
}

function renderEntriesHtml(
  entries: CustomerPresentationEntry[],
  packagesById: Map<string, PackageRecord>,
  multiPackage: boolean,
  renderedPackageScopeIds: Set<string>,
  resolvedImages: ReadonlyMap<string, ResolvedReferenceAssetData>,
): string {
  const out: string[] = [];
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
      const items = batch
        .map(dish => {
          const pkg = dish.packageId ? packagesById.get(dish.packageId) : undefined;
          const badge =
            multiPackage && pkg ? ` <span class="pkg-badge">[${escapeHtml(pkg.displayReference)}]</span>` : '';
          return `<li>${escapeHtml(dish.name)}${badge}</li>`;
        })
        .join('');
      const dishList = `<ul class="dish-grid">${items}</ul>`;
      if (hasPrecedingServiceScope) {
        out.push(
          `<div class="included-dishes-section"><div class="scope-label included-dishes-label">Included Dishes</div>${dishList}</div>`,
        );
      } else {
        out.push(dishList);
      }
      continue;
    }
    const entryPkg = entry.packageId ? packagesById.get(entry.packageId) : undefined;
    if (entry.kind === 'SERVICE' || Boolean(entry.serviceDetails) || (entry.kind === 'PACKAGE' && Boolean(entryPkg?.serviceDetails))) {
      hasPrecedingServiceScope = true;
    }

    if (entry.kind === 'PACKAGE') {
      const pkg = entry.packageId ? packagesById.get(entry.packageId) : undefined;
      const badge = multiPackage && pkg ? ` <span class="pkg-badge">[${escapeHtml(pkg.displayReference)}]</span>` : '';
      const modeTag =
        pkg?.pricingMode === 'FIXED'
          ? ' <span class="mode-tag">Fixed Package</span>'
          : pkg
            ? ' <span class="mode-tag">Per-Person Package</span>'
            : '';
      let scopeHtml = '';
      let refImgHtml = '';
      if (pkg && !renderedPackageScopeIds.has(pkg.id)) {
        renderedPackageScopeIds.add(pkg.id);
        scopeHtml = renderServiceDetailsHtml(pkg.serviceDetails);
        refImgHtml = renderReferenceImagesHtml(pkg.referenceImages, resolvedImages);
      }
      out.push(
        `<div class="entry-block entry-package"><div class="entry-title">${escapeHtml(entry.name)}${badge}${modeTag}</div>${scopeHtml}${refImgHtml}</div>`,
      );
      i++;
      continue;
    }

    // ITEM or SERVICE
    const scopeHtml = renderServiceDetailsHtml(entry.serviceDetails);
    const refImgHtml = renderReferenceImagesHtml(entry.referenceImages, resolvedImages);
    out.push(
      `<div class="entry-block entry-${entry.kind.toLowerCase()}"><div class="entry-title">${escapeHtml(entry.name)}</div>${scopeHtml}${refImgHtml}</div>`,
    );
    i++;
  }
  return out.join('');
}

function renderSectionHtml(
  section: CustomerPresentationSection,
  level: 1 | 2,
  packagesById: Map<string, PackageRecord>,
  multiPackage: boolean,
  renderedPackageScopeIds: Set<string>,
  resolvedImages: ReadonlyMap<string, ResolvedReferenceAssetData>,
): string {
  const headingTag = level === 1 ? 'h2' : 'h3';
  const headingClass = level === 1 ? 'root-heading' : 'child-heading';
  const descHtml = renderPlainParagraphs(section.description, 'section-desc');
  const sectionImgHtml = renderReferenceImagesHtml(section.referenceImages, resolvedImages);
  const entriesHtml = renderEntriesHtml(section.entries, packagesById, multiPackage, renderedPackageScopeIds, resolvedImages);
  const childrenHtml = section.children
    .map(child => renderSectionHtml(child, 2, packagesById, multiPackage, renderedPackageScopeIds, resolvedImages))
    .join('');
  return `<section class="presentation-section level-${level}"><${headingTag} class="${headingClass}">${escapeHtml(section.title)}</${headingTag}>${descHtml}${sectionImgHtml}${entriesHtml}${childrenHtml}</section>`;
}

function renderCommercialRowHtml(
  row: CustomerCommercialRow,
  packagesById: Map<string, PackageRecord>,
  multiPackage: boolean,
): string {
  const pkg = row.packageId ? packagesById.get(row.packageId) : undefined;
  const badge = multiPackage && pkg ? ` <span class="pkg-badge">[${escapeHtml(pkg.displayReference)}]</span>` : '';
  const fixedNote = pkg?.pricingMode === 'FIXED' ? ' <span class="mode-tag">(Fixed)</span>' : '';
  const unitText = cleanOptionalText(row.unit);
  return `<tr><td>${escapeHtml(row.name)}${badge}${fixedNote}</td><td class="num">${escapeHtml(row.quantity)}</td><td>${unitText ? escapeHtml(unitText) : ''}</td><td class="num">${escapeHtml(formatInrString(row.rate))}</td><td class="num amount-cell">${escapeHtml(formatInrString(row.amount))}</td></tr>`;
}

function renderPackageLegendHtml(packages: PackageRecord[]): string {
  if (packages.length <= 1) return '';
  const items = packages
    .map(pkg => {
      const unitText = cleanOptionalText(pkg.unit);
      const qtyUnit = unitText ? `${pkg.quantity} ${unitText}` : pkg.quantity;
      const mode = pkg.pricingMode === 'FIXED' ? 'Fixed' : 'Per person';
      return `<li><span class="pkg-badge">[${escapeHtml(pkg.displayReference)}]</span> <strong>${escapeHtml(pkg.name)}</strong> (${escapeHtml(qtyUnit)} · ${mode})</li>`;
    })
    .join('');
  return `<div class="package-legend"><div class="scope-label">Package Reference Guide</div><ul class="legend-list">${items}</ul></div>`;
}

function buildStyles(): string {
  const c = DOCUMENT_COLORS;
  const t = DOCUMENT_TYPOGRAPHY;
  const g = A4_GEOMETRY;
  return `
@page {
  size: A4 portrait;
  margin: ${g.marginTopPt}pt ${g.marginRightPt}pt ${g.marginBottomPt}pt ${g.marginLeftPt}pt;
}
* { box-sizing: border-box; }
body {
  margin: 0;
  padding: 20pt;
  background: #E2E8F0;
  color: ${c.inkDark};
  font-family: ${t.fontFamilyHtml};
  font-size: ${t.bodyPt}pt;
  line-height: ${t.bodyLineHeight};
  -webkit-print-color-adjust: exact;
  print-color-adjust: exact;
}
.document-sheet {
  width: 100%;
  max-width: ${g.widthMm}mm;
  margin: 0 auto;
  background: ${c.paper};
  padding: ${g.marginTopPt}pt ${g.marginRightPt}pt ${g.marginBottomPt}pt ${g.marginLeftPt}pt;
  box-shadow: 0 4pt 16pt rgba(15, 27, 60, 0.1);
}
.sample-notice {
  background: #FEF3C7;
  color: #92400E;
  border: 1pt solid #F59E0B;
  font-size: ${t.secondaryMetaPt}pt;
  font-weight: 700;
  text-align: center;
  padding: 5pt 8pt;
  margin-bottom: 12pt;
  letter-spacing: 0.4pt;
}
.doc-header {
  display: flex;
  justify-content: space-between;
  align-items: flex-start;
  gap: 16pt;
  border-bottom: 2pt solid ${c.primaryNavy};
  padding-bottom: 12pt;
  margin-bottom: 14pt;
}
.brand-block { display: flex; align-items: flex-start; gap: 10pt; min-width: 0; flex: 1; }
.brand-logo { max-height: 44pt; width: auto; object-fit: contain; flex-shrink: 0; }
.brand-text { min-width: 0; }
.company-name { margin: 0; font-size: 14pt; font-weight: 700; color: ${c.primaryNavy}; overflow-wrap: anywhere; }
.company-tagline { margin: 2pt 0 0; font-size: ${t.secondaryMetaPt}pt; color: ${c.accentGold}; font-weight: 600; }
.company-meta { margin: 4pt 0 0; font-size: ${t.secondaryMetaPt}pt; color: ${c.inkMuted}; overflow-wrap: anywhere; }
.doc-title-block { text-align: right; flex-shrink: 0; }
.doc-title { margin: 0; font-size: ${t.docTitlePt}pt; font-weight: 700; color: ${c.primaryNavy}; letter-spacing: 1pt; }
.doc-ref { margin: 4pt 0 0; font-size: ${t.bodyPt}pt; font-weight: 700; color: ${c.accentGold}; }
.doc-date { margin: 2pt 0 0; font-size: ${t.secondaryMetaPt}pt; color: ${c.inkMuted}; }
.event-card {
  background: ${c.surfaceWarm};
  border: 1pt solid ${c.borderWarm};
  border-left: 3pt solid ${c.accentGold};
  padding: 10pt 12pt;
  margin-bottom: 16pt;
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 6pt 18pt;
  break-inside: avoid;
}
.meta-item { min-width: 0; font-size: ${t.bodyPt}pt; overflow-wrap: anywhere; }
.meta-label { font-size: ${t.secondaryMetaPt}pt; color: ${c.inkMuted}; font-weight: 600; display: block; }
.meta-value { color: ${c.inkDark}; font-weight: 600; }
.presentation-section { margin-bottom: 14pt; }
.root-heading {
  margin: 14pt 0 6pt;
  padding-bottom: 4pt;
  border-bottom: 1.25pt solid ${c.accentGold};
  font-size: ${t.rootHeadingPt}pt;
  font-weight: 700;
  color: ${c.primaryNavy};
  text-transform: uppercase;
  letter-spacing: 0.4pt;
  break-after: avoid;
}
.child-heading {
  margin: 10pt 0 5pt;
  font-size: ${t.childHeadingPt}pt;
  font-weight: 700;
  color: ${c.primaryNavy};
  break-after: avoid;
}
.section-desc, .service-desc, .plain-text {
  margin: 3pt 0 8pt;
  font-size: ${t.bodyPt}pt;
  color: ${c.inkDark};
  white-space: pre-line;
  overflow-wrap: anywhere;
}
.section-desc { color: ${c.inkMuted}; }
.included-dishes-section {
  margin-top: 8pt;
  padding-top: 6pt;
  border-top: 0.75pt solid ${c.borderWarm};
}
.included-dishes-label { margin-bottom: 4pt; }
.dish-grid {
  margin: 4pt 0 10pt;
  padding-left: 16pt;
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 3pt 20pt;
}
.dish-grid li { font-size: ${t.menuEntryPt}pt; overflow-wrap: anywhere; break-inside: avoid; }
.entry-block { margin: 8pt 0 10pt; }
.entry-title { font-size: ${t.serviceNamePt}pt; font-weight: 700; color: ${c.primaryNavy}; break-after: avoid; overflow-wrap: anywhere; }
.pkg-badge {
  display: inline-block;
  border: 1pt solid ${c.primaryNavy};
  color: ${c.primaryNavy};
  font-size: 8pt;
  font-weight: 700;
  padding: 0.5pt 4pt;
  border-radius: 2pt;
  vertical-align: middle;
}
.mode-tag { font-size: ${t.secondaryMetaPt}pt; font-weight: 600; color: ${c.inkMuted}; }
.service-details { margin-top: 5pt; padding-left: 8pt; border-left: 1.5pt solid ${c.borderWarm}; }
.scope-block { margin: 6pt 0 8pt; }
.scope-label { font-size: ${t.secondaryMetaPt}pt; font-weight: 700; color: ${c.primaryNavy}; text-transform: uppercase; letter-spacing: 0.3pt; margin-bottom: 3pt; break-after: avoid; }
.table-scroll { width: 100%; overflow-x: auto; }
table { width: 100%; border-collapse: collapse; margin-bottom: 6pt; }
thead { display: table-header-group; }
tr { break-inside: avoid; }
th, td {
  border-bottom: 0.75pt solid ${c.borderWarm};
  padding: 5pt 6pt;
  text-align: left;
  vertical-align: top;
  overflow-wrap: anywhere;
}
.scope-table th { background: ${c.surfaceWarm}; color: ${c.primaryNavy}; font-size: ${t.tableHeaderPt}pt; font-weight: 700; border-top: 0.75pt solid ${c.borderWarm}; }
.scope-table td { font-size: ${t.tableCellPt}pt; }
.spec-label { width: 34%; font-weight: 600; color: ${c.inkDark}; background: ${c.surfaceWarm}; }
.inc-exc-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 12pt; margin: 6pt 0; }
.inc-exc-single { margin: 6pt 0; }
.bullet-list { margin: 3pt 0 6pt; padding-left: 15pt; font-size: ${t.bodyPt}pt; }
.bullet-list li { margin-bottom: 2pt; overflow-wrap: anywhere; }
.customer-note-callout {
  background: ${c.surfaceWarm};
  border: 0.75pt solid ${c.borderWarm};
  padding: 6pt 8pt;
  margin: 6pt 0;
  break-inside: avoid;
}
.package-legend {
  background: ${c.surfaceWarm};
  border: 0.75pt solid ${c.borderWarm};
  padding: 8pt 10pt;
  margin: 10pt 0 14pt;
  break-inside: avoid;
}
.legend-list { margin: 4pt 0 0; padding-left: 14pt; font-size: ${t.secondaryMetaPt}pt; }
.legend-list li { margin-bottom: 2pt; }
.commercial-table th { background: ${c.primaryNavy}; color: ${c.paper}; font-size: ${t.tableHeaderPt}pt; font-weight: 700; }
.commercial-table td { font-size: ${t.tableCellPt}pt; }
.num { text-align: right; white-space: nowrap; }
.amount-cell { font-weight: 600; }
.totals-box {
  width: 240pt;
  max-width: 100%;
  margin-left: auto;
  margin-top: 10pt;
  break-inside: avoid;
}
.total-row { display: flex; justify-content: space-between; gap: 12pt; padding: 3pt 0; font-size: ${t.bodyPt}pt; border-bottom: 0.5pt solid ${c.borderWarm}; }
.grand-total-row {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 12pt;
  margin-top: 6pt;
  padding: 8pt 10pt;
  background: ${c.primaryNavy};
  color: ${c.paper};
  border-left: 4pt solid ${c.accentGold};
  font-weight: 700;
}
.grand-total-label { font-size: ${t.bodyPt}pt; letter-spacing: 0.3pt; }
.grand-total-value { font-size: ${t.grandTotalPt}pt; color: ${c.goldHighlight}; white-space: nowrap; }
.terms-section { margin-top: 16pt; }
.terms-box { background: ${c.surfaceWarm}; border: 0.75pt solid ${c.borderWarm}; padding: 8pt 10pt; margin-bottom: 8pt; }
.doc-footer {
  margin-top: 20pt;
  padding-top: 8pt;
  border-top: 0.75pt solid ${c.borderSubtle};
  font-size: ${t.footerPt}pt;
  color: ${c.inkMuted};
  display: flex;
  justify-content: space-between;
  gap: 12pt;
  flex-wrap: wrap;
}
@media screen and (max-width: 600px) {
  body { padding: 8pt; }
  .document-sheet { padding: 14pt; }
  .doc-header { flex-direction: column; }
  .doc-title-block { text-align: left; }
  .event-card, .dish-grid, .inc-exc-grid { grid-template-columns: 1fr; }
  .totals-box { width: 100%; }
}
@media print {
  body { background: ${c.paper}; padding: 0; }
  .document-sheet { max-width: none; padding: 0; box-shadow: none; }
  .table-scroll { overflow: visible; }
}
${REFERENCE_IMAGE_HTML_CSS}
`;
}

/** Pure structured HTML quotation renderer consuming CustomerQuotationPresentationV1 and DocumentBranding. */
export function renderStructuredQuotationHtml(
  projection: CustomerQuotationPresentationV1,
  branding: DocumentBranding,
  options?: StructuredHtmlRenderOptions,
): { html: string } {
  assertStructuredProjection(projection);
  const logoDataUri = assertValidLogoDataUri(branding.logoDataUri);
  const resolvedImages = loadVerifiedProjectionImages(projection, options?.imageAssetsBySha256);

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

  const logoMarkup = logoDataUri
    ? `<img class="brand-logo" src="${logoDataUri}" alt="${escapeHtml(companyDisplay)}" />`
    : '';

  const quoteDate = formatDocumentDate(projection.quotation.date);
  const eventDate = formatDocumentDate(projection.event.date);

  const metaItems: Array<[string, string]> = [['Prepared For', projection.customer.name]];
  if (cleanOptionalText(projection.event.type)) metaItems.push(['Event', projection.event.type]);
  if (eventDate) metaItems.push(['Event Date', eventDate]);
  if (cleanOptionalText(projection.event.venue)) metaItems.push(['Venue', projection.event.venue]);
  if (typeof projection.event.guestCount === 'number' && Number.isFinite(projection.event.guestCount)) {
    metaItems.push(['Guests', String(projection.event.guestCount)]);
  }
  const eventCardHtml = `<section class="event-card" aria-label="Customer and event details">${metaItems
    .map(
      ([label, val]) =>
        `<div class="meta-item"><span class="meta-label">${escapeHtml(label)}</span><span class="meta-value">${escapeHtml(val)}</span></div>`,
    )
    .join('')}</section>`;

  const packagesById = new Map<string, PackageRecord>(projection.commercialPackages.map(pkg => [pkg.id, pkg]));
  const multiPackage = projection.commercialPackages.length > 1;
  const renderedPackageScopeIds = new Set<string>();

  const sectionsHtml = projection.sections
    .map(sec => renderSectionHtml(sec, 1, packagesById, multiPackage, renderedPackageScopeIds, resolvedImages))
    .join('');

  const unsectionedHtml =
    projection.unsectionedEntries.length > 0
      ? `<section class="presentation-section">${projection.sections.length > 0 ? '<h2 class="root-heading">Additional Items &amp; Services</h2>' : ''}${renderEntriesHtml(projection.unsectionedEntries, packagesById, multiPackage, renderedPackageScopeIds, resolvedImages)}</section>`
      : '';

  const fallbackPackages = projection.commercialPackages.filter(
    pkg => (pkg.serviceDetails != null || (pkg.referenceImages?.length ?? 0) > 0) && !renderedPackageScopeIds.has(pkg.id),
  );
  const fallbackScopeHtml =
    fallbackPackages.length > 0
      ? `<section class="presentation-section"><h2 class="root-heading">Package Scope Details</h2>${fallbackPackages
          .map(pkg => {
            renderedPackageScopeIds.add(pkg.id);
            const badge = multiPackage ? ` <span class="pkg-badge">[${escapeHtml(pkg.displayReference)}]</span>` : '';
            return `<div class="entry-block"><div class="entry-title">${escapeHtml(pkg.name)}${badge}</div>${renderServiceDetailsHtml(pkg.serviceDetails)}${renderReferenceImagesHtml(pkg.referenceImages, resolvedImages)}</div>`;
          })
          .join('')}</section>`
      : '';

  const legendHtml = renderPackageLegendHtml(projection.commercialPackages);

  const summary = projection.commercialSummary;
  const commercialRowsHtml = summary.rows.map(row => renderCommercialRowHtml(row, packagesById, multiPackage)).join('');
  const showDiscount = !/^0(?:\.0+)?$/.test(summary.discount.trim());
  const showExtra = !/^0(?:\.0+)?$/.test(summary.extraCharges.trim());
  const showGst = !/^0(?:\.0+)?$/.test(summary.gst.trim()) || !/^0(?:\.0+)?$/.test(summary.gstPercent.trim());

  const commercialHtml = `<section class="presentation-section" aria-label="Commercial summary"><h2 class="root-heading">Commercial Summary</h2><div class="table-scroll"><table class="commercial-table"><thead><tr><th>Particulars</th><th class="num">Quantity</th><th>Unit</th><th class="num">Rate</th><th class="num">Amount</th></tr></thead><tbody>${commercialRowsHtml}</tbody></table></div><div class="totals-box"><div class="total-row"><span>Subtotal</span><span>${escapeHtml(formatInrString(summary.subtotal))}</span></div>${showDiscount ? `<div class="total-row"><span>Discount</span><span>-${escapeHtml(formatInrString(summary.discount))}</span></div>` : ''}${showExtra ? `<div class="total-row"><span>Additional Charges</span><span>${escapeHtml(formatInrString(summary.extraCharges))}</span></div>` : ''}${showDiscount || showExtra || showGst ? `<div class="total-row"><span>Taxable Amount</span><span>${escapeHtml(formatInrString(summary.taxable))}</span></div>` : ''}${showGst ? `<div class="total-row"><span>GST (${escapeHtml(summary.gstPercent)}%)</span><span>${escapeHtml(formatInrString(summary.gst))}</span></div>` : ''}<div class="grand-total-row"><span class="grand-total-label">GRAND TOTAL</span><span class="grand-total-value">${escapeHtml(formatInrString(summary.total))}</span></div></div></section>`;

  const notesText = cleanOptionalText(projection.terms.notes);
  const termsDisplay = resolveQuotationTermsDisplay(projection.terms.terms, options?.applicableTerms);
  const termsBoxes: string[] = [];
  if (notesText) {
    termsBoxes.push(`<div class="terms-box"><div class="scope-label">Customer Notes</div>${renderPlainParagraphs(notesText)}</div>`);
  }
  if (termsDisplay.mode === 'RAW_TERMS' && termsDisplay.termsText) {
    termsBoxes.push(`<div class="terms-box"><div class="scope-label">Terms &amp; Conditions</div>${renderPlainParagraphs(termsDisplay.termsText)}</div>`);
  } else if (termsDisplay.mode === 'APPROVED') {
    if (termsDisplay.paymentSchedule && termsDisplay.contractualTerms) {
      termsBoxes.push(
        `<div class="terms-box" data-terms-source="${escapeHtml(termsDisplay.source)}"><div class="scope-label">Applicable Payment Schedule</div>${renderPlainParagraphs(termsDisplay.paymentSchedule)}</div>`,
      );
      termsBoxes.push(
        `<div class="terms-box"><div class="scope-label">Contractual &amp; Event Terms</div>${renderPlainParagraphs(termsDisplay.contractualTerms)}</div>`,
      );
    } else if (termsDisplay.paymentSchedule) {
      termsBoxes.push(
        `<div class="terms-box" data-terms-source="${escapeHtml(termsDisplay.source)}"><div class="scope-label">Applicable Payment &amp; Agreement Terms</div>${renderPlainParagraphs(termsDisplay.paymentSchedule)}</div>`,
      );
    }
  } else if (termsDisplay.mode === 'UNRESOLVED') {
    termsBoxes.push(
      `<div class="terms-box" data-terms-source="EXPLICIT_NONE"><div class="scope-label">Payment Schedule Status</div>${renderPlainParagraphs(termsDisplay.notice)}</div>`,
    );
  }
  const termsHtml =
    termsBoxes.length > 0
      ? `<section class="terms-section" aria-label="Notes and terms"><h2 class="root-heading">${options?.applicableTerms ? 'Notes &amp; Applicable Payment Terms' : 'Notes &amp; Terms'}</h2>${termsBoxes.join('')}</section>`
      : '';

  const footerLeft = [companyDisplay, cleanOptionalText(branding.website), cleanOptionalText(branding.contact)]
    .filter((v): v is string => v !== null)
    .join(' · ');

  const sampleBanner = cleanOptionalText(options?.sampleNotice)
    ? `<div class="sample-notice">${escapeHtml(options!.sampleNotice)}</div>`
    : '';

  const html = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline';" />
<title>Quotation ${escapeHtml(projection.quotation.reference)}</title>
<style>${buildStyles()}</style>
</head>
<body>
<main class="document-sheet">
  ${sampleBanner}
  <header class="doc-header">
    <div class="brand-block">
      ${logoMarkup}
      <div class="brand-text">
        <h1 class="company-name">${escapeHtml(companyDisplay)}</h1>
        ${tagline ? `<p class="company-tagline">${escapeHtml(tagline)}</p>` : ''}
        ${contactLine ? `<p class="company-meta">${escapeHtml(contactLine)}</p>` : ''}
      </div>
    </div>
    <div class="doc-title-block">
      <h2 class="doc-title">QUOTATION</h2>
      <p class="doc-ref">${escapeHtml(projection.quotation.reference)}</p>
      ${quoteDate ? `<p class="doc-date">Date: ${escapeHtml(quoteDate)}</p>` : ''}
    </div>
  </header>
  ${eventCardHtml}
  ${sectionsHtml}
  ${unsectionedHtml}
  ${fallbackScopeHtml}
  ${legendHtml}
  ${commercialHtml}
  ${termsHtml}
  <footer class="doc-footer">
    <span>${escapeHtml(footerLeft)}</span>
    <span>Ref: ${escapeHtml(projection.quotation.reference)}</span>
  </footer>
</main>
</body>
</html>`;

  return { html };
}
