import { BadRequestException } from '@nestjs/common';
import type { AgreementPresentationV1 } from './agreement-snapshot-v2';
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
  escapeHtml,
  formatDocumentDate,
  formatInrString,
} from './quotation-document-tokens';
import {
  loadVerifiedProjectionImages,
  REFERENCE_IMAGE_HTML_CSS,
  renderReferenceImagesHtml,
  type ResolvedReferenceAssetData,
} from './quotation-reference-render-helper';

export interface StructuredAgreementHtmlOptions {
  /** Development/sample-harness banner only; never used for business data overrides. */
  sampleNotice?: string;
  imageAssetsBySha256?: ReadonlyMap<string, ResolvedReferenceAssetData>;
}

export interface StructuredAgreementHtmlResult {
  html: string;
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
    typeof agreement.identity.issuedAt !== 'string'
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
        `<div class="entry-block entry-package" data-entry-id="${escapeHtml(entry.id)}"><div class="entry-title">${escapeHtml(entry.name)}${badge}${modeTag}</div>${scopeHtml}${refImgHtml}</div>`,
      );
      i++;
      continue;
    }

    const scopeHtml = renderServiceDetailsHtml(entry.serviceDetails);
    const refImgHtml = renderReferenceImagesHtml(entry.referenceImages, resolvedImages);
    out.push(
      `<div class="entry-block entry-${entry.kind.toLowerCase()}" data-entry-id="${escapeHtml(entry.id)}"><div class="entry-title">${escapeHtml(entry.name)}</div>${scopeHtml}${refImgHtml}</div>`,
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
  return `<section class="presentation-section level-${level}" data-section-id="${escapeHtml(section.id)}"><${headingTag} class="${headingClass}">${escapeHtml(section.title)}</${headingTag}>${descHtml}${sectionImgHtml}${entriesHtml}${childrenHtml}</section>`;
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
  return `<tr data-row-id="${escapeHtml(row.id)}"><td>${escapeHtml(row.name)}${badge}${fixedNote}</td><td class="num">${escapeHtml(row.quantity)}</td><td>${unitText ? escapeHtml(unitText) : ''}</td><td class="num">${escapeHtml(formatInrString(row.rate))}</td><td class="num amount-cell">${escapeHtml(formatInrString(row.amount))}</td></tr>`;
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

function buildAgreementStyles(): string {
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
  border-radius: 3pt;
}
.doc-header {
  display: flex;
  justify-content: space-between;
  align-items: flex-start;
  gap: 16pt;
  border-bottom: 2pt solid ${c.accentGold};
  padding-bottom: 12pt;
  margin-bottom: 14pt;
}
.brand-block { display: flex; gap: 12pt; align-items: flex-start; min-width: 0; flex: 1; }
.brand-logo { max-width: 84pt; max-height: 54pt; object-fit: contain; flex-shrink: 0; }
.brand-text { min-width: 0; }
.company-name { font-size: 15pt; font-weight: 700; color: ${c.primaryNavy}; margin: 0 0 2pt; overflow-wrap: anywhere; }
.company-legal { font-size: ${t.secondaryMetaPt}pt; color: ${c.inkMuted}; margin: 0 0 2pt; overflow-wrap: anywhere; }
.company-tagline { font-size: ${t.secondaryMetaPt}pt; color: ${c.accentGold}; font-weight: 600; margin: 0 0 3pt; }
.company-meta { font-size: ${t.footerPt}pt; color: ${c.inkMuted}; margin: 0; overflow-wrap: anywhere; }
.doc-title-block { text-align: right; flex-shrink: 0; max-width: 220pt; }
.doc-type { font-size: ${t.docTitlePt}pt; font-weight: 800; color: ${c.primaryNavy}; letter-spacing: 0.06em; margin: 0; line-height: 1.1; }
.doc-ref { font-size: 9.5pt; font-weight: 700; color: ${c.accentGold}; margin: 4pt 0 2pt; overflow-wrap: anywhere; word-break: break-word; }
.doc-date { font-size: ${t.secondaryMetaPt}pt; color: ${c.inkMuted}; margin: 0; overflow-wrap: anywhere; }
.identity-card, .event-card {
  background: ${c.surfaceWarm};
  border: 1pt solid ${c.borderWarm};
  border-left: 3pt solid ${c.primaryNavy};
  border-radius: 3pt;
  padding: 10pt 12pt;
  margin-bottom: 12pt;
  break-inside: avoid;
}
.meta-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8pt 16pt; }
.meta-item { min-width: 0; }
.meta-label { display: block; font-size: ${t.footerPt}pt; text-transform: uppercase; letter-spacing: 0.05em; color: ${c.inkMuted}; font-weight: 600; }
.meta-value { display: block; font-size: 9.5pt; font-weight: 600; color: ${c.inkDark}; overflow-wrap: anywhere; word-break: break-word; }
.presentation-section { margin-bottom: 14pt; }
.root-heading {
  font-size: ${t.rootHeadingPt}pt; font-weight: 700; color: ${c.primaryNavy};
  border-bottom: 1.25pt solid ${c.accentGold}; padding-bottom: 3pt; margin: 14pt 0 6pt;
  break-after: avoid; page-break-after: avoid; overflow-wrap: anywhere;
}
.child-heading {
  font-size: ${t.childHeadingPt}pt; font-weight: 700; color: ${c.primaryNavy};
  margin: 10pt 0 4pt; break-after: avoid; page-break-after: avoid; overflow-wrap: anywhere;
}
.section-desc, .service-desc, .plain-text { margin: 0 0 6pt; white-space: pre-wrap; overflow-wrap: anywhere; }
.section-desc { color: ${c.inkMuted}; }
.included-dishes-section {
  margin-top: 8pt;
  padding-top: 6pt;
  border-top: 0.75pt solid ${c.borderWarm};
}
.included-dishes-label { margin-bottom: 4pt; }
.dish-grid {
  list-style: none; padding: 0; margin: 4pt 0 8pt;
  display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 3pt 16pt;
}
.dish-grid li {
  position: relative; padding-left: 10pt; font-size: ${t.menuEntryPt}pt;
  break-inside: avoid; overflow-wrap: anywhere;
}
.dish-grid li::before { content: "•"; position: absolute; left: 0; color: ${c.accentGold}; font-weight: 700; }
.entry-block { margin: 6pt 0 10pt; padding-left: 6pt; border-left: 2pt solid ${c.borderWarm}; }
.entry-title { font-size: ${t.serviceNamePt}pt; font-weight: 700; color: ${c.primaryNavy}; break-after: avoid; overflow-wrap: anywhere; }
.pkg-badge { font-size: 8.5pt; font-weight: 700; color: ${c.primaryNavy}; background: #EEF2FF; border: 0.75pt solid #C7D2FE; padding: 0.5pt 4pt; border-radius: 2pt; white-space: nowrap; }
.mode-tag { font-size: 8.5pt; font-weight: 600; color: ${c.inkMuted}; white-space: nowrap; }
.service-details { margin-top: 4pt; }
.scope-block { margin: 6pt 0; }
.scope-label { font-size: ${t.secondaryMetaPt}pt; font-weight: 700; text-transform: uppercase; letter-spacing: 0.04em; color: ${c.primaryNavy}; margin-bottom: 3pt; break-after: avoid; }
.table-scroll { width: 100%; overflow-x: auto; }
.scope-table, .commercial-table { width: 100%; border-collapse: collapse; margin: 2pt 0 6pt; }
.scope-table th, .scope-table td, .commercial-table th, .commercial-table td {
  border: 0.75pt solid ${c.borderSubtle}; padding: 5pt 7pt; text-align: left; vertical-align: top;
  font-size: ${t.tableCellPt}pt; overflow-wrap: anywhere;
}
.scope-table thead th, .commercial-table thead th {
  background: ${c.primaryNavy}; color: ${c.paper}; font-size: ${t.tableHeaderPt}pt; font-weight: 700;
}
.scope-table thead th { background: ${c.surfaceWarm}; color: ${c.primaryNavy}; }
.spec-label { width: 32%; font-weight: 600; background: ${c.surfaceWarm}; }
.commercial-table tbody tr:nth-child(even) { background: ${c.surfaceWarm}; }
.commercial-table th.num, .commercial-table td.num { text-align: right; white-space: nowrap; }
.amount-cell { font-weight: 600; }
.inc-exc-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 10pt; margin: 6pt 0; }
.inc-exc-single { margin: 6pt 0; }
.inc-box, .exc-box { background: ${c.surfaceWarm}; border: 0.75pt solid ${c.borderWarm}; padding: 6pt 8pt; border-radius: 3pt; break-inside: avoid; }
.bullet-list { margin: 2pt 0 0; padding-left: 14pt; }
.bullet-list li { margin-bottom: 2pt; overflow-wrap: anywhere; }
.customer-note-callout { background: ${c.surfaceWarm}; border-left: 2.5pt solid ${c.accentGold}; padding: 5pt 8pt; margin-top: 6pt; break-inside: avoid; }
.package-legend { background: ${c.surfaceWarm}; border: 0.75pt solid ${c.borderWarm}; padding: 7pt 10pt; border-radius: 3pt; margin: 10pt 0; break-inside: avoid; }
.legend-list { list-style: none; margin: 3pt 0 0; padding: 0; font-size: ${t.secondaryMetaPt}pt; }
.legend-list li { margin-bottom: 2pt; }
.totals-wrapper { display: flex; justify-content: flex-end; margin-top: 10pt; break-inside: avoid; }
.totals-box { width: 100%; max-width: 260pt; border: 1pt solid ${c.borderWarm}; background: ${c.surfaceWarm}; border-radius: 3pt; padding: 8pt 10pt; }
.total-row { display: flex; justify-content: space-between; gap: 10pt; font-size: 9.5pt; padding: 2.5pt 0; border-bottom: 0.5pt solid ${c.borderWarm}; }
.grand-total-row {
  display: flex; justify-content: space-between; align-items: baseline; gap: 10pt;
  background: ${c.primaryNavy}; color: ${c.paper}; padding: 7pt 9pt; margin: 6pt -10pt -8pt;
  border-bottom-left-radius: 2pt; border-bottom-right-radius: 2pt;
}
.grand-total-label { font-size: 10pt; font-weight: 700; text-transform: uppercase; letter-spacing: 0.04em; }
.grand-total-value { font-size: ${t.grandTotalPt}pt; font-weight: 800; color: ${c.goldHighlight}; white-space: nowrap; }
.terms-section { margin-top: 14pt; }
.terms-box { background: ${c.surfaceWarm}; border: 0.75pt solid ${c.borderWarm}; padding: 8pt 10pt; border-radius: 3pt; margin-bottom: 8pt; break-inside: avoid; }
.doc-footer {
  margin-top: 18pt; padding-top: 8pt; border-top: 1pt solid ${c.borderWarm};
  font-size: ${t.footerPt}pt; color: ${c.inkMuted}; text-align: center; overflow-wrap: anywhere;
}
@media (max-width: 640px) {
  body { padding: 8pt; }
  .document-sheet { padding: 14pt 12pt; }
  .doc-header { flex-direction: column; }
  .doc-title-block { text-align: left; max-width: 100%; }
  .meta-grid, .dish-grid, .inc-exc-grid { grid-template-columns: 1fr; }
}
@media print {
  body { background: #FFFFFF; padding: 0; }
  .document-sheet { box-shadow: none; max-width: none; padding: 0; }
  thead { display: table-header-group; }
  tr { break-inside: avoid; }
  .entry-block { break-inside: auto; }
}
${REFERENCE_IMAGE_HTML_CSS}
`;
}

/**
 * Pure, deterministic, self-contained Agreement HTML renderer consuming `AgreementPresentationV1`.
 * Does not query the database, load company settings, invent payment schedules, or include dynamic acceptance evidence.
 */
export function renderStructuredAgreementHtml(
  agreement: AgreementPresentationV1,
  options?: StructuredAgreementHtmlOptions,
): StructuredAgreementHtmlResult {
  assertValidAgreementPresentation(agreement);

  const { identity, presentation: p, branding, applicableTerms } = agreement;
  const resolvedImages = loadVerifiedProjectionImages(p, options?.imageAssetsBySha256);
  const packagesById = new Map<string, PackageRecord>(p.commercialPackages.map(pkg => [pkg.id, pkg]));
  const multiPackage = p.commercialPackages.length > 1;
  const renderedPackageScopeIds = new Set<string>();

  const companyDisplay = cleanOptionalText(branding.name) ?? 'Thankam Events';
  const legalName = cleanOptionalText(branding.legalName);
  const showLegal = legalName && legalName !== companyDisplay;
  const tagline = cleanOptionalText(branding.tagline);
  const contactLine = [
    cleanOptionalText(branding.address),
    cleanOptionalText(branding.contact),
    cleanOptionalText(branding.altContact),
    cleanOptionalText(branding.email),
    cleanOptionalText(branding.website),
    cleanOptionalText(branding.gstNumber) ? `GSTIN: ${cleanOptionalText(branding.gstNumber)}` : null,
  ]
    .filter(Boolean)
    .join(' · ');

  const logoHtml = branding.logoDataUri
    ? `<img class="brand-logo" src="${escapeHtml(branding.logoDataUri)}" alt="${escapeHtml(companyDisplay)}" />`
    : '';

  const issuedFormatted = formatUtcTimestamp(identity.issuedAt);
  const eventDate = formatDocumentDate(p.event.date);

  const identityCard = `<section class="identity-card" aria-label="Agreement identity">
  <div class="meta-grid">
    <div class="meta-item"><span class="meta-label">Agreement ID</span><span class="meta-value">${escapeHtml(identity.agreementId)}</span></div>
    <div class="meta-item"><span class="meta-label">Quotation Reference</span><span class="meta-value">${escapeHtml(identity.quotationReference)}</span></div>
    <div class="meta-item"><span class="meta-label">Commercial Version</span><span class="meta-value">v${escapeHtml(String(identity.commercialVersion))}</span></div>
    <div class="meta-item"><span class="meta-label">Issued At</span><span class="meta-value">${escapeHtml(issuedFormatted)}</span></div>
  </div>
</section>`;

  const eventCard = `<section class="event-card" aria-label="Customer and event details">
  <div class="meta-grid">
    <div class="meta-item"><span class="meta-label">Customer</span><span class="meta-value">${escapeHtml(p.customer.name)}</span></div>
    <div class="meta-item"><span class="meta-label">Event Type</span><span class="meta-value">${escapeHtml(p.event.type)}</span></div>
    ${eventDate ? `<div class="meta-item"><span class="meta-label">Event Date</span><span class="meta-value">${escapeHtml(eventDate)}</span></div>` : ''}
    ${cleanOptionalText(p.event.venue) ? `<div class="meta-item"><span class="meta-label">Venue</span><span class="meta-value">${escapeHtml(p.event.venue)}</span></div>` : ''}
    <div class="meta-item"><span class="meta-label">Guest Count</span><span class="meta-value">${escapeHtml(String(p.event.guestCount))}</span></div>
  </div>
</section>`;

  const sectionsHtml = p.sections
    .map(sec => renderSectionHtml(sec, 1, packagesById, multiPackage, renderedPackageScopeIds, resolvedImages))
    .join('');

  const unsectionedHtml = p.unsectionedEntries.length
    ? `<section class="presentation-section level-1">${p.sections.length > 0 ? '<h2 class="root-heading">Additional Items &amp; Services</h2>' : ''}${renderEntriesHtml(p.unsectionedEntries, packagesById, multiPackage, renderedPackageScopeIds, resolvedImages)}</section>`
    : '';

  const fallbackPackageScopes = p.commercialPackages
    .filter(pkg => (pkg.serviceDetails != null || (pkg.referenceImages?.length ?? 0) > 0) && !renderedPackageScopeIds.has(pkg.id))
    .map(pkg => {
      renderedPackageScopeIds.add(pkg.id);
      const badge = multiPackage ? ` <span class="pkg-badge">[${escapeHtml(pkg.displayReference)}]</span>` : '';
      return `<div class="entry-block entry-package" data-package-fallback="${escapeHtml(pkg.id)}"><div class="entry-title">${escapeHtml(pkg.name)}${badge}</div>${renderServiceDetailsHtml(pkg.serviceDetails)}${renderReferenceImagesHtml(pkg.referenceImages, resolvedImages)}</div>`;
    })
    .join('');
  const fallbackSectionHtml = fallbackPackageScopes
    ? `<section class="presentation-section level-1"><h2 class="root-heading">Package Scope Details</h2>${fallbackPackageScopes}</section>`
    : '';

  const legendHtml = renderPackageLegendHtml(p.commercialPackages);

  const summary = p.commercialSummary;
  const commercialRowsHtml = summary.rows.map(row => renderCommercialRowHtml(row, packagesById, multiPackage)).join('');

  const hasDiscount = Number(summary.discount) > 0;
  const hasExtra = Number(summary.extraCharges) > 0;
  const hasGst = Number(summary.gst) > 0 || Number(summary.gstPercent) > 0;

  const totalsRows = [
    `<div class="total-row"><span>Subtotal</span><span>${escapeHtml(formatInrString(summary.subtotal))}</span></div>`,
    hasDiscount ? `<div class="total-row"><span>Discount</span><span>− ${escapeHtml(formatInrString(summary.discount))}</span></div>` : '',
    hasExtra ? `<div class="total-row"><span>Additional Charges</span><span>+ ${escapeHtml(formatInrString(summary.extraCharges))}</span></div>` : '',
    hasDiscount || hasExtra ? `<div class="total-row"><span>Taxable Amount</span><span>${escapeHtml(formatInrString(summary.taxable))}</span></div>` : '',
    hasGst ? `<div class="total-row"><span>GST (${escapeHtml(summary.gstPercent)}%)</span><span>${escapeHtml(formatInrString(summary.gst))}</span></div>` : '',
    `<div class="grand-total-row"><span class="grand-total-label">Agreement Total</span><span class="grand-total-value">${escapeHtml(formatInrString(summary.total))}</span></div>`,
  ].join('');

  const notesClean = cleanOptionalText(p.terms.notes);
  const hasApplicableTerms = applicableTerms.source !== 'EXPLICIT_NONE' && applicableTerms.content.trim().length > 0;
  const termsSectionHtml =
    notesClean || hasApplicableTerms
      ? `<section class="terms-section" aria-label="Customer notes and applicable agreement terms">
  <h2 class="root-heading">Notes &amp; Applicable Agreement Terms</h2>
  ${notesClean ? `<div class="terms-box"><div class="scope-label">Customer Notes</div><p class="plain-text">${escapeHtml(notesClean)}</p></div>` : ''}
  ${hasApplicableTerms ? `<div class="terms-box" data-terms-source="${escapeHtml(applicableTerms.source)}"><div class="scope-label">Applicable Terms &amp; Conditions</div><p class="plain-text">${escapeHtml(applicableTerms.content)}</p></div>` : ''}
</section>`
      : '';

  const noticeHtml = cleanOptionalText(options?.sampleNotice)
    ? `<div class="sample-notice">${escapeHtml(cleanOptionalText(options?.sampleNotice)!)}</div>`
    : '';

  const footerMeta = [companyDisplay, cleanOptionalText(branding.contact), cleanOptionalText(branding.website), `Agreement ID: ${identity.agreementId}`]
    .filter(Boolean)
    .join(' · ');

  const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<title>Service Agreement — ${escapeHtml(identity.quotationReference)} (${escapeHtml(identity.agreementId)})</title>
<style>${buildAgreementStyles()}</style>
</head>
<body>
<main class="document-sheet">
  ${noticeHtml}
  <header class="doc-header">
    <div class="brand-block">
      ${logoHtml}
      <div class="brand-text">
        <h1 class="company-name">${escapeHtml(companyDisplay)}</h1>
        ${showLegal ? `<p class="company-legal">${escapeHtml(legalName!)}</p>` : ''}
        ${tagline ? `<p class="company-tagline">${escapeHtml(tagline)}</p>` : ''}
        ${contactLine ? `<p class="company-meta">${escapeHtml(contactLine)}</p>` : ''}
      </div>
    </div>
    <div class="doc-title-block">
      <div class="doc-type">AGREEMENT</div>
      <div class="doc-ref">${escapeHtml(identity.quotationReference)}</div>
      <p class="doc-date">Issued: ${escapeHtml(issuedFormatted)}</p>
    </div>
  </header>

  ${identityCard}
  ${eventCard}
  ${sectionsHtml}
  ${unsectionedHtml}
  ${fallbackSectionHtml}
  ${legendHtml}

  <section class="presentation-section" aria-label="Commercial summary">
    <h2 class="root-heading">Commercial Summary</h2>
    <div class="table-scroll">
      <table class="commercial-table">
        <thead>
          <tr>
            <th>Particulars</th>
            <th class="num">Qty</th>
            <th>Unit</th>
            <th class="num">Rate</th>
            <th class="num">Amount</th>
          </tr>
        </thead>
        <tbody>${commercialRowsHtml}</tbody>
      </table>
    </div>
    <div class="totals-wrapper"><div class="totals-box">${totalsRows}</div></div>
  </section>

  ${termsSectionHtml}

  <footer class="doc-footer">${escapeHtml(footerMeta)}</footer>
</main>
</body>
</html>`;

  return { html };
}
