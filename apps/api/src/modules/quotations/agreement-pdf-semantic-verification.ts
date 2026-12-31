import {
  type AgreementHtmlVerificationResult,
  type ExpectedAgreementManifest,
  type VerificationFailure,
  type VerificationLimitation,
  buildExpectedAgreementManifest,
  verifyAgreementHtmlSemantics,
} from './agreement-html-semantic-verification';
import {
  type LogoComparisonEvidence,
  type SafePdfExtraction,
  extractPdfStructuredSafe,
  verifyEmbeddedPdfLogoEquivalence,
} from './agreement-pdf-image-and-parser';
import type { AgreementPresentationV1 } from './agreement-snapshot-v2';
import { A4_GEOMETRY, cleanOptionalText } from './quotation-document-tokens';
import type { PdfTextRun } from './quotation-semantic-parity';

export interface AgreementPdfVerificationCounts {
  readonly pages: number;
  readonly headings: { expected: number; actual: number };
  readonly menuOccurrences: { expected: number; actual: number };
  readonly packageScopeOccurrences: { expected: number; actual: number };
  readonly serviceDetailsBlocks: { expected: number; actual: number };
  readonly commercialRows: { expected: number; actual: number };
  readonly totalsRows: { expected: number; actual: number };
}

export interface PageNumberEvidence {
  readonly page: number;
  readonly declaredTotal: number | null;
  readonly extractedPageLabel: string | null;
  readonly pageLabelCount: number;
  readonly footerLeftText: string;
  readonly contLeftText: string | null;
  readonly contRightText: string | null;
  readonly contContextLabel: string | null;
  readonly bodyRunCount: number;
}

export interface ActualPdfExtractionSummary {
  readonly pageCount: number;
  readonly declaredPageCount: number | null;
  readonly pageDimensionsPt: Array<{ page: number; widthPt: number; heightPt: number }>;
  readonly docType: string | null;
  readonly companyName: string | null;
  readonly legalName: string | null;
  readonly tagline: string | null;
  readonly contactLine: string;
  readonly metadataPairs: Array<{ label: string; value: string }>;
  readonly headings: Array<{ structuralPath: string; parentPath: string | null; title: string; level: 1 | 2; description: string | null }>;
  readonly menuOccurrences: Array<{ text: string; sectionPath: string; sectionTitle: string | null }>;
  readonly serviceScopeBlocks: Array<{
    ownerTitle: string;
    sectionPath: string;
    sectionTitle: string | null;
    isPackageScope: boolean;
    description: string | null;
    specifications: Array<{ label: string; value: string }>;
    componentHeaders?: string[];
    components: string[][];
    inclusions: string[];
    exclusions: string[];
    customerNote: string | null;
  }>;
  readonly packageLegendEntries: string[];
  readonly commercialRows: Array<{ particulars: string; qty: string; unit: string; rate: string; amount: string }>;
  readonly totals: Array<{ label: string; value: string }>;
  readonly customerNotes: string | null;
  readonly applicableTermsReconstructed: string | null;
  readonly pageEvidence: PageNumberEvidence[];
  readonly unconsumedLines: Array<{ page: number; y: number; text: string }>;
}

export interface AgreementPdfVerificationResult {
  readonly status: 'VERIFIED' | 'FAILED' | 'PARTIAL_UNVERIFIED';
  readonly failures: VerificationFailure[];
  readonly unverified: VerificationLimitation[];
  readonly counts: AgreementPdfVerificationCounts;
  readonly structural: {
    readonly readable: boolean;
    readonly pageCount: number;
    readonly declaredPageCount: number | null;
    readonly a4DimensionsValid: boolean;
    readonly embeddedFonts: string[];
    readonly imageXObjectCount: number;
    readonly securityClean: boolean;
    readonly pageNumbersValid: boolean;
    readonly infoMetadata: Record<string, string>;
  };
  readonly logoComparison: LogoComparisonEvidence;
  readonly actualExtraction?: ActualPdfExtractionSummary;
}

export interface ThreeWayParityResult {
  readonly status: 'VERIFIED' | 'FAILED' | 'PARTIAL_UNVERIFIED';
  readonly html: AgreementHtmlVerificationResult;
  readonly pdf: AgreementPdfVerificationResult;
  readonly parityFailures: string[];
}

type TypedRun = PdfTextRun & { weight: 'Regular' | 'Medium' | 'SemiBold' | 'Bold' | 'Unknown' };

interface VisualLine {
  idx: number;
  page: number;
  y: number;
  runs: TypedRun[];
}

function groupRunsIntoLines(runs: TypedRun[], yTolerance = 2.0): VisualLine[] {
  const sorted = [...runs].sort((a, b) => a.page - b.page || a.y - b.y || a.x - b.x);
  const lines: VisualLine[] = [];
  for (const r of sorted) {
    const last = lines[lines.length - 1];
    if (last && last.page === r.page && Math.abs(last.y - r.y) <= yTolerance) {
      last.runs.push(r);
    } else {
      lines.push({ idx: lines.length, page: r.page, y: r.y, runs: [r] });
    }
  }
  for (const l of lines) l.runs.sort((a, b) => a.x - b.x);
  return lines;
}

function joinLineText(runs: PdfTextRun[]): string {
  return runs.map(r => r.text).join(' ').replace(/\s+/g, ' ').trim();
}

function normalizeWs(s: string): string {
  return s.replace(/\s+/g, ' ').trim();
}

function estimateCharWidthPt(text: string, fontSize: number): number {
  return text.length * fontSize * 0.48;
}

/**
 * Reconstructs terms text preserving explicit blank-line paragraph boundaries (y-gap >= 1.55x lineStep)
 * and short-line explicit newlines where the first word of the next line would have fit on the previous line.
 */
function reconstructTermsParagraphs(
  termsLines: VisualLine[],
): { reconstructed: string; ambiguousLineBreaks: boolean } {
  if (termsLines.length === 0) return { reconstructed: '', ambiguousLineBreaks: false };

  // Measure normal single-line spacing on same page
  const samePageGaps: number[] = [];
  for (let i = 1; i < termsLines.length; i++) {
    if (termsLines[i].page === termsLines[i - 1].page) {
      const dy = termsLines[i].y - termsLines[i - 1].y;
      if (dy > 4 && dy < 25) samePageGaps.push(dy);
    }
  }
  samePageGaps.sort((a, b) => a - b);
  const normalStep = samePageGaps.length > 0 ? samePageGaps[Math.floor(samePageGaps.length / 2)] : 15.4;
  const contentRightX = A4_GEOMETRY.marginLeftPt + A4_GEOMETRY.contentWidthPt;

  let out = joinLineText(termsLines[0].runs);
  let ambiguousLineBreaks = false;

  for (let i = 1; i < termsLines.length; i++) {
    const prev = termsLines[i - 1];
    const curr = termsLines[i];
    const currText = joinLineText(curr.runs);
    if (!currText) continue;

    if (curr.page === prev.page) {
      const dy = curr.y - prev.y;
      if (dy >= normalStep * 1.55) {
        out += `\n\n${currText}`;
        continue;
      }
    }

    const prevText = joinLineText(prev.runs);
    const prevLastRun = prev.runs[prev.runs.length - 1];
    const estEndX = prevLastRun.x + estimateCharWidthPt(prevLastRun.text, prevLastRun.fontSize);
    const firstWord = currText.split(/\s+/)[0] ?? '';
    const firstWordW = estimateCharWidthPt(' ' + firstWord, prevLastRun.fontSize);

    if (estEndX + firstWordW < contentRightX - 24) {
      // Explicit newline in source (next word clearly would have fit on prev line)
      out += `\n${currText}`;
    } else if (prevText.endsWith('-') || prevText.endsWith('/')) {
      out += currText;
      ambiguousLineBreaks = true;
    } else {
      // Physical wrap (or source newline landing right at the margin)
      out += ` ${currText}`;
      ambiguousLineBreaks = true;
    }
  }
  return { reconstructed: out, ambiguousLineBreaks };
}

