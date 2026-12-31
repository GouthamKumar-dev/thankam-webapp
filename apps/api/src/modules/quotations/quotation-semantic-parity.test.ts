import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { writeFileSync } from 'fs';
import { resolve } from 'path';
import { projectCustomerQuotation, type CustomerPresentationInput } from './quotation-customer-presentation';
import { type DocumentBranding, prepareLocalLogoDataUri } from './quotation-document-tokens';
import { renderStructuredQuotationHtml } from './quotation-structured-html-renderer';
import { renderStructuredQuotationPdf } from './quotation-structured-pdf-renderer';
import { buildExpectedSemanticManifest, verifySemanticParity } from './quotation-semantic-parity';

const branding: DocumentBranding = {
  name: 'Thankam Events',
  legalName: 'Thankam Events Management',
  tagline: 'Celebrations Crafted',
  website: 'https://thankamevents.in',
  contact: '+91 00000 00000',
  email: 'info@thankamevents.in',
  address: 'Kollam, Kerala',
  gstNumber: null,
  logoDataUri: prepareLocalLogoDataUri(),
};

function deepFreeze<T>(value: T): T {
  if (value && typeof value === 'object') {
    Object.freeze(value);
    for (const k of Object.keys(value as Record<string, unknown>)) deepFreeze((value as Record<string, unknown>)[k]);
  }
  return value;
}

function completeEventInput(): CustomerPresentationInput {
  return {
    quotationNumber: 'Q-2030-PARITY-244125',
    createdAt: '2026-12-15T10:00:00.000Z',
    eventDate: '2030-03-10',
    eventType: 'Wedding Reception',
    venue: 'Fictional Grand Auditorium',
    guestCount: 150,
    customerName: 'Fictional Parity Client',
    presentationSchemaVersion: 1,
    subTotal: 235500,
    discountAmount: 5000,
    extraChargesAmount: 2000,
    gstPercent: 5,
    gstAmount: 11625,
    grandTotal: 244125,
    notes: 'Arrive 2 hours prior.',
    terms: '1. Fictional booking term one.\n2. Fictional booking term two.',
    sections: [
      { id: 'cat', parentId: null, title: 'Catering', description: 'Curated reception menu', sortOrder: 0 },
      { id: 'thattu', parentId: 'cat', title: 'Old Kerala Style Thattukada', description: null, sortOrder: 0 },
      { id: 'stage', parentId: null, title: 'Stage & Decoration', description: null, sortOrder: 1 },
    ],
    items: [
      { id: 'c1', name: 'Catering Package', pricingKind: 'GROUP', pricingGroupId: 'fg', groupPricingMode: 'PER_PERSON', quantity: 150, unit: 'person', unitPrice: 850, amount: 127500, sectionId: 'cat', sortOrder: 0, presentationSortOrder: 0 },
      { id: 'd1', name: 'Pazhampori', pricingKind: 'GROUP_DISH', pricingGroupId: 'fg', groupPricingMode: null, quantity: 0, unit: null, unitPrice: 0, amount: 0, sectionId: 'thattu', sortOrder: 1, presentationSortOrder: 0 },
      {
        id: 'stg', name: 'Premium Wedding Stage', pricingKind: 'SERVICE', pricingGroupId: null, groupPricingMode: null, quantity: 1, unit: 'service', unitPrice: 45000, amount: 45000, sectionId: 'stage', sortOrder: 2, presentationSortOrder: 0,
        serviceDetails: {
          schemaVersion: 1,
          description: 'Elegant wedding stage',
          specifications: [{ label: 'Dimensions', value: '24 × 12 ft' }, { label: 'Theme', value: 'Ivory & Gold' }],
          components: [{ name: 'Stage platform', quantity: '1', unit: 'Set', description: 'Reinforced', notes: 'Carpeted' }],
          inclusions: ['Installation', 'Dismantling'],
          exclusions: ['Venue rental'],
          customerNotes: 'Handover 2 hours prior.',
        },
      },
      { id: 'ent', name: 'Entrance Decoration', pricingKind: 'SERVICE', pricingGroupId: null, groupPricingMode: null, quantity: 1, unit: 'service', unitPrice: 15000, amount: 15000, sectionId: 'stage', sortOrder: 3, presentationSortOrder: 1 },
      { id: 'snd', name: 'Sound & Lighting', pricingKind: 'SERVICE', pricingGroupId: null, groupPricingMode: null, quantity: 1, unit: 'service', unitPrice: 25000, amount: 25000, sectionId: 'stage', sortOrder: 4, presentationSortOrder: 2 },
      { id: 'fur', name: 'Furniture', pricingKind: 'SERVICE', pricingGroupId: null, groupPricingMode: null, quantity: 1, unit: 'service', unitPrice: 18000, amount: 18000, sectionId: 'stage', sortOrder: 5, presentationSortOrder: 3 },
      {
        id: 'tht', name: 'Thattukada setup', pricingKind: 'SERVICE', pricingGroupId: null, groupPricingMode: null, quantity: 1, unit: 'service', unitPrice: 5000, amount: 5000, sectionId: 'thattu', sortOrder: 6, presentationSortOrder: 1,
        serviceDetails: {
          schemaVersion: 1,
          description: 'Traditional counter',
          specifications: [{ label: 'Duration', value: '4 hours' }],
          components: [{ name: 'Tea equipment' }],
          inclusions: [],
          exclusions: [],
          customerNotes: null,
        },
      },
    ],
  };
}

