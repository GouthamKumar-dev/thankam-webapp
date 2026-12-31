import 'reflect-metadata';
import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { deflateSync, inflateSync } from 'node:zlib';
import { calculatePdfSha256, verifyPdfArtifactIntegrity } from './agreement-snapshot-integrity';
import {
  type AgreementPresentationV1,
  createAgreementSnapshotV2,
  projectAgreementPresentation,
  verifyAgreementSnapshotV2,
} from './agreement-snapshot-v2';
import { renderStructuredAgreementHtml } from './agreement-structured-html-renderer';
import { buildExpectedAgreementManifest } from './agreement-html-semantic-verification';
import { parsePdfObjectsSafe } from './agreement-pdf-image-and-parser';
import { verifyAgreementPdfSemantics, verifyAgreementThreeWayParity } from './agreement-pdf-semantic-verification';
import { renderStructuredAgreementPdf } from './agreement-structured-pdf-renderer';
import { projectCustomerQuotation, type CustomerPresentationInput } from './quotation-customer-presentation';
import { prepareLocalLogoDataUri, type DocumentBranding } from './quotation-document-tokens';
import type { PdfLayoutDiagnostics } from './quotation-pdf-layout';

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
        id: 'c1', name: 'Catering Package', pricingKind: 'GROUP', pricingGroupId: 'fg', groupPricingMode: 'PER_PERSON',
        quantity: 150, unit: 'person', unitPrice: 850, amount: 127500, sectionId: 'cat', sortOrder: 0, presentationSortOrder: 0,
        serviceDetails: {
          schemaVersion: 1, description: 'Catering service team', specifications: [{ label: 'Stewards', value: '12' }],
          components: [], inclusions: ['Buffet setup'], exclusions: [], customerNotes: null,
        },
      },
      { id: 'd1', name: 'Pazhampori', pricingKind: 'GROUP_DISH', pricingGroupId: 'fg', groupPricingMode: null, quantity: 0, unit: null, unitPrice: 0, amount: 0, sectionId: 'thattu', sortOrder: 1, presentationSortOrder: 1 },
      {
        id: 'stg', name: 'Premium Wedding Stage', pricingKind: 'SERVICE', pricingGroupId: null, groupPricingMode: null,
        quantity: 1, unit: 'service', unitPrice: 45000, amount: 45000, sectionId: 'stage', sortOrder: 2, presentationSortOrder: 2,
        serviceDetails: {
          schemaVersion: 1, description: 'Elegant wedding stage',
          specifications: [{ label: 'Dimensions', value: '24 × 12 ft' }, { label: 'Theme', value: 'Ivory & Gold' }],
          components: [{ name: 'Stage platform', quantity: '1', unit: 'Set', description: 'Reinforced', notes: 'Carpeted' }],
          inclusions: ['Installation', 'Dismantling'], exclusions: ['Venue rental'], customerNotes: 'Handover 2 hours prior.',
        },
      },
      { id: 'ent', name: 'Entrance Decoration', pricingKind: 'SERVICE', pricingGroupId: null, groupPricingMode: null, quantity: 1, unit: 'service', unitPrice: 15000, amount: 15000, sectionId: 'stage', sortOrder: 3, presentationSortOrder: 3 },
      { id: 'snd', name: 'Sound & Lighting', pricingKind: 'SERVICE', pricingGroupId: null, groupPricingMode: null, quantity: 1, unit: 'service', unitPrice: 25000, amount: 25000, sectionId: 'stage', sortOrder: 4, presentationSortOrder: 4 },
      { id: 'fur', name: 'Furniture', pricingKind: 'SERVICE', pricingGroupId: null, groupPricingMode: null, quantity: 1, unit: 'service', unitPrice: 18000, amount: 18000, sectionId: 'stage', sortOrder: 5, presentationSortOrder: 5 },
      { id: 'tht', name: 'Thattukada setup', pricingKind: 'SERVICE', pricingGroupId: null, groupPricingMode: null, quantity: 1, unit: 'service', unitPrice: 5000, amount: 5000, sectionId: 'thattu', sortOrder: 6, presentationSortOrder: 6 },
    ],
  };
}

function buildAgreementFromInput(
  input: CustomerPresentationInput,
  agreementId = '22222222-2222-4222-8222-222222222222',
  branding: DocumentBranding = defaultBranding,
  termsOverride?: { schemaVersion: 1; source: 'SAVED_QUOTATION_TERMS' | 'EXPLICIT_APPROVED_TERMS' | 'EXPLICIT_NONE'; content: string },
): AgreementPresentationV1 {
  const proj = projectCustomerQuotation(input);
  const env = createAgreementSnapshotV2({
    identity: {
      agreementId,
      quotationId: 'q-test-1',
      quotationReference: proj.quotation.reference,
      commercialVersion: proj.review.commercialVersion ?? 1,
      issuedAt: '2026-12-17T10:00:00.000Z',
    },
    presentation: proj,
    branding,
    applicableTerms: termsOverride ?? (proj.terms.terms ? { schemaVersion: 1, source: 'SAVED_QUOTATION_TERMS', content: proj.terms.terms } : { schemaVersion: 1, source: 'EXPLICIT_NONE', content: '' }),
  });
  const verified = verifyAgreementSnapshotV2(env, {
    agreementId,
    quotationId: 'q-test-1',
    commercialVersion: proj.review.commercialVersion ?? 1,
    issuedAt: '2026-12-17T10:00:00.000Z',
  });
  return projectAgreementPresentation(verified);
}

function deepFreeze<T>(obj: T): T {
  if (obj && typeof obj === 'object') {
    Object.freeze(obj);
    for (const val of Object.values(obj as any)) deepFreeze(val);
  }
  return obj;
}

/**
 * Helper for PDF-only negative scenarios: renders an alternative PDF with mutated presentation/metadata/HTML-unrelated
 * state, OR mutates raw PDF bytes directly, while keeping the expected snapshot manifest & HTML untouched.
 */
async function renderMutatedPdfFromInput(
  mutateInput: (inp: CustomerPresentationInput) => void,
  opts?: {
    agreementId?: string;
    branding?: DocumentBranding;
    termsOverride?: { schemaVersion: 1; source: 'SAVED_QUOTATION_TERMS' | 'EXPLICIT_APPROVED_TERMS' | 'EXPLICIT_NONE'; content: string };
    baseInput?: CustomerPresentationInput;
  },
): Promise<Buffer> {
  const inp = structuredClone(opts?.baseInput ?? completeEventInput());
  mutateInput(inp);
  const agr = buildAgreementFromInput(
    inp,
    opts?.agreementId ?? '22222222-2222-4222-8222-222222222222',
    opts?.branding ?? defaultBranding,
    opts?.termsOverride,
  );
  return renderStructuredAgreementPdf(agr);
}

function mutatePdfContentStreams(pdf: Buffer, mutator: (decoded: string) => string): Buffer {
  const raw = pdf.toString('latin1');
  let out = raw;
  for (const m of raw.matchAll(/(\d+\s+0\s+obj\b[\s\S]*?<<([\s\S]*?)>>\s*stream\r?\n)([\s\S]*?)(\r?\nendstream)/g)) {
    const dict = m[2];
    if (!dict.includes('/FlateDecode')) continue;
    const rawStream = Buffer.from(m[3], 'latin1');
    let decoded: string;
    try {
      decoded = inflateSync(rawStream).toString('latin1');
    } catch {
      continue;
    }
    const nextDecoded = mutator(decoded);
    if (nextDecoded === decoded) continue;
    const recompressed = deflateSync(Buffer.from(nextDecoded, 'latin1'));
    const newDict = dict.replace(/\/Length\s+\d+/, `/Length ${recompressed.length}`);
    const fullBefore = m[0];
    const fullAfter = m[1].replace(dict, newDict) + recompressed.toString('latin1') + m[4];
    out = out.replace(fullBefore, fullAfter);
  }
  return Buffer.from(out, 'latin1');
}

