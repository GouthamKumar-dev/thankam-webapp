import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import {
  projectCustomerQuotation,
  type CustomerPresentationInput,
  type CustomerQuotationPresentationV1,
} from './quotation-customer-presentation';
import {
  assertValidLogoDataUri,
  type DocumentBranding,
  formatDocumentDate,
  formatInrString,
  loadApprovedLogoFromRoot,
  prepareLocalLogoDataUri,
} from './quotation-document-tokens';
import * as path from 'path';
import { renderStructuredQuotationHtml } from './quotation-structured-html-renderer';
import { presentQuotation } from './quotation-presentation';
import { renderCommercialSectionsHtml, renderCommercialTotalsHtml } from './quotation-commercial-renderer';
import { combinedQuotationFixture } from './quotation-renderer.fixture';

const defaultBranding: DocumentBranding = {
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
    for (const key of Object.keys(value as Record<string, unknown>)) {
      deepFreeze((value as Record<string, unknown>)[key]);
    }
  }
  return value;
}

function makeStructuredInput(overrides: Partial<CustomerPresentationInput> = {}): CustomerPresentationInput {
  const line = (
    id: string,
    name: string,
    kind: string,
    group: string | null,
    quantity: number,
    price: number,
    sectionId: string | null,
    sortOrder: number,
    extra: Partial<CustomerPresentationInput['items'][number]> = {},
  ) => ({
    id,
    name,
    pricingKind: kind,
    pricingGroupId: group,
    groupPricingMode: kind === 'GROUP' ? (extra.groupPricingMode ?? 'PER_PERSON') : null,
    quantity,
    unit: kind === 'GROUP' && extra.groupPricingMode !== 'FIXED' ? 'person' : (extra.unit ?? null),
    unitPrice: price,
    amount: quantity * price,
    sectionId,
    sortOrder,
    presentationSortOrder: null,
    ...extra,
  });

  return {
    quotationNumber: 'Q-2030-TEST',
    status: 'DRAFT',
    createdAt: '2026-12-15T10:00:00.000Z',
    eventDate: '2030-01-20T00:00:00.000Z',
    eventType: 'Wedding Reception',
    venue: 'Fictional Convention Centre',
    guestCount: 100,
    presentationSchemaVersion: 1,
    customerName: 'Fictional Customer',
    subTotal: 61000,
    discountAmount: 0,
    extraChargesAmount: 0,
    gstPercent: 0,
    gstAmount: 0,
    grandTotal: 61000,
    notes: 'Please arrive early for setup.',
    terms: '1. Fictional term one.\n2. Fictional term two.',
    sections: [
      { id: 'sec-a', parentId: null, title: 'Catering', description: 'Saved catering scope', sortOrder: 0 },
      { id: 'sec-b', parentId: null, title: 'Catering', description: null, sortOrder: 1 },
      { id: 'sec-c', parentId: 'sec-a', title: 'Live Counter', description: null, sortOrder: 0 },
    ],
    items: [
      line('g1', 'Gold Package', 'GROUP', 'grp-1', 100, 250, 'sec-a', 0),
      line('g2', 'Gold Package', 'GROUP', 'grp-2', 60, 350, 'sec-b', 1),
      line('g3', 'Fixed Snacks Package', 'GROUP', 'grp-3', 1, 8000, null, 2, { groupPricingMode: 'FIXED', unit: 'set' }),
      line('d1', 'Appam', 'GROUP_DISH', 'grp-1', 0, 0, 'sec-c', 3),
      line('d2', 'Appam', 'GROUP_DISH', 'grp-2', 0, 0, 'sec-c', 4),
      line('d3', 'Pazhampori', 'GROUP_DISH', 'grp-3', 0, 0, null, 5),
      line('juice', 'Fresh Juice', 'ITEM', null, 50, 40, 'sec-c', 6, { unit: 'glass' }),
      line('svc', 'Traditional Counter Setup', 'SERVICE', null, 1, 5000, null, 7, { unit: 'service' }),
      line('free', 'Complimentary Mint Water', 'ITEM', null, 1, 0, 'sec-c', 8, { unit: 'unit' }),
    ],
    ...overrides,
  };
}