function multiPackageInput(): CustomerPresentationInput {
  return {
    quotationNumber: 'Q-2030-PARITY-61000',
    eventDate: '2030-05-01',
    eventType: 'Corporate',
    venue: 'Hall',
    guestCount: 100,
    customerName: 'Fictional Multi',
    presentationSchemaVersion: 1,
    subTotal: 61000, discountAmount: 0, extraChargesAmount: 0, gstPercent: 0, gstAmount: 0, grandTotal: 61000,
    sections: [
      { id: 'a', parentId: null, title: 'Catering', description: null, sortOrder: 0 },
      { id: 'b', parentId: null, title: 'Catering', description: null, sortOrder: 1 },
    ],
    items: [
      {
        id: 'g1', name: 'Gold Package', pricingKind: 'GROUP', pricingGroupId: 'p1', groupPricingMode: 'PER_PERSON', quantity: 100, unit: 'person', unitPrice: 250, amount: 25000, sectionId: 'a', sortOrder: 0, presentationSortOrder: 0,
        serviceDetails: { schemaVersion: 1, description: 'Gold A Scope', specifications: [], components: [], inclusions: [], exclusions: [], customerNotes: null },
      },
      { id: 'g2', name: 'Gold Package', pricingKind: 'GROUP', pricingGroupId: 'p2', groupPricingMode: 'PER_PERSON', quantity: 60, unit: 'person', unitPrice: 350, amount: 21000, sectionId: 'b', sortOrder: 1, presentationSortOrder: 0 },
      { id: 'g3', name: 'Fixed Snacks', pricingKind: 'GROUP', pricingGroupId: 'p3', groupPricingMode: 'FIXED', quantity: 1, unit: 'set', unitPrice: 8000, amount: 8000, sectionId: null, sortOrder: 2, presentationSortOrder: 0 },
      { id: 'd1', name: 'Appam', pricingKind: 'GROUP_DISH', pricingGroupId: 'p1', groupPricingMode: null, quantity: 0, unit: null, unitPrice: 0, amount: 0, sectionId: 'a', sortOrder: 3, presentationSortOrder: 1 },
      { id: 'd2', name: 'Appam', pricingKind: 'GROUP_DISH', pricingGroupId: 'p2', groupPricingMode: null, quantity: 0, unit: null, unitPrice: 0, amount: 0, sectionId: 'b', sortOrder: 4, presentationSortOrder: 1 },
      { id: 'd3', name: 'Pazhampori', pricingKind: 'GROUP_DISH', pricingGroupId: 'p3', groupPricingMode: null, quantity: 0, unit: null, unitPrice: 0, amount: 0, sectionId: null, sortOrder: 5, presentationSortOrder: 1 },
      { id: 'i1', name: 'Juice', pricingKind: 'ITEM', pricingGroupId: null, groupPricingMode: null, quantity: 50, unit: 'glass', unitPrice: 40, amount: 2000, sectionId: 'a', sortOrder: 6, presentationSortOrder: 2 },
      { id: 's1', name: 'Setup', pricingKind: 'SERVICE', pricingGroupId: null, groupPricingMode: null, quantity: 1, unit: 'service', unitPrice: 5000, amount: 5000, sectionId: null, sortOrder: 7, presentationSortOrder: 2 },
      { id: 'z1', name: 'Free Water', pricingKind: 'ITEM', pricingGroupId: null, groupPricingMode: null, quantity: 1, unit: 'unit', unitPrice: 0, amount: 0, sectionId: 'a', sortOrder: 8, presentationSortOrder: 3 },
    ],
  };
}

