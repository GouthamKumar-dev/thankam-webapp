import 'reflect-metadata';
import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { calculateHtmlSha256, verifyHtmlArtifactIntegrity } from './agreement-snapshot-integrity';
import { createAgreementSnapshotV2, projectAgreementPresentation, verifyAgreementSnapshotV2 } from './agreement-snapshot-v2';
import { renderStructuredAgreementHtml } from './agreement-structured-html-renderer';
import { buildExpectedAgreementManifest, verifyAgreementHtmlSemantics } from './agreement-html-semantic-verification';
import { projectCustomerQuotation, type CustomerPresentationInput } from './quotation-customer-presentation';
import { prepareLocalLogoDataUri, type DocumentBranding } from './quotation-document-tokens';

const defaultBranding: DocumentBranding = {
  name: 'Thankam Events',
  legalName: 'Thankam Events Management',
  tagline: 'Celebrations Crafted',
  website: 'https://thankamevents.in',
  contact: '+91 00000 00000',
  email: 'info@thankamevents.in',
  address: 'Kollam, Kerala',
  gstNumber: '32AABCT0000A1Z5',
  logoDataUri: prepareLocalLogoDataUri(),
};

function completeEventInput(): CustomerPresentationInput {
  return {
    quotationNumber: 'Q-2030-AGR-244125',
    status: 'FINALIZED',
    createdAt: '2026-12-15T10:00:00.000Z',
    eventDate: '2030-03-10',
    eventType: 'Wedding Reception',
    venue: 'Fictional Grand Auditorium',
    guestCount: 150,
    customerName: 'Fictional Agreement Client',
    commercialVersion: 2,
    reviewVersion: 2,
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
      {
        id: 'c1', name: 'Catering Package', pricingKind: 'GROUP', pricingGroupId: 'fg', groupPricingMode: 'PER_PERSON', quantity: 150, unit: 'person', unitPrice: 850, amount: 127500, sectionId: 'cat', sortOrder: 0, presentationSortOrder: 0,
        serviceDetails: { schemaVersion: 1, description: 'Catering service team', specifications: [{ label: 'Stewards', value: '12' }], components: [], inclusions: ['Buffet setup'], exclusions: [], customerNotes: null },
      },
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
      { id: 'tht', name: 'Thattukada setup', pricingKind: 'SERVICE', pricingGroupId: null, groupPricingMode: null, quantity: 1, unit: 'service', unitPrice: 5000, amount: 5000, sectionId: 'thattu', sortOrder: 6, presentationSortOrder: 1 },
    ],
  };
}

function buildAgreementFromInput(
  input: CustomerPresentationInput,
  agreementId: string,
  branding: DocumentBranding = defaultBranding,
  termsOverride?: { schemaVersion: 1; source: 'SAVED_QUOTATION_TERMS' | 'EXPLICIT_APPROVED_TERMS' | 'EXPLICIT_NONE'; content: string },
) {
  const proj = projectCustomerQuotation(input);
  const terms = termsOverride ?? (proj.terms.terms ? { schemaVersion: 1 as const, source: 'SAVED_QUOTATION_TERMS' as const, content: proj.terms.terms } : { schemaVersion: 1 as const, source: 'EXPLICIT_NONE' as const, content: '' });
  const env = createAgreementSnapshotV2({
    identity: {
      agreementId,
      quotationId: `q-${agreementId}`,
      quotationReference: proj.quotation.reference,
      commercialVersion: proj.review.commercialVersion ?? 1,
      issuedAt: '2026-12-17T10:00:00.000Z',
    },
    presentation: proj,
    branding,
    applicableTerms: terms,
  });
  const verified = verifyAgreementSnapshotV2(env, {
    agreementId,
    quotationId: `q-${agreementId}`,
    commercialVersion: proj.review.commercialVersion ?? 1,
    issuedAt: '2026-12-17T10:00:00.000Z',
  });
  return projectAgreementPresentation(verified);
}

