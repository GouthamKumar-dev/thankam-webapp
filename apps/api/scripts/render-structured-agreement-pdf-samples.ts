import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'fs';
import { resolve } from 'path';
import { calculateHtmlSha256, calculatePdfSha256 } from '../src/modules/quotations/agreement-snapshot-integrity';
import {
  type AgreementSnapshotEnvelopeV2,
  createAgreementSnapshotV2,
  projectAgreementPresentation,
  verifyAgreementSnapshotV2,
} from '../src/modules/quotations/agreement-snapshot-v2';
import { renderStructuredAgreementPdf } from '../src/modules/quotations/agreement-structured-pdf-renderer';
import { verifyAgreementThreeWayParity } from '../src/modules/quotations/agreement-pdf-semantic-verification';
import { buildExpectedAgreementManifest } from '../src/modules/quotations/agreement-html-semantic-verification';
import { runIndependentWinRtPdfCheck } from '../src/modules/quotations/agreement-pdf-image-and-parser';
import { renderStructuredAgreementHtml } from '../src/modules/quotations/agreement-structured-html-renderer';
import { projectCustomerQuotation } from '../src/modules/quotations/quotation-customer-presentation';
import { prepareLocalLogoDataUri } from '../src/modules/quotations/quotation-document-tokens';
import type { PdfLayoutDiagnostics } from '../src/modules/quotations/quotation-pdf-layout';

const SAMPLE_SLUGS = [
  'agreement-structured-56175',
  'agreement-complete-event-244125',
  'agreement-multiple-packages-61000',
  'agreement-premium-wedding-431550',
  'agreement-simple-catering',
  'agreement-old-kerala-thattukada',
  'agreement-stage-and-decoration',
  'agreement-large-menu-100',
  'agreement-missing-optional-fields',
  'agreement-explicit-none-terms',
  'agreement-explicit-alternative-terms',
  'agreement-security-escaped-content',
  'agreement-oversized-service-scope',
  'agreement-commercial-stress',
];