test('three-way cell/row/block semantic parity holds for complete-event, multi-package with repeated dishes, and large 100-dish quotation with frozen inputs', async () => {
  const marker = 'PRIVATE_PARITY_SECRET_MARKER';
  const rawC = completeEventInput();
  (rawC as any).privateOperationalNotes = marker;
  const projC = deepFreeze(projectCustomerQuotation(rawC));
  const frozenBranding = deepFreeze({ ...branding });
  const { html: htmlC } = renderStructuredQuotationHtml(projC, frozenBranding);
  const pdfC = await renderStructuredQuotationPdf(projC, frozenBranding);
  const resC = verifySemanticParity(buildExpectedSemanticManifest(projC), htmlC, pdfC, [marker]);
  assert.equal(resC.passed, true, resC.failures.join('; '));

  const multiProj = projectCustomerQuotation(multiPackageInput());
  const { html: htmlM } = renderStructuredQuotationHtml(multiProj, branding);
  const pdfM = await renderStructuredQuotationPdf(multiProj, branding);
  const resM = verifySemanticParity(buildExpectedSemanticManifest(multiProj), htmlM, pdfM);
  assert.equal(resM.passed, true, resM.failures.join('; '));

  const largeInput = completeEventInput();
  largeInput.items.push(
    ...Array.from({ length: 100 }, (_, i) => ({
      id: `ld-${i}`, name: `Large Dish ${String(i + 1).padStart(3, '0')}`, pricingKind: 'GROUP_DISH', pricingGroupId: 'fg', groupPricingMode: null, quantity: 0, unit: null, unitPrice: 0, amount: 0, sectionId: 'cat', sortOrder: 50 + i, presentationSortOrder: i + 1,
    })),
  );
  largeInput.items[2].serviceDetails = {
    schemaVersion: 1,
    description: 'Large stage description',
    specifications: Array.from({ length: 50 }, (_, i) => ({ label: `SpecL ${i + 1}`, value: `SpecV ${i + 1}` })),
    components: Array.from({ length: 50 }, (_, i) => ({ name: `CompN ${i + 1}`, quantity: '1', unit: 'set' })),
    inclusions: ['Inc 1'],
    exclusions: ['Exc 1'],
    customerNotes: 'Large note',
  };
  const largeProj = projectCustomerQuotation(largeInput);
  const { html: htmlL } = renderStructuredQuotationHtml(largeProj, branding);
  const pdfL = await renderStructuredQuotationPdf(largeProj, branding);
  const resL = verifySemanticParity(buildExpectedSemanticManifest(largeProj), htmlL, pdfL);
  assert.equal(resL.passed, true, resL.failures.join('; '));

  // Menu item with the exact same text as a service inclusion must not be subtracted from PDF/HTML menu count
  const collisionInput = completeEventInput();
  collisionInput.items[1].name = 'Installation';
  const collisionProj = projectCustomerQuotation(collisionInput);
  const { html: htmlCol } = renderStructuredQuotationHtml(collisionProj, branding);
  const pdfCol = await renderStructuredQuotationPdf(collisionProj, branding);
  const resCol = verifySemanticParity(buildExpectedSemanticManifest(collisionProj), htmlCol, pdfCol);
  assert.equal(resCol.passed, true, resCol.failures.join('; '));
  assert.equal(resCol.counts.menuOccurrences.pdfActual, 1);
  assert.equal(resCol.counts.menuOccurrences.htmlActual, 1);
});