test('formatInrString enforces 2-decimal precision, Indian grouping, and rejects >2 fractional digits or malformed inputs', () => {
  assert.equal(formatInrString('0'), '₹0.00');
  assert.equal(formatInrString('0.00'), '₹0.00');
  assert.equal(formatInrString('-0.00'), '₹0.00');
  assert.equal(formatInrString('123'), '₹123.00');
  assert.equal(formatInrString('000123.4'), '₹123.40');
  assert.equal(formatInrString('1234.5'), '₹1,234.50');
  assert.equal(formatInrString('1234.50'), '₹1,234.50');
  assert.equal(formatInrString('127500.00'), '₹1,27,500.00');
  assert.equal(formatInrString('58275'), '₹58,275.00');
  assert.equal(formatInrString('56175'), '₹56,175.00');
  assert.equal(formatInrString('244125'), '₹2,44,125.00');
  assert.equal(formatInrString('61000'), '₹61,000.00');
  assert.equal(formatInrString('-5000'), '-₹5,000.00');
  assert.equal(formatInrString('9999999999.99'), '₹9,99,99,99,999.99');
  assert.throws(() => formatInrString('1234.567'), /unsupported monetary precision/);
  assert.throws(() => formatInrString('0.009'), /unsupported monetary precision/);
  assert.throws(() => formatInrString('NaN'), /unsupported monetary precision/);
  assert.throws(() => formatInrString('12.34.56'), /unsupported monetary precision/);
  assert.throws(() => formatInrString('abc'), /unsupported monetary precision/);
});

test('formatDocumentDate validates real calendar dates, leap years, and rejects impossible dates or malformed suffixes', () => {
  assert.equal(formatDocumentDate('2030-01-20'), '20 Jan 2030');
  assert.equal(formatDocumentDate('2030-01-20T00:00:00.000Z'), '20 Jan 2030');
  assert.equal(formatDocumentDate('2030-01-20T23:59:59.000Z'), '20 Jan 2030');
  assert.equal(formatDocumentDate('2030-01-20T00:30:00+05:30'), '20 Jan 2030');
  assert.equal(formatDocumentDate('2028-02-29'), '29 Feb 2028');
  assert.equal(formatDocumentDate('2026-02-29'), null);
  assert.equal(formatDocumentDate('2024-02-30'), null);
  assert.equal(formatDocumentDate('2026-04-31'), null);
  assert.equal(formatDocumentDate('2026-13-01'), null);
  assert.equal(formatDocumentDate('2026-00-10'), null);
  assert.equal(formatDocumentDate('2026-01-15not-a-date'), null);
  assert.equal(formatDocumentDate('2026-01-15T25:00:00Z'), null);
  assert.equal(formatDocumentDate(null), null);
  assert.equal(formatDocumentDate(undefined), null);
  assert.equal(formatDocumentDate(''), null);
});