test('renders AgreementPresentationV1 deterministically with AGREEMENT title, UTC timestamp, escaping, and zero remote/private leaks', () => {
  const agr = buildAgreementFromInput(completeEventInput(), '22222222-2222-4222-8222-222222222222');
  const { html: html1 } = renderStructuredAgreementHtml(agr);
  const { html: html2 } = renderStructuredAgreementHtml(agr);
  assert.equal(html1, html2);
  const sha = calculateHtmlSha256(html1);
  assert.equal(verifyHtmlArtifactIntegrity(html1, sha).verified, true);

  const manifest = buildExpectedAgreementManifest(agr);
  const ver = verifyAgreementHtmlSemantics(manifest, html1, ['PRIVATE_MARKER', 'acceptedAt', 'acceptedByPhone', 'acceptedDocumentSha256']);
  assert.equal(ver.status, 'VERIFIED', ver.failures.map(f => f.message).join('; '));
  assert.equal(ver.counts.packageScopeOccurrences.actual, 1);
  assert.equal(ver.counts.serviceDetailsBlocks.actual, 2);

  // Missing logo fallback + EXPLICIT_NONE + XSS escaping
  const xssInput = completeEventInput();
  xssInput.customerName = '<script>alert(1)</script>';
  xssInput.terms = '<img src=x onerror=alert(2)>';
  const agrXss = buildAgreementFromInput(
    xssInput,
    '33333333-3333-4333-8333-333333333333',
    { ...defaultBranding, logoDataUri: null },
    { schemaVersion: 1, source: 'EXPLICIT_NONE', content: '' },
  );
  const { html: htmlXss } = renderStructuredAgreementHtml(agrXss);
  assert.equal(htmlXss.includes('<script>'), false);
  assert.equal(htmlXss.includes('&lt;script&gt;alert(1)&lt;/script&gt;'), true);
  assert.equal(htmlXss.includes('<img '), false);
  const verXss = verifyAgreementHtmlSemantics(buildExpectedAgreementManifest(agrXss), htmlXss);
  assert.equal(verXss.status, 'VERIFIED', verXss.failures.map(f => f.message).join('; '));
});