test('negative sensitivity: isolated HTML-only and PDF-only anomalies are rejected with intended failure reasons', async () => {
  const baseInput = completeEventInput();
  const baseProj = projectCustomerQuotation(baseInput);
  const baseManifest = buildExpectedSemanticManifest(baseProj);
  const { html: baseHtml } = renderStructuredQuotationHtml(baseProj, branding);
  const basePdf = await renderStructuredQuotationPdf(baseProj, branding);

  const multiInput = multiPackageInput();
  const multiProj = projectCustomerQuotation(multiInput);
  const multiManifest = buildExpectedSemanticManifest(multiProj);
  const { html: multiHtml } = renderStructuredQuotationHtml(multiProj, branding);
  const multiPdf = await renderStructuredQuotationPdf(multiProj, branding);

  type NegResult = {
    scenario: string;
    modifiedFormat: 'HTML' | 'PDF';
    htmlPassed: boolean;
    pdfPassed: boolean;
    expectedFailureReason: string;
    actualFailureReasons: string[];
  };
  const results: NegResult[] = [];

  const checkHtmlOnly = (
    scenario: string,
    manifest: typeof baseManifest,
    badHtml: string,
    validPdf: Buffer,
    expectedSubstr: string,
    markers: string[] = [],
  ) => {
    const r = verifySemanticParity(manifest, badHtml, validPdf, markers);
    assert.equal(r.htmlPassed, false, `HTML-only "${scenario}" unexpectedly passed HTML`);
    assert.equal(r.pdfPassed, true, `HTML-only "${scenario}" unexpectedly failed PDF: ${r.pdfFailures.join('; ')}`);
    assert.ok(
      r.htmlFailures.some(f => f.includes(expectedSubstr)),
      `HTML-only "${scenario}" missing reason "${expectedSubstr}" in: ${r.htmlFailures.join('; ')}`,
    );
    results.push({
      scenario,
      modifiedFormat: 'HTML',
      htmlPassed: r.htmlPassed,
      pdfPassed: r.pdfPassed,
      expectedFailureReason: expectedSubstr,
      actualFailureReasons: r.htmlFailures,
    });
  };

  const checkPdfOnly = (
    scenario: string,
    manifest: typeof baseManifest,
    validHtml: string,
    badPdf: Buffer,
    expectedSubstr: string,
    markers: string[] = [],
  ) => {
    const r = verifySemanticParity(manifest, validHtml, badPdf, markers);
    assert.equal(r.pdfPassed, false, `PDF-only "${scenario}" unexpectedly passed PDF`);
    assert.equal(r.htmlPassed, true, `PDF-only "${scenario}" unexpectedly failed HTML: ${r.htmlFailures.join('; ')}`);
    assert.ok(
      r.pdfFailures.some(f => f.includes(expectedSubstr)),
      `PDF-only "${scenario}" missing reason "${expectedSubstr}" in: ${r.pdfFailures.join('; ')}`,
    );
    results.push({
      scenario,
      modifiedFormat: 'PDF',
      htmlPassed: r.htmlPassed,
      pdfPassed: r.pdfPassed,
      expectedFailureReason: expectedSubstr,
      actualFailureReasons: r.pdfFailures,
    });
  };

  // --- HTML-only negative scenarios ---
  checkHtmlOnly('html_1_incorrect_package_ref', multiManifest, multiHtml.replace('Appam <span class="pkg-badge">[Package A]</span>', 'Appam <span class="pkg-badge">[Package B]</span>'), multiPdf, 'HTML menu[0] mismatch');
  checkHtmlOnly('html_2_duplicated_package_scope', multiManifest, multiHtml.replace('Gold A Scope', 'Gold A Scope</div></div><div class="entry-block entry-package"><div class="entry-title">Gold Package</div><div class="service-details"><p class="service-desc">Gold A Scope</p>'), multiPdf, 'HTML package scope count mismatch');
  checkHtmlOnly('html_3_duplicated_commercial_row', baseManifest, baseHtml.replace('<tr><td>Furniture</td>', '<tr><td>Furniture</td><td>1</td><td>service</td><td>₹18,000.00</td><td>₹18,000.00</td></tr><tr><td>Furniture</td>'), basePdf, 'HTML commercial row count mismatch');
  checkHtmlOnly('html_4_unexpected_commercial_row', baseManifest, baseHtml.replace('<tr><td>Furniture</td>', '<tr><td>Unexpected Fee</td><td>1</td><td>set</td><td>₹100.00</td><td>₹100.00</td></tr><tr><td>Furniture</td>'), basePdf, 'HTML commercial row count mismatch');
  checkHtmlOnly('html_5_incorrect_commercial_qty', baseManifest, baseHtml.replace('>150</td>', '>151</td>'), basePdf, 'HTML commercial[0] qty mismatch');
  checkHtmlOnly('html_6_incorrect_commercial_unit', baseManifest, baseHtml.replace('>person</td>', '>plate</td>'), basePdf, 'HTML commercial[0] unit mismatch');
  checkHtmlOnly('html_7_incorrect_commercial_rate', baseManifest, baseHtml.replace('>₹850.00</td>', '>₹851.00</td>'), basePdf, 'HTML commercial[0] rate mismatch');
  checkHtmlOnly('html_8_incorrect_commercial_amount', baseManifest, baseHtml.replace('>₹1,27,500.00</td>', '>₹1,27,501.00</td>'), basePdf, 'HTML commercial[0] amount mismatch');
  checkHtmlOnly('html_9_incorrect_gst_percent', baseManifest, baseHtml.replace('GST (5%)', 'GST (18%)'), basePdf, 'HTML total[4] mismatch');
  checkHtmlOnly('html_10_incorrect_total_label_assoc', baseManifest, baseHtml.replace('<span>Subtotal</span><span>₹2,35,500.00</span>', '<span>Subtotal</span><span>₹2,32,500.00</span>'), basePdf, 'HTML total[0] mismatch');
  checkHtmlOnly('html_11_private_note_leakage', baseManifest, baseHtml + '<!-- PRIVATE_HTML_LEAK -->', basePdf, 'HTML leaked forbidden marker', ['PRIVATE_HTML_LEAK']);

  // --- 14 Prioritized PDF-only negative scenarios (valid HTML + real mutated PDF bytes) ---
  // 1. Duplicated commercial row
  {
    const p = structuredClone(baseProj) as any;
    p.commercialSummary.rows.push({ ...p.commercialSummary.rows[5], id: 'dup-fur' });
    const badPdf = await renderStructuredQuotationPdf(p, branding);
    checkPdfOnly('pdf_1_duplicated_commercial_row', baseManifest, baseHtml, badPdf, 'PDF commercial row count mismatch');
  }
  // 2. Unexpected commercial row
  {
    const p = structuredClone(baseProj) as any;
    p.commercialSummary.rows.push({ kind: 'SERVICE', id: 'extra-fee', name: 'Unexpected Fee', packageId: null, quantity: '1', unit: 'set', rate: '100.00', amount: '100.00' });
    const badPdf = await renderStructuredQuotationPdf(p, branding);
    checkPdfOnly('pdf_2_unexpected_commercial_row', baseManifest, baseHtml, badPdf, 'PDF commercial row count mismatch');
  }
  // 3. Incorrect quantity
  {
    const p = structuredClone(baseProj) as any;
    p.commercialSummary.rows[0].quantity = '151';
    const badPdf = await renderStructuredQuotationPdf(p, branding);
    checkPdfOnly('pdf_3_incorrect_quantity', baseManifest, baseHtml, badPdf, 'PDF commercial[0] qty mismatch');
  }
  // 4. Incorrect unit
  {
    const p = structuredClone(baseProj) as any;
    p.commercialSummary.rows[0].unit = 'plate';
    const badPdf = await renderStructuredQuotationPdf(p, branding);
    checkPdfOnly('pdf_4_incorrect_unit', baseManifest, baseHtml, badPdf, 'PDF commercial[0] unit mismatch');
  }
  // 5. Incorrect rate
  {
    const p = structuredClone(baseProj) as any;
    p.commercialSummary.rows[0].rate = '851.00';
    const badPdf = await renderStructuredQuotationPdf(p, branding);
    checkPdfOnly('pdf_5_incorrect_rate', baseManifest, baseHtml, badPdf, 'PDF commercial[0] rate mismatch');
  }
  // 6. Incorrect amount
  {
    const p = structuredClone(baseProj) as any;
    p.commercialSummary.rows[0].amount = '127501.00';
    const badPdf = await renderStructuredQuotationPdf(p, branding);
    checkPdfOnly('pdf_6_incorrect_amount', baseManifest, baseHtml, badPdf, 'PDF commercial[0] amount mismatch');
  }
  // 7. Incorrect GST percentage
  {
    const p = structuredClone(baseProj) as any;
    p.commercialSummary.gstPercent = '18.00';
    const badPdf = await renderStructuredQuotationPdf(p, branding);
    checkPdfOnly('pdf_7_incorrect_gst_percent', baseManifest, baseHtml, badPdf, 'PDF total[4] mismatch');
  }
  // 8. Incorrect total-label association
  {
    const p = structuredClone(baseProj) as any;
    p.commercialSummary.subtotal = '232500.00';
    const badPdf = await renderStructuredQuotationPdf(p, branding);
    checkPdfOnly('pdf_8_incorrect_total_label_assoc', baseManifest, baseHtml, badPdf, 'PDF total[0] mismatch');
  }
  // 9. Duplicated package scope
  {
    const p = structuredClone(multiProj) as any;
    p.commercialPackages.push({ ...p.commercialPackages[0], id: 'pkg-dup', displayReference: 'Package A' });
    p.sections[0].entries.unshift({ kind: 'PACKAGE', id: 'g1-dup', name: 'Gold Package', packageId: 'pkg-dup', quantity: '100', unit: 'person', rate: '250.00', amount: '25000.00', serviceDetails: null });
    const badPdf = await renderStructuredQuotationPdf(p, branding);
    checkPdfOnly('pdf_9_duplicated_package_scope', multiManifest, multiHtml, badPdf, 'PDF package scope count mismatch');
  }
  // 10. Unexpected menu occurrence
  {
    const inp = completeEventInput();
    inp.items.push({ id: 'extra-d', name: 'Unexpected Dish', pricingKind: 'GROUP_DISH', pricingGroupId: 'fg', groupPricingMode: null, quantity: 0, unit: null, unitPrice: 0, amount: 0, sectionId: 'thattu', sortOrder: 99, presentationSortOrder: 99 });
    const badPdf = await renderStructuredQuotationPdf(projectCustomerQuotation(inp), branding);
    checkPdfOnly('pdf_10_unexpected_menu_occurrence', baseManifest, baseHtml, badPdf, 'PDF menu count mismatch');
  }
  // 11. Missing menu occurrence
  {
    const p = structuredClone(baseProj) as any;
    p.sections[0].children[0].entries = p.sections[0].children[0].entries.filter((e: any) => e.id !== 'd1');
    const badPdf = await renderStructuredQuotationPdf(p, branding);
    checkPdfOnly('pdf_11_missing_menu_occurrence', baseManifest, baseHtml, badPdf, 'PDF menu count mismatch');
  }
  // 12. Incorrect package reference
  {
    const p = structuredClone(multiProj) as any;
    p.sections[0].entries[1].packageId = p.commercialPackages[1].id;
    const badPdf = await renderStructuredQuotationPdf(p, branding);
    checkPdfOnly('pdf_12_incorrect_package_ref', multiManifest, multiHtml, badPdf, 'PDF menu[0] mismatch');
  }
  // 13. Unexpected heading
  {
    const inp = completeEventInput();
    inp.sections!.push({ id: 'extra-sec', parentId: null, title: 'Unexpected Heading', description: null, sortOrder: 9 });
    inp.items.push({ id: 'extra-i', name: 'Extra Item', pricingKind: 'ITEM', pricingGroupId: null, groupPricingMode: null, quantity: 1, unit: 'set', unitPrice: 0, amount: 0, sectionId: 'extra-sec', sortOrder: 99, presentationSortOrder: 0 });
    const badPdf = await renderStructuredQuotationPdf(projectCustomerQuotation(inp), branding);
    checkPdfOnly('pdf_13_unexpected_heading', baseManifest, baseHtml, badPdf, 'PDF heading count mismatch');
  }
  // 14. Private-note marker leakage
  {
    const p = structuredClone(baseProj) as any;
    p.terms.notes = 'PRIVATE_PDF_LEAK';
    const badPdf = await renderStructuredQuotationPdf(p, branding);
    checkPdfOnly('pdf_14_private_note_leakage', baseManifest, baseHtml, badPdf, 'PDF leaked forbidden marker', ['PRIVATE_PDF_LEAK']);
  }

  const htmlOnlyCount = results.filter(r => r.modifiedFormat === 'HTML').length;
  const pdfOnlyCount = results.filter(r => r.modifiedFormat === 'PDF').length;
  assert.equal(htmlOnlyCount, 11);
  assert.equal(pdfOnlyCount, 14);
  writeFileSync(
    resolve('../../artifacts/phase-2d5-2d/parity/semantic-negative-tests.json'),
    JSON.stringify(
      {
        totalNegativeScenarios: results.length,
        htmlOnlyCount,
        pdfOnlyCount,
        allRejected: results.every(r => (r.modifiedFormat === 'HTML' ? !r.htmlPassed && r.pdfPassed : !r.pdfPassed && r.htmlPassed)),
        scenarios: results,
      },
      null,
      2,
    ) + '\n',
  );
});