test('logo asset boundary restricts path traversal, rejects MIME/signature mismatches, truncated payloads, and oversized URIs', () => {
  const logo = prepareLocalLogoDataUri();
  assert.ok(logo && logo.startsWith('data:image/png;base64,'));
  const approvedRoot = path.resolve(process.cwd(), '../web/public/assets/img');
  assert.equal(loadApprovedLogoFromRoot(path.join(approvedRoot, '../favicon.ico'), approvedRoot), null);
  assert.equal(loadApprovedLogoFromRoot(path.join(approvedRoot, 'favicon.png'), approvedRoot), null);
  assert.equal(loadApprovedLogoFromRoot('/etc/passwd', approvedRoot), null);

  const projection = projectCustomerQuotation(makeStructuredInput());
  assert.throws(
    () => renderStructuredQuotationHtml(projection, { ...defaultBranding, logoDataUri: 'https://evil.example/logo.png' }),
    /Unsupported logo asset format/,
  );
  assert.throws(
    () => renderStructuredQuotationHtml(projection, { ...defaultBranding, logoDataUri: 'data:image/svg+xml;base64,PHN2Zz4=' }),
    /Unsupported logo asset format/,
  );
  assert.throws(
    () => renderStructuredQuotationHtml(projection, { ...defaultBranding, logoDataUri: 'data:text/plain;base64,SGVsbG8=' }),
    /Unsupported logo asset format/,
  );
  assert.throws(() => assertValidLogoDataUri('data:image/png;base64,not_valid_base64!'), /Unsupported|Malformed|Invalid/);
  // Text disguised as PNG
  const textB64 = Buffer.from('just plain text').toString('base64');
  assert.throws(() => assertValidLogoDataUri(`data:image/png;base64,${textB64}`), /Invalid or truncated PNG/);
  // Truncated PNG (only signature, missing IHDR/IEND)
  const truncPng = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00]).toString('base64');
  assert.throws(() => assertValidLogoDataUri(`data:image/png;base64,${truncPng}`), /Invalid or truncated PNG/);
  // MIME/signature mismatch: JPEG labeled as PNG
  const minimalJpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0xff, 0xd9]);
  assert.throws(() => assertValidLogoDataUri(`data:image/png;base64,${minimalJpeg.toString('base64')}`), /Invalid or truncated PNG/);
  assert.ok(assertValidLogoDataUri(`data:image/jpeg;base64,${minimalJpeg.toString('base64')}`));
  // Truncated JPEG
  assert.throws(() => assertValidLogoDataUri(`data:image/jpeg;base64,${Buffer.from([0xff, 0xd8, 0xff, 0x00]).toString('base64')}`), /Invalid or truncated JPEG/);
  // Oversized base64 rejected pre-decode
  assert.throws(() => assertValidLogoDataUri(`data:image/png;base64,${'A'.repeat(3_000_000)}`), /oversized/);

  const noLogo = renderStructuredQuotationHtml(projection, { ...defaultBranding, logoDataUri: null });
  assert.equal(noLogo.html.includes('Thankam Events Management'), true);
});

test('validation boundary rejects legacy mode, unsupported versions, and unknown entry kinds', () => {
  const legacyProj = projectCustomerQuotation({ ...makeStructuredInput(), presentationSchemaVersion: null });
  assert.throws(() => renderStructuredQuotationHtml(legacyProj, defaultBranding), /STRUCTURED/);
  const structuredProj = projectCustomerQuotation(makeStructuredInput());
  assert.throws(
    () => renderStructuredQuotationHtml({ ...structuredProj, projectionSchemaVersion: 2 as any }, defaultBranding),
    /Unsupported projection schema version/,
  );
  const badEntryProj: CustomerQuotationPresentationV1 = {
    ...structuredProj,
    unsectionedEntries: [{ id: 'bad', name: 'Bad', kind: 'LEGACY', packageId: null, serviceDetails: null }],
  };
  assert.throws(() => renderStructuredQuotationHtml(badEntryProj, defaultBranding), /Unsupported structured entry kind/);
});

test('Fixture A (₹58,275) remains on legacy compatibility path and is rejected by structured renderer', () => {
  const source = combinedQuotationFixture();
  const legacyInput: CustomerPresentationInput = {
    ...source,
    presentationSchemaVersion: null,
    items: source.items.map((line: any) => ({
      ...line,
      pricingKind: line.pricingKind ?? null,
      pricingGroupId: line.pricingGroupId ?? null,
      groupPricingMode: line.groupPricingMode ?? null,
      unit: line.unit ?? null,
      sectionId: null,
      presentationSortOrder: null,
    })),
  };
  const legacyProjection = projectCustomerQuotation(legacyInput);
  assert.equal(legacyProjection.presentationMode, 'LEGACY');
  assert.equal(legacyProjection.commercialSummary.total, '58275');
  assert.throws(() => renderStructuredQuotationHtml(legacyProjection, defaultBranding), /STRUCTURED/);
  const legacyHtml = renderCommercialSectionsHtml(presentQuotation(source)) + renderCommercialTotalsHtml(presentQuotation(source));
  assert.equal(legacyHtml.includes('58,275.00'), true);
});