test('isolated HTML negative sensitivity: rejects all 38 controlled HTML mutations with intended failure reasons', () => {
  const agr = buildAgreementFromInput(completeEventInput(), '22222222-2222-4222-8222-222222222222');
  const manifest = buildExpectedAgreementManifest(agr);
  const { html: baseHtml } = renderStructuredAgreementHtml(agr);

  const scenarios: Array<{ id: string; desc: string; expectedCat: string; expectedSubstr: string; mutate: (h: string) => string; markers?: string[] }> = [
    { id: '1_incorrect_agreement_uuid', desc: 'Wrong Agreement UUID', expectedCat: 'IDENTITY', expectedSubstr: 'Agreement ID', mutate: h => h.replaceAll('22222222-2222-4222-8222-222222222222', '99999999-9999-4999-8999-999999999999') },
    { id: '2_incorrect_quotation_ref', desc: 'Wrong quotation ref', expectedCat: 'IDENTITY', expectedSubstr: 'Quotation Reference', mutate: h => h.replaceAll('Q-2030-AGR-244125', 'Q-WRONG') },
    { id: '3_incorrect_commercial_version', desc: 'Wrong commercial version', expectedCat: 'IDENTITY', expectedSubstr: 'Commercial Version', mutate: h => h.replace('>v2<', '>v99<') },
    { id: '4_incorrect_issued_timestamp', desc: 'Wrong issued timestamp', expectedCat: 'IDENTITY', expectedSubstr: 'Issued At', mutate: h => h.replaceAll('2026-12-17 10:00:00 UTC', '2026-12-18 10:00:00 UTC') },
    { id: '5_incorrect_customer_name', desc: 'Wrong customer name', expectedCat: 'METADATA', expectedSubstr: 'Customer', mutate: h => h.replace('Fictional Agreement Client', 'Wrong Client') },
    { id: '6_incorrect_event_metadata', desc: 'Wrong venue', expectedCat: 'METADATA', expectedSubstr: 'Venue', mutate: h => h.replace('Fictional Grand Auditorium', 'Wrong Venue') },
    { id: '7_unexpected_heading', desc: 'Extra root heading', expectedCat: 'HIERARCHY', expectedSubstr: 'Heading count mismatch', mutate: h => h.replace('<h2 class="root-heading">Stage', '<h2 class="root-heading">Extra Heading</h2><h2 class="root-heading">Stage') },
    { id: '8_missing_heading', desc: 'Missing child heading', expectedCat: 'HIERARCHY', expectedSubstr: 'Heading count mismatch', mutate: h => h.replace('<h3 class="child-heading">Old Kerala Style Thattukada</h3>', '') },
    { id: '9_incorrect_heading_hierarchy', desc: 'Child heading changed to root h2', expectedCat: 'HIERARCHY', expectedSubstr: 'Heading[1] mismatch', mutate: h => h.replace('<h3 class="child-heading">Old Kerala Style Thattukada</h3>', '<h2 class="root-heading">Old Kerala Style Thattukada</h2>') },
    { id: '10_missing_menu_occurrence', desc: 'Missing dish', expectedCat: 'MENU', expectedSubstr: 'Menu count mismatch', mutate: h => h.replace('<li>Pazhampori</li>', '') },
    { id: '11_duplicate_menu_occurrence', desc: 'Duplicated dish', expectedCat: 'MENU', expectedSubstr: 'Menu count mismatch', mutate: h => h.replace('<li>Pazhampori</li>', '<li>Pazhampori</li><li>Pazhampori</li>') },
    { id: '12_menu_wrong_section', desc: 'Menu moved to wrong section', expectedCat: 'MENU', expectedSubstr: 'section mismatch', mutate: h => h.replace('<ul class="dish-grid"><li>Pazhampori</li></ul>', '').replace('<h2 class="root-heading">Stage &amp; Decoration</h2>', '<h2 class="root-heading">Stage &amp; Decoration</h2><ul class="dish-grid"><li>Pazhampori</li></ul>') },
    { id: '13_incorrect_package_ref', desc: 'Incorrect package badge on dish', expectedCat: 'MENU', expectedSubstr: 'Menu[0] mismatch', mutate: h => h.replace('<li>Pazhampori</li>', '<li>Pazhampori [Package Z]</li>') },
    { id: '14_duplicate_package_scope', desc: 'Duplicated package scope block', expectedCat: 'SCOPE', expectedSubstr: 'Package scope count mismatch', mutate: h => h.replace('Buffet setup', 'Buffet setup</li></ul></div></div></div><div class="entry-block entry-package"><div class="entry-title">Catering Package</div><div class="service-details"><ul class="bullet-list"><li>Buffet setup') },
    { id: '15_missing_package_scope', desc: 'Missing package scope', expectedCat: 'SCOPE', expectedSubstr: 'Package scope count mismatch', mutate: h => h.replace('<div class="service-details"><p class="service-desc">Catering service team</p><div class="scope-block"><div class="scope-label">Specifications</div><div class="table-scroll"><table class="scope-table spec-table"><thead><tr><th>Specification</th><th>Details</th></tr></thead><tbody><tr><th scope="row" class="spec-label">Stewards</th><td class="spec-value">12</td></tr></tbody></table></div></div><div class="inc-exc-single"><div class="inc-box"><div class="scope-label">Inclusions</div><ul class="bullet-list"><li>Buffet setup</li></ul></div></div></div>', '') },
    { id: '16_service_scope_wrong_owner', desc: 'Wrong service owner title', expectedCat: 'SCOPE', expectedSubstr: 'owner mismatch', mutate: h => h.replace('Premium Wedding Stage', 'Wrong Service Name') },
    { id: '17_incorrect_spec_value', desc: 'Wrong specification value', expectedCat: 'SCOPE', expectedSubstr: 'spec[0] mismatch', mutate: h => h.replace('24 × 12 ft', '99 × 99 ft') },
    { id: '18_incorrect_component_qty', desc: 'Wrong component qty', expectedCat: 'SCOPE', expectedSubstr: 'qty/unit', mutate: h => h.replace('<td>1 Set</td>', '<td>9 Set</td>') },
    { id: '19_incorrect_component_unit', desc: 'Wrong component unit', expectedCat: 'SCOPE', expectedSubstr: 'qty/unit', mutate: h => h.replace('<td>1 Set</td>', '<td>1 Box</td>') },
    { id: '20_inclusion_moved_to_exclusions', desc: 'Inclusion moved to exclusions', expectedCat: 'SCOPE', expectedSubstr: 'inclusions mismatch', mutate: h => h.replace('<li>Dismantling</li>', '').replace('<li>Venue rental</li>', '<li>Venue rental</li><li>Dismantling</li>') },
    { id: '21_missing_customer_service_note', desc: 'Missing customer-visible service note', expectedCat: 'SCOPE', expectedSubstr: 'customer note mismatch', mutate: h => h.replace('Handover 2 hours prior.', '') },
    { id: '22_duplicate_commercial_row', desc: 'Duplicated commercial row', expectedCat: 'COMMERCIAL', expectedSubstr: 'Commercial row count mismatch', mutate: h => h.replace('<tr data-row-id="fur">', '<tr data-row-id="fur-dup"><td>Furniture</td><td class="num">1</td><td>service</td><td class="num">₹18,000.00</td><td class="num amount-cell">₹18,000.00</td></tr><tr data-row-id="fur">') },
    { id: '23_unexpected_commercial_row', desc: 'Unexpected commercial row', expectedCat: 'COMMERCIAL', expectedSubstr: 'Commercial row count mismatch', mutate: h => h.replace('<tr data-row-id="fur">', '<tr data-row-id="extra"><td>Extra Fee</td><td class="num">1</td><td>set</td><td class="num">₹100.00</td><td class="num amount-cell">₹100.00</td></tr><tr data-row-id="fur">') },
    { id: '24_incorrect_commercial_qty', desc: 'Wrong commercial qty', expectedCat: 'COMMERCIAL', expectedSubstr: 'Commercial[0] qty mismatch', mutate: h => h.replace('<td class="num">150</td>', '<td class="num">151</td>') },
    { id: '25_incorrect_commercial_unit', desc: 'Wrong commercial unit', expectedCat: 'COMMERCIAL', expectedSubstr: 'Commercial[0] unit mismatch', mutate: h => h.replace('<td>person</td>', '<td>plate</td>') },
    { id: '26_incorrect_commercial_rate', desc: 'Wrong commercial rate', expectedCat: 'COMMERCIAL', expectedSubstr: 'Commercial[0] rate mismatch', mutate: h => h.replace('>₹850.00<', '>₹851.00<') },
    { id: '27_incorrect_commercial_amount', desc: 'Wrong commercial amount', expectedCat: 'COMMERCIAL', expectedSubstr: 'Commercial[0] amount mismatch', mutate: h => h.replace('>₹1,27,500.00<', '>₹1,27,501.00<') },
    { id: '28_incorrect_gst_percent', desc: 'Wrong GST percentage', expectedCat: 'TOTALS', expectedSubstr: 'Total[4] mismatch', mutate: h => h.replace('GST (5%)', 'GST (18%)') },
    { id: '29_incorrect_total_label', desc: 'Wrong total label association', expectedCat: 'TOTALS', expectedSubstr: 'Total[0] mismatch', mutate: h => h.replace('<span>Subtotal</span><span>₹2,35,500.00</span>', '<span>Subtotal</span><span>₹2,32,500.00</span>') },
    { id: '30_incorrect_agreement_total', desc: 'Wrong Agreement Total', expectedCat: 'TOTALS', expectedSubstr: 'Total[5] mismatch', mutate: h => h.replace('>₹2,44,125.00<', '>₹2,44,126.00<') },
    { id: '31_missing_applicable_terms', desc: 'Missing terms box', expectedCat: 'TERMS', expectedSubstr: 'Expected exactly 1 applicable terms box', mutate: h => h.replace(/<div class="terms-box" data-terms-source="[^"]*">[\s\S]*?<\/div>/, '') },
    { id: '32_modified_applicable_terms', desc: 'Modified terms wording', expectedCat: 'TERMS', expectedSubstr: 'Applicable terms content mismatch', mutate: h => h.replace('1. Fictional booking term one.', '1. Altered booking term one.') },
    { id: '33_duplicate_applicable_terms', desc: 'Duplicated terms box', expectedCat: 'TERMS', expectedSubstr: 'Expected exactly 1 applicable terms box', mutate: h => h.replace('Applicable Terms &amp; Conditions</div>', 'Applicable Terms &amp; Conditions</div><p class="plain-text">dup</p></div><div class="terms-box"><div class="scope-label">Applicable Terms &amp; Conditions</div>') },
    { id: '34_unauthorized_payment_clause', desc: 'Unauthorized 50% advance clause', expectedCat: 'TERMS', expectedSubstr: 'Unauthorized payment schedule', mutate: h => h.replace('</body>', '<p>50% ADVANCE required</p></body>') },
    { id: '35_private_note_leakage', desc: 'Private operational note leaked', expectedCat: 'PRIVACY', expectedSubstr: 'Forbidden marker leaked', mutate: h => h.replace('</body>', '<!-- SECRET_OP_NOTE --></body>'), markers: ['SECRET_OP_NOTE'] },
    { id: '36_acceptance_evidence_leakage', desc: 'Dynamic acceptance evidence leaked', expectedCat: 'PRIVACY', expectedSubstr: 'Forbidden marker leaked', mutate: h => h.replace('</body>', '<p>acceptedAt: 2026-12-17</p></body>'), markers: ['acceptedAt'] },
    { id: '37_incorrect_frozen_branding', desc: 'Wrong company name', expectedCat: 'BRANDING', expectedSubstr: 'Company name mismatch', mutate: h => h.replace('<h1 class="company-name">Thankam Events</h1>', '<h1 class="company-name">Other Caterers</h1>') },
    { id: '38_unexpected_remote_resource', desc: 'Remote script/image injected', expectedCat: 'SECURITY', expectedSubstr: 'Unexpected script, iframe, event handler, or remote resource', mutate: h => h.replace('</body>', '<img src="https://evil.example/a.png" /></body>') },
  ];

  const results: any[] = [];
  for (const s of scenarios) {
    const badHtml = s.mutate(baseHtml);
    assert.notEqual(badHtml, baseHtml, `Mutation "${s.id}" did not change HTML`);
    const ver = verifyAgreementHtmlSemantics(manifest, badHtml, s.markers ?? []);
    assert.equal(ver.status, 'FAILED', `Scenario "${s.id}" unexpectedly passed`);
    const match = ver.failures.find(f => f.category === s.expectedCat && f.message.includes(s.expectedSubstr));
    assert.ok(match, `Scenario "${s.id}" missing expected failure (${s.expectedCat}: ${s.expectedSubstr}); got: ${ver.failures.map(f => `${f.category}:${f.message}`).join('; ')}`);
    results.push({
      scenarioId: s.id,
      description: s.desc,
      expectedFailureReason: `${s.expectedCat}: ${s.expectedSubstr}`,
      actualFailureReason: `${match.category}: ${match.message}`,
      status: ver.status,
      assertionPassed: true,
    });
  }
  assert.equal(results.length, 38);

  const dir = resolve('../../artifacts/phase-2d5-3c/verification');
  mkdirSync(dir, { recursive: true });
  writeFileSync(resolve(dir, 'agreement-html-negative-tests.json'), JSON.stringify({ totalNegativeScenarios: results.length, allFailedAsExpected: true, scenarios: results }, null, 2) + '\n');
});

test('C-01 & C-04 positive: EXPLICIT_APPROVED_TERMS with payment wording, EXPLICIT_NONE, and zero component quantity verify cleanly', () => {
  const input = completeEventInput();
  const stg = input.items.find(i => i.id === 'stg')!;
  const stgSd = stg.serviceDetails as any;
  stgSd.components.push({
    name: 'Backup Generator Fuel',
    quantity: '0',
    unit: 'Liters',
    description: 'Standby allowance',
    notes: 'Optional',
  });
  stgSd.components.push({
    name: 'Stage Skirting',
    quantity: null,
    unit: null,
    description: 'Ivory pleated',
    notes: null,
  });

  const approvedPaymentTerms = {
    schemaVersion: 1 as const,
    source: 'EXPLICIT_APPROVED_TERMS' as const,
    content: '1. 50% ADVANCE upon booking confirmation.\n2. Balance Due 48 hours prior to event.',
  };
  const agrApproved = buildAgreementFromInput(input, '44444444-4444-4444-8444-444444444444', defaultBranding, approvedPaymentTerms);
  const { html: htmlApproved } = renderStructuredAgreementHtml(agrApproved);
  const verApproved = verifyAgreementHtmlSemantics(buildExpectedAgreementManifest(agrApproved), htmlApproved);
  assert.equal(verApproved.status, 'VERIFIED', verApproved.failures.map(f => f.message).join('; '));

  const agrNone = buildAgreementFromInput(input, '55555555-5555-4555-8555-555555555555', defaultBranding, {
    schemaVersion: 1,
    source: 'EXPLICIT_NONE',
    content: '',
  });
  const { html: htmlNone } = renderStructuredAgreementHtml(agrNone);
  assert.equal(htmlNone.includes('Applicable Terms &amp; Conditions'), false);
  const verNone = verifyAgreementHtmlSemantics(buildExpectedAgreementManifest(agrNone), htmlNone);
  assert.equal(verNone.status, 'VERIFIED', verNone.failures.map(f => f.message).join('; '));
});

test('C-01 to C-06 corrective negative sensitivity: rejects all 32 targeted semantic, ownership, branding, terms, structure, and security mutations', () => {
  const agr = buildAgreementFromInput(completeEventInput(), '22222222-2222-4222-8222-222222222222');
  const manifest = buildExpectedAgreementManifest(agr);
  const { html: baseHtml } = renderStructuredAgreementHtml(agr);

  // Fixture with two identically titled sections ("Catering") for C-02 tests
  const dupInput: CustomerPresentationInput = {
    quotationNumber: 'Q-2030-DUP-SEC',
    status: 'FINALIZED',
    createdAt: '2026-12-15T10:00:00.000Z',
    eventDate: '2030-06-01',
    eventType: 'Banquet',
    venue: 'Hall X',
    guestCount: 100,
    customerName: 'Fictional Dup Client',
    commercialVersion: 1,
    reviewVersion: 1,
    presentationSchemaVersion: 1,
    subTotal: 15000,
    discountAmount: 0,
    extraChargesAmount: 0,
    gstPercent: 0,
    gstAmount: 0,
    grandTotal: 15000,
    sections: [
      { id: 'sec-cat-1', parentId: null, title: 'Catering', description: 'Morning session', sortOrder: 0 },
      { id: 'sec-cat-2', parentId: null, title: 'Catering', description: 'Evening session', sortOrder: 1 },
    ],
    items: [
      { id: 'g1', name: 'Pkg A', pricingKind: 'GROUP', pricingGroupId: 'p1', groupPricingMode: 'PER_PERSON', quantity: 100, unit: 'person', unitPrice: 100, amount: 10000, sectionId: 'sec-cat-1', sortOrder: 0, presentationSortOrder: 0 },
      { id: 'd1', name: 'Appam', pricingKind: 'GROUP_DISH', pricingGroupId: 'p1', groupPricingMode: null, quantity: 0, unit: null, unitPrice: 0, amount: 0, sectionId: 'sec-cat-1', sortOrder: 1, presentationSortOrder: 1 },
      {
        id: 's1', name: 'Live Counter', pricingKind: 'SERVICE', pricingGroupId: null, groupPricingMode: null, quantity: 1, unit: 'service', unitPrice: 5000, amount: 5000, sectionId: 'sec-cat-2', sortOrder: 2, presentationSortOrder: 2,
        serviceDetails: { schemaVersion: 1, description: 'Live dosa counter', specifications: [], components: [{ name: 'Tawa' }], inclusions: [], exclusions: [], customerNotes: null },
      },
    ],
  };
  const agrDup = buildAgreementFromInput(dupInput, '66666666-6666-4666-8666-666666666666');
  const manifestDup = buildExpectedAgreementManifest(agrDup);
  const { html: htmlDup } = renderStructuredAgreementHtml(agrDup);

  // Fixture with no frozen logo
  const agrNoLogo = buildAgreementFromInput(completeEventInput(), '77777777-7777-4777-8777-777777777777', {
    ...defaultBranding,
    logoDataUri: null,
  });
  const manifestNoLogo = buildExpectedAgreementManifest(agrNoLogo);
  const { html: htmlNoLogo } = renderStructuredAgreementHtml(agrNoLogo);

  // 1x1 transparent PNG (different from Thankam Events logo)
  const altPngDataUri = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=';

  const scenarios: Array<{
    id: string;
    group: string;
    expectedCat: string;
    expectedSubstr: string;
    useManifest?: typeof manifest;
    useHtml?: string;
    mutate: (h: string) => string;
  }> = [
    // C-01 Service scope (8)
    { id: 'c01_missing_service_desc', group: 'C-01', expectedCat: 'SCOPE', expectedSubstr: 'description mismatch', mutate: h => h.replace('<p class="service-desc">Elegant wedding stage</p>', '') },
    { id: 'c01_modified_service_desc', group: 'C-01', expectedCat: 'SCOPE', expectedSubstr: 'description mismatch', mutate: h => h.replace('<p class="service-desc">Elegant wedding stage</p>', '<p class="service-desc">Basic stage</p>') },
    { id: 'c01_modified_comp_desc', group: 'C-01', expectedCat: 'SCOPE', expectedSubstr: 'component[0] description mismatch', mutate: h => h.replace('<td>Reinforced</td>', '<td>Standard</td>') },
    { id: 'c01_missing_comp_notes', group: 'C-01', expectedCat: 'SCOPE', expectedSubstr: 'component[0] notes mismatch', mutate: h => h.replace('<td>Carpeted</td>', '<td></td>') },
    { id: 'c01_modified_comp_notes', group: 'C-01', expectedCat: 'SCOPE', expectedSubstr: 'component[0] notes mismatch', mutate: h => h.replace('<td>Carpeted</td>', '<td>Uncarpeted</td>') },
    { id: 'c01_unexpected_comp_qty', group: 'C-01', expectedCat: 'SCOPE', expectedSubstr: 'component headers mismatch', useManifest: manifestDup, useHtml: htmlDup, mutate: h => h.replace('<th>Component</th>', '<th>Component</th><th>Quantity &amp; Unit</th>').replace('<td>Tawa</td>', '<td>Tawa</td><td>5 Nos</td>') },
    { id: 'c01_unexpected_comp_unit', group: 'C-01', expectedCat: 'SCOPE', expectedSubstr: 'qty/unit mismatch', mutate: h => h.replace('<td>1 Set</td>', '<td>1 Units</td>') },
    { id: 'c01_swapped_comp_fields', group: 'C-01', expectedCat: 'SCOPE', expectedSubstr: 'description mismatch', mutate: h => h.replace('<td>Reinforced</td><td>Carpeted</td>', '<td>Carpeted</td><td>Reinforced</td>') },

    // C-02 Section & service ownership (7)
    { id: 'c02_menu_moved_identical_sections', group: 'C-02', expectedCat: 'MENU', expectedSubstr: 'sectionId mismatch', useManifest: manifestDup, useHtml: htmlDup, mutate: h => h.replace('<ul class="dish-grid"><li>Appam</li></ul>', '').replace('<p class="section-desc">Evening session</p>', '<p class="section-desc">Evening session</p><ul class="dish-grid"><li>Appam</li></ul>') },
    { id: 'c02_child_moved_wrong_parent', group: 'C-02', expectedCat: 'HIERARCHY', expectedSubstr: 'parent=null', mutate: h => h.replace('</section><section class="presentation-section level-1" data-section-id="stage">', '').replace('<section class="presentation-section level-2" data-section-id="thattu">', '<section class="presentation-section level-1" data-section-id="stage-parent"></section><section class="presentation-section level-2" data-section-id="thattu">') },
    { id: 'c02_section_desc_moved', group: 'C-02', expectedCat: 'HIERARCHY', expectedSubstr: 'description mismatch', useManifest: manifestDup, useHtml: htmlDup, mutate: h => h.replace('<p class="section-desc">Morning session</p>', '<p class="section-desc">__TMP__</p>').replace('<p class="section-desc">Evening session</p>', '<p class="section-desc">Morning session</p>').replace('<p class="section-desc">__TMP__</p>', '<p class="section-desc">Evening session</p>') },
    { id: 'c02_service_moved_identical_sections', group: 'C-02', expectedCat: 'SCOPE', expectedSubstr: 'sectionId mismatch', useManifest: manifestDup, useHtml: htmlDup, mutate: h => h.replace(/<div class="entry-block entry-service" data-entry-id="s1">[\s\S]*?<\/div><\/section>/, '</section>').replace('<p class="section-desc">Morning session</p>', '<p class="section-desc">Morning session</p><div class="entry-block entry-service" data-entry-id="s1"><div class="entry-title">Live Counter</div><div class="service-details"><p class="service-desc">Live dosa counter</p><div class="scope-block"><div class="scope-label">Included Components</div><div class="table-scroll"><table class="scope-table"><thead><tr><th>Component</th></tr></thead><tbody><tr><td>Tawa</td></tr></tbody></table></div></div></div></div>') },
    { id: 'c02_owner_longer_prefix', group: 'C-02', expectedCat: 'SCOPE', expectedSubstr: 'owner mismatch', mutate: h => h.replace('<div class="entry-title">Premium Wedding Stage</div>', '<div class="entry-title">Premium Wedding Stage Extended</div>') },
    { id: 'c02_wrong_entry_id', group: 'C-02', expectedCat: 'SCOPE', expectedSubstr: 'entryId mismatch', mutate: h => h.replace('data-entry-id="stg"', 'data-entry-id="stg-wrong"') },
    { id: 'c02_unexpected_unsectioned', group: 'C-02', expectedCat: 'SCOPE', expectedSubstr: 'sectionId mismatch', useManifest: manifestDup, useHtml: htmlDup, mutate: h => h.replace('<div class="entry-block entry-service" data-entry-id="s1">', '</section><section class="presentation-section level-1"><div class="entry-block entry-service" data-entry-id="s1">') },

    // C-03 Frozen branding (6)
    { id: 'c03_substituted_valid_logo', group: 'C-03', expectedCat: 'BRANDING', expectedSubstr: 'Frozen logo digest mismatch', mutate: h => h.replace(/<img class="brand-logo" src="[^"]+"/, `<img class="brand-logo" src="${altPngDataUri}"`) },
    { id: 'c03_missing_expected_logo', group: 'C-03', expectedCat: 'BRANDING', expectedSubstr: 'Frozen logo digest mismatch', mutate: h => h.replace(/<img class="brand-logo"[^>]+>/, '') },
    { id: 'c03_unexpected_logo_when_none', group: 'C-03', expectedCat: 'BRANDING', expectedSubstr: 'Unexpected logo image', useManifest: manifestNoLogo, useHtml: htmlNoLogo, mutate: h => h.replace('<div class="brand-text">', `<img class="brand-logo" src="${altPngDataUri}" alt="Logo" /><div class="brand-text">`) },
    { id: 'c03_modified_legal_name', group: 'C-03', expectedCat: 'BRANDING', expectedSubstr: 'Legal name mismatch', mutate: h => h.replace('Thankam Events Management', 'Thankam Other Management') },
    { id: 'c03_modified_tagline', group: 'C-03', expectedCat: 'BRANDING', expectedSubstr: 'Tagline mismatch', mutate: h => h.replace('Celebrations Crafted', 'Different Tagline') },
    { id: 'c03_incorrect_gstin', group: 'C-03', expectedCat: 'BRANDING', expectedSubstr: 'contact line mismatch', mutate: h => h.replace('32AABCT0000A1Z5', '29AABCT9999Z1Z9') },

    // C-04 Unauthorized payment wording outside approved terms (1)
    { id: 'c04_unauthorized_payment_outside_terms', group: 'C-04', expectedCat: 'TERMS', expectedSubstr: 'Unauthorized payment schedule', mutate: h => h.replace('<footer class="doc-footer">', '<p>50% ADVANCE required</p><footer class="doc-footer">') },

    // C-05 Unexpected substantive content (3)
    { id: 'c05_unexpected_transport_charge', group: 'C-05', expectedCat: 'STRUCTURE', expectedSubstr: 'Unexpected substantive content', mutate: h => h.replace('<footer class="doc-footer">', '<p>Additional transportation charge: ₹5,000</p><footer class="doc-footer">') },
    { id: 'c05_duplicate_identity_metadata', group: 'C-05', expectedCat: 'IDENTITY', expectedSubstr: 'Metadata item count mismatch', mutate: h => h.replace('<div class="meta-item"><span class="meta-label">Agreement ID</span>', '<div class="meta-item"><span class="meta-label">Extra ID</span><span class="meta-value">X</span></div><div class="meta-item"><span class="meta-label">Agreement ID</span>') },
    { id: 'c05_unexpected_terms_paragraph', group: 'C-05', expectedCat: 'TERMS', expectedSubstr: 'Unexpected content inside terms section', mutate: h => h.replace('</section>\n\n  <footer', '<p>Extra unapproved clause</p></section>\n\n  <footer') },

    // C-06 Hardened security (7)
    { id: 'c06_iframe_injected', group: 'C-06', expectedCat: 'SECURITY', expectedSubstr: 'Unexpected script, iframe', mutate: h => h.replace('</body>', '<iframe src="data:text/html,hi"></iframe></body>') },
    { id: 'c06_form_injected', group: 'C-06', expectedCat: 'SECURITY', expectedSubstr: 'Unexpected script, iframe', mutate: h => h.replace('</body>', '<form action="/steal"><input name="x" /></form></body>') },
    { id: 'c06_event_handler_injected', group: 'C-06', expectedCat: 'SECURITY', expectedSubstr: 'Unexpected script, iframe', mutate: h => h.replace('<footer class="doc-footer">', '<footer class="doc-footer" onclick="alert(1)">') },
    { id: 'c06_external_stylesheet', group: 'C-06', expectedCat: 'SECURITY', expectedSubstr: 'Unexpected script, iframe', mutate: h => h.replace('</head>', '<link rel="stylesheet" href="https://evil.example/a.css" /></head>') },
    { id: 'c06_remote_css_import', group: 'C-06', expectedCat: 'SECURITY', expectedSubstr: 'Unexpected script, iframe', mutate: h => h.replace('</style>', '@import url("https://evil.example/a.css");</style>') },
    { id: 'c06_javascript_href', group: 'C-06', expectedCat: 'SECURITY', expectedSubstr: 'Unexpected script, iframe', mutate: h => h.replace('</body>', '<a href="javascript:alert(1)">click</a></body>') },
    { id: 'c06_hidden_substantive_content', group: 'C-06', expectedCat: 'SECURITY', expectedSubstr: 'Unexpected script, iframe', mutate: h => h.replace('</body>', '<div style="display:none">Hidden fee ₹9,999</div></body>') },
  ];

  const correctiveResults: any[] = [];
  for (const s of scenarios) {
    const srcHtml = s.useHtml ?? baseHtml;
    const tgtManifest = s.useManifest ?? manifest;
    const badHtml = s.mutate(srcHtml);
    assert.notEqual(badHtml, srcHtml, `Corrective mutation "${s.id}" did not change HTML`);
    const ver = verifyAgreementHtmlSemantics(tgtManifest, badHtml);
    assert.equal(ver.status, 'FAILED', `Corrective scenario "${s.id}" unexpectedly passed`);
    const match = ver.failures.find(f => f.category === s.expectedCat && f.message.includes(s.expectedSubstr));
    assert.ok(match, `Corrective scenario "${s.id}" missing expected failure (${s.expectedCat}: ${s.expectedSubstr}); got: ${ver.failures.map(f => `${f.category}:${f.message}`).join('; ')}`);
    correctiveResults.push({
      scenarioId: s.id,
      group: s.group,
      expectedFailureReason: `${s.expectedCat}: ${s.expectedSubstr}`,
      actualFailureReason: `${match.category}: ${match.message}`,
      status: ver.status,
      assertionPassed: true,
    });
  }
  assert.equal(correctiveResults.length, 32);

  const dir = resolve('../../artifacts/phase-2d5-3c/verification');
  mkdirSync(dir, { recursive: true });
  writeFileSync(
    resolve(dir, 'agreement-html-corrective-negative-tests.json'),
    JSON.stringify({ totalCorrectiveNegativeScenarios: correctiveResults.length, allFailedAsExpected: true, scenarios: correctiveResults }, null, 2) + '\n',
  );
});