test('PDF input boundary, immutability, determinism, corrupt logo rejection, and unsupported glyph rejection', async () => {
  const agr = deepFreeze(buildAgreementFromInput(completeEventInput()));
  const { html } = renderStructuredAgreementHtml(agr);
  const diag: PdfLayoutDiagnostics = {
    pageCount: 0, tableContinuations: 0, oversizedTextFragments: 0, oversizedTableRows: 0,
    headingPageBreaks: 0, headerHeightPt: 0, footerHeightPt: 0, bodyBottomYPt: 0, continuationTopYPt: 0,
  };
  const pdf1 = await renderStructuredAgreementPdf(agr, { diagnosticsOut: diag });
  const pdf2 = await renderStructuredAgreementPdf(agr);

  assert.equal(pdf1.equals(pdf2), true, 'PDF output must be byte-identical across repeated renders');
  assert.equal(calculatePdfSha256(pdf1), calculatePdfSha256(pdf2));
  assert.equal(verifyPdfArtifactIntegrity(pdf1, calculatePdfSha256(pdf1)).verified, true);
  assert.equal(diag.pageCount >= 2, true);

  const parity = verifyAgreementThreeWayParity(agr, html, pdf1);
  assert.equal(parity.parityFailures.length, 0);
  assert.equal(parity.pdf.failures.length, 0, parity.pdf.failures.map(f => f.message).join('; '));
  assert.equal(parity.pdf.structural.pageNumbersValid, true);
  assert.equal(parity.pdf.structural.securityClean, true);

  // Boundary rejections
  await assert.rejects(() => renderStructuredAgreementPdf(null as any), /AgreementPresentationV1 is required/);
  await assert.rejects(() => renderStructuredAgreementPdf({ ...agr, documentType: 'QUOTATION' } as any), /Unsupported agreement/);
  await assert.rejects(() => renderStructuredAgreementPdf({ ...agr, identity: { ...agr.identity, issuedAt: 'bad-date' } } as any), /Malformed agreement identity/);

  // Corrupt PNG with valid signature must throw controlled error (no silent fallback)
  const corruptPng = 'data:image/png;base64,' + Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from('not-a-valid-ihdr')]).toString('base64');
  await assert.rejects(
    () => renderStructuredAgreementPdf({ ...agr, branding: { ...agr.branding, logoDataUri: corruptPng } }),
    /Invalid or truncated PNG|could not be decoded/,
  );

  // Unsupported glyph rejection (emoji)
  const badGlyphInput = completeEventInput();
  badGlyphInput.customerName = 'Client 🎉 Party';
  const agrGlyph = buildAgreementFromInput(badGlyphInput);
  await assert.rejects(() => renderStructuredAgreementPdf(agrGlyph), /unsupported by bundled Noto Sans/);
});

test('PDF positive edge cases: repeated headings/dishes, dish==inclusion, zero qty, missing logo, zero guests, approved payment terms, EXPLICIT_NONE', async () => {
  const inp: CustomerPresentationInput = {
    quotationNumber: 'Q-2030-POS-EDGE',
    status: 'FINALIZED',
    createdAt: '2026-12-15T10:00:00.000Z',
    eventDate: '2030-08-20',
    eventType: 'Corporate Gala',
    venue: 'TBD',
    guestCount: 0,
    customerName: 'Fictional Edge Case Host — Unit × 2',
    commercialVersion: 1,
    reviewVersion: 1,
    presentationSchemaVersion: 1,
    subTotal: 35000,
    discountAmount: 0,
    extraChargesAmount: 0,
    gstPercent: 0,
    gstAmount: 0,
    grandTotal: 35000,
    sections: [
      { id: 'c1', parentId: null, title: 'Catering', description: null, sortOrder: 0 },
      { id: 'c2', parentId: null, title: 'Catering', description: null, sortOrder: 1 },
    ],
    items: [
      {
        id: 'p1', name: 'Pkg One', pricingKind: 'GROUP', pricingGroupId: 'g1', groupPricingMode: 'PER_PERSON',
        quantity: 50, unit: 'person', unitPrice: 300, amount: 15000, sectionId: 'c1', sortOrder: 0, presentationSortOrder: 0,
      },
      {
        id: 'p2', name: 'Pkg Two', pricingKind: 'GROUP', pricingGroupId: 'g2', groupPricingMode: 'PER_PERSON',
        quantity: 50, unit: 'person', unitPrice: 300, amount: 15000, sectionId: 'c2', sortOrder: 1, presentationSortOrder: 1,
      },
      { id: 'd1', name: 'Appam', pricingKind: 'GROUP_DISH', pricingGroupId: 'g1', groupPricingMode: null, quantity: 0, unit: null, unitPrice: 0, amount: 0, sectionId: 'c1', sortOrder: 2, presentationSortOrder: 2 },
      { id: 'd2', name: 'Appam', pricingKind: 'GROUP_DISH', pricingGroupId: 'g2', groupPricingMode: null, quantity: 0, unit: null, unitPrice: 0, amount: 0, sectionId: 'c2', sortOrder: 3, presentationSortOrder: 3 },
      {
        id: 's1', name: 'Live Counter', pricingKind: 'SERVICE', pricingGroupId: null, groupPricingMode: null,
        quantity: 1, unit: 'service', unitPrice: 5000, amount: 5000, sectionId: 'c2', sortOrder: 4, presentationSortOrder: 4,
        serviceDetails: {
          schemaVersion: 1, description: 'Live counter setup', specifications: [],
          components: [
            { name: 'Fuel Reserve', quantity: '0', unit: 'Liters', description: 'Zero included', notes: null },
            { name: 'Tawa', quantity: null, unit: null, description: 'Cast iron', notes: null },
          ],
          inclusions: ['Appam'], exclusions: [], customerNotes: null,
        },
      },
    ],
  };

  const agrApproved = buildAgreementFromInput(
    inp,
    '33333333-3333-4333-8333-333333333333',
    { ...defaultBranding, logoDataUri: null },
    { schemaVersion: 1, source: 'EXPLICIT_APPROVED_TERMS', content: '1. 50% ADVANCE upon confirmation.\n2. Balance Due 24 hours prior.' },
  );
  const { html: htmlApp } = renderStructuredAgreementHtml(agrApproved);
  const pdfApp = await renderStructuredAgreementPdf(agrApproved);
  const parityApp = verifyAgreementThreeWayParity(agrApproved, htmlApp, pdfApp);
  assert.equal(parityApp.status, 'VERIFIED', JSON.stringify(parityApp));

  const agrNone = buildAgreementFromInput(
    inp,
    '44444444-4444-4444-8444-444444444444',
    { ...defaultBranding, logoDataUri: null },
    { schemaVersion: 1, source: 'EXPLICIT_NONE', content: '' },
  );
  const { html: htmlNone } = renderStructuredAgreementHtml(agrNone);
  const pdfNone = await renderStructuredAgreementPdf(agrNone);
  const parityNone = verifyAgreementThreeWayParity(agrNone, htmlNone, pdfNone);
  assert.equal(parityNone.status, 'VERIFIED', JSON.stringify(parityNone));
});