test('Fixture B (₹56,175), Fixture C (₹244,125), and Fixture D (₹61,000) render accurate scope, packages and commercial totals', () => {
  // Fixture D: ₹61,000 multiple-package
  const inputD = deepFreeze(makeStructuredInput());
  const projD = projectCustomerQuotation(inputD);
  const { html: htmlD } = renderStructuredQuotationHtml(projD, defaultBranding, { sampleNotice: 'FICTIONAL REVIEW SAMPLE — NOT ISSUED' });
  assert.equal(htmlD.includes('FICTIONAL REVIEW SAMPLE — NOT ISSUED'), true);
  assert.equal(htmlD.includes('₹61,000.00'), true);
  assert.equal(htmlD.includes('[Package A]'), true);
  assert.equal(htmlD.includes('[Package B]'), true);
  assert.equal(htmlD.includes('[Package C]'), true);
  assert.equal(htmlD.includes('Complimentary Mint Water'), true);
  assert.equal(htmlD.includes('₹0.00'), true);

  // Fixture C: ₹244,125 complete event
  const completeInput: CustomerPresentationInput = {
    quotationNumber: 'Q-2030-244125',
    createdAt: '2026-12-15T00:00:00.000Z',
    eventDate: '2030-03-10T00:00:00.000Z',
    eventType: 'Wedding Reception',
    venue: 'Fictional Grand Auditorium',
    guestCount: 150,
    customerName: 'Fictional Complete Event',
    presentationSchemaVersion: 1,
    subTotal: 235500,
    discountAmount: 5000,
    extraChargesAmount: 2000,
    gstPercent: 5,
    gstAmount: 11625,
    grandTotal: 244125,
    sections: [
      { id: 'cat', parentId: null, title: 'Catering', description: null, sortOrder: 0 },
      { id: 'thattu', parentId: 'cat', title: 'Old Kerala Style Thattukada', description: null, sortOrder: 0 },
      { id: 'stage', parentId: null, title: 'Stage & Decoration', description: null, sortOrder: 1 },
    ],
    items: [
      { id: 'c1', name: 'Catering Package', pricingKind: 'GROUP', pricingGroupId: 'food-group', groupPricingMode: 'PER_PERSON', quantity: 150, unit: 'person', unitPrice: 850, amount: 127500, sectionId: 'cat', sortOrder: 0, presentationSortOrder: 0 },
      { id: 'd1', name: 'Fictional snack', pricingKind: 'GROUP_DISH', pricingGroupId: 'food-group', groupPricingMode: null, quantity: 0, unit: null, unitPrice: 0, amount: 0, sectionId: 'thattu', sortOrder: 1, presentationSortOrder: 0 },
      {
        id: 'stg', name: 'Premium Wedding Stage', pricingKind: 'SERVICE', pricingGroupId: null, groupPricingMode: null, quantity: 1, unit: 'service', unitPrice: 45000, amount: 45000, sectionId: 'stage', sortOrder: 2, presentationSortOrder: 0,
        serviceDetails: {
          schemaVersion: 1,
          description: 'Elegant wedding stage\nCustom backdrop',
          specifications: [{ label: 'Dimensions', value: '24 × 12 ft' }, { label: 'Theme', value: 'Ivory & Gold' }],
          components: [{ name: 'Stage platform', quantity: '1', unit: 'Set', description: 'Reinforced', notes: 'Carpeted' }, { name: 'LED uplights', quantity: '8', unit: 'Nos' }],
          inclusions: ['Installation', 'Dismantling'],
          exclusions: ['Venue rental'],
          customerNotes: 'Stage handover 2 hours prior.',
        },
      },
      { id: 'ent', name: 'Entrance Decoration', pricingKind: 'SERVICE', pricingGroupId: null, groupPricingMode: null, quantity: 1, unit: 'service', unitPrice: 15000, amount: 15000, sectionId: 'stage', sortOrder: 3, presentationSortOrder: 1 },
      { id: 'snd', name: 'Sound & Lighting', pricingKind: 'SERVICE', pricingGroupId: null, groupPricingMode: null, quantity: 1, unit: 'service', unitPrice: 25000, amount: 25000, sectionId: 'stage', sortOrder: 4, presentationSortOrder: 2 },
      { id: 'fur', name: 'Furniture', pricingKind: 'SERVICE', pricingGroupId: null, groupPricingMode: null, quantity: 1, unit: 'service', unitPrice: 18000, amount: 18000, sectionId: 'stage', sortOrder: 5, presentationSortOrder: 3 },
      {
        id: 'tht', name: 'Thattukada setup', pricingKind: 'SERVICE', pricingGroupId: null, groupPricingMode: null, quantity: 1, unit: 'service', unitPrice: 5000, amount: 5000, sectionId: 'thattu', sortOrder: 6, presentationSortOrder: 1,
        serviceDetails: {
          schemaVersion: 1,
          description: 'Fictional live counter',
          specifications: [{ label: 'Counter style', value: 'Traditional Kerala' }, { label: 'Operating duration', value: '4 hours' }],
          components: [{ name: 'Traditional counter setup' }, { name: 'Tea preparation equipment' }],
          inclusions: [], exclusions: [], customerNotes: null,
        },
      },
    ],
  };
  const projC = projectCustomerQuotation(completeInput);
  const { html: htmlC } = renderStructuredQuotationHtml(projC, defaultBranding);
  assert.equal(htmlC.includes('₹1,27,500.00'), true);
  assert.equal(htmlC.includes('₹2,35,500.00'), true);
  assert.equal(htmlC.includes('₹2,32,500.00'), true);
  assert.equal(htmlC.includes('₹11,625.00'), true);
  assert.equal(htmlC.includes('₹2,44,125.00'), true);
  assert.equal(htmlC.includes('Stage platform'), true);
  assert.equal(htmlC.includes('Inclusions'), true);
  assert.equal(htmlC.includes('Exclusions'), true);
  assert.equal(htmlC.includes('Stage handover 2 hours prior.'), true);
  // Single package omits repetitive [Package A] tags on dishes
  assert.equal(htmlC.includes('[Package A]'), false);
  // Commercial summary has exactly 6 rows (1 package + 5 services)
  const tbodyMatch = /<table class="commercial-table">[\s\S]*?<tbody>([\s\S]*?)<\/tbody>/.exec(htmlC);
  assert.ok(tbodyMatch);
  assert.equal(tbodyMatch[1].match(/<tr>/g)?.length, 6);

  // Fixture B: ₹56,175 structured quotation
  const inputB: CustomerPresentationInput = {
    quotationNumber: 'Q-2030-56175',
    eventDate: '2030-04-01',
    eventType: 'Engagement',
    venue: 'Fictional Lawn',
    guestCount: 100,
    customerName: 'Fictional Structured',
    presentationSchemaVersion: 1,
    subTotal: 54000,
    discountAmount: 1000,
    extraChargesAmount: 500,
    gstPercent: 5,
    gstAmount: 2675,
    grandTotal: 56175,
    sections: [
      { id: 'cat', parentId: null, title: 'Catering', description: null, sortOrder: 0 },
      { id: 'dec', parentId: null, title: 'Stage & Decoration', description: null, sortOrder: 1 },
    ],
    items: [
      { id: 'g', name: 'Engagement Sadya', pricingKind: 'GROUP', pricingGroupId: 'g1', groupPricingMode: 'PER_PERSON', quantity: 100, unit: 'person', unitPrice: 350, amount: 35000, sectionId: 'cat', sortOrder: 0, presentationSortOrder: 0 },
      { id: 'd', name: 'Ada Pradhaman', pricingKind: 'GROUP_DISH', pricingGroupId: 'g1', groupPricingMode: null, quantity: 0, unit: null, unitPrice: 0, amount: 0, sectionId: 'cat', sortOrder: 1, presentationSortOrder: 1 },
      { id: 'i', name: 'Welcome Juice', pricingKind: 'ITEM', pricingGroupId: null, groupPricingMode: null, quantity: 100, unit: 'glass', unitPrice: 40, amount: 4000, sectionId: 'cat', sortOrder: 2, presentationSortOrder: 2 },
      { id: 's', name: 'Stage Setup', pricingKind: 'SERVICE', pricingGroupId: null, groupPricingMode: null, quantity: 1, unit: 'service', unitPrice: 15000, amount: 15000, sectionId: 'dec', sortOrder: 3, presentationSortOrder: 0 },
    ],
  };
  const { html: htmlB } = renderStructuredQuotationHtml(projectCustomerQuotation(inputB), defaultBranding);
  assert.equal(htmlB.includes('₹56,175.00'), true);
});