export function verifyAgreementPdfSemantics(
  manifest: ExpectedAgreementManifest,
  pdf: Buffer,
  forbiddenMarkers: string[] = [],
  expectedLogoDataUri?: string | null,
): AgreementPdfVerificationResult {
  const failures: VerificationFailure[] = [];
  const unverified: VerificationLimitation[] = [];
  const fail = (category: VerificationFailure['category'], message: string) => {
    failures.push({ category, message });
  };

  let ext: SafePdfExtraction;
  try {
    ext = extractPdfStructuredSafe(pdf);
  } catch (err: any) {
    fail('STRUCTURE', `PDF stream extraction failed: ${err?.message ?? String(err)}`);
    return {
      status: 'FAILED',
      failures,
      unverified,
      counts: {
        pages: 0,
        headings: { expected: manifest.orderedSectionHeadings.length, actual: 0 },
        menuOccurrences: { expected: manifest.orderedMenuOccurrences.length, actual: 0 },
        packageScopeOccurrences: { expected: manifest.packageScopeCount, actual: 0 },
        serviceDetailsBlocks: { expected: manifest.serviceScopeEntries.filter(e => e.details !== null).length, actual: 0 },
        commercialRows: { expected: manifest.commercialRows.length, actual: 0 },
        totalsRows: { expected: manifest.totals.length, actual: 0 },
      },
      structural: {
        readable: false,
        pageCount: 0,
        declaredPageCount: null,
        a4DimensionsValid: false,
        embeddedFonts: [],
        imageXObjectCount: 0,
        securityClean: false,
        pageNumbersValid: false,
        infoMetadata: {},
      },
      logoComparison: {
        status: 'FAILED',
        expectedLogoPresent: Boolean(manifest.branding.logoSha256),
        sourceFormat: null,
        sourceDimensions: null,
        sourceRgbaSha256: manifest.branding.logoSha256,
        pdfImageXObjectCount: 0,
        pdfImageDimensions: null,
        pdfColorSpace: null,
        pdfHasSoftMask: false,
        pdfRgbaSha256: null,
        dimensionsMatch: false,
        rgbaPixelMatch: false,
        mismatchPixelCount: 0,
        paintedInBrandingHeader: false,
        placement: null,
        failureReason: 'PDF unreadable',
      },
    };
  }

  if (!ext.readable) {
    fail('STRUCTURE', 'PDF failed structural readability checks (header/EOF/Catalog/Pages)');
  }
  if (ext.declaredPageCount !== null && ext.declaredPageCount !== ext.physicalPageCount) {
    fail('STRUCTURE', `Page tree count mismatch: /Pages /Count=${ext.declaredPageCount}, physical pages=${ext.physicalPageCount}`);
  }
  const a4DimensionsValid =
    ext.pageDimensionsPt.length === ext.physicalPageCount &&
    ext.pageDimensionsPt.every(d => Math.abs(d.widthPt - A4_GEOMETRY.widthPt) < 1 && Math.abs(d.heightPt - A4_GEOMETRY.heightPt) < 1);
  if (!a4DimensionsValid) {
    fail('STRUCTURE', 'Non-A4 or missing page MediaBox dimensions detected');
  }
  if (!ext.securityClean) {
    for (const sf of ext.securityFindings) fail('SECURITY', sf);
  }

  const pageCount = ext.physicalPageCount;
  if (pageCount < 1) fail('STRUCTURE', 'PDF has zero physical pages');

  // D-01: Decoded RGBA pixel equivalence & placement
  let logoComparison: LogoComparisonEvidence;
  if (expectedLogoDataUri !== undefined) {
    logoComparison = verifyEmbeddedPdfLogoEquivalence(ext, expectedLogoDataUri);
    if (logoComparison.status === 'FAILED') {
      fail('BRANDING', logoComparison.failureReason ?? 'Embedded logo comparison failed');
    } else if (logoComparison.status === 'UNVERIFIED') {
      unverified.push({
        guarantee: 'Embedded PDF logo pixel-level equality',
        reason: logoComparison.failureReason ?? 'Unsupported embedded PDF image encoding',
      });
    }
  } else if (manifest.branding.logoSha256) {
    const p1HasPlacement = ext.imagePlacements.some(p => p.page === 1 && ext.imageXObjectIds.includes(p.objId ?? ''));
    logoComparison = {
      status: ext.imageXObjectIds.length === 1 && p1HasPlacement ? 'UNVERIFIED' : 'FAILED',
      expectedLogoPresent: true,
      sourceFormat: null,
      sourceDimensions: null,
      sourceRgbaSha256: manifest.branding.logoSha256,
      pdfImageXObjectCount: ext.imageXObjectIds.length,
      pdfImageDimensions: null,
      pdfColorSpace: null,
      pdfHasSoftMask: false,
      pdfRgbaSha256: null,
      dimensionsMatch: false,
      rgbaPixelMatch: false,
      mismatchPixelCount: 0,
      paintedInBrandingHeader: p1HasPlacement,
      placement: ext.imagePlacements[0] ?? null,
      failureReason: ext.imageXObjectIds.length === 1 && p1HasPlacement ? 'Source logoDataUri not provided to verifier for pixel-level comparison' : 'Expected frozen logo image XObject missing from PDF',
    };
    if (logoComparison.status === 'FAILED') {
      fail('BRANDING', logoComparison.failureReason!);
    } else {
      unverified.push({
        guarantee: 'Embedded PDF logo pixel-level equality',
        reason: 'Source logoDataUri not passed to verifyAgreementPdfSemantics(); only XObject presence & placement verified.',
      });
    }
  } else {
    logoComparison = verifyEmbeddedPdfLogoEquivalence(ext, null);
    if (logoComparison.status === 'FAILED') fail('BRANDING', logoComparison.failureReason!);
  }

  // D-05 & D-04: Per-page physical page numbering, footer validation, continuation-header validation & body presence
  const pageEvidence: PageNumberEvidence[] = [];
  const validContinuableOwners = new Set<string>([
    ...manifest.serviceScopeEntries.map(e => e.ownerName),
    ...manifest.orderedSectionHeadings.map(h => h.title),
    'Applicable Terms & Conditions',
  ]);
  const ownerFirstSeenPage = new Map<string, number>();

  const bodyRunsAll: TypedRun[] = [];
  let pageNumbersValid = true;

  for (let p = 1; p <= pageCount; p++) {
    const pRuns = ext.runs.filter(r => r.page === p);
    const footerRuns = pRuns.filter(r => r.y >= 795);
    const contRuns = p >= 2 ? pRuns.filter(r => r.y <= 55) : [];
    const bodyRuns = pRuns.filter(r => !(p >= 2 && r.y <= 55) && r.y < 795);

    const footerLines = groupRunsIntoLines(footerRuns);
    const pageNumMatches: Array<{ label: string; x: number; xNum: number; yNum: number }> = [];
    const footerLeftParts: string[] = [];

    for (const fl of footerLines) {
      const rightRuns = fl.runs.filter(r => r.x >= 430);
      const leftRuns = fl.runs.filter(r => r.x < 430);
      const leftTxt = joinLineText(leftRuns);
      if (leftTxt) footerLeftParts.push(leftTxt);
      const rightTxt = joinLineText(rightRuns);
      for (const pm of rightTxt.matchAll(/Page\s+(\d+)\s+of\s+(\d+)/g)) {
        pageNumMatches.push({
          label: pm[0],
          x: rightRuns[0]?.x ?? 0,
          xNum: Number(pm[1]),
          yNum: Number(pm[2]),
        });
      }
      // Also detect any unexpected Page X of Y placed in the left footer!
      for (const pm of leftTxt.matchAll(/Page\s+(\d+)\s+of\s+(\d+)/g)) {
        pageNumMatches.push({ label: pm[0], x: leftRuns[0]?.x ?? 0, xNum: Number(pm[1]), yNum: Number(pm[2]) });
      }
    }

    const footerLeftText = normalizeWs(footerLeftParts.join(' '));
    const expectedFooterLabel = `Page ${p} of ${pageCount}`;

    if (pageNumMatches.length !== 1) {
      fail('STRUCTURE', `Page ${p} expected exactly 1 page number label, found ${pageNumMatches.length}`);
      pageNumbersValid = false;
    } else {
      const m = pageNumMatches[0];
      if (m.label !== expectedFooterLabel || m.xNum !== p || m.yNum !== pageCount || m.x < 430) {
        fail('STRUCTURE', `Page ${p} invalid page number "${m.label}" (expected "${expectedFooterLabel}" at right footer)`);
        pageNumbersValid = false;
      }
    }

    // D-04: Validate footer left text against manifest.footerMeta (account for slash/hyphen line-wrap space)
    if (
      footerLeftText !== manifest.footerMeta &&
      footerLeftText.replace(/([/-]) /g, '$1') !== manifest.footerMeta
    ) {
      fail('STRUCTURE', `Page ${p} unexpected or mismatched footer text: expected "${manifest.footerMeta}", got "${footerLeftText}"`);
    }

    // D-04 & D-02: Validate continuation header band on pages >= 2
    let contLeftText: string | null = null;
    let contRightText: string | null = null;
    let contContextLabel: string | null = null;
    if (p >= 2) {
      const contLines = groupRunsIntoLines(contRuns);
      for (const cl of contLines) {
        const leftR = cl.runs.filter(r => r.x < 300);
        const rightR = cl.runs.filter(r => r.x >= 300);
        const lt = joinLineText(leftR);
        const rt = joinLineText(rightR);
        if (cl.y < 32) {
          contLeftText = lt || contLeftText;
          contRightText = rt || contRightText;
        } else {
          const fullCont = joinLineText(cl.runs);
          if (fullCont) contContextLabel = contContextLabel ? `${contContextLabel} ${fullCont}` : fullCont;
        }
      }
      if (contLeftText !== manifest.branding.name) {
        fail('STRUCTURE', `Page ${p} continuation header company mismatch: expected "${manifest.branding.name}", got ${JSON.stringify(contLeftText)}`);
      }
      const expContRight = `Agreement ${manifest.quotationReference} · Continued`;
      if (contRightText !== expContRight) {
        fail('STRUCTURE', `Page ${p} continuation header reference mismatch: expected "${expContRight}", got ${JSON.stringify(contRightText)}`);
      }
      if (contContextLabel) {
        if (!contContextLabel.endsWith(' — continued')) {
          fail('STRUCTURE', `Page ${p} unexpected continuation header content: "${contContextLabel}"`);
        } else {
          const ownerPart = contContextLabel.slice(0, -' — continued'.length);
          if (!validContinuableOwners.has(ownerPart)) {
            fail('SCOPE', `Page ${p} incorrect continuation owner: "${ownerPart}"`);
          }
        }
      }
    }

    // D-05: Ensure physical page has actual non-header/non-footer body content (ignoring sample banner alone)
    const nonBannerBodyRuns = bodyRuns.filter(
      r => !(p === 1 && r.y < 72 && r.text.includes('FICTIONAL SAMPLE AGREEMENT')),
    );
    if (nonBannerBodyRuns.length === 0) {
      fail('STRUCTURE', `Blank or header/footer-only page detected at page ${p}`);
      pageNumbersValid = false;
    }

    pageEvidence.push({
      page: p,
      declaredTotal: ext.declaredPageCount,
      extractedPageLabel: pageNumMatches[0]?.label ?? null,
      pageLabelCount: pageNumMatches.length,
      footerLeftText,
      contLeftText,
      contRightText,
      contContextLabel,
      bodyRunCount: nonBannerBodyRuns.length,
    });

    bodyRunsAll.push(...bodyRuns);
  }

  const lines = groupRunsIntoLines(bodyRunsAll);
  const consumed = new Set<number>();

  // Optional internal sample banner line on page 1
  for (const l of lines) {
    if (l.page === 1 && l.y < 72 && joinLineText(l.runs).includes('NOT ISSUED')) {
      consumed.add(l.idx);
    }
  }

  // Locate Identity Card top via AGREEMENT ID label on page 1
  const agrIdLblRun = bodyRunsAll.find(r => r.page === 1 && r.text.trim() === 'AGREEMENT ID' && r.fontSize <= 8.5);
  const headerBottomY = agrIdLblRun ? agrIdLblRun.y - 12 : 165;

  // 1. Page 1 Header & Frozen Branding (D-04 line accounting + exact checks)
  const p1HeaderLines = lines.filter(l => l.page === 1 && l.y < headerBottomY && !consumed.has(l.idx));
  const p1LeftLines: string[] = [];
  const p1RightLines: string[] = [];
  let docType: string | null = null;
  let companyName: string | null = null;
  let legalName: string | null = null;
  let tagline: string | null = null;
  const contactParts: string[] = [];

  for (const hl of p1HeaderLines) {
    consumed.add(hl.idx);
    const leftRuns = hl.runs.filter(r => r.x < 350);
    const rightRuns = hl.runs.filter(r => r.x >= 350);
    if (leftRuns.length > 0) {
      const lt = joinLineText(leftRuns);
      p1LeftLines.push(lt);
      if (leftRuns.some(r => r.weight === 'Bold' && r.fontSize >= 14)) {
        companyName = companyName ? `${companyName} ${lt}` : lt;
      } else if (leftRuns.some(r => r.weight === 'SemiBold' && Math.abs(r.fontSize - 9) < 0.5)) {
        tagline = tagline ? `${tagline} ${lt}` : lt;
      } else if (leftRuns.some(r => r.weight === 'Regular' && Math.abs(r.fontSize - 9) < 0.5)) {
        legalName = legalName ? `${legalName} ${lt}` : lt;
      } else if (leftRuns.some(r => r.weight === 'Regular' && Math.abs(r.fontSize - 8) < 0.5)) {
        contactParts.push(lt);
      } else {
        fail('BRANDING', `Unexpected content in branding header: "${lt}"`);
      }
    }
    if (rightRuns.length > 0) {
      const rt = joinLineText(rightRuns);
      p1RightLines.push(rt);
      if (rightRuns.some(r => r.fontSize >= 18)) docType = rt;
    }
  }

  if (docType !== 'AGREEMENT') fail('IDENTITY', `Primary AGREEMENT title (20pt) missing on page 1, got ${JSON.stringify(docType)}`);
  if (companyName !== manifest.branding.name) {
    fail('BRANDING', `Frozen company name mismatch: expected "${manifest.branding.name}", got ${JSON.stringify(companyName)}`);
  }
  if ((legalName ?? null) !== manifest.branding.legalName) {
    fail('BRANDING', `Legal name mismatch: expected ${JSON.stringify(manifest.branding.legalName)}, got ${JSON.stringify(legalName)}`);
  }
  if ((tagline ?? null) !== manifest.branding.tagline) {
    fail('BRANDING', `Tagline mismatch: expected ${JSON.stringify(manifest.branding.tagline)}, got ${JSON.stringify(tagline)}`);
  }
  const actualContactLine = normalizeWs(contactParts.join(' '));
  if (
    actualContactLine !== manifest.branding.contactLine &&
    actualContactLine.replace(/\/ /g, '/') !== manifest.branding.contactLine
  ) {
    fail('BRANDING', `Frozen branding contact line mismatch: expected "${manifest.branding.contactLine}", got "${actualContactLine}"`);
  }
  const rightJoined = normalizeWs(p1RightLines.join(' '));
  const expectedRight = `AGREEMENT ${manifest.quotationReference} Issued: ${manifest.issuedAtUtc}`;
  if (rightJoined !== expectedRight) {
    fail('IDENTITY', `Header right title block mismatch: expected "${expectedRight}", got "${rightJoined}"`);
  }

  // 2. Identity & Event Metadata Cards
  const expectedMeta: Array<[string, string, VerificationFailure['category']]> = [
    ['AGREEMENT ID', manifest.agreementId, 'IDENTITY'],
    ['QUOTATION REFERENCE', manifest.quotationReference, 'IDENTITY'],
    ['COMMERCIAL VERSION', manifest.commercialVersionLabel, 'IDENTITY'],
    ['ISSUED AT', manifest.issuedAtUtc, 'IDENTITY'],
    ['CUSTOMER', manifest.customerName, 'METADATA'],
    ['EVENT TYPE', manifest.eventType, 'METADATA'],
    ['GUEST COUNT', manifest.guestCount, 'METADATA'],
    ...(manifest.eventDate ? [['EVENT DATE', manifest.eventDate, 'METADATA'] as [string, string, VerificationFailure['category']]] : []),
    ...(manifest.venue ? [['VENUE', manifest.venue, 'METADATA'] as [string, string, VerificationFailure['category']]] : []),
  ];

  const guestLblRun = bodyRunsAll.find(r => r.page === 1 && r.text.trim() === 'GUEST COUNT' && r.fontSize <= 8.5);
  const metaBottomY = guestLblRun ? guestLblRun.y + 22 : headerBottomY + 130;

  const cardRuns = bodyRunsAll.filter(r => r.page === 1 && r.y >= headerBottomY && r.y <= metaBottomY);
  const labelRuns = cardRuns.filter(r => r.weight === 'Medium' && r.fontSize <= 8.5);
  if (labelRuns.length !== expectedMeta.length) {
    fail('IDENTITY', `Metadata item count mismatch: expected ${expectedMeta.length}, got ${labelRuns.length}`);
  }
  const metadataPairs: Array<{ label: string; value: string }> = [];
  for (const [lbl, val, cat] of expectedMeta) {
    const lblRun = labelRuns.find(r => r.text.trim() === lbl);
    if (!lblRun) {
      fail(cat, `Metadata label "${lbl}" missing on page 1`);
      continue;
    }
    const colMinX = lblRun.x - 10;
    const colMaxX = lblRun.x + 250;
    const valRuns = cardRuns
      .filter(r => r.x >= colMinX && r.x <= colMaxX && r.y > lblRun.y && r.y <= lblRun.y + 36 && r.fontSize >= 9)
      .sort((a, b) => a.y - b.y || a.x - b.x);
    const valJoined = normalizeWs(valRuns.map(r => r.text).join(' '));
    metadataPairs.push({ label: lbl, value: valJoined });
    const matchOk = valJoined === val || valJoined.replace(/\s+/g, '') === val.replace(/\s+/g, '');
    if (!matchOk) {
      fail(cat, `Metadata "${lbl}" value mismatch: expected "${val}", got "${valJoined}"`);
    }
  }
  for (const l of lines) {
    if (l.page === 1 && l.y >= headerBottomY && l.y <= metaBottomY) consumed.add(l.idx);
  }

  // Locate major anchors
  const commHeadingLines = lines.filter(
    l => joinLineText(l.runs) === 'Commercial Summary' && l.runs.every(r => r.weight === 'Bold' && Math.abs(r.fontSize - 13) < 0.6),
  );
  if (commHeadingLines.length !== 1) {
    fail('COMMERCIAL', `Expected exactly 1 Commercial Summary heading, found ${commHeadingLines.length}`);
  }
  const commLine = commHeadingLines[0];
  const commLinePos = commLine ? commLine.idx : lines.length;

  const termsHeadingLines = lines.filter(
    l =>
      joinLineText(l.runs) === 'Notes & Applicable Agreement Terms' &&
      l.runs.every(r => r.weight === 'Bold' && Math.abs(r.fontSize - 13) < 0.6),
  );
  if (termsHeadingLines.length > 1) {
    fail('TERMS', `Duplicate "Notes & Applicable Agreement Terms" headings found (${termsHeadingLines.length})`);
  }
  const termsLine = termsHeadingLines[0];
  const termsLinePos = termsLine ? termsLine.idx : lines.length;

  const pkgGuideHeadingLine = lines.find(
    l =>
      l.idx < commLinePos &&
      joinLineText(l.runs) === 'Package Reference Guide' &&
      l.runs.every(r => r.weight === 'SemiBold' && Math.abs(r.fontSize - 10) < 0.6),
  );
  const scopeEndPos = pkgGuideHeadingLine ? pkgGuideHeadingLine.idx : commLinePos;

  // 3, 4, 5. Scope Region with D-02 Structural Paths, D-03 Exact Descriptions & D-04 Full Line Accounting
  const scopeLines = lines.filter(l => !consumed.has(l.idx) && l.idx < scopeEndPos);

  const isRootHeadingLine = (l: VisualLine) =>
    l.runs.every(r => r.weight === 'Bold' && Math.abs(r.fontSize - 13) < 0.6);
  const isChildHeadingLine = (l: VisualLine) =>
    l.runs.every(r => r.weight === 'Bold' && Math.abs(r.fontSize - 11) < 0.6);
  const isEntryTitleLine = (l: VisualLine) =>
    l.runs.every(r => r.weight === 'SemiBold' && Math.abs(r.fontSize - 11) < 0.6);
  const SUB_HEADINGS = new Set(['SPECIFICATIONS', 'INCLUDED COMPONENTS', 'INCLUSIONS', 'EXCLUSIONS', 'CUSTOMER NOTES']);
  const isSubLabelLine = (l: VisualLine) =>
    l.runs.every(r => r.weight === 'SemiBold' && Math.abs(r.fontSize - 8.5) < 0.6) && SUB_HEADINGS.has(joinLineText(l.runs));
  const isIncludedDishesHeading = (l: VisualLine) =>
    l.runs.every(r => r.weight === 'SemiBold' && Math.abs(r.fontSize - 8.5) < 0.6) &&
    joinLineText(l.runs) === 'INCLUDED DISHES';
  const isDishLine = (l: VisualLine) =>
    l.runs.some(r => Math.abs(r.fontSize - 10) < 0.5 && r.weight === 'Regular');

  const extractedHeadings: ActualPdfExtractionSummary['headings'] = [];
  const extractedMenus: ActualPdfExtractionSummary['menuOccurrences'] = [];
  const actualScopeBlocks: ActualPdfExtractionSummary['serviceScopeBlocks'] = [];

  let rootCounter = 0;
  let childCounter = 0;
  let currentPath = manifest.orderedSectionHeadings.length === 0 ? 'UNSECTIONED' : 'UNSECTIONED';
  let currentSecTitle: string | null = null;
  let sCursor = 0;

  while (sCursor < scopeLines.length) {
    const line = scopeLines[sCursor];
    const lineTxt = joinLineText(line.runs);

    if (isRootHeadingLine(line) || isChildHeadingLine(line)) {
      consumed.add(line.idx);
      const isRoot = isRootHeadingLine(line);
      if (lineTxt === 'Package Scope Details') {
        currentPath = 'PACKAGE_FALLBACK';
        currentSecTitle = lineTxt;
        sCursor++;
        continue;
      }
      if (lineTxt === 'Additional Items & Services') {
        currentPath = 'UNSECTIONED';
        currentSecTitle = lineTxt;
        extractedHeadings.push({
          structuralPath: 'UNSECTIONED',
          parentPath: null,
          title: lineTxt,
          level: 1,
          description: null,
        });
        sCursor++;
        continue;
      }
      if (isRoot) {
        rootCounter += 1;
        childCounter = 0;
        currentPath = `R${rootCounter}`;
        currentSecTitle = lineTxt;
      } else {
        childCounter += 1;
        currentPath = `R${rootCounter}>C${childCounter}`;
        currentSecTitle = lineTxt;
      }

      // D-03: Capture exact section description immediately following heading (NotoRegular 9.5pt at margin x <= 38)
      const descParts: string[] = [];
      let nextIdx = sCursor + 1;
      while (nextIdx < scopeLines.length) {
        const cand = scopeLines[nextIdx];
        if (
          isRootHeadingLine(cand) ||
          isChildHeadingLine(cand) ||
          isEntryTitleLine(cand) ||
          cand.runs.some(r => Math.abs(r.fontSize - 10) < 0.5) ||
          cand.runs.some(r => r.x >= 40)
        ) {
          break;
        }
        if (cand.runs.every(r => r.weight === 'Regular' && Math.abs(r.fontSize - 9.5) < 0.5 && r.x < 39)) {
          descParts.push(joinLineText(cand.runs));
          consumed.add(cand.idx);
          nextIdx++;
        } else {
          break;
        }
      }
      const desc = descParts.length > 0 ? normalizeWs(descParts.join(' ')) : null;
      extractedHeadings.push({
        structuralPath: currentPath,
        parentPath: isRoot ? null : `R${rootCounter}`,
        title: lineTxt,
        level: isRoot ? 1 : 2,
        description: desc,
      });
      sCursor = nextIdx;
      continue;
    }

    if (isIncludedDishesHeading(line)) {
      consumed.add(line.idx);
      sCursor++;
      continue;
    }

    // Dish grid rows (10pt Regular)
    if (line.runs.some(r => Math.abs(r.fontSize - 10) < 0.5 && r.weight === 'Regular')) {
      const leftRuns = line.runs.filter(r => r.x < 290 && Math.abs(r.fontSize - 10) < 0.5);
      const rightRuns = line.runs.filter(r => r.x >= 290 && Math.abs(r.fontSize - 10) < 0.5);
      let anyMenu = false;
      for (const colRuns of [leftRuns, rightRuns]) {
        if (colRuns.length === 0) continue;
        const colTxt = joinLineText(colRuns);
        if (colTxt.startsWith('• ')) {
          extractedMenus.push({
            text: colTxt.slice(2).trim(),
            sectionPath: currentPath,
            sectionTitle: currentSecTitle,
          });
          anyMenu = true;
        } else if (extractedMenus.length > 0 && rightRuns.length === 0) {
          // Single-column wrapped continuation of long dish name
          extractedMenus[extractedMenus.length - 1].text = normalizeWs(`${extractedMenus[extractedMenus.length - 1].text} ${colTxt}`);
          anyMenu = true;
        }
      }
      if (anyMenu) {
        consumed.add(line.idx);
        sCursor++;
        continue;
      }
    }

    // Entry blocks (11pt SemiBold)
    if (isEntryTitleLine(line)) {
      consumed.add(line.idx);
      const ownerTitle = lineTxt;
      const baseOwner = ownerTitle
        .replace(/ \((?:Per-Person|Fixed) Package\)$/, '')
        .replace(/ \[Package [A-Z0-9]+\]$/, '');
      if (!ownerFirstSeenPage.has(baseOwner)) ownerFirstSeenPage.set(baseOwner, line.page);

      let endIdx = sCursor + 1;
      while (endIdx < scopeLines.length) {
        const nl = scopeLines[endIdx];
        if (isRootHeadingLine(nl) || isChildHeadingLine(nl) || isEntryTitleLine(nl) || isIncludedDishesHeading(nl) || isDishLine(nl)) break;
        endIdx++;
      }

      const blockLines = scopeLines.slice(sCursor + 1, endIdx);
      const isPackageScope =
        blockLines.length > 0 &&
        (ownerTitle.includes('Per-Person Package') || ownerTitle.includes('Fixed Package') || currentPath === 'PACKAGE_FALLBACK');

      if (blockLines.length > 0) {
        // Parse service details strictly by sub-region
        let bIdx = 0;
        const sDescParts: string[] = [];
        while (bIdx < blockLines.length && !isSubLabelLine(blockLines[bIdx])) {
          const bl = blockLines[bIdx];
          if (bl.runs.every(r => r.weight === 'Regular' && Math.abs(r.fontSize - 9.5) < 0.5 && r.x >= 40)) {
            sDescParts.push(joinLineText(bl.runs));
            consumed.add(bl.idx);
            bIdx++;
          } else {
            break;
          }
        }
        const serviceDesc = sDescParts.length > 0 ? normalizeWs(sDescParts.join(' ')) : null;

        const specRows: Array<{ label: string; value: string }> = [];
        const compRows: string[][] = [];
        let compHeaders: string[] = [];
        const inclusions: string[] = [];
        const exclusions: string[] = [];
        let customerNote: string | null = null;
        let sawSpecBlock = false;
        let sawCompBlock = false;
        let sawIncBlock = false;
        let sawExcBlock = false;
        let sawNoteBlock = false;

        while (bIdx < blockLines.length) {
          const hdrLine = blockLines[bIdx];
          if (!isSubLabelLine(hdrLine)) break;
          const hdr = joinLineText(hdrLine.runs);
          consumed.add(hdrLine.idx);
          bIdx++;

          const subEnd = (() => {
            let k = bIdx;
            while (k < blockLines.length && !isSubLabelLine(blockLines[k])) k++;
            return k;
          })();
          const subLines = blockLines.slice(bIdx, subEnd);

          if (hdr === 'SPECIFICATIONS') {
            sawSpecBlock = true;
            for (const sl of subLines) {
              consumed.add(sl.idx);
              const left = normalizeWs(sl.runs.filter(r => r.x < 201).map(r => r.text).join(' '));
              const right = normalizeWs(sl.runs.filter(r => r.x >= 201).map(r => r.text).join(' '));
              if (left === 'Specification' && right === 'Details') continue;
              if (left && left !== '(cont.)') specRows.push({ label: left, value: right });
              else if (specRows.length > 0 && right) {
                specRows[specRows.length - 1].value = normalizeWs(`${specRows[specRows.length - 1].value} ${right}`);
              }
            }
          } else if (hdr === 'INCLUDED COMPONENTS') {
            sawCompBlock = true;
            const headerLine = subLines[0];
            if (headerLine) {
              consumed.add(headerLine.idx);
              const hdrRuns = headerLine.runs.map(r => ({ text: r.text.trim(), x: r.x }));
              compHeaders = hdrRuns.map(h => h.text);
              const colRanges = hdrRuns.map((h, hi) => ({
                minX: h.x - 6,
                maxX: hi + 1 < hdrRuns.length ? hdrRuns[hi + 1].x - 6 : 600,
              }));
              for (const dl of subLines.slice(1)) {
                consumed.add(dl.idx);
                if (dl.runs.map(r => r.text.trim()).join('|') === compHeaders.join('|')) continue;
                const cells = colRanges.map(cr =>
                  normalizeWs(dl.runs.filter(r => r.x >= cr.minX && r.x < cr.maxX).map(r => r.text).join(' ')),
                );
                if ((cells[0] === '(cont.)' || cells[0] === '') && compRows.length > 0) {
                  for (let ci = 1; ci < cells.length; ci++) {
                    if (cells[ci]) compRows[compRows.length - 1][ci] = normalizeWs(`${compRows[compRows.length - 1][ci]} ${cells[ci]}`);
                  }
                } else {
                  compRows.push(cells);
                }
              }
            }
          } else if (hdr === 'INCLUSIONS') {
            sawIncBlock = true;
            for (const sl of subLines) {
              consumed.add(sl.idx);
              const t = joinLineText(sl.runs);
              if (t.startsWith('• ')) inclusions.push(t.slice(2).trim());
              else if (inclusions.length > 0) inclusions[inclusions.length - 1] = normalizeWs(`${inclusions[inclusions.length - 1]} ${t}`);
            }
          } else if (hdr === 'EXCLUSIONS') {
            sawExcBlock = true;
            for (const sl of subLines) {
              consumed.add(sl.idx);
              const t = joinLineText(sl.runs);
              if (t.startsWith('• ')) exclusions.push(t.slice(2).trim());
              else if (exclusions.length > 0) exclusions[exclusions.length - 1] = normalizeWs(`${exclusions[exclusions.length - 1]} ${t}`);
            }
          } else if (hdr === 'CUSTOMER NOTES') {
            sawNoteBlock = true;
            for (const sl of subLines) consumed.add(sl.idx);
            customerNote = normalizeWs(subLines.map(sl => joinLineText(sl.runs)).join(' '));
          } else {
            fail('SCOPE', `Unexpected service-detail subheading "${hdr}" under "${ownerTitle}"`);
          }
          bIdx = subEnd;
        }

        actualScopeBlocks.push({
          ownerTitle,
          sectionPath: currentPath,
          sectionTitle: currentSecTitle,
          isPackageScope,
          description: serviceDesc,
          specifications: specRows,
          componentHeaders: compHeaders,
          components: compRows,
          inclusions,
          exclusions,
          customerNote,
        });
      }

      sCursor = endIdx;
      continue;
    }

    // Any unhandled line stays unconsumed -> caught below in D-04!
    sCursor++;
  }

  // Validate heading paths, order, and D-03 exact section descriptions
  if (extractedHeadings.length !== manifest.orderedSectionHeadings.length) {
    fail('HIERARCHY', `PDF heading count mismatch: expected ${manifest.orderedSectionHeadings.length}, got ${extractedHeadings.length}`);
  } else {
    manifest.orderedSectionHeadings.forEach((exp, idx) => {
      const act = extractedHeadings[idx];
      if (act.title !== exp.title || act.level !== exp.level || act.structuralPath !== exp.structuralPath || act.parentPath !== exp.parentPath) {
        fail(
          'HIERARCHY',
          `PDF Heading[${idx}] mismatch: expected level-${exp.level} "${exp.title}" (${exp.structuralPath}, parent=${exp.parentPath}), got level-${act.level} "${act.title}" (${act.structuralPath}, parent=${act.parentPath})`,
        );
      }
      const expDesc = exp.description ? normalizeWs(exp.description) : null;
      if (act.description !== expDesc) {
        fail('HIERARCHY', `PDF section "${exp.title}" (${exp.structuralPath}) description mismatch: expected ${JSON.stringify(expDesc)}, got ${JSON.stringify(act.description)}`);
      }
    });
  }

  // Validate menus (count, text, structural sectionPath & sectionTitle)
  const expectedMenus = manifest.orderedMenuOccurrences.map(m => (m.packageRef ? `${m.name} [${m.packageRef}]` : m.name));
  if (extractedMenus.length !== expectedMenus.length) {
    fail('MENU', `PDF menu count mismatch: expected ${expectedMenus.length}, got ${extractedMenus.length}`);
  } else {
    expectedMenus.forEach((expMenu, idx) => {
      const act = extractedMenus[idx];
      const expObj = manifest.orderedMenuOccurrences[idx];
      if (act.text !== expMenu) fail('MENU', `PDF Menu[${idx}] mismatch: expected "${expMenu}", got "${act.text}"`);
      if (act.sectionPath !== expObj.sectionPath) {
        fail('MENU', `PDF Menu[${idx}] "${expMenu}" section path mismatch: expected "${expObj.sectionPath}", got "${act.sectionPath}"`);
      }
      if (expObj.sectionTitle !== null && act.sectionTitle !== expObj.sectionTitle) {
        fail('MENU', `PDF Menu[${idx}] "${expMenu}" section mismatch: expected "${expObj.sectionTitle}", got "${act.sectionTitle}"`);
      }
    });
  }

  // Validate package & service scope blocks + empty-collection enforcement (D-03 & D-04)
  const expectedScopeBlocks = manifest.serviceScopeEntries.filter(e => e.details !== null);
  const actualPkgScopeCount = actualScopeBlocks.filter(b => b.isPackageScope).length;
  if (actualScopeBlocks.length !== expectedScopeBlocks.length) {
    fail('SCOPE', `PDF service-details block count mismatch: expected ${expectedScopeBlocks.length}, got ${actualScopeBlocks.length}`);
  }
  if (actualPkgScopeCount !== manifest.packageScopeCount) {
    fail('SCOPE', `PDF package scope count mismatch: expected ${manifest.packageScopeCount}, got ${actualPkgScopeCount}`);
  }

  expectedScopeBlocks.forEach((exp, idx) => {
    const act = actualScopeBlocks[idx];
    if (!act) return;
    const expectedPdfTitle = exp.expectedTitle
      .replace(/ Per-Person Package$/, ' (Per-Person Package)')
      .replace(/ Fixed Package$/, ' (Fixed Package)');
    if (act.ownerTitle !== expectedPdfTitle) {
      fail('SCOPE', `PDF service block[${idx}] owner mismatch: expected "${expectedPdfTitle}", got "${act.ownerTitle}"`);
    }
    if (act.sectionPath !== exp.sectionPath) {
      fail('SCOPE', `PDF service block[${idx}] section path mismatch: expected "${exp.sectionPath}", got "${act.sectionPath}"`);
    }
    if (exp.sectionTitle !== null && act.sectionTitle !== exp.sectionTitle) {
      fail('SCOPE', `PDF service block[${idx}] section mismatch: expected "${exp.sectionTitle}", got "${act.sectionTitle}"`);
    }

    const d = exp.details!;
    const expServiceDesc = cleanOptionalText(d.description) ? normalizeWs(d.description!) : null;
    if (act.description !== expServiceDesc) {
      fail('SCOPE', `PDF service "${exp.ownerName}" description mismatch: expected ${JSON.stringify(expServiceDesc)}, got ${JSON.stringify(act.description)}`);
    }

    if (act.specifications.length !== d.specifications.length) {
      fail('SCOPE', `PDF service "${exp.ownerName}" spec count mismatch: expected ${d.specifications.length}, got ${act.specifications.length}`);
    } else {
      d.specifications.forEach((sp, si) => {
        if (act.specifications[si].label !== normalizeWs(sp.label) || act.specifications[si].value !== normalizeWs(sp.value)) {
          fail('SCOPE', `PDF service "${exp.ownerName}" spec[${si}] mismatch`);
        }
      });
    }

    if (act.components.length !== d.components.length) {
      fail('SCOPE', `PDF service "${exp.ownerName}" component count mismatch: expected ${d.components.length}, got ${act.components.length}`);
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
      if (act.componentHeaders && act.componentHeaders.join('|') !== expectedHeaders.join('|')) {
        fail('SCOPE', `PDF service "${exp.ownerName}" component headers mismatch: expected ${JSON.stringify(expectedHeaders)}, got ${JSON.stringify(act.componentHeaders)}`);
      }
      const expectedColCount = expectedHeaders.length;
      d.components.forEach((cp, ci) => {
        const row = act.components[ci];
        if (row.length !== expectedColCount) {
          fail('SCOPE', `PDF service "${exp.ownerName}" component[${ci}] column count mismatch: expected ${expectedColCount}, got ${row.length}`);
          return;
        }
        if (row[0] !== normalizeWs(cp.name)) fail('SCOPE', `PDF service "${exp.ownerName}" component[${ci}] name mismatch`);
        let cCol = 1;
        if (hasQty) {
          const expQ = normalizeWs([cp.quantity, cleanOptionalText(cp.unit)].filter(v => v !== null && v !== '').join(' '));
          if (row[cCol] !== expQ) fail('SCOPE', `PDF service "${exp.ownerName}" component[${ci}] qty/unit mismatch: expected "${expQ}", got "${row[cCol]}"`);
          cCol++;
        }
        if (hasDesc) {
          const expD = normalizeWs(cleanOptionalText(cp.description) ?? '');
          if (row[cCol] !== expD) fail('SCOPE', `PDF service "${exp.ownerName}" component[${ci}] description mismatch`);
          cCol++;
        }
        if (hasNotes) {
          const expN = normalizeWs(cleanOptionalText(cp.notes) ?? '');
          if (row[cCol] !== expN) fail('SCOPE', `PDF service "${exp.ownerName}" component[${ci}] notes mismatch`);
        }
      });
    }

    if (act.inclusions.length !== d.inclusions.length || d.inclusions.some((v, vi) => act.inclusions[vi] !== normalizeWs(v))) {
      fail('SCOPE', `PDF service "${exp.ownerName}" inclusions mismatch (expected ${d.inclusions.length}, got ${act.inclusions.length})`);
    }
    if (act.exclusions.length !== d.exclusions.length || d.exclusions.some((v, vi) => act.exclusions[vi] !== normalizeWs(v))) {
      fail('SCOPE', `PDF service "${exp.ownerName}" exclusions mismatch (expected ${d.exclusions.length}, got ${act.exclusions.length})`);
    }
    const expCNote = cleanOptionalText(d.customerNotes) ? normalizeWs(d.customerNotes!) : null;
    if (act.customerNote !== expCNote) {
      const missingTag = expCNote !== null && act.customerNote === null ? ' (missing CUSTOMER NOTES)' : '';
      fail('SCOPE', `PDF service "${exp.ownerName}" customer note mismatch${missingTag}: expected ${JSON.stringify(expCNote)}, got ${JSON.stringify(act.customerNote)}`);
    }
  });

  // Also ensure continuation owner labels on pages >= 2 actually started on an earlier page!
  for (const pe of pageEvidence) {
    if (pe.contContextLabel && pe.contContextLabel.endsWith(' — continued')) {
      const ownerPart = pe.contContextLabel.slice(0, -' — continued'.length);
      const firstPage = ownerFirstSeenPage.get(ownerPart);
      if (firstPage !== undefined && firstPage >= pe.page) {
        fail('SCOPE', `Page ${pe.page} continuation owner "${ownerPart}" did not originate on an earlier page`);
      }
    }
  }

  // 4. Package Reference Guide verification (D-04)
  const extractedLegendEntries: string[] = [];
  if (pkgGuideHeadingLine) {
    consumed.add(pkgGuideHeadingLine.idx);
    for (const l of lines) {
      if (l.idx > pkgGuideHeadingLine.idx && l.idx < commLinePos && !consumed.has(l.idx)) {
        consumed.add(l.idx);
        extractedLegendEntries.push(joinLineText(l.runs));
      }
    }
  }
  if (manifest.packageLegendEntries.length === 0) {
    if (pkgGuideHeadingLine || extractedLegendEntries.length > 0) {
      fail('SCOPE', 'Unexpected Package Reference Guide present for single/zero-package agreement');
    }
  } else {
    if (
      extractedLegendEntries.length !== manifest.packageLegendEntries.length ||
      manifest.packageLegendEntries.some((exp, idx) => extractedLegendEntries[idx] !== exp)
    ) {
      fail(
        'SCOPE',
        `Package Reference Guide mismatch: expected ${manifest.packageLegendEntries.length} entries, got ${extractedLegendEntries.length}`,
      );
    }
  }

  // 5. Commercial Summary Rows & Totals
  const commRows: Array<{ particulars: string; qty: string; unit: string; rate: string; amount: string }> = [];
  const totalsLines: Array<{ label: string; value: string }> = [];
  if (commLine) {
    consumed.add(commLine.idx);
    const commEndPos = termsLine ? termsLine.idx : lines.length;
    const commLines = lines.filter(l => l.idx > commLine.idx && l.idx < commEndPos);
    const grandLines = commLines.filter(l => joinLineText(l.runs).startsWith('AGREEMENT TOTAL'));
    if (grandLines.length !== 1) {
      fail('TOTALS', `Expected exactly 1 AGREEMENT TOTAL row, found ${grandLines.length}`);
    }
    const grandLine = grandLines[0];
    const tableEndIdx = grandLine ? grandLine.idx : commEndPos;

    for (const cl of commLines) {
      if (cl.idx > tableEndIdx) continue; // Leave anything after AGREEMENT TOTAL unconsumed -> caught as unexpected trailing content!
      const joined = joinLineText(cl.runs);
      if (cl.idx === tableEndIdx && grandLine) {
        consumed.add(cl.idx);
        const lbl = normalizeWs(cl.runs.filter(r => r.x < 424).map(r => r.text).join(' '));
        const val = normalizeWs(cl.runs.filter(r => r.x >= 424).map(r => r.text).join(' '));
        totalsLines.push({ label: lbl === 'AGREEMENT TOTAL' ? 'Agreement Total' : lbl, value: val });
        continue;
      }
      if (joined === 'Particulars Qty Unit Rate Amount') {
        consumed.add(cl.idx);
        continue;
      }
      const isTotalLine = cl.runs.some(r => r.x >= 290 && r.x < 350) && !cl.runs.some(r => r.x < 250);
      if (isTotalLine && cl.runs.length >= 2) {
        consumed.add(cl.idx);
        const lbl = normalizeWs(cl.runs.filter(r => r.x < 424).map(r => r.text).join(' '));
        const val = normalizeWs(cl.runs.filter(r => r.x >= 424).map(r => r.text).join(' '));
        totalsLines.push({ label: lbl, value: val });
        continue;
      }
      const particulars = normalizeWs(cl.runs.filter(r => r.x < 269).map(r => r.text).join(' '));
      const qty = normalizeWs(cl.runs.filter(r => r.x >= 269 && r.x < 324).map(r => r.text).join(' '));
      const unit = normalizeWs(cl.runs.filter(r => r.x >= 324 && r.x < 379).map(r => r.text).join(' '));
      const rate = normalizeWs(cl.runs.filter(r => r.x >= 379 && r.x < 464).map(r => r.text).join(' '));
      const amount = normalizeWs(cl.runs.filter(r => r.x >= 464).map(r => r.text).join(' '));

      if (particulars === '(cont.)' && commRows.length > 0) {
        consumed.add(cl.idx);
        continue;
      }
      if (particulars && !qty && !rate && !amount && commRows.length > 0 && cl.runs.every(r => r.x < 269 && r.weight === 'Regular')) {
        consumed.add(cl.idx);
        commRows[commRows.length - 1].particulars = normalizeWs(`${commRows[commRows.length - 1].particulars} ${particulars}`);
        continue;
      }
      if (qty || rate || amount) {
        consumed.add(cl.idx);
        commRows.push({ particulars, qty, unit, rate, amount });
      }
    }

    if (commRows.length !== manifest.commercialRows.length) {
      fail('COMMERCIAL', `PDF commercial row count mismatch: expected ${manifest.commercialRows.length}, got ${commRows.length}`);
    } else {
      manifest.commercialRows.forEach((exp, idx) => {
        const act = commRows[idx];
        if (act.particulars !== exp.particulars) fail('COMMERCIAL', `PDF Commercial[${idx}] particulars mismatch: expected "${exp.particulars}", got "${act.particulars}"`);
        if (act.qty !== exp.quantity) fail('COMMERCIAL', `PDF Commercial[${idx}] qty mismatch: expected "${exp.quantity}", got "${act.qty}"`);
        if (act.unit !== exp.unit) fail('COMMERCIAL', `PDF Commercial[${idx}] unit mismatch: expected "${exp.unit}", got "${act.unit}"`);
        if (act.rate !== exp.rate) fail('COMMERCIAL', `PDF Commercial[${idx}] rate mismatch: expected "${exp.rate}", got "${act.rate}"`);
        if (act.amount !== exp.amount) fail('COMMERCIAL', `PDF Commercial[${idx}] amount mismatch: expected "${exp.amount}", got "${act.amount}"`);
      });
    }

    if (totalsLines.length !== manifest.totals.length) {
      fail('TOTALS', `PDF totals count mismatch: expected ${manifest.totals.length}, got ${totalsLines.length}`);
    } else {
      manifest.totals.forEach((exp, idx) => {
        const act = totalsLines[idx];
        if (act.label !== exp.label || act.value !== exp.value) {
          fail('TOTALS', `PDF Total[${idx}] mismatch: expected "${exp.label}: ${exp.value}", got "${act.label}: ${act.value}"`);
        }
      });
    }
  }

  // 6. Notes & Applicable Terms with D-06 Paragraph Integrity (and zero global payment phrase ban - D-07)
  let actualCustomerNotes: string | null = null;
  let actualTermsReconstructed: string | null = null;
  const hasTermsExpected = manifest.applicableTerms.source !== 'EXPLICIT_NONE' && manifest.applicableTerms.content.trim().length > 0;

  if (termsLine) {
    consumed.add(termsLine.idx);
    const termsRegionLines = lines.filter(l => l.idx > termsLine.idx);
    const cnHeading = termsRegionLines.find(
      l => joinLineText(l.runs) === 'Customer Notes' && l.runs.every(r => r.weight === 'SemiBold' && Math.abs(r.fontSize - 9.5) < 0.6),
    );
    const appHeading = termsRegionLines.find(
      l => joinLineText(l.runs) === 'Applicable Terms & Conditions' && l.runs.every(r => r.weight === 'SemiBold' && Math.abs(r.fontSize - 9.5) < 0.6),
    );

    if (cnHeading) {
      consumed.add(cnHeading.idx);
      const cnEnd = appHeading ? appHeading.idx : lines.length;
      const cnLines = termsRegionLines.filter(l => l.idx > cnHeading.idx && l.idx < cnEnd);
      for (const l of cnLines) consumed.add(l.idx);
      actualCustomerNotes = normalizeWs(cnLines.map(l => joinLineText(l.runs)).join(' '));
    }

    if (appHeading) {
      consumed.add(appHeading.idx);
      const appLines = termsRegionLines.filter(l => l.idx > appHeading.idx);
      for (const l of appLines) consumed.add(l.idx);
      const { reconstructed, ambiguousLineBreaks } = reconstructTermsParagraphs(appLines);
      actualTermsReconstructed = reconstructed;

      if (!hasTermsExpected) {
        fail('TERMS', 'EXPLICIT_NONE must not render Applicable Terms & Conditions');
      } else {
        const expNorm = normalizeWs(manifest.applicableTerms.content);
        const actNorm = normalizeWs(reconstructed);
        if (actNorm !== expNorm) {
          fail('TERMS', 'PDF applicable terms content mismatch (wording/punctuation/ordering)');
        } else {
          // Verify paragraph boundaries (`\n\n`) and explicit line-breaks
          const expParas = manifest.applicableTerms.content.split(/\n\s*\n/).map(p => normalizeWs(p));
          const actParas = reconstructed.split(/\n\s*\n/).map(p => normalizeWs(p));
          if (expParas.length > 1 && actParas.length !== expParas.length) {
            fail('TERMS', `Applicable terms paragraph count mismatch: expected ${expParas.length} paragraphs, got ${actParas.length}`);
          } else if (expParas.length > 1 && expParas.some((ep, pi) => actParas[pi] !== ep)) {
            fail('TERMS', 'Applicable terms paragraph content mismatch');
          } else if (manifest.applicableTerms.content.includes('\n')) {
            // Check single-newline breaks where distinguishable from physical wrap
            const expLines = manifest.applicableTerms.content.split(/\r?\n/).map(s => s.trim()).filter(Boolean);
            const actLines = reconstructed.split(/\r?\n/).map(s => s.trim()).filter(Boolean);
            if (actLines.length !== expLines.length || expLines.some((el, li) => actLines[li] !== el)) {
              if (!ambiguousLineBreaks) {
                fail('TERMS', `Applicable terms line/paragraph boundary mismatch: expected ${expLines.length} lines, got ${actLines.length}`);
              } else {
                unverified.push({
                  guarantee: 'Applicable terms single-newline boundary at right margin',
                  reason: 'One or more line breaks occurred near the PDF right margin where coordinate layout cannot distinguish explicit newlines from physical word wrapping.',
                });
              }
            }
          }
        }
      }
    } else if (hasTermsExpected) {
      fail('TERMS', 'Missing Applicable Terms & Conditions heading');
    }
  } else if (manifest.customerNotes || hasTermsExpected) {
    fail('TERMS', 'Missing Notes & Applicable Agreement Terms section');
  }

  const expCustNotesNorm = manifest.customerNotes ? normalizeWs(manifest.customerNotes) : null;
  if (actualCustomerNotes !== expCustNotesNorm) {
    fail('TERMS', `Customer notes mismatch: expected ${JSON.stringify(expCustNotesNorm)}, got ${JSON.stringify(actualCustomerNotes)}`);
  }

  // D-04: Account for ALL unconsumed substantive lines across the entire PDF
  const unconsumedLines: Array<{ page: number; y: number; text: string }> = [];
  for (const l of lines) {
    if (!consumed.has(l.idx)) {
      const t = joinLineText(l.runs);
      if (t.length > 0) {
        unconsumedLines.push({ page: l.page, y: Number(l.y.toFixed(2)), text: t });
      }
    }
  }
  if (unconsumedLines.length > 0) {
    fail(
      'STRUCTURE',
      `Unexpected substantive content outside recognized PDF regions (count=${unconsumedLines.length}): "${unconsumedLines[0].text}"`,
    );
  }

  // 8. Privacy checks across all runs + PDF Info dictionary
  const allExtractedText = ext.runs.map(r => r.text).join(' ');
  const infoValuesText = Object.values(ext.infoMetadata).join(' ');
  for (const marker of forbiddenMarkers) {
    if (allExtractedText.includes(marker) || infoValuesText.includes(marker)) {
      fail('PRIVACY', `Forbidden marker leaked in PDF: "${marker}"`);
    }
  }

  const counts: AgreementPdfVerificationCounts = {
    pages: pageCount,
    headings: { expected: manifest.orderedSectionHeadings.length, actual: extractedHeadings.length },
    menuOccurrences: { expected: expectedMenus.length, actual: extractedMenus.length },
    packageScopeOccurrences: { expected: manifest.packageScopeCount, actual: actualPkgScopeCount },
    serviceDetailsBlocks: { expected: expectedScopeBlocks.length, actual: actualScopeBlocks.length },
    commercialRows: { expected: manifest.commercialRows.length, actual: commRows.length },
    totalsRows: { expected: manifest.totals.length, actual: totalsLines.length },
  };

  const status: AgreementPdfVerificationResult['status'] =
    failures.length > 0 ? 'FAILED' : unverified.length > 0 ? 'PARTIAL_UNVERIFIED' : 'VERIFIED';

  return {
    status,
    failures,
    unverified,
    counts,
    structural: {
      readable: ext.readable,
      pageCount,
      declaredPageCount: ext.declaredPageCount,
      a4DimensionsValid,
      embeddedFonts: ext.embeddedFonts,
      imageXObjectCount: ext.imageXObjectIds.length,
      securityClean: ext.securityClean,
      pageNumbersValid,
      infoMetadata: ext.infoMetadata,
    },
    logoComparison,
    actualExtraction: {
      pageCount,
      declaredPageCount: ext.declaredPageCount,
      pageDimensionsPt: ext.pageDimensionsPt,
      docType,
      companyName,
      legalName,
      tagline,
      contactLine: actualContactLine,
      metadataPairs,
      headings: extractedHeadings,
      menuOccurrences: extractedMenus,
      serviceScopeBlocks: actualScopeBlocks,
      packageLegendEntries: extractedLegendEntries,
      commercialRows: commRows,
      totals: totalsLines,
      customerNotes: actualCustomerNotes,
      applicableTermsReconstructed: actualTermsReconstructed,
      pageEvidence,
      unconsumedLines,
    },
  };
}