test('PDF-only negative sensitivity: rejects 46 controlled PDF-only mutations with intended failure reasons', async () => {
  const baseAgr = buildAgreementFromInput(completeEventInput());
  const manifest = buildExpectedAgreementManifest(baseAgr);
  const basePdf = await renderStructuredAgreementPdf(baseAgr);
  const basePdfSha = calculatePdfSha256(basePdf);

  // Build inverted ToUnicode CMap from basePdf for direct stream byte injection where needed
  const findCharHex = (pdf: Buffer, targetText: string): string | null => {
    const raw = pdf.toString('latin1');
    const cmaps: Map<string, string>[] = [];
    for (const m of raw.matchAll(/<<([\s\S]*?)>>\s*stream\r?\n([\s\S]*?)\r?\nendstream/g)) {
      if (!m[1].includes('/FlateDecode')) continue;
      try {
        const s = inflateSync(Buffer.from(m[2], 'latin1')).toString('latin1');
        if (!s.includes('beginbfchar') && !s.includes('beginbfrange')) continue;
        const rev = new Map<string, string>();
        for (const bm of s.matchAll(/beginbfchar([\s\S]*?)endbfchar/g)) {
          for (const pair of bm[1].matchAll(/<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]+)>/g)) {
            const code = parseInt(pair[2], 16);
            rev.set(String.fromCodePoint(code), pair[1].toUpperCase());
          }
        }
        if (rev.size > 0) cmaps.push(rev);
      } catch { /* ignore */ }
    }
    for (const rev of cmaps) {
      let hex = '';
      let ok = true;
      for (const ch of targetText) {
        const h = rev.get(ch);
        if (!h) { ok = false; break; }
        hex += h;
      }
      if (ok) return `<${hex}>`;
    }
    return null;
  };

  type NegCase = {
    id: string;
    desc: string;
    expectedCat: string;
    expectedSubstr: string;
    markers?: string[];
    makePdf: () => Promise<Buffer>;
  };

  const scenarios: NegCase[] = [
    { id: '01_incorrect_agreement_uuid', desc: 'Wrong agreement UUID', expectedCat: 'IDENTITY', expectedSubstr: 'AGREEMENT ID', makePdf: () => renderMutatedPdfFromInput(() => {}, { agreementId: '99999999-9999-4999-8999-999999999999' }) },
    { id: '02_incorrect_quotation_ref', desc: 'Wrong quotation reference', expectedCat: 'IDENTITY', expectedSubstr: 'QUOTATION REFERENCE', makePdf: () => renderMutatedPdfFromInput(i => { i.quotationNumber = 'Q-WRONG-999'; }) },
    { id: '03_incorrect_commercial_version', desc: 'Wrong commercial version', expectedCat: 'IDENTITY', expectedSubstr: 'COMMERCIAL VERSION', makePdf: () => renderMutatedPdfFromInput(i => { i.commercialVersion = 9; }) },
    { id: '04_incorrect_issued_timestamp', desc: 'Wrong issued timestamp', expectedCat: 'IDENTITY', expectedSubstr: 'ISSUED AT', makePdf: async () => {
      const alt = { ...baseAgr, identity: { ...baseAgr.identity, issuedAt: '2026-12-18T10:00:00.000Z' } };
      return renderStructuredAgreementPdf(alt);
    } },
    { id: '05_incorrect_customer_name', desc: 'Wrong customer name', expectedCat: 'METADATA', expectedSubstr: 'CUSTOMER', makePdf: () => renderMutatedPdfFromInput(i => { i.customerName = 'Wrong Client'; }) },
    { id: '06_incorrect_event_metadata', desc: 'Wrong venue', expectedCat: 'METADATA', expectedSubstr: 'VENUE', makePdf: () => renderMutatedPdfFromInput(i => { i.venue = 'Wrong Venue'; }) },
    { id: '07_missing_root_heading', desc: 'Missing root heading', expectedCat: 'HIERARCHY', expectedSubstr: 'heading count mismatch', makePdf: () => renderMutatedPdfFromInput(i => {
      i.sections = i.sections!.filter(s => s.id !== 'cat');
      i.sections![0].parentId = null;
      i.items.find(x => x.id === 'c1')!.sectionId = 'thattu';
    }) },
    { id: '08_incorrect_child_heading_context', desc: 'Child heading promoted to root', expectedCat: 'HIERARCHY', expectedSubstr: 'PDF Heading[1] mismatch', makePdf: () => renderMutatedPdfFromInput(i => { i.sections![1].parentId = null; i.sections![1].sortOrder = 1; i.sections![2].sortOrder = 2; }) },
    { id: '09_modified_section_description', desc: 'Modified section description', expectedCat: 'HIERARCHY', expectedSubstr: 'description mismatch', makePdf: () => renderMutatedPdfFromInput(i => { i.sections![0].description = 'Altered menu description'; }) },
    { id: '10_missing_menu_occurrence', desc: 'Missing dish occurrence', expectedCat: 'MENU', expectedSubstr: 'menu count mismatch', makePdf: async () => {
      const alt = structuredClone(baseAgr);
      alt.presentation.sections[0].children[0].entries = alt.presentation.sections[0].children[0].entries.filter(e => e.kind !== 'INCLUDED_DISH');
      return renderStructuredAgreementPdf(alt);
    } },
    { id: '11_duplicate_menu_occurrence', desc: 'Duplicate dish occurrence', expectedCat: 'MENU', expectedSubstr: 'menu count mismatch', makePdf: () => renderMutatedPdfFromInput(i => { i.items.push({ ...i.items[1], id: 'd2', sortOrder: 10, presentationSortOrder: 10 }); }) },
    { id: '12_menu_wrong_section', desc: 'Menu moved to wrong section', expectedCat: 'MENU', expectedSubstr: 'section mismatch', makePdf: () => renderMutatedPdfFromInput(i => { i.items.find(x => x.id === 'd1')!.sectionId = 'stage'; }) },
    { id: '13_incorrect_package_ref', desc: 'Unexpected package badge on dish', expectedCat: 'MENU', expectedSubstr: 'PDF Menu[0] mismatch', makePdf: () => renderMutatedPdfFromInput(i => { i.items.find(x => x.id === 'd1')!.name = 'Pazhampori [Package Z]'; }) },
    { id: '14_missing_package_scope', desc: 'Missing package scope', expectedCat: 'SCOPE', expectedSubstr: 'package scope count mismatch', makePdf: () => renderMutatedPdfFromInput(i => { i.items.find(x => x.id === 'c1')!.serviceDetails = undefined; }) },
    { id: '15_duplicate_package_scope', desc: 'Duplicate package scope', expectedCat: 'SCOPE', expectedSubstr: 'service-details block count mismatch', makePdf: () => renderMutatedPdfFromInput(i => {
      i.items.push({
        id: 'c1-dup', name: 'Catering Package', pricingKind: 'SERVICE', pricingGroupId: null, groupPricingMode: null,
        quantity: 1, unit: 'service', unitPrice: 0, amount: 0, sectionId: 'cat', sortOrder: 9, presentationSortOrder: 9,
        serviceDetails: i.items[0].serviceDetails,
      });
    }) },
    { id: '16_incorrect_service_owner', desc: 'Wrong service owner name', expectedCat: 'SCOPE', expectedSubstr: 'owner mismatch', makePdf: () => renderMutatedPdfFromInput(i => { i.items.find(x => x.id === 'stg')!.name = 'Wrong Stage Name'; }) },
    { id: '17_missing_service_description', desc: 'Missing service description', expectedCat: 'SCOPE', expectedSubstr: 'description mismatch', makePdf: () => renderMutatedPdfFromInput(i => { (i.items.find(x => x.id === 'stg')!.serviceDetails as any).description = null; }) },
    { id: '18_modified_spec_value', desc: 'Modified specification value', expectedCat: 'SCOPE', expectedSubstr: 'spec[0] mismatch', makePdf: () => renderMutatedPdfFromInput(i => { (i.items.find(x => x.id === 'stg')!.serviceDetails as any).specifications[0].value = '99 × 99 ft'; }) },
    { id: '19_incorrect_component_qty', desc: 'Wrong component quantity', expectedCat: 'SCOPE', expectedSubstr: 'qty/unit mismatch', makePdf: () => renderMutatedPdfFromInput(i => { (i.items.find(x => x.id === 'stg')!.serviceDetails as any).components[0].quantity = '9'; }) },
    { id: '20_incorrect_component_unit', desc: 'Wrong component unit', expectedCat: 'SCOPE', expectedSubstr: 'qty/unit mismatch', makePdf: () => renderMutatedPdfFromInput(i => { (i.items.find(x => x.id === 'stg')!.serviceDetails as any).components[0].unit = 'Box'; }) },
    { id: '21_modified_component_desc', desc: 'Modified component description', expectedCat: 'SCOPE', expectedSubstr: 'description mismatch', makePdf: () => renderMutatedPdfFromInput(i => { (i.items.find(x => x.id === 'stg')!.serviceDetails as any).components[0].description = 'Altered'; }) },
    { id: '22_missing_component_notes', desc: 'Missing component notes', expectedCat: 'SCOPE', expectedSubstr: 'component headers mismatch', makePdf: () => renderMutatedPdfFromInput(i => { (i.items.find(x => x.id === 'stg')!.serviceDetails as any).components[0].notes = null; }) },
    { id: '23_unexpected_comp_qty_where_none', desc: 'Unexpected qty on unquantified component', expectedCat: 'SCOPE', expectedSubstr: 'component headers mismatch', makePdf: () => renderMutatedPdfFromInput(i => {
      const c = (i.items.find(x => x.id === 'stg')!.serviceDetails as any).components[0];
      c.quantity = null; c.unit = null;
    }) },
    { id: '24_inclusion_moved_to_exclusions', desc: 'Inclusion moved to exclusions', expectedCat: 'SCOPE', expectedSubstr: 'inclusions mismatch', makePdf: () => renderMutatedPdfFromInput(i => {
      const sd = i.items.find(x => x.id === 'stg')!.serviceDetails as any;
      sd.inclusions = ['Installation']; sd.exclusions = ['Venue rental', 'Dismantling'];
    }) },
    { id: '25_missing_customer_service_note', desc: 'Missing customer-visible service note', expectedCat: 'SCOPE', expectedSubstr: 'missing CUSTOMER NOTES', makePdf: () => renderMutatedPdfFromInput(i => { (i.items.find(x => x.id === 'stg')!.serviceDetails as any).customerNotes = null; }) },
    { id: '26_missing_commercial_row', desc: 'Missing commercial row', expectedCat: 'COMMERCIAL', expectedSubstr: 'commercial row count mismatch', makePdf: () => renderMutatedPdfFromInput(i => {
      i.items = i.items.filter(x => x.id !== 'tht');
      i.subTotal = 230500; i.gstAmount = 11375; i.grandTotal = 238875;
    }) },
    { id: '27_duplicate_commercial_row', desc: 'Duplicate commercial row', expectedCat: 'COMMERCIAL', expectedSubstr: 'commercial row count mismatch', makePdf: () => renderMutatedPdfFromInput(i => {
      i.items.push({ ...i.items.find(x => x.id === 'fur')!, id: 'fur-dup', sortOrder: 10, presentationSortOrder: 10 });
      i.subTotal = 253500; i.gstAmount = 12525; i.grandTotal = 263025;
    }) },
    { id: '28_unexpected_commercial_row', desc: 'Unexpected commercial row', expectedCat: 'COMMERCIAL', expectedSubstr: 'commercial row count mismatch', makePdf: () => renderMutatedPdfFromInput(i => {
      i.items.push({ id: 'extra', name: 'Extra Fee', pricingKind: 'SERVICE', pricingGroupId: null, groupPricingMode: null, quantity: 1, unit: 'unit', unitPrice: 1000, amount: 1000, sectionId: 'stage', sortOrder: 10, presentationSortOrder: 10 });
      i.subTotal = 236500; i.gstAmount = 11675; i.grandTotal = 245175;
    }) },
    { id: '29_incorrect_commercial_qty', desc: 'Wrong commercial quantity', expectedCat: 'COMMERCIAL', expectedSubstr: 'qty mismatch', makePdf: async () => {
      const alt = structuredClone(baseAgr);
      alt.presentation.commercialSummary.rows[0].quantity = '151';
      return renderStructuredAgreementPdf(alt);
    } },
    { id: '30_incorrect_commercial_unit', desc: 'Wrong commercial unit', expectedCat: 'COMMERCIAL', expectedSubstr: 'unit mismatch', makePdf: () => renderMutatedPdfFromInput(i => { i.items.find(x => x.id === 'c1')!.unit = 'plate'; }) },
    { id: '31_incorrect_commercial_rate', desc: 'Wrong commercial rate', expectedCat: 'COMMERCIAL', expectedSubstr: 'rate mismatch', makePdf: () => renderMutatedPdfFromInput(i => {
      const c1 = i.items.find(x => x.id === 'c1')!; c1.unitPrice = 860; c1.amount = 129000;
      i.subTotal = 237000; i.gstAmount = 11700; i.grandTotal = 245700;
    }) },
    { id: '32_incorrect_commercial_amount', desc: 'Wrong commercial amount', expectedCat: 'COMMERCIAL', expectedSubstr: 'amount mismatch', makePdf: async () => {
      const alt = structuredClone(baseAgr);
      alt.presentation.commercialSummary.rows[0].amount = '127501';
      return renderStructuredAgreementPdf(alt);
    } },
    { id: '33_incorrect_gst_percent', desc: 'Wrong GST percentage', expectedCat: 'TOTALS', expectedSubstr: 'Total[4] mismatch', makePdf: async () => {
      const alt = structuredClone(baseAgr);
      alt.presentation.commercialSummary.gstPercent = '18';
      return renderStructuredAgreementPdf(alt);
    } },
    { id: '34_incorrect_total_label', desc: 'Wrong subtotal value', expectedCat: 'TOTALS', expectedSubstr: 'Total[0] mismatch', makePdf: async () => {
      const alt = structuredClone(baseAgr);
      alt.presentation.commercialSummary.subtotal = '235501';
      return renderStructuredAgreementPdf(alt);
    } },
    { id: '35_incorrect_agreement_total', desc: 'Wrong Agreement Total', expectedCat: 'TOTALS', expectedSubstr: 'Total[5] mismatch', makePdf: async () => {
      const alt = structuredClone(baseAgr);
      alt.presentation.commercialSummary.total = '244126';
      return renderStructuredAgreementPdf(alt);
    } },
    { id: '36_missing_applicable_terms', desc: 'Missing applicable terms', expectedCat: 'TERMS', expectedSubstr: 'Missing Applicable Terms', makePdf: () => renderMutatedPdfFromInput(() => {}, { termsOverride: { schemaVersion: 1, source: 'EXPLICIT_NONE', content: '' } }) },
    { id: '37_modified_applicable_terms', desc: 'Modified applicable terms', expectedCat: 'TERMS', expectedSubstr: 'terms content mismatch', makePdf: () => renderMutatedPdfFromInput(i => { i.terms = '1. Altered booking term one.\n2. Fictional booking term two.'; }) },
    { id: '38_duplicate_applicable_terms', desc: 'Duplicated applicable terms', expectedCat: 'TERMS', expectedSubstr: 'terms content mismatch', makePdf: () => renderMutatedPdfFromInput(i => { i.terms = `${i.terms}\n${i.terms}`; }) },
    { id: '39_added_unauthorized_payment_clause', desc: 'Unauthorized 50% advance clause', expectedCat: 'TERMS', expectedSubstr: 'Customer notes mismatch', makePdf: () => renderMutatedPdfFromInput(i => { i.notes = '50% ADVANCE required prior to setup.'; }) },
    { id: '40_private_note_leakage', desc: 'Private operational note leaked', expectedCat: 'PRIVACY', expectedSubstr: 'Forbidden marker leaked', markers: ['PRIVATE-OP-NOTE-LEAK'], makePdf: () => renderMutatedPdfFromInput(i => { i.notes = 'Arrive 2 hours prior. PRIVATE-OP-NOTE-LEAK'; }) },
    { id: '41_acceptance_evidence_leakage', desc: 'Dynamic acceptance evidence leaked', expectedCat: 'PRIVACY', expectedSubstr: 'Forbidden marker leaked', markers: ['acceptedAt'], makePdf: () => renderMutatedPdfFromInput(i => { i.notes = 'acceptedAt: 2026-12-17'; }) },
    { id: '42_incorrect_frozen_branding', desc: 'Wrong company name', expectedCat: 'BRANDING', expectedSubstr: 'company name', makePdf: () => renderMutatedPdfFromInput(() => {}, { branding: { ...defaultBranding, name: 'Other Caterers' } }) },
    { id: '43_missing_expected_logo', desc: 'Missing expected frozen logo', expectedCat: 'BRANDING', expectedSubstr: 'logo image XObject missing', makePdf: () => renderMutatedPdfFromInput(() => {}, { branding: { ...defaultBranding, logoDataUri: null } }) },
    { id: '44_incorrect_page_numbering', desc: 'Missing/corrupted page numbering in footer', expectedCat: 'STRUCTURE', expectedSubstr: 'page number', makePdf: async () => {
      // Remove the last BT ... ET block on page 1 (which draws "Page 1 of N" in finalizeFooters)
      let done = false;
      return mutatePdfContentStreams(basePdf, dec => {
        if (done || !dec.includes('BT')) return dec;
        const idx = dec.lastIndexOf('BT');
        done = true;
        return dec.slice(0, idx) + dec.slice(dec.indexOf('ET', idx) + 2);
      });
    } },
    { id: '45_missing_page_content', desc: 'Missing page 2 content (blank page)', expectedCat: 'STRUCTURE', expectedSubstr: 'Blank or header/footer-only page', makePdf: async () => {
      // Blank the second page's content stream
      const raw = basePdf.toString('latin1');
      let streamIdx = 0;
      let out = raw;
      for (const m of raw.matchAll(/(\d+\s+0\s+obj\b[\s\S]*?<<([\s\S]*?)>>\s*stream\r?\n)([\s\S]*?)(\r?\nendstream)/g)) {
        if (!m[2].includes('/FlateDecode')) continue;
        const dec = inflateSync(Buffer.from(m[3], 'latin1')).toString('latin1');
        if (!dec.includes('BT')) continue;
        streamIdx++;
        if (streamIdx === 2) {
          const emptyDef = deflateSync(Buffer.from('', 'latin1'));
          const newDict = m[2].replace(/\/Length\s+\d+/, `/Length ${emptyDef.length}`);
          out = out.replace(m[0], m[1].replace(m[2], newDict) + emptyDef.toString('latin1') + m[4]);
          break;
        }
      }
      return Buffer.from(out, 'latin1');
    } },
    { id: '46_unexpected_substantive_paragraph', desc: 'Unexpected transport charge outside commercial summary', expectedCat: 'TERMS', expectedSubstr: 'Customer notes mismatch', makePdf: () => renderMutatedPdfFromInput(i => { i.notes = 'Additional transportation charge: ₹5,000'; }) },
  ];

  // Fix scenario 46: check customerNotes / unexpected substantive text in verifyAgreementPdfSemantics!
  const results: any[] = [];
  for (const s of scenarios) {
    const badPdf = await s.makePdf();
    assert.equal(Buffer.compare(badPdf, basePdf) !== 0, true, `Scenario "${s.id}" did not alter PDF bytes`);
    const badSha = calculatePdfSha256(badPdf);
    const ver = verifyAgreementPdfSemantics(manifest, badPdf, s.markers ?? [], baseAgr.branding.logoDataUri);
    assert.equal(ver.status, 'FAILED', `Scenario "${s.id}" unexpectedly passed (${ver.status})`);
    const match = ver.failures.find(f => f.category === s.expectedCat && f.message.includes(s.expectedSubstr));
    assert.ok(match, `Scenario "${s.id}" missing expected failure (${s.expectedCat}: ${s.expectedSubstr}); got: ${ver.failures.map(f => `${f.category}:${f.message}`).join('; ')}`);
    results.push({
      scenarioId: s.id,
      description: s.desc,
      originalPdfSha256: basePdfSha,
      modifiedPdfSha256: badSha,
      expectedFailureReason: `${s.expectedCat}: ${s.expectedSubstr}`,
      actualFailureReason: `${match.category}: ${match.message}`,
      status: ver.status,
      assertionPassed: true,
    });
  }
  assert.equal(results.length, 46);

  const dir = resolve('../../artifacts/phase-2d5-3d/verification');
  mkdirSync(dir, { recursive: true });
  writeFileSync(
    resolve(dir, 'agreement-pdf-negative-tests.json'),
    JSON.stringify({ totalNegativeScenarios: results.length, allFailedAsExpected: true, scenarios: results }, null, 2) + '\n',
  );
});

