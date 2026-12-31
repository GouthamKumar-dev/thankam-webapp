import { createHash } from 'crypto';
import type { AgreementPresentationV1 } from './agreement-snapshot-v2';
import type { CustomerServiceDetails } from './quotation-customer-presentation';
import { cleanOptionalText, formatDocumentDate, formatInrString } from './quotation-document-tokens';

export interface VerificationFailure {
  readonly category: 'IDENTITY' | 'METADATA' | 'BRANDING' | 'HIERARCHY' | 'MENU' | 'SCOPE' | 'COMMERCIAL' | 'TOTALS' | 'TERMS' | 'PRIVACY' | 'SECURITY' | 'STRUCTURE';
  readonly message: string;
}

export interface VerificationLimitation {
  readonly guarantee: string;
  readonly reason: string;
}

export interface AgreementVerificationCounts {
  readonly headings: { expected: number; actual: number };
  readonly menuOccurrences: { expected: number; actual: number };
  readonly packageScopeOccurrences: { expected: number; actual: number };
  readonly serviceDetailsBlocks: { expected: number; actual: number };
  readonly commercialRows: { expected: number; actual: number };
  readonly totalsRows: { expected: number; actual: number };
}

export interface AgreementHtmlVerificationResult {
  readonly status: 'VERIFIED' | 'FAILED' | 'PARTIAL_UNVERIFIED';
  readonly failures: VerificationFailure[];
  readonly unverified: VerificationLimitation[];
  readonly counts: AgreementVerificationCounts;
  readonly actualExtraction?: {
    docType: string;
    companyName: string;
    legalName: string | null;
    tagline: string | null;
    companyMeta: string;
    logoSha256: string | null;
    footerMeta: string;
    metaPairCount: number;
    headings: Array<{ sectionId: string | null; parentSectionId: string | null; title: string; level: 1 | 2; description: string | null }>;
    menuOccurrenceCount: number;
    serviceScopeBlockCount: number;
    packageScopeBlockCount: number;
    commercialRowCount: number;
    totalsRowCount: number;
    applicableTermsBoxCount: number;
  };
}

export interface ExpectedAgreementManifest {
  readonly agreementId: string;
  readonly quotationReference: string;
  readonly commercialVersionLabel: string;
  readonly issuedAtUtc: string;
  readonly customerName: string;
  readonly eventType: string;
  readonly eventDate: string | null;
  readonly venue: string | null;
  readonly guestCount: string;
  readonly brandingName: string;
  readonly branding: {
    readonly name: string;
    readonly legalName: string | null;
    readonly tagline: string | null;
    readonly contactLine: string;
    readonly logoSha256: string | null;
  };
  readonly brandingContactLineParts: string[];
  readonly footerMeta: string;
  readonly orderedSectionHeadings: Array<{
    readonly sectionId: string | null;
    readonly parentSectionId: string | null;
    readonly structuralPath: string;
    readonly parentPath: string | null;
    readonly title: string;
    readonly level: 1 | 2;
    readonly description: string | null;
  }>;
  readonly orderedMenuOccurrences: Array<{
    readonly entryId: string;
    readonly name: string;
    readonly packageRef: string | null;
    readonly sectionId: string | null;
    readonly sectionPath: string;
    readonly sectionTitle: string | null;
  }>;
  readonly serviceScopeEntries: Array<{
    readonly entryId: string | null;
    readonly fallbackPackageId: string | null;
    readonly ownerName: string;
    readonly expectedTitle: string;
    readonly kind: 'PACKAGE' | 'ITEM' | 'SERVICE';
    readonly packageRef: string | null;
    readonly sectionId: string | null;
    readonly sectionPath: string;
    readonly sectionTitle: string | null;
    readonly details: CustomerServiceDetails | null;
  }>;
  readonly packageLegendEntries: string[];
  readonly packageScopeCount: number;
  readonly commercialRows: Array<{
    readonly rowId: string;
    readonly particulars: string;
    readonly quantity: string;
    readonly unit: string;
    readonly rate: string;
    readonly amount: string;
  }>;
  readonly totals: Array<{ label: string; value: string }>;
  readonly customerNotes: string | null;
  readonly applicableTerms: AgreementPresentationV1['applicableTerms'];
}