async function main() {
  const cBase = resolve('../../artifacts/phase-2d5-3c');
  const dBase = resolve('../../artifacts/phase-2d5-3d');
  const pdfDir = resolve(dBase, 'pdf');
  const stressDir = resolve(dBase, 'stress-pdf');
  const verDir = resolve(dBase, 'verification');
  mkdirSync(pdfDir, { recursive: true });
  mkdirSync(stressDir, { recursive: true });
  mkdirSync(verDir, { recursive: true });

  const prevVerPath = resolve(verDir, 'agreement-pdf-samples-verification.json');
  const prevBySlug = new Map<string, string>();
  if (existsSync(prevVerPath)) {
    try {
      const prev = JSON.parse(readFileSync(prevVerPath, 'utf8'));
      for (const r of prev.results ?? []) prevBySlug.set(r.slug, r.pdfSha256);
    } catch { /* ignore */ }
  }

  const results: any[] = [];
  const generatedPdfPaths: string[] = [];

  for (const slug of SAMPLE_SLUGS) {
    const envPath = resolve(cBase, 'samples', `${slug}-envelope.json`);
    const htmlPath = resolve(cBase, 'html', `${slug}.html`);
    const env: AgreementSnapshotEnvelopeV2 = JSON.parse(readFileSync(envPath, 'utf8'));
    const html = readFileSync(htmlPath, 'utf8');

    const verified = verifyAgreementSnapshotV2(env, {
      agreementId: env.payload.identity.agreementId,
      quotationId: env.payload.identity.quotationId,
      commercialVersion: env.payload.identity.commercialVersion,
      issuedAt: env.payload.identity.issuedAt,
    });
    const agr = projectAgreementPresentation(verified);

    const diagnostics: PdfLayoutDiagnostics = {
      pageCount: 0,
      tableContinuations: 0,
      oversizedTextFragments: 0,
      oversizedTableRows: 0,
      headingPageBreaks: 0,
      headerHeightPt: 0,
      footerHeightPt: 0,
      bodyBottomYPt: 0,
      continuationTopYPt: 0,
    };
    const pdf = await renderStructuredAgreementPdf(agr, {
      sampleNotice: 'FICTIONAL SAMPLE AGREEMENT — NOT ISSUED',
      diagnosticsOut: diagnostics,
    });
    const pdf2 = await renderStructuredAgreementPdf(agr, {
      sampleNotice: 'FICTIONAL SAMPLE AGREEMENT — NOT ISSUED',
    });

    const pdfSha256 = calculatePdfSha256(pdf);
    const pdfSha256Second = calculatePdfSha256(pdf2);
    const deterministicBytes = pdf.equals(pdf2) && pdfSha256 === pdfSha256Second;
    const htmlSha256 = calculateHtmlSha256(html);

    const outPdfPath = resolve(pdfDir, `${slug}.pdf`);
    writeFileSync(outPdfPath, pdf);
    generatedPdfPaths.push(outPdfPath);

    const expectedManifest = buildExpectedAgreementManifest(agr);
    const parity = verifyAgreementThreeWayParity(agr, html, pdf);
    const previousPdfSha256 = prevBySlug.get(slug) ?? null;

    results.push({
      slug,
      pdfFile: `${slug}.pdf`,
      htmlFile: `${slug}.html`,
      payloadSha256: env.integrity.payloadSha256,
      htmlSha256,
      previousPdfSha256,
      pdfSha256,
      pdfBytesChangedFromD: previousPdfSha256 ? previousPdfSha256 !== pdfSha256 : null,
      pdfBytes: pdf.length,
      pageCount: parity.pdf.counts.pages,
      deterministicBytes,
      threeWayStatus: parity.status,
      htmlStatus: parity.html.status,
      pdfStatus: parity.pdf.status,
      htmlFailures: parity.html.failures,
      pdfFailures: parity.pdf.failures,
      pdfUnverified: parity.pdf.unverified,
      parityFailures: parity.parityFailures,
      counts: parity.pdf.counts,
      structural: parity.pdf.structural,
      logoComparison: parity.pdf.logoComparison,
      expectedManifest,
      htmlActualExtraction: parity.html.actualExtraction,
      pdfActualExtraction: parity.pdf.actualExtraction,
      diagnostics,
      total: agr.presentation.commercialSummary.total,
    });
  }

  // Additional stress sample: multi-page oversized service description, oversized spec/component rows, long terms, repeated headings
  const longPara = Array.from({ length: 25 }, (_, i) => `Paragraph ${i + 1}: Fictional oversized structural rigging, fire-retardant draping, acoustic baffling, and stage handover schedule clause.`).join('\n');
  const longTerms = Array.from({ length: 40 }, (_, i) => `${i + 1}. Fictional stress-test contractual term covering venue access, power backup, and equipment safety.`).join('\n');
  const stressProj = projectCustomerQuotation({
    quotationNumber: 'Q-2030-STRESS-MULTIPAGE',
    status: 'FINALIZED',
    createdAt: '2026-12-15T10:00:00.000Z',
    eventDate: '2030-12-15',
    eventType: 'Multi-Page Stress Gala',
    venue: 'Fictional Mega Convention Hall, Ernakulam, Kerala',
    guestCount: 500,
    customerName: 'Fictional Very Long Customer Organization Name Private Limited',
    commercialVersion: 3,
    reviewVersion: 3,
    presentationSchemaVersion: 1,
    subTotal: 150000,
    discountAmount: 5000,
    extraChargesAmount: 2500,
    gstPercent: 18,
    gstAmount: 26550,
    grandTotal: 174050,
    terms: longTerms,
    sections: [
      { id: 'sec-1', parentId: null, title: 'Event Production', description: 'Morning setup', sortOrder: 0 },
      { id: 'sec-2', parentId: null, title: 'Event Production', description: 'Evening setup', sortOrder: 1 },
    ],
    items: [
      {
        id: 'svc-long',
        name: 'Grand Panoramic Stage & Acoustic Rigging Package',
        pricingKind: 'SERVICE',
        pricingGroupId: null,
        groupPricingMode: null,
        quantity: 1,
        unit: 'service',
        unitPrice: 150000,
        amount: 150000,
        sectionId: 'sec-1',
        sortOrder: 0,
        presentationSortOrder: 0,
        serviceDetails: {
          schemaVersion: 1,
          description: longPara,
          specifications: [
            { label: 'Oversized Specification', value: Array.from({ length: 12 }, (_, i) => `Detail segment ${i + 1} with 40 × 20 ft truss`).join(' · ') },
          ],
          components: [
            {
              name: 'Heavy Aluminum Box Truss',
              quantity: '12',
              unit: 'Spans',
              description: Array.from({ length: 10 }, (_, i) => `Span ${i + 1} certified load-bearing`).join(', '),
              notes: Array.from({ length: 8 }, (_, i) => `Safety note ${i + 1}`).join('; '),
            },
          ],
          inclusions: ['Installation', 'Dismantling'],
          exclusions: ['Venue rigging permit'],
          customerNotes: 'Coordinate with venue electrical engineer.',
        },
      },
    ],
  });
  const stressEnv = createAgreementSnapshotV2({
    identity: {
      agreementId: '99999999-8888-4777-8666-555555555555',
      quotationId: 'q-stress-mp',
      quotationReference: stressProj.quotation.reference,
      commercialVersion: 3,
      issuedAt: '2026-12-17T10:00:00.000Z',
    },
    presentation: stressProj,
    branding: { name: 'Thankam Events', legalName: 'Thankam Events Management', logoDataUri: prepareLocalLogoDataUri() },
    applicableTerms: { schemaVersion: 1, source: 'SAVED_QUOTATION_TERMS', content: longTerms },
  });
  const stressAgr = projectAgreementPresentation(
    verifyAgreementSnapshotV2(stressEnv, {
      agreementId: stressEnv.payload.identity.agreementId,
      quotationId: stressEnv.payload.identity.quotationId,
      commercialVersion: 3,
      issuedAt: '2026-12-17T10:00:00.000Z',
    }),
  );
  const { html: stressHtml } = renderStructuredAgreementHtml(stressAgr, { sampleNotice: 'FICTIONAL STRESS SAMPLE — NOT ISSUED' });
  const stressPdf = await renderStructuredAgreementPdf(stressAgr, { sampleNotice: 'FICTIONAL STRESS SAMPLE — NOT ISSUED' });
  const stressPdfPath = resolve(stressDir, 'agreement-multipage-stress.pdf');
  writeFileSync(resolve(stressDir, 'agreement-multipage-stress-envelope.json'), JSON.stringify(stressEnv, null, 2) + '\n');
  writeFileSync(resolve(stressDir, 'agreement-multipage-stress-presentation.json'), JSON.stringify(stressAgr, null, 2) + '\n');
  writeFileSync(resolve(stressDir, 'agreement-multipage-stress.html'), stressHtml, 'utf8');
  writeFileSync(stressPdfPath, stressPdf);
  generatedPdfPaths.push(stressPdfPath);

  const stressExpectedManifest = buildExpectedAgreementManifest(stressAgr);
  const stressParity = verifyAgreementThreeWayParity(stressAgr, stressHtml, stressPdf);

  // D-08: Independent Windows WinRT PDF parser check across all 15 generated PDFs
  const independentParserResults = runIndependentWinRtPdfCheck(generatedPdfPaths);
  writeFileSync(
    resolve(verDir, 'independent-pdf-parser-check.json'),
    JSON.stringify(
      {
        parser: 'Windows.Data.Pdf.PdfDocument (WinRT)',
        totalFiles: independentParserResults.length,
        allReadable: independentParserResults.every(r => r.readable),
        results: independentParserResults,
      },
      null,
      2,
    ) + '\n',
  );

  const verifiedCount = results.filter(r => r.threeWayStatus === 'VERIFIED').length;
  const failedCount = results.filter(r => r.threeWayStatus === 'FAILED').length;
  const partialUnverifiedCount = results.filter(r => r.threeWayStatus === 'PARTIAL_UNVERIFIED').length;
  const unresolvedGuarantees = results
    .filter(r => r.pdfUnverified.length > 0)
    .map(r => ({ slug: r.slug, unverified: r.pdfUnverified }));

  writeFileSync(
    resolve(verDir, 'agreement-pdf-samples-verification.json'),
    JSON.stringify(
      {
        sampleCount: results.length,
        verifiedCount,
        failedCount,
        partialUnverifiedCount,
        unresolvedGuarantees,
        allDeterministic: results.every(r => r.deterministicBytes),
        evidenceSource: 'Actual HTML & PDF bytes via extractAgreementHtmlStructured + extractPdfStructuredSafe + Windows.Data.Pdf.PdfDocument',
        results,
        stressSample: {
          slug: 'agreement-multipage-stress',
          payloadSha256: stressEnv.integrity.payloadSha256,
          htmlSha256: calculateHtmlSha256(stressHtml),
          pdfBytes: stressPdf.length,
          pdfSha256: calculatePdfSha256(stressPdf),
          pageCount: stressParity.pdf.counts.pages,
          threeWayStatus: stressParity.status,
          htmlStatus: stressParity.html.status,
          pdfStatus: stressParity.pdf.status,
          pdfFailures: stressParity.pdf.failures,
          pdfUnverified: stressParity.pdf.unverified,
          parityFailures: stressParity.parityFailures,
          counts: stressParity.pdf.counts,
          structural: stressParity.pdf.structural,
          logoComparison: stressParity.pdf.logoComparison,
          expectedManifest: stressExpectedManifest,
          htmlActualExtraction: stressParity.html.actualExtraction,
          pdfActualExtraction: stressParity.pdf.actualExtraction,
        },
      },
      null,
      2,
    ) + '\n',
  );

  console.log(
    JSON.stringify({
      sampleCount: results.length,
      verifiedCount,
      failedCount,
      partialUnverifiedCount,
      changedFromD: results.filter(r => r.pdfBytesChangedFromD).map(r => r.slug),
      winrtAllReadable: independentParserResults.every(r => r.readable),
      statuses: results.map(r => `${r.slug}:${r.threeWayStatus}(p=${r.pageCount})`),
      stress: { pages: stressParity.pdf.counts.pages, status: stressParity.status, failures: stressParity.pdf.failures },
    }),
  );
  if (failedCount > 0 || stressParity.status === 'FAILED' || !independentParserResults.every(r => r.readable)) {
    process.exitCode = 1;
  }
}

main().catch(err => {
  console.error(err);
  process.exitCode = 1;
});