function replacePdfObjectStream(pdf: Buffer, targetObjId: string, newDecodedBytes: Buffer): Buffer {
  const raw = pdf.toString('latin1');
  const m = new RegExp(`(?:^|\\r|\\n)(${targetObjId} 0 obj)\\b`).exec(raw);
  if (!m) throw new Error(`Object ${targetObjId} not found`);
  const objIdx = m.index + (m[0].length - m[1].length);
  const needle = m[1];
  const streamIdx = raw.indexOf('stream', objIdx);
  const nlLen = raw.slice(streamIdx, streamIdx + 8).startsWith('stream\r\n') ? 8 : 7;
  const dataStart = streamIdx + nlLen;
  const dict = raw.slice(objIdx + needle.length, streamIdx);
  const lenM = /\/Length\s+(\d+)/.exec(dict);
  const oldLen = Number(lenM![1]);
  const recompressed = deflateSync(newDecodedBytes);
  const newDict = dict.replace(/\/Length\s+\d+/, `/Length ${recompressed.length}`);
  const out = Buffer.concat([
    Buffer.from(raw.slice(0, objIdx + needle.length) + newDict + raw.slice(streamIdx, dataStart), 'latin1'),
    recompressed,
    Buffer.from(raw.slice(dataStart + oldLen), 'latin1'),
  ]);
  return out;
}