function formatUtcTimestamp(iso: string): string {
  const d = new Date(iso);
  const yyyy = d.getUTCFullYear();
  const mm = String(d.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(d.getUTCDate()).padStart(2, '0');
  const hh = String(d.getUTCHours()).padStart(2, '0');
  const mi = String(d.getUTCMinutes()).padStart(2, '0');
  const ss = String(d.getUTCSeconds()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd} ${hh}:${mi}:${ss} UTC`;
}

function computeDataUriSha256(dataUri: string | null | undefined): string | null {
  if (!dataUri) return null;
  const m = /^data:image\/(?:png|jpeg);base64,([A-Za-z0-9+/=]+)$/.exec(dataUri.trim());
  if (!m) return null;
  return createHash('sha256').update(Buffer.from(m[1], 'base64')).digest('hex');
}

export function decodeHtmlEntities(text: string): string {
  return text
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'");
}

function stripTags(raw: string): string {
  return decodeHtmlEntities(raw.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim());
}

function stripTagsExact(raw: string): string {
  return decodeHtmlEntities(raw.replace(/<[^>]+>/g, ''));
}

export function buildExpectedAgreementManifest(agreement: AgreementPresentationV1): ExpectedAgreementManifest {
  const { identity, presentation: p, branding, applicableTerms } = agreement;
  const packagesById = new Map(p.commercialPackages.map(pkg => [pkg.id, pkg]));
  const multiPackage = p.commercialPackages.length > 1;

  const orderedSectionHeadings: Array<{
    sectionId: string | null;
    parentSectionId: string | null;
    structuralPath: string;
    parentPath: string | null;
    title: string;
    level: 1 | 2;
    description: string | null;
  }> = [];
  const orderedMenuOccurrences: Array<{
    entryId: string;
    name: string;
    packageRef: string | null;
    sectionId: string | null;
    sectionPath: string;
    sectionTitle: string | null;
  }> = [];
  const serviceScopeEntries: Array<{
    entryId: string | null;
    fallbackPackageId: string | null;
    ownerName: string;
    expectedTitle: string;
    kind: 'PACKAGE' | 'ITEM' | 'SERVICE';
    packageRef: string | null;
    sectionId: string | null;
    sectionPath: string;
    sectionTitle: string | null;
    details: CustomerServiceDetails | null;
  }> = [];
  const seenPkgIds = new Set<string>();
  let packageScopeCount = 0;

  const visitEntries = (entries: typeof p.unsectionedEntries, sectionId: string | null, sectionPath: string, sectionTitle: string | null) => {
    for (const entry of entries) {
      if (entry.kind === 'INCLUDED_DISH') {
        const pkg = entry.packageId ? packagesById.get(entry.packageId) : undefined;
        orderedMenuOccurrences.push({
          entryId: entry.id,
          name: entry.name,
          packageRef: multiPackage && pkg ? pkg.displayReference : null,
          sectionId,
          sectionPath,
          sectionTitle,
        });
      } else if (entry.kind === 'PACKAGE') {
        const pkg = entry.packageId ? packagesById.get(entry.packageId) : undefined;
        const pkgRef = multiPackage && pkg ? pkg.displayReference : null;
        const modeTag = pkg?.pricingMode === 'FIXED' ? ' Fixed Package' : pkg ? ' Per-Person Package' : '';
        const hasScope = Boolean(pkg && pkg.serviceDetails && !seenPkgIds.has(pkg.id));
        if (hasScope && pkg) {
          seenPkgIds.add(pkg.id);
          packageScopeCount += 1;
        }
        serviceScopeEntries.push({
          entryId: entry.id,
          fallbackPackageId: null,
          ownerName: entry.name,
          expectedTitle: `${entry.name}${pkgRef ? ` [${pkgRef}]` : ''}${modeTag}`,
          kind: 'PACKAGE',
          packageRef: pkgRef,
          sectionId,
          sectionPath,
          sectionTitle,
          details: hasScope && pkg ? pkg.serviceDetails : null,
        });
      } else if (entry.kind === 'ITEM' || entry.kind === 'SERVICE') {
        serviceScopeEntries.push({
          entryId: entry.id,
          fallbackPackageId: null,
          ownerName: entry.name,
          expectedTitle: entry.name,
          kind: entry.kind,
          packageRef: null,
          sectionId,
          sectionPath,
          sectionTitle,
          details: entry.serviceDetails ?? null,
        });
      }
    }
  };

  p.sections.forEach((root, rIdx) => {
    const rPath = `R${rIdx + 1}`;
    orderedSectionHeadings.push({
      sectionId: root.id,
      parentSectionId: null,
      structuralPath: rPath,
      parentPath: null,
      title: root.title,
      level: 1,
      description: cleanOptionalText(root.description),
    });
    visitEntries(root.entries, root.id, rPath, root.title);
    root.children.forEach((child, cIdx) => {
      const cPath = `${rPath}>C${cIdx + 1}`;
      orderedSectionHeadings.push({
        sectionId: child.id,
        parentSectionId: root.id,
        structuralPath: cPath,
        parentPath: rPath,
        title: child.title,
        level: 2,
        description: cleanOptionalText(child.description),
      });
      visitEntries(child.entries, child.id, cPath, child.title);
    });
  });

  if (p.unsectionedEntries.length > 0) {
    const unsecTitle = p.sections.length > 0 ? 'Additional Items & Services' : null;
    if (unsecTitle) {
      orderedSectionHeadings.push({
        sectionId: null,
        parentSectionId: null,
        structuralPath: 'UNSECTIONED',
        parentPath: null,
        title: unsecTitle,
        level: 1,
        description: null,
      });
    }
    visitEntries(p.unsectionedEntries, null, 'UNSECTIONED', unsecTitle);
  }
  for (const pkg of p.commercialPackages) {
    if (pkg.serviceDetails && !seenPkgIds.has(pkg.id)) {
      seenPkgIds.add(pkg.id);
      packageScopeCount += 1;
      const pkgRef = multiPackage ? pkg.displayReference : null;
      serviceScopeEntries.push({
        entryId: null,
        fallbackPackageId: pkg.id,
        ownerName: pkg.name,
        expectedTitle: `${pkg.name}${pkgRef ? ` [${pkgRef}]` : ''}`,
        kind: 'PACKAGE',
        packageRef: pkgRef,
        sectionId: null,
        sectionPath: 'PACKAGE_FALLBACK',
        sectionTitle: 'Package Scope Details',
        details: pkg.serviceDetails,
      });
    }
  }

  const packageLegendEntries = multiPackage
    ? p.commercialPackages.map(pkg => {
        const unitText = cleanOptionalText(pkg.unit);
        const qtyUnit = unitText ? `${pkg.quantity} ${unitText}` : pkg.quantity;
        const mode = pkg.pricingMode === 'FIXED' ? 'Fixed' : 'Per person';
        return `[${pkg.displayReference}] ${pkg.name} (${qtyUnit} · ${mode})`;
      })
    : [];

  const s = p.commercialSummary;
  const hasDiscount = Number(s.discount) > 0;
  const hasExtra = Number(s.extraCharges) > 0;
  const hasGst = Number(s.gst) > 0 || Number(s.gstPercent) > 0;
  const totals: Array<{ label: string; value: string }> = [
    { label: 'Subtotal', value: formatInrString(s.subtotal) },
    ...(hasDiscount ? [{ label: 'Discount', value: `− ${formatInrString(s.discount)}` }] : []),
    ...(hasExtra ? [{ label: 'Additional Charges', value: `+ ${formatInrString(s.extraCharges)}` }] : []),
    ...(hasDiscount || hasExtra ? [{ label: 'Taxable Amount', value: formatInrString(s.taxable) }] : []),
    ...(hasGst ? [{ label: `GST (${s.gstPercent}%)`, value: formatInrString(s.gst) }] : []),
    { label: 'Agreement Total', value: formatInrString(s.total) },
  ];

  const brandingName = cleanOptionalText(branding.name) ?? 'Thankam Events';
  const rawLegal = cleanOptionalText(branding.legalName);
  const legalName = rawLegal && rawLegal !== brandingName ? rawLegal : null;
  const tagline = cleanOptionalText(branding.tagline);
  const brandingContactLineParts = [
    cleanOptionalText(branding.address),
    cleanOptionalText(branding.contact),
    cleanOptionalText(branding.altContact),
    cleanOptionalText(branding.email),
    cleanOptionalText(branding.website),
    cleanOptionalText(branding.gstNumber) ? `GSTIN: ${cleanOptionalText(branding.gstNumber)}` : null,
  ].filter((x): x is string => Boolean(x));

  const footerMeta = [brandingName, cleanOptionalText(branding.contact), cleanOptionalText(branding.website), `Agreement ID: ${identity.agreementId}`]
    .filter(Boolean)
    .join(' · ');

  return {
    agreementId: identity.agreementId,
    quotationReference: identity.quotationReference,
    commercialVersionLabel: `v${identity.commercialVersion}`,
    issuedAtUtc: formatUtcTimestamp(identity.issuedAt),
    customerName: p.customer.name,
    eventType: p.event.type,
    eventDate: formatDocumentDate(p.event.date),
    venue: cleanOptionalText(p.event.venue),
    guestCount: String(p.event.guestCount),
    brandingName,
    branding: {
      name: brandingName,
      legalName,
      tagline,
      contactLine: brandingContactLineParts.join(' · '),
      logoSha256: computeDataUriSha256(branding.logoDataUri),
    },
    brandingContactLineParts,
    footerMeta,
    orderedSectionHeadings,
    orderedMenuOccurrences,
    serviceScopeEntries,
    packageLegendEntries,
    packageScopeCount,
    commercialRows: s.rows.map(r => {
      const pkg = r.packageId ? packagesById.get(r.packageId) : undefined;
      const pkgRef = multiPackage && pkg ? pkg.displayReference : null;
      const isFixed = pkg?.pricingMode === 'FIXED';
      return {
        rowId: r.id,
        particulars: `${r.name}${pkgRef ? ` [${pkgRef}]` : ''}${isFixed ? ' (Fixed)' : ''}`,
        quantity: r.quantity,
        unit: cleanOptionalText(r.unit) ?? '',
        rate: formatInrString(r.rate),
        amount: formatInrString(r.amount),
      };
    }),
    totals,
    customerNotes: cleanOptionalText(p.terms.notes),
    applicableTerms,
  };
}

export interface ExtractedAgreementHtml {
  readonly docType: string;
  readonly companyName: string;
  readonly legalName: string | null;
  readonly tagline: string | null;
  readonly companyMeta: string;
  readonly headerImageCount: number;
  readonly logoSha256: string | null;
  readonly logoSrcValid: boolean;
  readonly footerMeta: string;
  readonly footerCount: number;
  readonly identityCardCount: number;
  readonly eventCardCount: number;
  readonly commercialSummaryCount: number;
  readonly commercialTableCount: number;
  readonly termsSectionCount: number;
  readonly unexpectedMainRemainder: string;
  readonly unexpectedTermsRemainder: string;
  readonly metaPairs: Array<{ label: string; value: string }>;
  readonly headings: Array<{
    sectionId: string | null;
    parentSectionId: string | null;
    title: string;
    level: 1 | 2;
    description: string | null;
  }>;
  readonly menuOccurrences: Array<{ text: string; sectionId: string | null; sectionTitle: string | null }>;
  readonly entryBlocks: Array<{
    entryId: string | null;
    fallbackPackageId: string | null;
    title: string;
    sectionId: string | null;
    parentSectionId: string | null;
    sectionTitle: string | null;
    isPackageScope: boolean;
    serviceDetailsText: string;
    serviceDescription: string | null;
    specRows: Array<{ label: string; value: string }>;
    compHeaders: string[];
    compRows: string[][];
    inclusions: string[];
    exclusions: string[];
    customerNote: string | null;
  }>;
  readonly legendHasScope: boolean;
  readonly commercialRows: Array<{ rowId: string | null; particulars: string; qty: string; unit: string; rate: string; amount: string }>;
  readonly totals: Array<{ label: string; value: string }>;
  readonly customerNotes: string | null;
  readonly applicableTermsBoxes: Array<{ sourceAttr: string | null; content: string }>;
  readonly bodyText: string;
  readonly textOutsideTermsBoxes: string;
}

function extractMainInner(html: string): string {
  const m = /<main class="document-sheet">([\s\S]*?)<\/main>/i.exec(html);
  return m ? m[1] : '';
}

function extractTopLevelSectionBlocks(scopeHtml: string): Array<{
  sectionId: string | null;
  parentSectionId: string | null;
  level: 1 | 2;
  title: string;
  allHeadings: Array<{ level: 1 | 2; title: string }>;
  description: string | null;
  start: number;
  end: number;
}> {
  const results: Array<{
    sectionId: string | null;
    parentSectionId: string | null;
    level: 1 | 2;
    title: string;
    allHeadings: Array<{ level: 1 | 2; title: string }>;
    description: string | null;
    start: number;
    end: number;
  }> = [];
  const tokenRe = /<section\b([^>]*)>|<\/section>/gi;
  const stack: Array<{
    sectionId: string | null;
    parentSectionId: string | null;
    level: 1 | 2;
    start: number;
    openEnd: number;
  }> = [];
  let m: RegExpExecArray | null;
  while ((m = tokenRe.exec(scopeHtml)) !== null) {
    if (m[0].toLowerCase().startsWith('<section')) {
      const attrs = m[1] ?? '';
      const idM = /data-section-id="([^"]*)"/.exec(attrs);
      const lvlM = /level-([12])/.exec(attrs);
      const sectionId = idM ? decodeHtmlEntities(idM[1]) : null;
      const parentSectionId = stack.length > 0 ? stack[stack.length - 1].sectionId : null;
      const level: 1 | 2 = lvlM?.[1] === '2' ? 2 : 1;
      stack.push({ sectionId, parentSectionId, level, start: m.index, openEnd: m.index + m[0].length });
    } else {
      const top = stack.pop();
      if (!top) continue;
      const inner = scopeHtml.slice(top.openEnd, m.index);
      // Strip nested child <section> blocks when scanning this section's direct headings & description
      const directHtml = inner.replace(/<section\b[\s\S]*<\/section>/i, '');
      const allHeadings = [...directHtml.matchAll(/<h([23]) class="(?:root|child)-heading">([\s\S]*?)<\/h[23]>/g)].map(hm => ({
        level: (hm[1] === '2' ? 1 : 2) as 1 | 2,
        title: stripTags(hm[2]),
      }));
      const headM = /^<(?:h2|h3) class="(?:root|child)-heading">([\s\S]*?)<\/h[23]>/.exec(directHtml.trimStart());
      const title = headM ? stripTags(headM[1]) : (allHeadings[0]?.title ?? '');
      const afterHead = headM ? directHtml.trimStart().slice(headM[0].length) : directHtml;
      const descM = /^<p class="section-desc">([\s\S]*?)<\/p>/.exec(afterHead.trimStart());
      const description = descM ? stripTags(descM[1]) : null;
      results.push({
        sectionId: top.sectionId,
        parentSectionId: top.parentSectionId,
        level: top.level,
        title,
        allHeadings,
        description,
        start: top.start,
        end: m.index + m[0].length,
      });
    }
  }
  return results.sort((a, b) => a.start - b.start);
}

export function extractAgreementHtmlStructured(html: string): ExtractedAgreementHtml {
  const withoutHead = html.replace(/<head>[\s\S]*?<\/head>/i, '');
  const withoutImgsForText = withoutHead.replace(/<img\b[^>]*>/gi, '');
  const bodyText = stripTags(withoutImgsForText);
  const textOutsideTermsBoxes = stripTags(
    withoutImgsForText.replace(/<div class="terms-box" data-terms-source="[^"]*"><div class="scope-label">[\s\S]*?<\/div><p class="plain-text">[\s\S]*?<\/p><\/div>/g, ''),
  );

  const headerM = /<header class="doc-header">([\s\S]*?)<\/header>/.exec(withoutHead);
  const headerHtml = headerM ? headerM[1] : '';
  const headerImgs = [...headerHtml.matchAll(/<img\b([^>]*)>/gi)];
  const headerImageCount = headerImgs.length;
  let logoSha256: string | null = null;
  let logoSrcValid = true;
  if (headerImgs.length === 1) {
    const srcM = /src="([^"]*)"/.exec(headerImgs[0][1]);
    const src = srcM ? decodeHtmlEntities(srcM[1]) : '';
    const sha = computeDataUriSha256(src);
    if (sha) logoSha256 = sha;
    else logoSrcValid = false;
  } else if (headerImgs.length > 1) {
    logoSrcValid = false;
  }

  const docTypeM = /<div class="doc-type">([\s\S]*?)<\/div>/.exec(withoutHead);
  const docType = docTypeM ? stripTags(docTypeM[1]) : '';
  const compNameM = /<h1 class="company-name">([\s\S]*?)<\/h1>/.exec(withoutHead);
  const companyName = compNameM ? stripTags(compNameM[1]) : '';
  const legalM = /<p class="company-legal">([\s\S]*?)<\/p>/.exec(withoutHead);
  const legalName = legalM ? stripTags(legalM[1]) : null;
  const taglineM = /<p class="company-tagline">([\s\S]*?)<\/p>/.exec(withoutHead);
  const tagline = taglineM ? stripTags(taglineM[1]) : null;
  const compMetaM = /<p class="company-meta">([\s\S]*?)<\/p>/.exec(withoutHead);
  const companyMeta = compMetaM ? stripTags(compMetaM[1]) : '';

  const footers = [...withoutHead.matchAll(/<footer class="doc-footer">([\s\S]*?)<\/footer>/g)];
  const footerCount = footers.length;
  const footerMeta = footers[0] ? stripTags(footers[0][1]) : '';

  const identityCardCount = [...withoutHead.matchAll(/<section class="identity-card"[^>]*>/g)].length;
  const eventCardCount = [...withoutHead.matchAll(/<section class="event-card"[^>]*>/g)].length;
  const commercialSummaryCount = [...withoutHead.matchAll(/<section class="presentation-section" aria-label="Commercial summary">/g)].length;
  const commercialTableCount = [...withoutHead.matchAll(/<table class="commercial-table">/g)].length;
  const termsSectionCount = [...withoutHead.matchAll(/<section class="terms-section"[^>]*>/g)].length;

  const metaPairs = [
    ...withoutHead.matchAll(/<div class="meta-item"><span class="meta-label">([\s\S]*?)<\/span><span class="meta-value">([\s\S]*?)<\/span><\/div>/g),
  ].map(m => ({ label: stripTags(m[1]), value: stripTags(m[2]) }));

  const scopeRegionMatch = /<section class="event-card"[\s\S]*?<\/section>([\s\S]*?)<section class="presentation-section" aria-label="Commercial summary">/.exec(withoutHead);
  const scopeHtml = scopeRegionMatch ? scopeRegionMatch[1] : '';

  const sectionBlocks = extractTopLevelSectionBlocks(scopeHtml);
  const headings: ExtractedAgreementHtml['headings'] = [];
  for (const sb of sectionBlocks) {
    if (sb.title === 'Package Scope Details') continue;
    if (sb.allHeadings.length > 0) {
      for (let hi = 0; hi < sb.allHeadings.length; hi++) {
        headings.push({
          sectionId: sb.sectionId,
          parentSectionId: sb.parentSectionId,
          title: sb.allHeadings[hi].title,
          level: sb.allHeadings[hi].level,
          description: hi === 0 ? sb.description : null,
        });
      }
    }
  }

  const findOwningSection = (offset: number) => {
    let owner: (typeof sectionBlocks)[number] | null = null;
    for (const sb of sectionBlocks) {
      if (offset >= sb.start && offset <= sb.end) {
        if (!owner || sb.start >= owner.start) owner = sb;
      }
    }
    return owner;
  };

  const menuOccurrences: Array<{ text: string; sectionId: string | null; sectionTitle: string | null }> = [];
  for (const gm of scopeHtml.matchAll(/<ul class="dish-grid">([\s\S]*?)<\/ul>/g)) {
    const owner = findOwningSection(gm.index ?? 0);
    for (const li of gm[1].matchAll(/<li>([\s\S]*?)<\/li>/g)) {
      menuOccurrences.push({
        text: stripTags(li[1]),
        sectionId: owner?.sectionId ?? null,
        sectionTitle: owner?.title || null,
      });
    }
  }

  const entryBlocks: ExtractedAgreementHtml['entryBlocks'] = [];
  const entryMarker = /<div class="entry-block[^"]*"([^>]*)>/g;
  let em: RegExpExecArray | null;
  while ((em = entryMarker.exec(scopeHtml)) !== null) {
    const attrs = em[1] ?? '';
    const entryIdM = /data-entry-id="([^"]*)"/.exec(attrs);
    const fbPkgM = /data-package-fallback="([^"]*)"/.exec(attrs);
    const owner = findOwningSection(em.index ?? 0);

    let depth = 1;
    let pos = em.index + em[0].length;
    while (pos < scopeHtml.length && depth > 0) {
      const nextOpen = scopeHtml.indexOf('<div', pos);
      const nextClose = scopeHtml.indexOf('</div>', pos);
      if (nextClose < 0) break;
      if (nextOpen >= 0 && nextOpen < nextClose) {
        depth += 1;
        pos = nextOpen + 4;
      } else {
        depth -= 1;
        if (depth === 0) {
          const inner = scopeHtml.slice(em.index + em[0].length, nextClose);
          const titleM = /<div class="entry-title">([\s\S]*?)<\/div>/.exec(inner);
          const title = titleM ? stripTags(titleM[1]) : '';
          const sdIdx = inner.indexOf('<div class="service-details">');
          const sdHtml = sdIdx >= 0 ? inner.slice(sdIdx) : '';
          const serviceDetailsText = sdIdx >= 0 ? stripTags(sdHtml) : '';

          const sDescM = /<p class="service-desc">([\s\S]*?)<\/p>/.exec(sdHtml);
          const serviceDescription = sDescM ? stripTags(sDescM[1]) : null;

          const specTableM = /<table class="scope-table spec-table">[\s\S]*?<tbody>([\s\S]*?)<\/tbody>/.exec(sdHtml);
          const specRows = specTableM
            ? [...specTableM[1].matchAll(/<tr><th[^>]*>([\s\S]*?)<\/th><td[^>]*>([\s\S]*?)<\/td><\/tr>/g)].map(r => ({
                label: stripTags(r[1]),
                value: stripTags(r[2]),
              }))
            : [];

          const compBlockM = /<div class="scope-label">Included Components<\/div><div class="table-scroll"><table class="scope-table"><thead><tr>([\s\S]*?)<\/tr><\/thead><tbody>([\s\S]*?)<\/tbody>/.exec(sdHtml);
          const compHeaders = compBlockM
            ? [...compBlockM[1].matchAll(/<th[^>]*>([\s\S]*?)<\/th>/g)].map(th => stripTags(th[1]))
            : [];
          const compRows = compBlockM
            ? [...compBlockM[2].matchAll(/<tr>([\s\S]*?)<\/tr>/g)].map(tr =>
                [...tr[1].matchAll(/<td[^>]*>([\s\S]*?)<\/td>/g)].map(td => stripTags(td[1])),
              )
            : [];

          const incM = /<div class="inc-box">[\s\S]*?<ul class="bullet-list">([\s\S]*?)<\/ul>/.exec(sdHtml);
          const inclusions = incM ? [...incM[1].matchAll(/<li>([\s\S]*?)<\/li>/g)].map(li => stripTags(li[1])) : [];

          const excM = /<div class="exc-box">[\s\S]*?<ul class="bullet-list">([\s\S]*?)<\/ul>/.exec(sdHtml);
          const exclusions = excM ? [...excM[1].matchAll(/<li>([\s\S]*?)<\/li>/g)].map(li => stripTags(li[1])) : [];

          const noteM = /<div class="customer-note-callout">[\s\S]*?<p class="plain-text">([\s\S]*?)<\/p>/.exec(sdHtml);
          const customerNote = noteM ? stripTags(noteM[1]) : null;

          const isPackageScope =
            serviceDetailsText.length > 0 &&
            (em[0].includes('entry-package') || owner?.title === 'Package Scope Details');

          entryBlocks.push({
            entryId: entryIdM ? decodeHtmlEntities(entryIdM[1]) : null,
            fallbackPackageId: fbPkgM ? decodeHtmlEntities(fbPkgM[1]) : null,
            title,
            sectionId: owner?.sectionId ?? null,
            parentSectionId: owner?.parentSectionId ?? null,
            sectionTitle: owner?.title || null,
            isPackageScope,
            serviceDetailsText,
            serviceDescription,
            specRows,
            compHeaders,
            compRows,
            inclusions,
            exclusions,
            customerNote,
          });
          break;
        }
        pos = nextClose + 6;
      }
    }
  }

  const legendM = /<div class="package-legend">[\s\S]*?<\/div>/.exec(scopeHtml);
  const legendHasScope = Boolean(legendM && legendM[0].includes('service-details'));

  const commTableM = /<table class="commercial-table">[\s\S]*?<tbody>([\s\S]*?)<\/tbody>/.exec(withoutHead);
  const commercialRows = commTableM
    ? [...commTableM[1].matchAll(/<tr([^>]*)>([\s\S]*?)<\/tr>/g)].map(tr => {
        const ridM = /data-row-id="([^"]*)"/.exec(tr[1]);
        const cells = [...tr[2].matchAll(/<td[^>]*>([\s\S]*?)<\/td>/g)].map(td => stripTags(td[1]));
        return {
          rowId: ridM ? decodeHtmlEntities(ridM[1]) : null,
          particulars: cells[0] ?? '',
          qty: cells[1] ?? '',
          unit: cells[2] ?? '',
          rate: cells[3] ?? '',
          amount: cells[4] ?? '',
        };
      })
    : [];

  const totals = [
    ...[...withoutHead.matchAll(/<div class="total-row"><span>([\s\S]*?)<\/span><span>([\s\S]*?)<\/span><\/div>/g)].map(m => ({
      label: stripTags(m[1]),
      value: stripTags(m[2]),
    })),
    ...[...withoutHead.matchAll(/<div class="grand-total-row"><span class="grand-total-label">([\s\S]*?)<\/span><span class="grand-total-value">([\s\S]*?)<\/span><\/div>/g)].map(
      m => ({ label: stripTags(m[1]), value: stripTags(m[2]) }),
    ),
  ];

  const termsSecM = /<section class="terms-section"[^>]*>([\s\S]*?)<\/section>/.exec(withoutHead);
  let customerNotes: string | null = null;
  const applicableTermsBoxes: Array<{ sourceAttr: string | null; content: string }> = [];
  let unexpectedTermsRemainder = '';
  if (termsSecM) {
    let rem = termsSecM[1].replace(/<h2 class="root-heading">Notes &amp; Applicable Agreement Terms<\/h2>/, '');
    for (const box of termsSecM[1].matchAll(/<div class="terms-box"([^>]*)><div class="scope-label">([\s\S]*?)<\/div><p class="plain-text">([\s\S]*?)<\/p><\/div>/g)) {
      const attrs = box[1];
      const lbl = stripTags(box[2]);
      const valExact = stripTagsExact(box[3]);
      if (lbl === 'Customer Notes') customerNotes = valExact;
      if (lbl === 'Applicable Terms & Conditions') {
        const srcM = /data-terms-source="([^"]*)"/.exec(attrs);
        applicableTermsBoxes.push({ sourceAttr: srcM ? decodeHtmlEntities(srcM[1]) : null, content: valExact });
      }
      rem = rem.replace(box[0], '');
    }
    unexpectedTermsRemainder = rem.trim();
  }

  // Check for unexpected top-level content inside <main class="document-sheet">
  let mainRem = extractMainInner(withoutHead);
  mainRem = mainRem
    .replace(/<div class="sample-notice">[\s\S]*?<\/div>/g, '')
    .replace(/<header class="doc-header">[\s\S]*?<\/header>/, '')
    .replace(/<section class="identity-card"[\s\S]*?<\/section>/, '')
    .replace(/<section class="event-card"[\s\S]*?<\/section>/, '')
    .replace(/<section class="presentation-section" aria-label="Commercial summary">[\s\S]*?<\/section>/, '')
    .replace(/<section class="terms-section"[\s\S]*?<\/section>/, '')
    .replace(/<footer class="doc-footer">[\s\S]*?<\/footer>/, '');
  if (scopeRegionMatch) {
    mainRem = mainRem.replace(scopeRegionMatch[1], '');
  }
  const unexpectedMainRemainder = mainRem.trim();

  return {
    docType,
    companyName,
    legalName,
    tagline,
    companyMeta,
    headerImageCount,
    logoSha256,
    logoSrcValid,
    footerMeta,
    footerCount,
    identityCardCount,
    eventCardCount,
    commercialSummaryCount,
    commercialTableCount,
    termsSectionCount,
    unexpectedMainRemainder,
    unexpectedTermsRemainder,
    metaPairs,
    headings,
    menuOccurrences,
    entryBlocks,
    legendHasScope,
    commercialRows,
    totals,
    customerNotes,
    applicableTermsBoxes,
    bodyText,
    textOutsideTermsBoxes,
  };
}

export function verifyAgreementHtmlSemantics(
  manifest: ExpectedAgreementManifest,
  html: string,
  forbiddenMarkers: string[] = [],
): AgreementHtmlVerificationResult {
  const failures: VerificationFailure[] = [];
  const unverified: VerificationLimitation[] = [];
  const ext = extractAgreementHtmlStructured(html);

  const fail = (category: VerificationFailure['category'], message: string) => {
    failures.push({ category, message });
  };

  // 1. Document type & frozen branding (C-03)
  if (ext.docType !== 'AGREEMENT') fail('IDENTITY', `Document title must be AGREEMENT, got "${ext.docType}"`);
  if (ext.companyName !== manifest.branding.name) {
    fail('BRANDING', `Company name mismatch: expected "${manifest.branding.name}", got "${ext.companyName}"`);
  }
  if (ext.legalName !== manifest.branding.legalName) {
    fail('BRANDING', `Legal name mismatch: expected ${JSON.stringify(manifest.branding.legalName)}, got ${JSON.stringify(ext.legalName)}`);
  }
  if (ext.tagline !== manifest.branding.tagline) {
    fail('BRANDING', `Tagline mismatch: expected ${JSON.stringify(manifest.branding.tagline)}, got ${JSON.stringify(ext.tagline)}`);
  }
  if (ext.companyMeta !== manifest.branding.contactLine) {
    fail('BRANDING', `Branding contact line mismatch: expected "${manifest.branding.contactLine}", got "${ext.companyMeta}"`);
  }
  if (manifest.branding.logoSha256) {
    if (ext.headerImageCount !== 1 || !ext.logoSrcValid || ext.logoSha256 !== manifest.branding.logoSha256) {
      fail('BRANDING', `Frozen logo digest mismatch: expected ${manifest.branding.logoSha256}, got ${ext.logoSha256 ?? 'missing/invalid'}`);
    }
  } else if (ext.headerImageCount > 0) {
    fail('BRANDING', `Unexpected logo image present when snapshot has no frozen logo`);
  }

  // 2. Identity & metadata label-to-value associations + structural uniqueness (C-05)
  if (ext.identityCardCount !== 1) fail('STRUCTURE', `Expected 1 identity card, got ${ext.identityCardCount}`);
  if (ext.eventCardCount !== 1) fail('STRUCTURE', `Expected 1 event card, got ${ext.eventCardCount}`);
  if (ext.commercialSummaryCount !== 1) fail('STRUCTURE', `Expected 1 commercial summary section, got ${ext.commercialSummaryCount}`);
  if (ext.commercialTableCount !== 1) fail('STRUCTURE', `Expected 1 commercial table, got ${ext.commercialTableCount}`);
  if (ext.footerCount !== 1 || ext.footerMeta !== manifest.footerMeta) {
    fail('STRUCTURE', `Footer mismatch: expected "${manifest.footerMeta}", got "${ext.footerMeta}"`);
  }
  if (ext.unexpectedMainRemainder.length > 0) {
    fail('STRUCTURE', `Unexpected substantive content outside recognized document regions`);
  }
  if (ext.unexpectedTermsRemainder.length > 0) {
    fail('TERMS', `Unexpected content inside terms section outside recognized boxes`);
  }

  const expectedMeta: Array<[string, string, VerificationFailure['category']]> = [
    ['Agreement ID', manifest.agreementId, 'IDENTITY'],
    ['Quotation Reference', manifest.quotationReference, 'IDENTITY'],
    ['Commercial Version', manifest.commercialVersionLabel, 'IDENTITY'],
    ['Issued At', manifest.issuedAtUtc, 'IDENTITY'],
    ['Customer', manifest.customerName, 'METADATA'],
    ['Event Type', manifest.eventType, 'METADATA'],
    ['Guest Count', manifest.guestCount, 'METADATA'],
    ...(manifest.eventDate ? [['Event Date', manifest.eventDate, 'METADATA'] as [string, string, VerificationFailure['category']]] : []),
    ...(manifest.venue ? [['Venue', manifest.venue, 'METADATA'] as [string, string, VerificationFailure['category']]] : []),
  ];
  if (ext.metaPairs.length !== expectedMeta.length) {
    fail('IDENTITY', `Metadata item count mismatch: expected ${expectedMeta.length}, got ${ext.metaPairs.length}`);
  }
  const metaMap = new Map(ext.metaPairs.map(m => [m.label, m.value]));
  for (const [lbl, val, cat] of expectedMeta) {
    if (metaMap.get(lbl) !== val) {
      fail(cat, `Metadata "${lbl}" mismatch: expected "${val}", got ${JSON.stringify(metaMap.get(lbl))}`);
    }
  }

  // 3. Heading hierarchy, stable sectionId/parentSectionId & descriptions (C-02)
  if (ext.headings.length !== manifest.orderedSectionHeadings.length) {
    fail('HIERARCHY', `Heading count mismatch: expected ${manifest.orderedSectionHeadings.length}, got ${ext.headings.length}`);
  } else {
    manifest.orderedSectionHeadings.forEach((exp, idx) => {
      const act = ext.headings[idx];
      if (
        act.title !== exp.title ||
        act.level !== exp.level ||
        act.sectionId !== exp.sectionId ||
        act.parentSectionId !== exp.parentSectionId
      ) {
        fail(
          'HIERARCHY',
          `Heading[${idx}] mismatch: expected level-${exp.level} "${exp.title}" (section=${exp.sectionId}, parent=${exp.parentSectionId}), got level-${act.level} "${act.title}" (section=${act.sectionId}, parent=${act.parentSectionId})`,
        );
      }
      const expDesc = exp.description ? exp.description.replace(/\s+/g, ' ').trim() : null;
      if (act.description !== expDesc) {
        fail('HIERARCHY', `Section "${exp.title}" description mismatch: expected ${JSON.stringify(expDesc)}, got ${JSON.stringify(act.description)}`);
      }
    });
  }

  // 4. Menu occurrences (exact count, order, sectionId & sectionTitle ownership, package ref) (C-02)
  const expectedMenus = manifest.orderedMenuOccurrences.map(m => (m.packageRef ? `${m.name} [${m.packageRef}]` : m.name));
  if (ext.menuOccurrences.length !== expectedMenus.length) {
    fail('MENU', `Menu count mismatch: expected ${expectedMenus.length}, got ${ext.menuOccurrences.length}`);
  } else {
    expectedMenus.forEach((m, idx) => {
      const act = ext.menuOccurrences[idx];
      const expMenu = manifest.orderedMenuOccurrences[idx];
      if (act.text !== m) fail('MENU', `Menu[${idx}] mismatch: expected "${m}", got "${act.text}"`);
      if (act.sectionId !== expMenu.sectionId) {
        fail('MENU', `Menu[${idx}] "${m}" sectionId mismatch: expected ${JSON.stringify(expMenu.sectionId)}, got ${JSON.stringify(act.sectionId)}`);
      }
      if (expMenu.sectionTitle !== null && act.sectionTitle !== expMenu.sectionTitle) {
        fail('MENU', `Menu[${idx}] "${m}" section mismatch: expected "${expMenu.sectionTitle}", got "${act.sectionTitle}"`);
      }
    });
  }

  // 5. Package & service scope ownership & complete field-level verification (C-01 & C-02)
  const expectedScopeBlocks = manifest.serviceScopeEntries.filter(e => e.details !== null);
  const actualScopeBlocks = ext.entryBlocks.filter(b => b.serviceDetailsText.length > 0);
  const actualPkgScopeBlocks = actualScopeBlocks.filter(b => b.isPackageScope);

  if (actualScopeBlocks.length !== expectedScopeBlocks.length) {
    fail('SCOPE', `Service-details block count mismatch: expected ${expectedScopeBlocks.length}, got ${actualScopeBlocks.length}`);
  }
  if (actualPkgScopeBlocks.length !== manifest.packageScopeCount) {
    fail('SCOPE', `Package scope count mismatch: expected ${manifest.packageScopeCount}, got ${actualPkgScopeBlocks.length}`);
  }
  if (ext.legendHasScope) {
    fail('SCOPE', 'Package Reference Guide unexpectedly contains service details');
  }

  expectedScopeBlocks.forEach((exp, idx) => {
    const act = actualScopeBlocks[idx];
    if (!act) return;
    if (act.entryId !== exp.entryId) {
      fail('SCOPE', `Service block[${idx}] entryId mismatch: expected ${JSON.stringify(exp.entryId)}, got ${JSON.stringify(act.entryId)}`);
    }
    if (act.fallbackPackageId !== exp.fallbackPackageId) {
      fail('SCOPE', `Service block[${idx}] fallbackPackageId mismatch: expected ${JSON.stringify(exp.fallbackPackageId)}, got ${JSON.stringify(act.fallbackPackageId)}`);
    }
    if (act.title !== exp.expectedTitle) {
      fail('SCOPE', `Service block[${idx}] owner mismatch: expected "${exp.expectedTitle}", got "${act.title}"`);
    }
    if (act.sectionId !== exp.sectionId) {
      fail('SCOPE', `Service block[${idx}] sectionId mismatch: expected ${JSON.stringify(exp.sectionId)}, got ${JSON.stringify(act.sectionId)}`);
    }
    if (exp.sectionTitle !== null && act.sectionTitle !== exp.sectionTitle) {
      fail('SCOPE', `Service block[${idx}] section mismatch: expected "${exp.sectionTitle}", got "${act.sectionTitle}"`);
    }

    const d = exp.details!;
    const expServiceDesc = cleanOptionalText(d.description)?.replace(/\s+/g, ' ').trim() ?? null;
    if (act.serviceDescription !== expServiceDesc) {
      fail('SCOPE', `Service "${exp.ownerName}" description mismatch: expected ${JSON.stringify(expServiceDesc)}, got ${JSON.stringify(act.serviceDescription)}`);
    }

    if (act.specRows.length !== d.specifications.length) {
      fail('SCOPE', `Service "${exp.ownerName}" specification count mismatch: expected ${d.specifications.length}, got ${act.specRows.length}`);
    } else {
      d.specifications.forEach((sp, si) => {
        if (act.specRows[si].label !== sp.label.replace(/\s+/g, ' ').trim() || act.specRows[si].value !== sp.value.replace(/\s+/g, ' ').trim()) {
          fail('SCOPE', `Service "${exp.ownerName}" spec[${si}] mismatch`);
        }
      });
    }

    if (act.compRows.length !== d.components.length) {
      fail('SCOPE', `Service "${exp.ownerName}" component count mismatch: expected ${d.components.length}, got ${act.compRows.length}`);
    } else if (d.components.length > 0) {
      const hasQty = d.components.some(c => c.quantity !== null || cleanOptionalText(c.unit) !== null);
      const hasDesc = d.components.some(c => cleanOptionalText(c.description) !== null);
      const hasNotes = d.components.some(c => cleanOptionalText(c.notes) !== null);
      const expectedHeaders = [
        'Component',
        ...(hasQty ? ['Quantity & Unit'] : []),
        ...(hasDesc ? ['Description'] : []),
        ...(hasNotes ? ['Notes'] : []),
      ];
      if (JSON.stringify(act.compHeaders) !== JSON.stringify(expectedHeaders)) {
        fail('SCOPE', `Service "${exp.ownerName}" component headers mismatch: expected ${JSON.stringify(expectedHeaders)}, got ${JSON.stringify(act.compHeaders)}`);
      } else {
        const colIdx = new Map(act.compHeaders.map((h, hi) => [h, hi]));
        d.components.forEach((cp, ci) => {
          const row = act.compRows[ci];
          const expName = cp.name.replace(/\s+/g, ' ').trim();
          if (row[colIdx.get('Component')!] !== expName) {
            fail('SCOPE', `Service "${exp.ownerName}" component[${ci}] name mismatch`);
          }
          if (hasQty) {
            const qtyUnit = [cp.quantity, cleanOptionalText(cp.unit)].filter(v => v !== null && v !== '').join(' ').replace(/\s+/g, ' ').trim();
            if (row[colIdx.get('Quantity & Unit')!] !== qtyUnit) {
              fail('SCOPE', `Service "${exp.ownerName}" component[${ci}] qty/unit mismatch: expected "${qtyUnit}", got "${row[colIdx.get('Quantity & Unit')!]}"`);
            }
          }
          if (hasDesc) {
            const expDesc = cleanOptionalText(cp.description)?.replace(/\s+/g, ' ').trim() ?? '';
            if (row[colIdx.get('Description')!] !== expDesc) {
              fail('SCOPE', `Service "${exp.ownerName}" component[${ci}] description mismatch: expected "${expDesc}", got "${row[colIdx.get('Description')!]}"`);
            }
          }
          if (hasNotes) {
            const expCNotes = cleanOptionalText(cp.notes)?.replace(/\s+/g, ' ').trim() ?? '';
            if (row[colIdx.get('Notes')!] !== expCNotes) {
              fail('SCOPE', `Service "${exp.ownerName}" component[${ci}] notes mismatch: expected "${expCNotes}", got "${row[colIdx.get('Notes')!]}"`);
            }
          }
        });
      }
    }

    if (act.inclusions.length !== d.inclusions.length || d.inclusions.some((inc, ii) => act.inclusions[ii] !== inc.replace(/\s+/g, ' ').trim())) {
      fail('SCOPE', `Service "${exp.ownerName}" inclusions mismatch`);
    }
    if (act.exclusions.length !== d.exclusions.length || d.exclusions.some((exc, ei) => act.exclusions[ei] !== exc.replace(/\s+/g, ' ').trim())) {
      fail('SCOPE', `Service "${exp.ownerName}" exclusions mismatch`);
    }
    const expNote = cleanOptionalText(d.customerNotes)?.replace(/\s+/g, ' ').trim() ?? null;
    if (act.customerNote !== expNote) {
      fail('SCOPE', `Service "${exp.ownerName}" customer note mismatch: expected ${JSON.stringify(expNote)}, got ${JSON.stringify(act.customerNote)}`);
    }
  });

  // 6. Commercial summary rows & totals
  if (ext.commercialRows.length !== manifest.commercialRows.length) {
    fail('COMMERCIAL', `Commercial row count mismatch: expected ${manifest.commercialRows.length}, got ${ext.commercialRows.length}`);
  } else {
    manifest.commercialRows.forEach((exp, idx) => {
      const act = ext.commercialRows[idx];
      if (act.rowId !== exp.rowId) fail('COMMERCIAL', `Commercial[${idx}] rowId mismatch: expected "${exp.rowId}", got "${act.rowId}"`);
      if (act.particulars !== exp.particulars) fail('COMMERCIAL', `Commercial[${idx}] particulars mismatch: expected "${exp.particulars}", got "${act.particulars}"`);
      if (act.qty !== exp.quantity) fail('COMMERCIAL', `Commercial[${idx}] qty mismatch: expected "${exp.quantity}", got "${act.qty}"`);
      if (act.unit !== exp.unit) fail('COMMERCIAL', `Commercial[${idx}] unit mismatch: expected "${exp.unit}", got "${act.unit}"`);
      if (act.rate !== exp.rate) fail('COMMERCIAL', `Commercial[${idx}] rate mismatch: expected "${exp.rate}", got "${act.rate}"`);
      if (act.amount !== exp.amount) fail('COMMERCIAL', `Commercial[${idx}] amount mismatch: expected "${exp.amount}", got "${act.amount}"`);
    });
  }

  if (ext.totals.length !== manifest.totals.length) {
    fail('TOTALS', `Totals row count mismatch: expected ${manifest.totals.length}, got ${ext.totals.length}`);
  } else {
    manifest.totals.forEach((exp, idx) => {
      const act = ext.totals[idx];
      if (act.label !== exp.label || act.value !== exp.value) {
        fail('TOTALS', `Total[${idx}] mismatch: expected "${exp.label}: ${exp.value}", got "${act.label}: ${act.value}"`);
      }
    });
  }

  // 7. Applicable terms & customer notes (C-04)
  if ((ext.customerNotes ?? null) !== (manifest.customerNotes ?? null)) {
    fail('TERMS', `Customer notes mismatch`);
  }
  if (manifest.applicableTerms.source === 'EXPLICIT_NONE') {
    if (ext.applicableTermsBoxes.length > 0) {
      fail('TERMS', 'EXPLICIT_NONE must not render any Applicable Terms & Conditions box');
    }
  } else {
    if (ext.applicableTermsBoxes.length !== 1) {
      fail('TERMS', `Expected exactly 1 applicable terms box, got ${ext.applicableTermsBoxes.length}`);
    } else {
      if (ext.applicableTermsBoxes[0].sourceAttr !== manifest.applicableTerms.source) {
        fail('TERMS', `Applicable terms source mismatch: expected "${manifest.applicableTerms.source}", got ${JSON.stringify(ext.applicableTermsBoxes[0].sourceAttr)}`);
      }
      if (ext.applicableTermsBoxes[0].content !== manifest.applicableTerms.content) {
        fail('TERMS', 'Applicable terms content mismatch (exact wording/whitespace)');
      }
    }
  }
  // Check unauthorized payment-schedule wording ONLY outside the approved applicableTerms box
  const checkText = manifest.applicableTerms.source === 'EXPLICIT_NONE' ? ext.bodyText : ext.textOutsideTermsBoxes;
  if (/\b(?:50% ADVANCE|Balance Due|Amount Paid|Advance Due)\b/i.test(checkText)) {
    fail('TERMS', 'Unauthorized payment schedule or advance/balance wording detected outside approved terms');
  }

  // 8. Privacy & hardened security checks (C-06)
  for (const marker of forbiddenMarkers) {
    if (html.includes(marker) || ext.bodyText.includes(marker)) {
      fail('PRIVACY', `Forbidden marker leaked in HTML: "${marker}"`);
    }
  }

  const headStyleM = /<style>([\s\S]*?)<\/style>/i.exec(html);
  const headStyleCss = headStyleM ? headStyleM[1] : '';
  const bodyHtml = /<body\b[^>]*>([\s\S]*)<\/body>/i.exec(html)?.[1] ?? html;

  const hasForbiddenTag = /<(?:script|iframe|object|embed|form|input|button|textarea|select|base|link)\b|<meta\b[^>]*http-equiv/i.test(html);
  const hasEventHandler = /<[a-z][a-z0-9-]*\b[^>]*\bon[a-z]+\s*=/i.test(html);
  const hasBodyStyleTag = /<style\b/i.test(bodyHtml);
  const hasRemoteCss = /@import\b|url\s*\(\s*["']?\s*(?:https?:|javascript:|vbscript:|data:)/i.test(headStyleCss);
  const hasUnsafeAttrUrl = /\b(?:src|href|action|formaction|poster|data)\s*=\s*["']?\s*(?:https?:|javascript:|vbscript:|data:(?!image\/(?:png|jpeg);base64,))/i.test(html);
  const hasHiddenContent = /(?:display\s*:\s*none|visibility\s*:\s*hidden|opacity\s*:\s*0|\bhidden\b(?=\s|>|=))/i.test(bodyHtml.replace(/class="[^"]*"/g, ''));

  if (hasForbiddenTag || hasEventHandler || hasBodyStyleTag || hasRemoteCss || hasUnsafeAttrUrl || hasHiddenContent) {
    fail('SECURITY', 'Unexpected script, iframe, event handler, or remote resource (form/CSS/unsafe URL/hidden content) detected');
  }

  const counts: AgreementVerificationCounts = {
    headings: { expected: manifest.orderedSectionHeadings.length, actual: ext.headings.length },
    menuOccurrences: { expected: expectedMenus.length, actual: ext.menuOccurrences.length },
    packageScopeOccurrences: { expected: manifest.packageScopeCount, actual: actualPkgScopeBlocks.length },
    serviceDetailsBlocks: { expected: expectedScopeBlocks.length, actual: actualScopeBlocks.length },
    commercialRows: { expected: manifest.commercialRows.length, actual: ext.commercialRows.length },
    totalsRows: { expected: manifest.totals.length, actual: ext.totals.length },
  };

  const status: AgreementHtmlVerificationResult['status'] =
    failures.length > 0 ? 'FAILED' : unverified.length > 0 ? 'PARTIAL_UNVERIFIED' : 'VERIFIED';

  return {
    status,
    failures,
    unverified,
    counts,
    actualExtraction: {
      docType: ext.docType,
      companyName: ext.companyName,
      legalName: ext.legalName,
      tagline: ext.tagline,
      companyMeta: ext.companyMeta,
      logoSha256: ext.logoSha256,
      footerMeta: ext.footerMeta,
      metaPairCount: ext.metaPairs.length,
      headings: ext.headings,
      menuOccurrenceCount: ext.menuOccurrences.length,
      serviceScopeBlockCount: actualScopeBlocks.length,
      packageScopeBlockCount: actualPkgScopeBlocks.length,
      commercialRowCount: ext.commercialRows.length,
      totalsRowCount: ext.totals.length,
      applicableTermsBoxCount: ext.applicableTermsBoxes.length,
    },
  };
}