test('ordering, repeated dishes, and exactly-once package scope (root, child, unsectioned, and missing-entry fallback)', () => {
  // 1. Package entry in unsectionedEntries must NOT trigger fallback block
  const inputUnsec = makeStructuredInput();
  const pkgScope = {
    schemaVersion: 1,
    description: 'UNIQUE_UNSECTIONED_SCOPE',
    specifications: [],
    components: [],
    inclusions: [],
    exclusions: [],
    customerNotes: null,
  };
  inputUnsec.items = inputUnsec.items.map(i => (i.id === 'g3' ? { ...i, serviceDetails: pkgScope } : i));
  const { html: htmlUnsec } = renderStructuredQuotationHtml(projectCustomerQuotation(inputUnsec), defaultBranding);
  assert.equal(htmlUnsec.split('UNIQUE_UNSECTIONED_SCOPE').length - 1, 1);
  assert.equal(htmlUnsec.includes('Package Scope Details'), false);

  // 2. Package WITHOUT any presentation entry triggers fallback block once
  const projNoEntry = projectCustomerQuotation(makeStructuredInput());
  const projWithFallback: CustomerQuotationPresentationV1 = {
    ...projNoEntry,
    sections: [],
    unsectionedEntries: [],
    commercialPackages: projNoEntry.commercialPackages.map((p, idx) =>
      idx === 0
        ? {
            ...p,
            serviceDetails: {
              schemaVersion: 1,
              description: 'FALLBACK_SCOPE_ONLY',
              specifications: [],
              components: [],
              inclusions: [],
              exclusions: [],
              customerNotes: null,
            },
          }
        : p,
    ),
  };
  const { html: htmlFallback } = renderStructuredQuotationHtml(projWithFallback, defaultBranding);
  assert.equal(htmlFallback.includes('Package Scope Details'), true);
  assert.equal(htmlFallback.split('FALLBACK_SCOPE_ONLY').length - 1, 1);

  // 3. Relative ordering: root before child, repeated dish preserved
  const projOrder = projectCustomerQuotation(makeStructuredInput());
  const { html: htmlOrder } = renderStructuredQuotationHtml(projOrder, defaultBranding);
  assert.ok(htmlOrder.indexOf('Gold Package') < htmlOrder.indexOf('Live Counter'));
  assert.equal(htmlOrder.split('Appam').length - 1, 2);
});