export function verifyAgreementThreeWayParity(
  agreement: AgreementPresentationV1,
  html: string,
  pdf: Buffer,
  forbiddenMarkers: string[] = [],
): ThreeWayParityResult {
  const manifest = buildExpectedAgreementManifest(agreement);
  const htmlRes = verifyAgreementHtmlSemantics(manifest, html, forbiddenMarkers);
  const pdfRes = verifyAgreementPdfSemantics(manifest, pdf, forbiddenMarkers, agreement.branding.logoDataUri);
  const parityFailures: string[] = [];

  if (htmlRes.counts.headings.actual !== pdfRes.counts.headings.actual) {
    parityFailures.push(`Heading count parity mismatch: HTML=${htmlRes.counts.headings.actual}, PDF=${pdfRes.counts.headings.actual}`);
  }
  if (htmlRes.counts.menuOccurrences.actual !== pdfRes.counts.menuOccurrences.actual) {
    parityFailures.push(`Menu count parity mismatch: HTML=${htmlRes.counts.menuOccurrences.actual}, PDF=${pdfRes.counts.menuOccurrences.actual}`);
  }
  if (htmlRes.counts.packageScopeOccurrences.actual !== pdfRes.counts.packageScopeOccurrences.actual) {
    parityFailures.push(`Package scope parity mismatch: HTML=${htmlRes.counts.packageScopeOccurrences.actual}, PDF=${pdfRes.counts.packageScopeOccurrences.actual}`);
  }
  if (htmlRes.counts.serviceDetailsBlocks.actual !== pdfRes.counts.serviceDetailsBlocks.actual) {
    parityFailures.push(`Service block parity mismatch: HTML=${htmlRes.counts.serviceDetailsBlocks.actual}, PDF=${pdfRes.counts.serviceDetailsBlocks.actual}`);
  }
  if (htmlRes.counts.commercialRows.actual !== pdfRes.counts.commercialRows.actual) {
    parityFailures.push(`Commercial row parity mismatch: HTML=${htmlRes.counts.commercialRows.actual}, PDF=${pdfRes.counts.commercialRows.actual}`);
  }
  if (htmlRes.counts.totalsRows.actual !== pdfRes.counts.totalsRows.actual) {
    parityFailures.push(`Totals count parity mismatch: HTML=${htmlRes.counts.totalsRows.actual}, PDF=${pdfRes.counts.totalsRows.actual}`);
  }

  const combined =
    htmlRes.status === 'FAILED' || pdfRes.status === 'FAILED' || parityFailures.length > 0
      ? 'FAILED'
      : htmlRes.status === 'PARTIAL_UNVERIFIED' || pdfRes.status === 'PARTIAL_UNVERIFIED'
        ? 'PARTIAL_UNVERIFIED'
        : 'VERIFIED';

  return {
    status: combined,
    html: htmlRes,
    pdf: pdfRes,
    parityFailures,
  };
}