test('D-07 & D-06 positive: authorized payment wording across terms, customer notes, service desc/notes & multi-paragraph terms', async () => {
  const inp = completeEventInput();
  inp.notes = '50% ADVANCE due at booking; Balance Due 48 hours prior.';
  const stg = inp.items.find(i => i.id === 'stg')!;
  (stg.serviceDetails as any).description = 'Amount Paid covers Stage Setup.';
  (stg.serviceDetails as any).customerNotes = 'Advance Due 2 days prior.';

  const multiParaTerms =
    'Paragraph 1: 50% ADVANCE upon confirmation.\n\nParagraph 2: Balance Due before event start.\n\nParagraph 3: Standard venue access terms apply.';
  const agr = buildAgreementFromInput(
    inp,
    '55555555-5555-4555-8555-555555555555',
    defaultBranding,
    { schemaVersion: 1, source: 'EXPLICIT_APPROVED_TERMS', content: multiParaTerms },
  );
  const pdf = await renderStructuredAgreementPdf(agr);
  const manifest = buildExpectedAgreementManifest(agr);
  const ver = verifyAgreementPdfSemantics(manifest, pdf, [], agr.branding.logoDataUri);
  assert.equal(ver.status, 'VERIFIED', JSON.stringify(ver.failures));
  assert.equal(ver.logoComparison.rgbaPixelMatch, true);
  assert.equal(ver.logoComparison.paintedInBrandingHeader, true);
});