test('security: escapes HTML/XSS payloads across all fields, excludes private markers, and produces deterministic output', () => {
  const xss = '<script>alert("xss")</script><img src=x onerror=alert(1)>';
  const privateMarker = 'PRIVATE_OPERATIONAL_SECRET_MARKER';
  const input = makeStructuredInput({
    customerName: `Customer ${xss}`,
    venue: `Venue ${xss}`,
    notes: `Notes ${xss}`,
    terms: `Terms ${xss}`,
    sections: [
      { id: 's1', parentId: null, title: `Section ${xss}`, description: `Desc ${xss}`, sortOrder: 0 },
    ],
    items: [
      { id: 'g1', name: `Pkg ${xss}`, pricingKind: 'GROUP', pricingGroupId: 'grp1', groupPricingMode: 'PER_PERSON', quantity: 10, unit: 'person', unitPrice: 100, amount: 1000, sectionId: 's1', sortOrder: 0, presentationSortOrder: 0 },
      { id: 'd1', name: `Dish ${xss}`, pricingKind: 'GROUP_DISH', pricingGroupId: 'grp1', groupPricingMode: null, quantity: 0, unit: null, unitPrice: 0, amount: 0, sectionId: 's1', sortOrder: 1, presentationSortOrder: 1 },
    ],
    subTotal: 1000,
    grandTotal: 1000,
  });
  (input as any).privateOperationalNotes = privateMarker;
  const proj = projectCustomerQuotation(input);
  const unsafeBranding: DocumentBranding = {
    ...defaultBranding,
    name: `Brand ${xss}`,
    legalName: `Legal ${xss}`,
    website: `https://example.com/${xss}`,
    contact: `Contact ${xss}`,
  };
  const first = renderStructuredQuotationHtml(proj, unsafeBranding);
  const second = renderStructuredQuotationHtml(proj, unsafeBranding);
  assert.equal(first.html, second.html);
  assert.equal(first.html.includes('<script>'), false);
  assert.equal(first.html.includes('<img src=x'), false);
  assert.equal(first.html.includes('&lt;script&gt;'), true);
  assert.equal(first.html.includes('&lt;img src=x'), true);
  assert.equal(first.html.includes(privateMarker), false);
});