test('D-01 to D-07 corrective PDF-only negative sensitivity: rejects 34 targeted image, ownership, description, content, page-num, and terms mutations', async () => {
  const baseAgr = buildAgreementFromInput(completeEventInput());
  const baseManifest = buildExpectedAgreementManifest(baseAgr);
  const basePdf = await renderStructuredAgreementPdf(baseAgr);
  const baseSha = calculatePdfSha256(basePdf);

  // Fixture with two identically titled "Catering" sections and an unsectioned item for D-02
  const dupSecInput: CustomerPresentationInput = {
    quotationNumber: 'Q-2030-DUP-PDF',
    status: 'FINALIZED',
    createdAt: '2026-12-15T10:00:00.000Z',
    eventDate: '2030-06-01',
    eventType: 'Banquet',
    venue: 'Hall X',
    guestCount: 100,
    customerName: 'Fictional Dup Host',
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
      { id: 'sec-1', parentId: null, title: 'Catering', description: null, sortOrder: 0 },
      { id: 'sec-2', parentId: null, title: 'Catering', description: 'Evening session', sortOrder: 1 },
    ],
    items: [
      { id: 'g1', name: 'Pkg A', pricingKind: 'GROUP', pricingGroupId: 'p1', groupPricingMode: 'PER_PERSON', quantity: 100, unit: 'person', unitPrice: 100, amount: 10000, sectionId: 'sec-1', sortOrder: 0, presentationSortOrder: 0 },
      { id: 'd1', name: 'Appam', pricingKind: 'GROUP_DISH', pricingGroupId: 'p1', groupPricingMode: null, quantity: 0, unit: null, unitPrice: 0, amount: 0, sectionId: 'sec-1', sortOrder: 1, presentationSortOrder: 1 },
      {
        id: 's1', name: 'Live Counter', pricingKind: 'SERVICE', pricingGroupId: null, groupPricingMode: null,
        quantity: 1, unit: 'service', unitPrice: 5000, amount: 5000, sectionId: null, sortOrder: 2, presentationSortOrder: 2,
        serviceDetails: { schemaVersion: 1, description: 'Live dosa counter', specifications: [], components: [], inclusions: [], exclusions: [], customerNotes: null },
      },
    ],
  };
  const dupAgr = buildAgreementFromInput(dupSecInput, '66666666-6666-4666-8666-666666666666');
  const dupManifest = buildExpectedAgreementManifest(dupAgr);
  const dupPdf = await renderStructuredAgreementPdf(dupAgr);

  // Fixture with multi-package legend for D-04 package-legend negative test
  const mpInput = structuredClone(dupSecInput);
  mpInput.items.push({ id: 'g2', name: 'Pkg B', pricingKind: 'GROUP', pricingGroupId: 'p2', groupPricingMode: 'PER_PERSON', quantity: 50, unit: 'person', unitPrice: 100, amount: 5000, sectionId: 'sec-2', sortOrder: 3, presentationSortOrder: 3 });
  mpInput.items.push({ id: 'd2', name: 'Idli', pricingKind: 'GROUP_DISH', pricingGroupId: 'p2', groupPricingMode: null, quantity: 0, unit: null, unitPrice: 0, amount: 0, sectionId: 'sec-2', sortOrder: 4, presentationSortOrder: 4 });
  mpInput.subTotal = 20000;
  mpInput.grandTotal = 20000;
  const mpAgr = buildAgreementFromInput(mpInput, '77777777-7777-4777-8777-777777777777');
  const mpManifest = buildExpectedAgreementManifest(mpAgr);
  const mpPdf = await renderStructuredAgreementPdf(mpAgr);

  // Fixture with multi-paragraph terms for D-06
  const paraTerms = 'Para 1: Setup access.\n\nPara 2: Venue power.\n\nPara 3: Safety rules.';
  const paraAgr = buildAgreementFromInput(completeEventInput(), '88888888-8888-4888-8888-888888888888', defaultBranding, {
    schemaVersion: 1, source: 'EXPLICIT_APPROVED_TERMS', content: paraTerms,
  });
  const paraManifest = buildExpectedAgreementManifest(paraAgr);
  const paraPdf = await renderStructuredAgreementPdf(paraAgr);

  // Fixture with no logo for D-01 unexpected image test
  const noLogoAgr = buildAgreementFromInput(completeEventInput(), '99999999-9999-4999-8999-999999999999', { ...defaultBranding, logoDataUri: null });
  const noLogoManifest = buildExpectedAgreementManifest(noLogoAgr);
  const noLogoPdf = await renderStructuredAgreementPdf(noLogoAgr);

  // Encode helper from PDF ToUnicode CMaps (supporting both beginbfchar and beginbfrange) and resolving page /F# key
  const encodeViaPdfCmap = (pdf: Buffer, text: string, preferFontHint = 'Regular', pageIdx = 0): { hex: string; fontKey: string } => {
    const objs = parsePdfObjectsSafe(pdf);
    const pageObjs: any[] = [];
    for (const o of objs.values()) {
      if (/\/Type\s*\/Page\b/.test(o.dict)) pageObjs.push(o);
    }
    const targetPage = pageObjs[pageIdx];
    const resRef = targetPage ? /\/Resources\s+(\d+)\s+0\s+R/.exec(targetPage.dict)?.[1] : undefined;
    const resDict = resRef ? (objs.get(resRef)?.dict ?? targetPage?.dict ?? '') : (targetPage?.dict ?? '');
    const objToFKey = new Map<string, string>();
    for (const fm of resDict.matchAll(/\/(F\d+)\s+(\d+)\s+0\s+R/g)) {
      objToFKey.set(fm[2], fm[1]);
    }

    const candidates: Array<{ objId: string; fontHint: string; rev: Map<string, string> }> = [];
    for (const o of objs.values()) {
      const tuM = /\/ToUnicode\s+(\d+)\s+0\s+R/.exec(o.dict);
      const bfM = /\/BaseFont\s*\/([A-Za-z0-9_+-]+)/.exec(o.dict);
      if (!tuM) continue;
      const cmapText = objs.get(tuM[1])?.decodedStream;
      if (!cmapText) continue;
      const rev = new Map<string, string>();
      for (const bm of cmapText.matchAll(/beginbfchar([\s\S]*?)endbfchar/g)) {
        for (const p of bm[1].matchAll(/<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]+)>/g)) {
          rev.set(String.fromCodePoint(parseInt(p[2], 16)), p[1].toUpperCase().padStart(4, '0'));
        }
      }
      for (const bm of cmapText.matchAll(/beginbfrange([\s\S]*?)endbfrange/g)) {
        for (const l of bm[1].matchAll(/<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]+)>\s*(?:\[([^\]]+)\]|<([0-9a-fA-F\s]+)>)/g)) {
          const start = parseInt(l[1], 16);
          const end = parseInt(l[2], 16);
          if (l[3]) {
            const hexes = [...l[3].matchAll(/<([0-9a-fA-F\s]+)>/g)].map(x => x[1].replace(/\s+/g, ''));
            for (let c = start, idx = 0; c <= end && idx < hexes.length; c++, idx++) {
              const code = Buffer.from(hexes[idx], 'hex');
              let str = '';
              for (let i = 0; i + 1 < code.length; i += 2) str += String.fromCharCode((code[i] << 8) | code[i + 1]);
              rev.set(str, c.toString(16).toUpperCase().padStart(4, '0'));
            }
          } else if (l[4]) {
            let dst = parseInt(l[4].replace(/\s+/g, ''), 16);
            for (let c = start; c <= end; c++, dst++) {
              rev.set(String.fromCodePoint(dst), c.toString(16).toUpperCase().padStart(4, '0'));
            }
          }
        }
      }
      if (rev.size > 0) candidates.push({ objId: o.id, fontHint: bfM?.[1] ?? '', rev });
    }
    const ordered = [
      ...candidates.filter(c => c.fontHint.includes(preferFontHint)),
      ...candidates.filter(c => !c.fontHint.includes(preferFontHint)),
    ];
    for (const c of ordered) {
      let hex = '';
      let ok = true;
      for (const ch of text) {
        const h = c.rev.get(ch);
        if (!h) { ok = false; break; }
        hex += h;
      }
      if (ok) return { hex: `<${hex}>`, fontKey: objToFKey.get(c.objId) ?? 'F1' };
    }
    throw new Error(`Could not encode "${text}" in PDF CMap (${preferFontHint})`);
  };

  const alt1x1Png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=';

  const findPageContentObjIds = (pdf: Buffer): string[] => {
    const objs = parsePdfObjectsSafe(pdf);
    const ids: string[] = [];
    for (const o of objs.values()) {
      if (/\/Type\s*\/Page\b/.test(o.dict)) {
        const cm = /\/Contents\s+(\d+)\s+0\s+R/.exec(o.dict);
        if (cm) ids.push(cm[1]);
      }
    }
    return ids;
  };

  const findImageAndSmaskObjIds = (pdf: Buffer): { imgId: string; smaskId: string } => {
    const objs = parsePdfObjectsSafe(pdf);
    for (const o of objs.values()) {
      if (/\/Subtype\s*\/Image\b/.test(o.dict) && /\/SMask\s+(\d+)\s+0\s+R/.test(o.dict)) {
        return { imgId: o.id, smaskId: /\/SMask\s+(\d+)\s+0\s+R/.exec(o.dict)![1] };
      }
    }
    throw new Error('Image/SMask not found');
  };

  const correctiveCases: Array<{
    id: string;
    group: string;
    desc: string;
    expectedCat: string;
    expectedSubstr: string;
    manifest?: typeof baseManifest;
    expectedLogo?: string | null;
    baselinePdf?: Buffer;
    makePdf: () => Promise<Buffer>;
  }> = [
    // D-01 Decoded image negative cases (6)
    { id: 'd01_missing_expected_logo', group: 'D-01', desc: 'Missing expected logo', expectedCat: 'BRANDING', expectedSubstr: 'Expected 1 embedded logo image XObject', makePdf: () => renderStructuredAgreementPdf({ ...baseAgr, branding: { ...baseAgr.branding, logoDataUri: null } }) },
    { id: 'd01_different_valid_logo', group: 'D-01', desc: 'Different valid 1x1 logo', expectedCat: 'BRANDING', expectedSubstr: 'dimensions mismatch', makePdf: () => renderStructuredAgreementPdf({ ...baseAgr, branding: { ...baseAgr.branding, logoDataUri: alt1x1Png } }) },
    { id: 'd01_identical_dim_pixel_diff', group: 'D-01', desc: 'Different logo with identical 1917x1919 dimensions', expectedCat: 'BRANDING', expectedSubstr: 'RGBA pixel mismatch', makePdf: async () => {
      const { imgId } = findImageAndSmaskObjIds(basePdf);
      const objs = parsePdfObjectsSafe(basePdf);
      const pixels = Buffer.from(inflateSync(objs.get(imgId)!.rawStream!));
      pixels[0] ^= 0xff;
      return replacePdfObjectStream(basePdf, imgId, pixels);
    } },
    { id: 'd01_modified_alpha_smask', group: 'D-01', desc: 'Modified image transparency in SMask', expectedCat: 'BRANDING', expectedSubstr: 'RGBA pixel mismatch', makePdf: async () => {
      const { smaskId } = findImageAndSmaskObjIds(basePdf);
      const objs = parsePdfObjectsSafe(basePdf);
      const alpha = Buffer.from(inflateSync(objs.get(smaskId)!.rawStream!));
      alpha[0] ^= 0xff;
      return replacePdfObjectStream(basePdf, smaskId, alpha);
    } },
    { id: 'd01_unexpected_image_in_nologo', group: 'D-01', desc: 'Unexpected logo in no-logo agreement', expectedCat: 'BRANDING', expectedSubstr: 'Unexpected image XObject', manifest: noLogoManifest, expectedLogo: null, baselinePdf: noLogoPdf, makePdf: () => renderStructuredAgreementPdf({ ...noLogoAgr, branding: baseAgr.branding }) },
    { id: 'd01_logo_not_painted_in_header', group: 'D-01', desc: 'Logo XObject present but moved outside branding header', expectedCat: 'BRANDING', expectedSubstr: 'not painted in the page 1 branding header region', makePdf: async () => {
      const page1Cid = findPageContentObjIds(basePdf)[0];
      const dec = inflateSync(parsePdfObjectsSafe(basePdf).get(page1Cid)!.rawStream!).toString('latin1');
      const moved = dec.replace(/([\d.-]+\s+0\s+0\s+[\d.-]+\s+)36(\s+[\d.-]+\s+cm[\s\r\n]*\/I\d+\s+Do)/, '$1420$2');
      return replacePdfObjectStream(basePdf, page1Cid, Buffer.from(moved, 'latin1'));
    } },

    // D-02 Structural ownership negative cases (6)
    { id: 'd02_menu_moved_identical_sections', group: 'D-02', desc: 'Menu moved between two identically titled sections', expectedCat: 'MENU', expectedSubstr: 'section path mismatch', manifest: dupManifest, expectedLogo: dupAgr.branding.logoDataUri, baselinePdf: dupPdf, makePdf: async () => {
      const alt = structuredClone(dupAgr);
      const dish = alt.presentation.sections[0].entries.pop()!;
      alt.presentation.sections[1].entries.push(dish);
      return renderStructuredAgreementPdf(alt);
    } },
    { id: 'd02_service_moved_identical_sections', group: 'D-02', desc: 'Service moved from unsectioned into named section', expectedCat: 'SCOPE', expectedSubstr: 'section path mismatch', manifest: dupManifest, expectedLogo: dupAgr.branding.logoDataUri, baselinePdf: dupPdf, makePdf: async () => {
      const alt = structuredClone(dupAgr);
      const svc = alt.presentation.unsectionedEntries.pop()!;
      alt.presentation.sections[0].entries.push(svc);
      return renderStructuredAgreementPdf(alt);
    } },
    { id: 'd02_child_wrong_parent', group: 'D-02', desc: 'Child heading moved under different root parent', expectedCat: 'HIERARCHY', expectedSubstr: 'parent=R1', makePdf: async () => {
      const alt = structuredClone(baseAgr);
      const child = alt.presentation.sections[0].children.pop()!;
      alt.presentation.sections[1].children.push(child);
      return renderStructuredAgreementPdf(alt);
    } },
    { id: 'd02_named_moved_to_unsectioned', group: 'D-02', desc: 'Named-section service moved to unsectioned region', expectedCat: 'HIERARCHY', expectedSubstr: 'heading count mismatch', makePdf: async () => {
      const alt = structuredClone(baseAgr);
      const stg = alt.presentation.sections[1].entries.shift()!;
      alt.presentation.unsectionedEntries.push(stg);
      return renderStructuredAgreementPdf(alt);
    } },
    { id: 'd02_incorrect_continuation_owner', group: 'D-02', desc: 'Incorrect service continuation owner on page 2', expectedCat: 'SCOPE', expectedSubstr: 'incorrect continuation owner', makePdf: async () => {
      const p2Cid = findPageContentObjIds(basePdf)[1];
      const dec = inflateSync(parsePdfObjectsSafe(basePdf).get(p2Cid)!.rawStream!).toString('latin1');
      const enc = encodeViaPdfCmap(basePdf, 'Wrong Stage — continued', 'Medium', 1);
      // Replace the third BT...ET block on page 2 (below divider continuation context label)
      let btCount = 0;
      const mutated = dec.replace(/BT[\s\S]*?ET/g, blk => {
        btCount++;
        return btCount === 3 ? `BT\n/${enc.fontKey} 8 Tf\n1 0 0 1 36 804.89 Tm\n[${enc.hex}] TJ\nET` : blk;
      });
      return replacePdfObjectStream(basePdf, p2Cid, Buffer.from(mutated, 'latin1'));
    } },
    { id: 'd02_service_moved_between_identical_sections', group: 'D-02', desc: 'Service moved between two identically titled sections', expectedCat: 'SCOPE', expectedSubstr: 'section path mismatch', manifest: mpManifest, expectedLogo: mpAgr.branding.logoDataUri, baselinePdf: mpPdf, makePdf: async () => {
      const alt = structuredClone(mpAgr);
      const svc = alt.presentation.unsectionedEntries.pop()!;
      alt.presentation.sections[1].entries.push(svc);
      return renderStructuredAgreementPdf(alt);
    } },

    // D-03 Exact description negative cases (5)
    { id: 'd03_section_desc_appended', group: 'D-03', desc: 'Section description with unauthorized appended text', expectedCat: 'HIERARCHY', expectedSubstr: 'description mismatch', makePdf: async () => {
      const alt = structuredClone(baseAgr);
      alt.presentation.sections[0].description = 'Curated reception menu EXTRA UNAUTHORIZED';
      return renderStructuredAgreementPdf(alt);
    } },
    { id: 'd03_service_desc_appended', group: 'D-03', desc: 'Service description with unauthorized appended text', expectedCat: 'SCOPE', expectedSubstr: 'description mismatch', makePdf: async () => {
      const alt = structuredClone(baseAgr);
      (alt.presentation.sections[1].entries[0].serviceDetails as any).description = 'Elegant wedding stage EXTRA UNAUTHORIZED';
      return renderStructuredAgreementPdf(alt);
    } },
    { id: 'd03_unexpected_section_desc', group: 'D-03', desc: 'Unexpected section description where none authorized', expectedCat: 'HIERARCHY', expectedSubstr: 'description mismatch', makePdf: async () => {
      const alt = structuredClone(baseAgr);
      alt.presentation.sections[1].description = 'Unexpected section desc';
      return renderStructuredAgreementPdf(alt);
    } },
    { id: 'd03_unexpected_service_desc', group: 'D-03', desc: 'Unexpected service description where none authorized', expectedCat: 'SCOPE', expectedSubstr: 'description mismatch', makePdf: async () => {
      const alt = structuredClone(baseAgr);
      (alt.presentation.sections[1].entries[0].serviceDetails as any).description = null;
      return renderStructuredAgreementPdf(alt);
    } },
    { id: 'd03_swapped_service_descriptions', group: 'D-03', desc: 'Correct descriptions swapped between two services', expectedCat: 'SCOPE', expectedSubstr: 'description mismatch', makePdf: async () => {
      const alt = structuredClone(baseAgr);
      const dA = alt.presentation.commercialPackages[0].serviceDetails!.description;
      const dB = (alt.presentation.sections[1].entries[0].serviceDetails as any).description;
      alt.presentation.commercialPackages[0].serviceDetails!.description = dB;
      (alt.presentation.sections[1].entries[0].serviceDetails as any).description = dA;
      return renderStructuredAgreementPdf(alt);
    } },

    // D-04 Unexpected substantive content negative cases (9)
    { id: 'd04_unexpected_inclusion_empty_list', group: 'D-04', desc: 'Unexpected inclusion when expected list is empty', expectedCat: 'SCOPE', expectedSubstr: 'inclusions mismatch', manifest: dupManifest, expectedLogo: dupAgr.branding.logoDataUri, baselinePdf: dupPdf, makePdf: async () => {
      const alt = structuredClone(dupAgr);
      (alt.presentation.unsectionedEntries[0].serviceDetails as any).inclusions = ['Extra item'];
      return renderStructuredAgreementPdf(alt);
    } },
    { id: 'd04_unexpected_exclusion_empty_list', group: 'D-04', desc: 'Unexpected exclusion when expected list is empty', expectedCat: 'SCOPE', expectedSubstr: 'exclusions mismatch', manifest: dupManifest, expectedLogo: dupAgr.branding.logoDataUri, baselinePdf: dupPdf, makePdf: async () => {
      const alt = structuredClone(dupAgr);
      (alt.presentation.unsectionedEntries[0].serviceDetails as any).exclusions = ['Extra exclusion'];
      return renderStructuredAgreementPdf(alt);
    } },
    { id: 'd04_unexpected_service_note', group: 'D-04', desc: 'Unexpected service customer note where none authorized', expectedCat: 'SCOPE', expectedSubstr: 'customer note mismatch', manifest: dupManifest, expectedLogo: dupAgr.branding.logoDataUri, baselinePdf: dupPdf, makePdf: async () => {
      const alt = structuredClone(dupAgr);
      (alt.presentation.unsectionedEntries[0].serviceDetails as any).customerNotes = 'Unauthorized service note';
      return renderStructuredAgreementPdf(alt);
    } },
    { id: 'd04_unexpected_general_customer_note', group: 'D-04', desc: 'Unexpected general customer note where none authorized', expectedCat: 'TERMS', expectedSubstr: 'Customer notes mismatch', manifest: dupManifest, expectedLogo: dupAgr.branding.logoDataUri, baselinePdf: dupPdf, makePdf: async () => {
      const alt = structuredClone(dupAgr);
      alt.presentation.terms.notes = 'Unauthorized general note';
      return renderStructuredAgreementPdf(alt);
    } },
    { id: 'd04_duplicate_agreement_total', group: 'D-04', desc: 'Duplicate AGREEMENT TOTAL injected in page stream', expectedCat: 'TOTALS', expectedSubstr: 'Expected exactly 1 AGREEMENT TOTAL row', makePdf: async () => {
      const p2Cid = findPageContentObjIds(basePdf)[1];
      const dec = inflateSync(parsePdfObjectsSafe(basePdf).get(p2Cid)!.rawStream!).toString('latin1');
      const enc = encodeViaPdfCmap(basePdf, 'AGREEMENT TOTAL', 'Bold', 1);
      const btIdx = dec.indexOf('BT');
      const extraBt = `\nBT /${enc.fontKey} 10 Tf 1 0 0 1 310 250 Tm [${enc.hex}] TJ ET\n`;
      return replacePdfObjectStream(basePdf, p2Cid, Buffer.from(dec.slice(0, btIdx) + extraBt + dec.slice(btIdx), 'latin1'));
    } },
    { id: 'd04_unexpected_trailing_text_after_total', group: 'D-04', desc: 'Unexpected text after Agreement Total', expectedCat: 'STRUCTURE', expectedSubstr: 'Unexpected substantive content outside recognized', manifest: dupManifest, expectedLogo: dupAgr.branding.logoDataUri, baselinePdf: dupPdf, makePdf: async () => {
      const p1Cid = findPageContentObjIds(dupPdf)[0];
      const dec = inflateSync(parsePdfObjectsSafe(dupPdf).get(p1Cid)!.rawStream!).toString('latin1');
      const enc = encodeViaPdfCmap(dupPdf, 'Catering', 'Regular', 0);
      const extraBt = `\nBT /${enc.fontKey} 9.5 Tf 1 0 0 1 36 60 Tm [${enc.hex}] TJ ET\n`;
      const lastEt = dec.lastIndexOf('ET');
      return replacePdfObjectStream(dupPdf, p1Cid, Buffer.from(dec.slice(0, lastEt + 2) + extraBt + dec.slice(lastEt + 2), 'latin1'));
    } },
    { id: 'd04_unexpected_footer_text', group: 'D-04', desc: 'Unexpected substantive text in footer band', expectedCat: 'STRUCTURE', expectedSubstr: 'unexpected or mismatched footer text', makePdf: async () => {
      const p1Cid = findPageContentObjIds(basePdf)[0];
      const dec = inflateSync(parsePdfObjectsSafe(basePdf).get(p1Cid)!.rawStream!).toString('latin1');
      const enc = encodeViaPdfCmap(basePdf, 'Thankam', 'Regular', 0);
      const extraBt = `\nBT /${enc.fontKey} 8 Tf 1 0 0 1 200 28 Tm [${enc.hex}] TJ ET\n`;
      const lastEt = dec.lastIndexOf('ET');
      return replacePdfObjectStream(basePdf, p1Cid, Buffer.from(dec.slice(0, lastEt + 2) + extraBt + dec.slice(lastEt + 2), 'latin1'));
    } },
    { id: 'd04_unexpected_continuation_header_text', group: 'D-04', desc: 'Unexpected substantive text in continuation header band', expectedCat: 'STRUCTURE', expectedSubstr: 'unexpected continuation header content', makePdf: async () => {
      const p2Cid = findPageContentObjIds(basePdf)[1];
      const dec = inflateSync(parsePdfObjectsSafe(basePdf).get(p2Cid)!.rawStream!).toString('latin1');
      const enc = encodeViaPdfCmap(basePdf, 'Continued', 'Medium', 1);
      let btCount = 0;
      const mutated = dec.replace(/BT[\s\S]*?ET/g, blk => {
        btCount++;
        return btCount === 3 ? `BT\n/${enc.fontKey} 8 Tf\n1 0 0 1 36 804.89 Tm\n[${enc.hex}] TJ\nET` : blk;
      });
      return replacePdfObjectStream(basePdf, p2Cid, Buffer.from(mutated, 'latin1'));
    } },
    { id: 'd04_extra_package_legend_entry', group: 'D-04', desc: 'Additional Package Reference Guide entry', expectedCat: 'SCOPE', expectedSubstr: 'Package Reference Guide mismatch', manifest: mpManifest, expectedLogo: mpAgr.branding.logoDataUri, baselinePdf: mpPdf, makePdf: async () => {
      const alt = structuredClone(mpAgr);
      alt.presentation.commercialPackages.push({ ...alt.presentation.commercialPackages[0], id: 'p3', displayReference: 'Package C', name: 'Pkg C' });
      return renderStructuredAgreementPdf(alt);
    } },

    // D-05 Physical page-number negative cases (5)
    { id: 'd05_swapped_page_numbers', group: 'D-05', desc: 'Swapped Page 1 of N and Page 2 of N', expectedCat: 'STRUCTURE', expectedSubstr: 'invalid page number', makePdf: async () => {
      const cids = findPageContentObjIds(basePdf);
      const n = cids.length;
      const dec1 = inflateSync(parsePdfObjectsSafe(basePdf).get(cids[0])!.rawStream!).toString('latin1');
      const dec2 = inflateSync(parsePdfObjectsSafe(basePdf).get(cids[1])!.rawStream!).toString('latin1');
      const e1On2 = encodeViaPdfCmap(basePdf, `Page 1 of ${n}`, 'Medium', 1);
      const e2On1 = encodeViaPdfCmap(basePdf, `Page 2 of ${n}`, 'Medium', 0);
      const swapLastBt = (s: string, e: { hex: string; fontKey: string }) => {
        const idx = s.lastIndexOf('BT');
        const end = s.indexOf('ET', idx);
        return s.slice(0, idx) + `BT\n1 0 0 1 517.136 27.448 Tm\n/${e.fontKey} 8 Tf\n[${e.hex}] TJ\nET` + s.slice(end + 2);
      };
      const p1Mut = replacePdfObjectStream(basePdf, cids[0], Buffer.from(swapLastBt(dec1, e2On1), 'latin1'));
      return replacePdfObjectStream(p1Mut, cids[1], Buffer.from(swapLastBt(dec2, e1On2), 'latin1'));
    } },
    { id: 'd05_duplicate_page_number', group: 'D-05', desc: 'Duplicate Page 1 of N label on page 1', expectedCat: 'STRUCTURE', expectedSubstr: 'expected exactly 1 page number label', makePdf: async () => {
      const cids = findPageContentObjIds(basePdf);
      const dec1 = inflateSync(parsePdfObjectsSafe(basePdf).get(cids[0])!.rawStream!).toString('latin1');
      const enc = encodeViaPdfCmap(basePdf, `Page 1 of ${cids.length}`, 'Medium', 0);
      const extraBt = `\nBT /${enc.fontKey} 8 Tf 1 0 0 1 460 28 Tm [${enc.hex}] TJ ET\n`;
      const lastEt = dec1.lastIndexOf('ET');
      return replacePdfObjectStream(basePdf, cids[0], Buffer.from(dec1.slice(0, lastEt + 2) + extraBt + dec1.slice(lastEt + 2), 'latin1'));
    } },
    { id: 'd05_wrong_total_page_count', group: 'D-05', desc: 'Incorrect total page count Page 1 of N-1 on N-page PDF', expectedCat: 'STRUCTURE', expectedSubstr: 'invalid page number', makePdf: async () => {
      const cids = findPageContentObjIds(basePdf);
      const dec1 = inflateSync(parsePdfObjectsSafe(basePdf).get(cids[0])!.rawStream!).toString('latin1');
      const eWrong = encodeViaPdfCmap(basePdf, `Page 1 of ${cids.length - 1}`, 'Medium', 0);
      const idx = dec1.lastIndexOf('BT');
      const end = dec1.indexOf('ET', idx);
      const mutated = dec1.slice(0, idx) + `BT\n1 0 0 1 517.136 27.448 Tm\n/${eWrong.fontKey} 8 Tf\n[${eWrong.hex}] TJ\nET` + dec1.slice(end + 2);
      return replacePdfObjectStream(basePdf, cids[0], Buffer.from(mutated, 'latin1'));
    } },
    { id: 'd05_valid_page_num_wrong_page', group: 'D-05', desc: 'Valid Page 2 of N placed on last page', expectedCat: 'STRUCTURE', expectedSubstr: 'invalid page number', makePdf: async () => {
      const cids = findPageContentObjIds(basePdf);
      const lastIdx = cids.length - 1;
      const decLast = inflateSync(parsePdfObjectsSafe(basePdf).get(cids[lastIdx])!.rawStream!).toString('latin1');
      const e2 = encodeViaPdfCmap(basePdf, `Page 2 of ${cids.length}`, 'Medium', lastIdx);
      const idx = decLast.lastIndexOf('BT');
      const end = decLast.indexOf('ET', idx);
      const mutated = decLast.slice(0, idx) + `BT\n1 0 0 1 517.136 27.448 Tm\n/${e2.fontKey} 8 Tf\n[${e2.hex}] TJ\nET` + decLast.slice(end + 2);
      return replacePdfObjectStream(basePdf, cids[lastIdx], Buffer.from(mutated, 'latin1'));
    } },
    { id: 'd05_header_footer_only_page', group: 'D-05', desc: 'Page 3 reduced to continuation header + footer only', expectedCat: 'STRUCTURE', expectedSubstr: 'Blank or header/footer-only page', makePdf: async () => {
      const cids = findPageContentObjIds(basePdf);
      const dec3 = inflateSync(parsePdfObjectsSafe(basePdf).get(cids[2])!.rawStream!).toString('latin1');
      // Keep only top continuation header (y >= 780 bottom-up) and bottom footer (y <= 50 bottom-up), strip body BT..ET
      const stripped = dec3.replace(/BT[\s\S]*?ET/g, blk => {
        const tmM = /1\s+0\s+0\s+1\s+[\d.-]+\s+([\d.-]+)\s+Tm/.exec(blk);
        const yBottomUp = tmM ? Number(tmM[1]) : 400;
        return yBottomUp <= 50 || yBottomUp >= 790 ? blk : '';
      });
      return replacePdfObjectStream(basePdf, cids[2], Buffer.from(stripped, 'latin1'));
    } },

    // D-06 & D-07 Terms paragraph integrity & unauthorized payment wording (3)
    { id: 'd06_removed_paragraph_boundary', group: 'D-06', desc: 'Paragraph breaks collapsed in terms', expectedCat: 'TERMS', expectedSubstr: 'paragraph count mismatch', manifest: paraManifest, expectedLogo: paraAgr.branding.logoDataUri, baselinePdf: paraPdf, makePdf: async () => {
      const alt = structuredClone(paraAgr);
      (alt.applicableTerms as any).content = 'Para 1: Setup access. Para 2: Venue power. Para 3: Safety rules.';
      return renderStructuredAgreementPdf(alt);
    } },
    { id: 'd06_reordered_paragraphs', group: 'D-06', desc: 'Terms paragraphs reordered', expectedCat: 'TERMS', expectedSubstr: 'terms content mismatch', manifest: paraManifest, expectedLogo: paraAgr.branding.logoDataUri, baselinePdf: paraPdf, makePdf: async () => {
      const alt = structuredClone(paraAgr);
      (alt.applicableTerms as any).content = 'Para 2: Venue power.\n\nPara 1: Setup access.\n\nPara 3: Safety rules.';
      return renderStructuredAgreementPdf(alt);
    } },
    { id: 'd07_unauthorized_payment_in_terms', group: 'D-07', desc: 'Unauthorized 50% ADVANCE added to terms', expectedCat: 'TERMS', expectedSubstr: 'terms content mismatch', manifest: paraManifest, expectedLogo: paraAgr.branding.logoDataUri, baselinePdf: paraPdf, makePdf: async () => {
      const alt = structuredClone(paraAgr);
      (alt.applicableTerms as any).content = `${paraTerms}\n\nPara 4: 50% ADVANCE required.`;
      return renderStructuredAgreementPdf(alt);
    } },
  ];

  const corrResults: any[] = [];
  for (const s of correctiveCases) {
    const tgtManifest = s.manifest ?? baseManifest;
    const tgtLogo = s.expectedLogo !== undefined ? s.expectedLogo : baseAgr.branding.logoDataUri;
    const refPdf = s.baselinePdf ?? basePdf;
    const badPdf = await s.makePdf();
    assert.equal(Buffer.compare(badPdf, refPdf) !== 0, true, `Corrective case "${s.id}" did not alter PDF bytes`);
    const ver = verifyAgreementPdfSemantics(tgtManifest, badPdf, [], tgtLogo);
    assert.equal(ver.status, 'FAILED', `Corrective case "${s.id}" unexpectedly returned ${ver.status}`);
    const match = ver.failures.find(f => f.category === s.expectedCat && f.message.includes(s.expectedSubstr));
    assert.ok(match, `Corrective case "${s.id}" missing (${s.expectedCat}: ${s.expectedSubstr}); got: ${ver.failures.map(f => `${f.category}:${f.message}`).join('; ')}`);
    corrResults.push({
      scenarioId: s.id,
      group: s.group,
      description: s.desc,
      originalPdfSha256: calculatePdfSha256(refPdf),
      modifiedPdfSha256: calculatePdfSha256(badPdf),
      expectedFailureReason: `${s.expectedCat}: ${s.expectedSubstr}`,
      actualFailureReason: `${match.category}: ${match.message}`,
      status: ver.status,
      assertionPassed: true,
    });
  }
  assert.equal(corrResults.length, 34);

  const dir = resolve('../../artifacts/phase-2d5-3d/verification');
  mkdirSync(dir, { recursive: true });
  writeFileSync(
    resolve(dir, 'agreement-pdf-corrective-negative-tests.json'),
    JSON.stringify({ totalCorrectiveNegativeScenarios: corrResults.length, allFailedAsExpected: true, scenarios: corrResults }, null, 2) + '\n',
  );
});