test('large content (100 dishes, 50 specs, 50 components) and missing optional fields render cleanly without truncation', () => {
  const input = makeStructuredInput();
  const longText = 'Long service text '.repeat(250).trim();
  input.items = input.items.map(i =>
    i.id === 'svc'
      ? {
          ...i,
          serviceDetails: {
            schemaVersion: 1,
            description: longText,
            specifications: Array.from({ length: 50 }, (_, idx) => ({ label: `Spec ${idx}`, value: `Val ${idx}` })),
            components: Array.from({ length: 50 }, (_, idx) => ({ name: `Comp ${idx}`, quantity: idx === 0 ? '2.5' : '1', unit: 'set', description: null, notes: null })),
            inclusions: ['Inc A'],
            exclusions: [],
            customerNotes: null,
          },
        }
      : i,
  );
  for (let idx = 0; idx < 100; idx++) {
    input.items.push({
      id: `bulk-${idx}`,
      name: `Bulk Dish ${idx}`,
      pricingKind: 'GROUP_DISH',
      pricingGroupId: 'grp-1',
      groupPricingMode: null,
      quantity: 0,
      unit: null,
      unitPrice: 0,
      amount: 0,
      sectionId: 'sec-c',
      sortOrder: 20 + idx,
      presentationSortOrder: idx,
    });
  }
  const { html } = renderStructuredQuotationHtml(projectCustomerQuotation(input), defaultBranding);
  assert.equal(html.includes('Bulk Dish 0'), true);
  assert.equal(html.includes('Bulk Dish 99'), true);
  assert.equal(html.includes('Spec 49'), true);
  assert.equal(html.includes('Comp 49'), true);
  assert.equal(html.includes(longText), true);
  // Missing optional fields: no null/undefined/NaN/Invalid Date
  const minimal = makeStructuredInput({
    createdAt: undefined,
    venue: '',
    notes: null,
    terms: null,
    guestCount: 0,
    sections: [],
    items: [
      { id: 'i1', name: 'Zero Item', pricingKind: 'ITEM', pricingGroupId: null, groupPricingMode: null, quantity: 1, unit: null, unitPrice: 0, amount: 0, sectionId: null, sortOrder: 0, presentationSortOrder: null },
    ],
    subTotal: 0,
    grandTotal: 0,
  });
  const { html: minHtml } = renderStructuredQuotationHtml(projectCustomerQuotation(minimal), { name: 'Thankam Events', legalName: 'Thankam Events' });
  assert.equal(minHtml.includes('undefined'), false);
  assert.equal(minHtml.includes('Invalid Date'), false);
  assert.equal(minHtml.includes('>Guests</span><span class="meta-value">0</span>'), true);
});
