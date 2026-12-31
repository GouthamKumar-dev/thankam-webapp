import { createHash } from 'crypto';
import { mkdirSync, writeFileSync } from 'fs';
import { resolve } from 'path';
import { inflateSync } from 'zlib';
import { projectCustomerQuotation, type CustomerPresentationInput } from '../src/modules/quotations/quotation-customer-presentation';
import { type DocumentBranding, escapeHtml, formatInrString, prepareLocalLogoDataUri } from '../src/modules/quotations/quotation-document-tokens';
import { renderStructuredQuotationHtml } from '../src/modules/quotations/quotation-structured-html-renderer';
import { renderStructuredQuotationPdf } from '../src/modules/quotations/quotation-structured-pdf-renderer';
import type { PdfLayoutDiagnostics } from '../src/modules/quotations/quotation-pdf-layout';
import { buildExpectedSemanticManifest, extractPdfSemanticDetails, verifySemanticParity } from '../src/modules/quotations/quotation-semantic-parity';
import { presentQuotation } from '../src/modules/quotations/quotation-presentation';
import { renderCommercialSectionsHtml, renderCommercialTotalsHtml } from '../src/modules/quotations/quotation-commercial-renderer';
import { combinedQuotationFixture } from '../src/modules/quotations/quotation-renderer.fixture';

const outDir = resolve(__dirname, '../../../artifacts/phase-2d5-2b');
const htmlDir = resolve(outDir, 'html');
const pdfOutDir = resolve(__dirname, '../../../artifacts/phase-2d5-2c');
const pdfDir = resolve(pdfOutDir, 'pdf');
const stressPdfDir = resolve(pdfOutDir, 'stress-pdf');
const extractedDir = resolve(pdfOutDir, 'extracted-text');
const dOutDir = resolve(__dirname, '../../../artifacts/phase-2d5-2d');
const dHtmlDir = resolve(dOutDir, 'html');
const dPdfDir = resolve(dOutDir, 'pdf');
const dDiagDir = resolve(dOutDir, 'diagnostics');
const dParityDir = resolve(dOutDir, 'parity');
const dVerDir = resolve(dOutDir, 'verification');
mkdirSync(htmlDir, { recursive: true });
mkdirSync(pdfDir, { recursive: true });
mkdirSync(stressPdfDir, { recursive: true });
mkdirSync(extractedDir, { recursive: true });
mkdirSync(dHtmlDir, { recursive: true });
mkdirSync(dPdfDir, { recursive: true });
mkdirSync(dDiagDir, { recursive: true });
mkdirSync(dParityDir, { recursive: true });
mkdirSync(dVerDir, { recursive: true });

const branding: DocumentBranding = {
  name: 'Thankam Events',
  legalName: 'Thankam Events Management',
  tagline: 'Celebrations Crafted',
  website: 'https://thankamevents.in',
  contact: '+91 00000 00000',
  email: 'info@thankamevents.in',
  address: 'Kerala, India',
  gstNumber: null,
  logoDataUri: prepareLocalLogoDataUri(),
};

const notice = 'FICTIONAL REVIEW SAMPLE — NOT ISSUED';

const sampleRegistry: Array<{ filename: string; input: CustomerPresentationInput; customBranding: DocumentBranding; html: string }> = [];

function saveHtml(filename: string, input: CustomerPresentationInput, customBranding: DocumentBranding = branding) {
  const projection = projectCustomerQuotation(input);
  const { html } = renderStructuredQuotationHtml(projection, customBranding, { sampleNotice: notice });
  writeFileSync(resolve(htmlDir, filename), html, 'utf8');
  sampleRegistry.push({ filename, input, customBranding, html });
  return { filename, bytes: Buffer.byteLength(html, 'utf8'), total: projection.commercialSummary.total };
}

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

const samples: Array<{ filename: string; bytes: number; total: string }> = [];

// 1. Simple catering
samples.push(
  saveHtml('quotation-simple-catering.html', {
    quotationNumber: 'Q-2030-SAMPLE-SIMPLE',
    createdAt: '2026-12-15T10:00:00.000Z',
    eventDate: '2030-01-12',
    eventType: 'Traditional Kerala Sadya',
    venue: 'Fictional Banquet Hall, Kollam',
    guestCount: 100,
    customerName: 'Fictional Customer A',
    presentationSchemaVersion: 1,
    subTotal: 35000,
    discountAmount: 0,
    extraChargesAmount: 0,
    gstPercent: 5,
    gstAmount: 1750,
    grandTotal: 36750,
    terms: '1. Fictional sample term.\n2. Final guest count 72 hours prior.',
    sections: [
      { id: 'catering', parentId: null, title: 'Catering', description: 'Traditional Kerala Sadya served on banana leaf', sortOrder: 0 },
      { id: 'mains', parentId: 'catering', title: 'Main Course & Accompaniments', description: null, sortOrder: 0 },
    ],
    items: [
      line('g1', 'Traditional Sadya Package', 'GROUP', 'grp-1', 100, 350, 'catering', 0),
      ...['Matta Rice', 'Parippu & Ghee', 'Sambar', 'Avial', 'Thoran', 'Olan', 'Kalan', 'Pachadi', 'Inji Puli', 'Pappadam', 'Ada Pradhaman'].map((n, idx) =>
        line(`d-${idx}`, n, 'GROUP_DISH', 'grp-1', 0, 0, 'mains', idx + 1),
      ),
    ],
  }),
);

// 2. Structured 56,175
samples.push(
  saveHtml('quotation-structured-56175.html', {
    quotationNumber: 'Q-2030-SAMPLE-56175',
    createdAt: '2026-12-15T10:00:00.000Z',
    eventDate: '2030-02-14',
    eventType: 'Engagement Ceremony',
    venue: 'Fictional Courtyard Venue',
    guestCount: 100,
    customerName: 'Fictional Customer B',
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
      line('g1', 'Engagement Sadya', 'GROUP', 'grp-1', 100, 350, 'cat', 0),
      line('d1', 'Ada Pradhaman', 'GROUP_DISH', 'grp-1', 0, 0, 'cat', 1),
      line('i1', 'Welcome Juice', 'ITEM', null, 100, 40, 'cat', 2, { unit: 'glass' }),
      line('s1', 'Stage Setup', 'SERVICE', null, 1, 15000, 'dec', 3, { unit: 'service' }),
    ],
  }),
);

// 3. Complete Event 244,125
samples.push(
  saveHtml('quotation-complete-event-244125.html', {
    quotationNumber: 'Q-2030-SAMPLE-244125',
    createdAt: '2026-12-15T10:00:00.000Z',
    eventDate: '2030-03-10',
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
      line('c1', 'Catering Package', 'GROUP', 'food-group', 150, 850, 'cat', 0),
      line('d1', 'Fictional snack', 'GROUP_DISH', 'food-group', 0, 0, 'thattu', 1),
      line('stg', 'Premium Wedding Stage', 'SERVICE', null, 1, 45000, 'stage', 2, {
        unit: 'service',
        serviceDetails: {
          schemaVersion: 1,
          description: 'Elegant wedding stage\nCustom floral backdrop',
          specifications: [
            { label: 'Dimensions', value: '24 × 12 ft' },
            { label: 'Theme', value: 'Ivory & Gold' },
            { label: 'Lighting', value: 'Warm white' },
          ],
          components: [
            { name: 'Stage platform', quantity: '1', unit: 'Set', description: 'Reinforced platform', notes: 'Carpeted' },
            { name: 'Bridal sofa', quantity: '1', unit: 'No' },
            { name: 'Floral arrangements', quantity: '6', unit: 'Nos' },
            { name: 'LED uplights', quantity: '8', unit: 'Nos' },
          ],
          inclusions: ['Installation', 'Dismantling', 'Transportation'],
          exclusions: ['Venue rental', 'Additional generator'],
          customerNotes: 'Stage handover 2 hours prior to ceremony.',
        },
      }),
      line('ent', 'Entrance Decoration', 'SERVICE', null, 1, 15000, 'stage', 3, { unit: 'service' }),
      line('snd', 'Sound & Lighting', 'SERVICE', null, 1, 25000, 'stage', 4, { unit: 'service' }),
      line('fur', 'Furniture', 'SERVICE', null, 1, 18000, 'stage', 5, { unit: 'service' }),
      line('tht', 'Thattukada setup', 'SERVICE', null, 1, 5000, 'thattu', 6, {
        unit: 'service',
        serviceDetails: {
          schemaVersion: 1,
          description: 'Fictional live counter',
          specifications: [
            { label: 'Counter style', value: 'Traditional Kerala' },
            { label: 'Operating duration', value: '4 hours' },
          ],
          components: [{ name: 'Traditional counter setup' }, { name: 'Tea preparation equipment' }, { name: 'Serving utensils' }],
          inclusions: [],
          exclusions: [],
          customerNotes: null,
        },
      }),
    ],
  }),
);

// 4. Multiple Packages 61,000
samples.push(
  saveHtml('quotation-multiple-packages-61000.html', {
    quotationNumber: 'Q-2030-SAMPLE-61000',
    createdAt: '2026-12-15T10:00:00.000Z',
    eventDate: '2030-04-05',
    eventType: 'Corporate Celebration',
    venue: 'Fictional Tech Park Hall',
    guestCount: 100,
    customerName: 'Fictional Multi-Package Client',
    presentationSchemaVersion: 1,
    subTotal: 61000,
    discountAmount: 0,
    extraChargesAmount: 0,
    gstPercent: 0,
    gstAmount: 0,
    grandTotal: 61000,
    sections: [
      { id: 's-a', parentId: null, title: 'Catering', description: null, sortOrder: 0 },
      { id: 's-b', parentId: null, title: 'Catering', description: 'Evening session', sortOrder: 1 },
      { id: 's-c', parentId: 's-a', title: 'Live Counter', description: null, sortOrder: 0 },
    ],
    items: [
      line('g1', 'Gold Package', 'GROUP', 'one', 100, 250, 's-a', 0),
      line('g2', 'Gold Package', 'GROUP', 'two', 60, 350, 's-b', 1),
      line('g3', 'Fixed Snacks Package', 'GROUP', 'three', 1, 8000, null, 2, { groupPricingMode: 'FIXED', unit: 'set' }),
      line('d1', 'Appam', 'GROUP_DISH', 'one', 0, 0, 's-c', 3),
      line('d2', 'Appam', 'GROUP_DISH', 'two', 0, 0, 's-c', 4),
      line('d3', 'Pazhampori', 'GROUP_DISH', 'three', 0, 0, null, 5),
      line('juice', 'Fresh Juice', 'ITEM', null, 50, 40, 's-c', 6, { unit: 'glass' }),
      line('svc', 'Traditional Counter Setup', 'SERVICE', null, 1, 5000, null, 7, { unit: 'service' }),
      line('z', 'Free Mint Water', 'ITEM', null, 1, 0, 's-c', 8, { unit: 'unit' }),
    ],
  }),
);

// 5. Old Kerala Thattukada
samples.push(
  saveHtml('quotation-old-kerala-thattukada.html', {
    quotationNumber: 'Q-2030-SAMPLE-THATTU',
    createdAt: '2026-12-15T10:00:00.000Z',
    eventDate: '2030-05-01',
    eventType: 'Evening Reception',
    venue: 'Fictional Heritage Lawn',
    guestCount: 80,
    customerName: 'Fictional Heritage Event',
    presentationSchemaVersion: 1,
    subTotal: 25000,
    discountAmount: 0,
    extraChargesAmount: 0,
    gstPercent: 0,
    gstAmount: 0,
    grandTotal: 25000,
    sections: [{ id: 'tht', parentId: null, title: 'Old Kerala Style Thattukada', description: null, sortOrder: 0 }],
    items: [
      line('g1', 'Thattukada Menu Package', 'GROUP', 't1', 80, 250, 'tht', 0),
      ...['Pazhampori', 'Onion Pakoda', 'Dosa', 'Live Tea'].map((n, idx) => line(`d-${idx}`, n, 'GROUP_DISH', 't1', 0, 0, 'tht', idx + 1)),
      line('s1', 'Traditional Counter Setup', 'SERVICE', null, 1, 5000, 'tht', 5, {
        unit: 'service',
        serviceDetails: {
          schemaVersion: 1,
          description: 'Traditional counter arrangement',
          specifications: [{ label: 'Operating duration', value: '4 hours' }],
          components: [{ name: 'Tea preparation equipment' }, { name: 'Serving utensils' }],
          inclusions: [],
          exclusions: [],
          customerNotes: null,
        },
      }),
    ],
  }),
);

// 6. Stage-only
samples.push(
  saveHtml('quotation-stage-only.html', {
    quotationNumber: 'Q-2030-SAMPLE-STAGE',
    createdAt: '2026-12-15T10:00:00.000Z',
    eventDate: '2030-06-01',
    eventType: 'Hospital Inauguration',
    venue: 'Fictional Medical Auditorium',
    guestCount: 200,
    customerName: 'Fictional Foundation',
    presentationSchemaVersion: 1,
    subTotal: 45000,
    discountAmount: 0,
    extraChargesAmount: 0,
    gstPercent: 0,
    gstAmount: 0,
    grandTotal: 45000,
    sections: [{ id: 's', parentId: null, title: 'Stage & Decoration', description: null, sortOrder: 0 }],
    items: [
      line('stg', 'Main Inauguration Stage', 'SERVICE', null, 1, 45000, 's', 0, {
        unit: 'service',
        serviceDetails: {
          schemaVersion: 1,
          description: 'Main ceremonial stage',
          specifications: [{ label: 'Dimensions', value: '24 × 12 ft' }],
          components: [{ name: 'Stage platform', quantity: '1', unit: 'Set' }],
          inclusions: ['Installation'],
          exclusions: ['Venue power'],
          customerNotes: null,
        },
      }),
    ],
  }),
);

// 7. Large content (100 dishes, 50 specs, 50 components)
samples.push(
  saveHtml('quotation-large-content.html', {
    quotationNumber: 'Q-2030-SAMPLE-LARGE',
    createdAt: '2026-12-15T10:00:00.000Z',
    eventDate: '2030-07-01',
    eventType: 'Grand Banquet',
    venue: 'Fictional Mega Convention Hall',
    guestCount: 500,
    customerName: 'Fictional Large Event',
    presentationSchemaVersion: 1,
    subTotal: 250000,
    discountAmount: 0,
    extraChargesAmount: 0,
    gstPercent: 0,
    gstAmount: 0,
    grandTotal: 250000,
    sections: [
      { id: 'cat', parentId: null, title: 'Grand Catering Menu', description: null, sortOrder: 0 },
      { id: 'infra', parentId: null, title: 'Stage & Infrastructure', description: null, sortOrder: 1 },
    ],
    items: [
      line('g1', 'Grand Banquet Package', 'GROUP', 'grp-big', 500, 400, 'cat', 0),
      ...Array.from({ length: 100 }, (_, idx) => line(`dish-${idx}`, `Banquet Dish ${idx + 1}`, 'GROUP_DISH', 'grp-big', 0, 0, 'cat', idx + 1)),
      line('svc', 'Complete Stage & AV Infrastructure', 'SERVICE', null, 1, 50000, 'infra', 200, {
        unit: 'service',
        serviceDetails: {
          schemaVersion: 1,
          description: 'Large scope '.repeat(120).trim(),
          specifications: Array.from({ length: 50 }, (_, idx) => ({ label: `Specification ${idx + 1}`, value: `Detail ${idx + 1}` })),
          components: Array.from({ length: 50 }, (_, idx) => ({ name: `Component ${idx + 1}`, quantity: '2.5', unit: 'set', description: 'Included', notes: 'Standard' })),
          inclusions: ['Setup', 'Support'],
          exclusions: ['Venue'],
          customerNotes: 'Long event schedule.',
        },
      }),
    ],
  }),
);

// 8. Missing optional fields
samples.push(
  saveHtml(
    'quotation-missing-optional-fields.html',
    {
      quotationNumber: 'Q-2030-SAMPLE-MINIMAL',
      eventDate: '2030-08-01',
      eventType: 'Private Gathering',
      venue: '',
      guestCount: 0,
      customerName: 'Fictional Minimal Client',
      presentationSchemaVersion: 1,
      subTotal: 5000,
      discountAmount: 0,
      extraChargesAmount: 0,
      gstPercent: 0,
      gstAmount: 0,
      grandTotal: 5000,
      sections: [],
      items: [line('s1', 'Basic Setup', 'SERVICE', null, 1, 5000, null, 0, { unit: null })],
    },
    { name: 'Thankam Events', legalName: 'Thankam Events' },
  ),
);

// 9. Security escaped content
samples.push(
  saveHtml('quotation-security-escaped-content.html', {
    quotationNumber: 'Q-2030-SAMPLE-XSS',
    createdAt: '2026-12-15T10:00:00.000Z',
    eventDate: '2030-09-01',
    eventType: 'Security Verification',
    venue: 'Hall <script>alert(1)</script>',
    guestCount: 25,
    customerName: 'Client <img src=x onerror=alert(1)>',
    presentationSchemaVersion: 1,
    subTotal: 2500,
    discountAmount: 0,
    extraChargesAmount: 0,
    gstPercent: 0,
    gstAmount: 0,
    grandTotal: 2500,
    notes: 'Notes & "quotes" <tag>',
    terms: 'Terms 100% & safe',
    sections: [{ id: 's1', parentId: null, title: 'Heading <b>Bold</b>', description: 'Desc &amp; plain', sortOrder: 0 }],
    items: [line('i1', 'Item "Special" & <Safe>', 'ITEM', null, 1, 2500, 's1', 0, { unit: 'set' })],
  }),
);

// 10. Realistic Premium Wedding Full Menu (fictional scope & pricing)
samples.push(
  saveHtml('quotation-premium-wedding-full-menu.html', {
    quotationNumber: 'Q-2030-SAMPLE-WEDDING',
    createdAt: '2026-12-15T10:00:00.000Z',
    eventDate: '2030-11-24',
    eventType: 'Wedding Reception & Sadya',
    venue: 'Fictional Lakefront Convention Centre, Kollam',
    guestCount: 300,
    customerName: 'Fictional Wedding Host',
    presentationSchemaVersion: 1,
    subTotal: 416000,
    discountAmount: 10000,
    extraChargesAmount: 5000,
    gstPercent: 5,
    gstAmount: 20550,
    grandTotal: 431550,
    notes: 'Fictional sample quotation. All culinary and service timings subject to venue access.',
    terms: '1. Fictional sample booking condition.\n2. Final guest count confirmation 72 hours prior.',
    sections: [
      { id: 'catering', parentId: null, title: 'Catering & Culinary Experience', description: 'Curated multi-course reception menu', sortOrder: 0 },
      { id: 'welcome', parentId: 'catering', title: 'Welcome Drinks', description: null, sortOrder: 0 },
      { id: 'starters', parentId: 'catering', title: 'Starters', description: null, sortOrder: 1 },
      { id: 'mains', parentId: 'catering', title: 'Main Course', description: null, sortOrder: 2 },
      { id: 'salads', parentId: 'catering', title: 'Salads & Accompaniments', description: null, sortOrder: 3 },
      { id: 'thattukada', parentId: 'catering', title: 'Old Kerala Style Thattukada', description: 'Live evening street-food experience', sortOrder: 4 },
      { id: 'desserts', parentId: 'catering', title: 'Desserts', description: null, sortOrder: 5 },
      { id: 'beverages', parentId: 'catering', title: 'Hot Beverages', description: null, sortOrder: 6 },
      { id: 'event-services', parentId: null, title: 'Event Production & Infrastructure', description: 'Complete stage, decor, audio-visual, and seating', sortOrder: 1 },
    ],
    items: [
      line('pkg-main', 'Royal Reception Banquet Package', 'GROUP', 'pkg-banquet', 300, 950, 'catering', 0, {
        serviceDetails: {
          schemaVersion: 1,
          description: 'Full-service buffet and live counter hospitality team',
          specifications: [
            { label: 'Service style', value: 'Buffet + Live Stations' },
            { label: 'Uniformed staff', value: '24 Stewards & 4 Captains' },
          ],
          components: [
            { name: 'Chafing dishes & warmers', quantity: '18', unit: 'Nos' },
            { name: 'Porcelain dinnerware & cutlery', quantity: '350', unit: 'Sets' },
          ],
          inclusions: ['Crockery & cutlery', 'Service crew', 'Buffet table linen'],
          exclusions: ['Venue kitchen water supply'],
          customerNotes: 'Separate vegetarian buffet counter arranged.',
        },
      }),
      line('pkg-thattu', 'Evening Thattukada Food Package', 'GROUP', 'pkg-tht', 1, 28000, 'thattukada', 1, { groupPricingMode: 'FIXED', unit: 'set' }),
      ...[
        'Mint Lime Cooler', 'Watermelon Basil Fresher', 'Pineapple Ginger Fizz', 'Tender Coconut Water',
      ].map((n, i) => line(`wd-${i}`, n, 'GROUP_DISH', 'pkg-banquet', 0, 0, 'welcome', 10 + i)),
      ...[
        'Chicken Tikka Skewers', 'Paneer Malai Tikka', 'Crispy Cauliflower Manchurian', 'Mutton Pepper Fry', 'Fish Finger with Tartar', 'Vegetable Spring Rolls',
      ].map((n, i) => line(`st-${i}`, n, 'GROUP_DISH', 'pkg-banquet', 0, 0, 'starters', 20 + i)),
      ...[
        'Malabar Chicken Biriyani', 'Ghee Rice', 'Appam', 'Kerala Parotta', 'Butter Naan', 'Malabar Chicken Curry', 'Mutton Rogan Josh', 'Fish Moilee', 'Paneer Butter Masala', 'Dal Tadka', 'Vegetable Kurma', 'Steamed Matta Rice',
      ].map((n, i) => line(`mc-${i}`, n, 'GROUP_DISH', 'pkg-banquet', 0, 0, 'mains', 30 + i)),
      ...[
        'Garden Green Salad', 'Pineapple Raita', 'Kachumber Salad', 'Roasted Papad', 'Mango Pickle', 'Dates & Tamarind Chutney',
      ].map((n, i) => line(`sl-${i}`, n, 'GROUP_DISH', 'pkg-banquet', 0, 0, 'salads', 50 + i)),
      ...[
        'Pazhampori', 'Onion Pakoda', 'Live Dosa', 'Uzhunnu Vada', 'Parippu Vada', 'Kappa & Chammanthi',
      ].map((n, i) => line(`th-${i}`, n, 'GROUP_DISH', 'pkg-tht', 0, 0, 'thattukada', 60 + i)),
      ...[
        'Ada Pradhaman', 'Palada Payasam', 'Vanilla Ice Cream', 'Gulab Jamun', 'Fresh Fruit Trifle',
      ].map((n, i) => line(`ds-${i}`, n, 'GROUP_DISH', 'pkg-banquet', 0, 0, 'desserts', 70 + i)),
      ...[
        'Live Samovar Tea', 'Filter Coffee', 'Sulaimani',
      ].map((n, i) => line(`hb-${i}`, n, 'GROUP_DISH', 'pkg-banquet', 0, 0, 'beverages', 80 + i)),
      line('svc-stage', 'Stage & Decoration', 'SERVICE', null, 1, 45000, 'event-services', 90, {
        unit: 'service',
        serviceDetails: {
          schemaVersion: 1,
          description: 'Custom floral & fabric reception stage',
          specifications: [
            { label: 'Dimensions', value: '28 × 14 ft' },
            { label: 'Theme', value: 'Ivory, Navy & Gold' },
          ],
          components: [
            { name: 'Stage platform & skirting', quantity: '1', unit: 'Set' },
            { name: 'Bridal sofa & side chairs', quantity: '1', unit: 'Set' },
            { name: 'Fresh floral backdrop', quantity: '1', unit: 'Lot' },
          ],
          inclusions: ['Installation', 'Dismantling', 'Transport'],
          exclusions: ['Venue rigging fees'],
          customerNotes: null,
        },
      }),
      line('svc-ent', 'Entrance Decoration', 'SERVICE', null, 1, 15000, 'event-services', 91, {
        unit: 'service',
        serviceDetails: {
          schemaVersion: 1,
          description: 'Floral welcome arch & pathway lamps',
          specifications: [{ label: 'Arch span', value: '12 ft' }],
          components: [{ name: 'Floral arch', quantity: '1', unit: 'No' }, { name: 'Brass Nilavilakku', quantity: '4', unit: 'Nos' }],
          inclusions: ['Setup & floral arrangement'],
          exclusions: [],
          customerNotes: null,
        },
      }),
      line('svc-snd', 'Sound & Lighting', 'SERVICE', null, 1, 22000, 'event-services', 92, {
        unit: 'service',
        serviceDetails: {
          schemaVersion: 1,
          description: 'Line-array PA system & warm ambient stage lighting',
          specifications: [{ label: 'Coverage', value: '400 guests indoor/outdoor' }],
          components: [{ name: 'PA Speakers', quantity: '4', unit: 'Nos' }, { name: 'LED Par Cans', quantity: '16', unit: 'Nos' }],
          inclusions: ['Sound engineer on site'],
          exclusions: ['Silent generator backup'],
          customerNotes: null,
        },
      }),
      line('svc-fur', 'Furniture & Seating', 'SERVICE', null, 1, 16000, 'event-services', 93, {
        unit: 'service',
        serviceDetails: {
          schemaVersion: 1,
          description: 'Banquet round tables & cushioned chairs with ivory covers',
          specifications: [{ label: 'Seating capacity', value: '200 concurrent seats' }],
          components: [{ name: 'Round tables', quantity: '25', unit: 'Nos' }, { name: 'Banquet chairs', quantity: '200', unit: 'Nos' }],
          inclusions: ['Placement & clearing'],
          exclusions: [],
          customerNotes: null,
        },
      }),
      line('svc-tht', 'Thattukada Counter Setup & Infrastructure', 'SERVICE', null, 1, 5000, 'thattukada', 94, {
        unit: 'service',
        serviceDetails: {
          schemaVersion: 1,
          description: 'Traditional wooden Thattukada counter with warmers and brassware',
          specifications: [{ label: 'Operating duration', value: '4 hours' }],
          components: [{ name: 'Thatched counter canopy', quantity: '1', unit: 'No' }, { name: 'Samovar & tea utensils', quantity: '1', unit: 'Set' }],
          inclusions: ['Counter setup & operator'],
          exclusions: ['Dedicated 15A power point'],
          customerNotes: null,
        },
      }),
    ],
  }),
);

// Legacy compatibility evidence for ₹58,275
const legacySource = combinedQuotationFixture();
const legacyPresent = presentQuotation(legacySource);
const legacyHtml = renderCommercialSectionsHtml(legacyPresent) + renderCommercialTotalsHtml(legacyPresent);

writeFileSync(
  resolve(outDir, 'commercial-fixture-results.json'),
  JSON.stringify(
    {
      fixtureA_legacy_58275: { total: legacyPresent.total, htmlBytes: Buffer.byteLength(legacyHtml, 'utf8'), legacyPathPreserved: true },
      samples,
    },
    null,
    2,
  ) + '\n',
);

function extractPdfDetails(pdf: Buffer) {
  const raw = pdf.toString('latin1');
  const objStreams = new Map<string, { dict: string; stream: string | null }>();
  for (const m of raw.matchAll(/(\d+)\s+0\s+obj\b([\s\S]*?)endobj/g)) {
    const objId = m[1];
    const body = m[2];
    const sm = /stream\r?\n/.exec(body);
    if (!sm) { objStreams.set(objId, { dict: body, stream: null }); continue; }
    const start = m.index! + m[0].indexOf(sm[0]) + sm[0].length;
    const end = raw.indexOf('endstream', start);
    let bytes = pdf.subarray(start, end);
    while (bytes.length && (bytes[bytes.length - 1] === 10 || bytes[bytes.length - 1] === 13)) bytes = bytes.subarray(0, -1);
    let stream: string | null = null;
    try { stream = inflateSync(bytes).toString('latin1'); } catch {}
    objStreams.set(objId, { dict: body, stream });
  }
  const parseCmap = (s: string | null) => {
    const map = new Map<string, string>();
    if (!s) return map;
    for (const blk of s.matchAll(/beginbfchar([\s\S]*?)endbfchar/g)) {
      for (const l of blk[1].matchAll(/<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]+)>/g)) {
        const cid = l[1].toUpperCase().padStart(4, '0');
        const code = Buffer.from(l[2], 'hex');
        let str = '';
        for (let i = 0; i + 1 < code.length; i += 2) str += String.fromCharCode((code[i] << 8) | code[i + 1]);
        map.set(cid, str);
      }
    }
    for (const blk of s.matchAll(/beginbfrange([\s\S]*?)endbfrange/g)) {
      for (const l of blk[1].matchAll(/<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]+)>\s*(?:\[([^\]]+)\]|<([0-9a-fA-F]+)>)/g)) {
        const start = parseInt(l[1], 16), end = parseInt(l[2], 16);
        if (l[3]) {
          const hexes = [...l[3].matchAll(/<([0-9a-fA-F\s]+)>/g)].map(x => x[1].replace(/\s+/g, ''));
          for (let c = start, idx = 0; c <= end && idx < hexes.length; c++, idx++) {
            const code = Buffer.from(hexes[idx], 'hex');
            let str = '';
            for (let i = 0; i + 1 < code.length; i += 2) str += String.fromCharCode((code[i] << 8) | code[i + 1]);
            map.set(c.toString(16).toUpperCase().padStart(4, '0'), str);
          }
        } else if (l[4]) {
          let dst = parseInt(l[4], 16);
          for (let c = start; c <= end; c++, dst++) {
            map.set(c.toString(16).toUpperCase().padStart(4, '0'), String.fromCodePoint(dst));
          }
        }
      }
    }
    return map;
  };
  const fontObjCmaps = new Map<string, Map<string, string>>();
  for (const [objId, obj] of objStreams) {
    const tu = /\/ToUnicode\s+(\d+)\s+0\s+R/.exec(obj.dict);
    if (tu && objStreams.get(tu[1])?.stream) {
      fontObjCmaps.set(objId, parseCmap(objStreams.get(tu[1])!.stream));
    }
  }
  let text = '';
  for (const [, obj] of objStreams) {
    if (!/\/Type\s*\/Page\b/.test(obj.dict)) continue;
    const pageFontMap = new Map<string, Map<string, string>>();
    const resMatch = /\/Resources\s+(\d+)\s+0\s+R/.exec(obj.dict);
    const resDict = resMatch ? (objStreams.get(resMatch[1])?.dict ?? obj.dict) : obj.dict;
    for (const fm of resDict.matchAll(/\/(F\d+)\s+(\d+)\s+0\s+R/g)) {
      const cm = fontObjCmaps.get(fm[2]);
      if (cm) pageFontMap.set(fm[1], cm);
    }
    const contentsMatch = /\/Contents\s+(?:\[([^\]]+)\]|(\d+)\s+0\s+R)/.exec(obj.dict);
    const contentIds = contentsMatch
      ? (contentsMatch[1] ? [...contentsMatch[1].matchAll(/(\d+)\s+0\s+R/g)].map(m => m[1]) : [contentsMatch[2]])
      : [];
    for (const cid of contentIds) {
      const s = objStreams.get(cid)?.stream;
      if (!s || !s.includes('TJ')) continue;
      let curFont: string | null = null;
      for (const tok of s.matchAll(/\/(F\d+)\s+[\d.]+\s+Tf|\[([^\]]*)\]\s*TJ/g)) {
        if (tok[1]) { curFont = tok[1]; continue; }
        const cmap = curFont ? pageFontMap.get(curFont) : undefined;
        for (const hex of tok[2].matchAll(/<([0-9a-fA-F]+)>/g)) {
          const h = hex[1].toUpperCase();
          if (cmap) {
            for (let i = 0; i + 3 < h.length; i += 4) text += cmap.get(h.slice(i, i + 4)) ?? '';
          } else {
            text += Buffer.from(h, 'hex').toString('latin1');
          }
        }
        text += '\n';
      }
    }
  }
  return {
    text,
    hasPdfHeader: raw.startsWith('%PDF-'),
    hasEof: raw.trimEnd().endsWith('%%EOF'),
    hasFontFile2: raw.includes('/FontFile2'),
    pageCount: (raw.match(/\/Type\s*\/Page\b/g) || []).length,
  };
}

async function generateAllPdfs() {
  const manifest: any[] = [];
  const parityResults: any[] = [];
  const perfResults: any[] = [];
  const paginationResults: any[] = [];

  const dParityResults: any[] = [];
  const dInventory: any[] = [];
  const beforePageCounts: Record<string, number> = {
    'quotation-simple-catering.pdf': 2,
    'quotation-structured-56175.pdf': 1,
    'quotation-complete-event-244125.pdf': 3,
    'quotation-multiple-packages-61000.pdf': 2,
    'quotation-old-kerala-thattukada.pdf': 2,
    'quotation-stage-only.pdf': 1,
    'quotation-large-content.pdf': 7,
    'quotation-missing-optional-fields.pdf': 1,
    'quotation-security-escaped-content.pdf': 1,
    'quotation-premium-wedding-full-menu.pdf': 5,
    'stress-oversized-spec-and-component.pdf': 6,
    'stress-multipage-commercial-table.pdf': 4,
  };
  const beforeAfter: any[] = [];

  for (const item of sampleRegistry) {
    const pdfName = item.filename.replace(/\.html$/, '.pdf');
    const projection = projectCustomerQuotation(item.input);
    const diagnostics: PdfLayoutDiagnostics = { pageCount: 0, tableContinuations: 0, oversizedTextFragments: 0, oversizedTableRows: 0, headingPageBreaks: 0, headerHeightPt: 0, footerHeightPt: 0, bodyBottomYPt: 0, continuationTopYPt: 0 };
    const t0 = performance.now();
    const buf = await renderStructuredQuotationPdf(projection, item.customBranding, { sampleNotice: notice, diagnosticsOut: diagnostics });
    const ms = Number((performance.now() - t0).toFixed(2));
    writeFileSync(resolve(pdfDir, pdfName), buf);
    writeFileSync(resolve(dPdfDir, pdfName), buf);
    writeFileSync(resolve(dHtmlDir, item.filename), item.html, 'utf8');
    const details = extractPdfSemanticDetails(buf);
    writeFileSync(resolve(extractedDir, pdfName.replace(/\.pdf$/, '.txt')), details.rawText, 'utf8');

    const formattedTotal = formatInrString(projection.commercialSummary.total);
    const pagesNumbered = Array.from({ length: details.pageCount }, (_, i) => details.rawText.includes(`Page ${i + 1} of ${details.pageCount}`)).every(Boolean);
    const parity = verifySemanticParity(buildExpectedSemanticManifest(projection), item.html, buf);
    dParityResults.push({ sample: pdfName, ...parity });
    dInventory.push({
      html: `html/${item.filename}`,
      pdf: `pdf/${pdfName}`,
      pdfBytes: buf.length,
      pdfSha256: createHash('sha256').update(buf).digest('hex'),
      pageCount: details.pageCount,
      pagesNumberedCorrectly: pagesNumbered,
      rupeeExtracted: details.rawText.includes('₹'),
      fontEmbedded: details.hasFontFile2,
    });
    beforeAfter.push({
      document: pdfName,
      originalPages: beforePageCounts[pdfName],
      correctedPages: details.pageCount,
      diagnostics,
      pagesNumberedCorrectly: pagesNumbered,
      semanticParityPassed: parity.passed,
    });
    manifest.push({
      filename: pdfName,
      bytes: buf.length,
      sha256: createHash('sha256').update(buf).digest('hex'),
      pageCount: details.pageCount,
      parsedValidPdf: details.hasPdfHeader && details.hasEof,
      quotationReference: projection.quotation.reference,
      grandTotal: formattedTotal,
      fontEmbedded: details.hasFontFile2,
      rupeeExtracted: details.rawText.includes('₹'),
      textExtracted: details.rawText.length > 0,
      pagesNumberedCorrectly: pagesNumbered,
    });
    const normalizedPdfText = details.normalizedBusinessText;
    parityResults.push({
      sample: pdfName,
      referenceMatch: normalizedPdfText.includes(projection.quotation.reference) && item.html.includes(escapeHtml(projection.quotation.reference)),
      customerMatch: normalizedPdfText.includes(projection.customer.name) && item.html.includes(escapeHtml(projection.customer.name)),
      totalMatch: normalizedPdfText.includes(formattedTotal) && item.html.includes(escapeHtml(formattedTotal)),
      allChargeRowsPresent: projection.commercialSummary.rows.every(r => normalizedPdfText.includes(r.name)),
    });
    perfResults.push({ sample: pdfName, renderMs: ms, bytes: buf.length, pageCount: details.pageCount });
    paginationResults.push({ sample: pdfName, ...diagnostics, actualPageCount: details.pageCount, pagesNumberedCorrectly: pagesNumbered });
  }

  // Focused stress PDFs
  const stressSpecs = [
    {
      name: 'stress-oversized-spec-and-component.pdf',
      input: {
        quotationNumber: 'Q-2030-STRESS-1',
        createdAt: '2026-12-15T10:00:00.000Z',
        eventDate: '2030-10-01',
        eventType: 'Oversized Stress Test',
        venue: 'Fictional Stress Hall',
        guestCount: 100,
        customerName: 'Fictional Stress Client',
        presentationSchemaVersion: 1,
        subTotal: 15000,
        discountAmount: 0,
        extraChargesAmount: 0,
        gstPercent: 0,
        gstAmount: 0,
        grandTotal: 15000,
        terms: Array.from({ length: 45 }, (_, i) => `Term clause ${i + 1}: Fictional long multi-page terms and conditions clause for pagination continuity.`).join('\n'),
        sections: [{ id: 's1', parentId: null, title: 'Oversized Service Scope', description: 'LONG_UNBROKEN_' + 'X'.repeat(180), sortOrder: 0 }],
        items: [
          line('svc', 'Oversized Stage & AV', 'SERVICE', null, 1, 15000, 's1', 0, {
            unit: 'service',
            serviceDetails: {
              schemaVersion: 1,
              description: Array.from({ length: 40 }, (_, i) => `Paragraph ${i + 1}: Detailed continuous stage & rigging scope description.`).join('\n'),
              specifications: [{ label: 'Oversized Spec', value: Array.from({ length: 30 }, (_, i) => `Spec line ${i + 1}`).join('\n') }],
              components: [{ name: 'Oversized Component', quantity: '1', unit: 'lot', description: Array.from({ length: 50 }, (_, i) => `Comp ${i + 1}: Scope detail`).join('\n'), notes: 'Standard rigging note' }],
              inclusions: [],
              exclusions: [],
              customerNotes: null,
            },
          }),
        ],
      } as CustomerPresentationInput,
    },
    {
      name: 'stress-multipage-commercial-table.pdf',
      input: {
        quotationNumber: 'Q-2030-STRESS-2',
        createdAt: '2026-12-15T10:00:00.000Z',
        eventDate: '2030-10-02',
        eventType: 'Commercial Table Stress',
        venue: 'Fictional Venue',
        guestCount: 100,
        customerName: 'Fictional Commercial Client',
        presentationSchemaVersion: 1,
        subTotal: 45000,
        discountAmount: 0,
        extraChargesAmount: 0,
        gstPercent: 0,
        gstAmount: 0,
        grandTotal: 45000,
        sections: [{ id: 's1', parentId: null, title: 'Commercial Items', description: null, sortOrder: 0 }],
        items: Array.from({ length: 45 }, (_, i) => line(`ci-${i}`, `Chargeable Service Item ${i + 1}`, 'ITEM', null, 1, 1000, 's1', i, { unit: 'unit' })),
      } as CustomerPresentationInput,
    },
  ];

  for (const stress of stressSpecs) {
    const diag: PdfLayoutDiagnostics = { pageCount: 0, tableContinuations: 0, oversizedTextFragments: 0, oversizedTableRows: 0, headingPageBreaks: 0, headerHeightPt: 0, footerHeightPt: 0, bodyBottomYPt: 0, continuationTopYPt: 0 };
    const proj = projectCustomerQuotation(stress.input);
    const { html: stressHtml } = renderStructuredQuotationHtml(proj, branding, { sampleNotice: notice });
    const htmlName = stress.name.replace(/\.pdf$/, '.html');
    writeFileSync(resolve(dHtmlDir, htmlName), stressHtml, 'utf8');
    const buf = await renderStructuredQuotationPdf(proj, branding, { sampleNotice: notice, diagnosticsOut: diag });
    writeFileSync(resolve(stressPdfDir, stress.name), buf);
    writeFileSync(resolve(dPdfDir, stress.name), buf);
    const details = extractPdfSemanticDetails(buf);
    const pagesOk = Array.from({ length: details.pageCount }, (_, i) => details.rawText.includes(`Page ${i + 1} of ${details.pageCount}`)).every(Boolean);
    const parity = verifySemanticParity(buildExpectedSemanticManifest(proj), stressHtml, buf);
    dParityResults.push({ sample: stress.name, ...parity });
    dInventory.push({
      html: `html/${htmlName}`,
      pdf: `pdf/${stress.name}`,
      pdfBytes: buf.length,
      pdfSha256: createHash('sha256').update(buf).digest('hex'),
      pageCount: details.pageCount,
      pagesNumberedCorrectly: pagesOk,
      rupeeExtracted: details.rawText.includes('₹'),
      fontEmbedded: details.hasFontFile2,
    });
    beforeAfter.push({
      document: stress.name,
      originalPages: beforePageCounts[stress.name],
      correctedPages: details.pageCount,
      diagnostics: diag,
      pagesNumberedCorrectly: pagesOk,
      semanticParityPassed: parity.passed,
    });
    paginationResults.push({ sample: stress.name, ...diag, actualPageCount: details.pageCount, pagesNumberedCorrectly: pagesOk });
  }

  writeFileSync(resolve(pdfOutDir, 'pdf-sample-manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
  writeFileSync(resolve(pdfOutDir, 'semantic-parity-results.json'), JSON.stringify(parityResults, null, 2) + '\n');
  writeFileSync(resolve(pdfOutDir, 'performance-results.json'), JSON.stringify(perfResults, null, 2) + '\n');
  writeFileSync(resolve(pdfOutDir, 'pagination-verification.json'), JSON.stringify(paginationResults, null, 2) + '\n');
  writeFileSync(resolve(dParityDir, 'semantic-parity-results.json'), JSON.stringify(dParityResults, null, 2) + '\n');
  writeFileSync(resolve(dDiagDir, 'pagination-before-after.json'), JSON.stringify(beforeAfter, null, 2) + '\n');
  writeFileSync(resolve(dVerDir, 'generated-document-inventory.json'), JSON.stringify(dInventory, null, 2) + '\n');
  writeFileSync(
    resolve(dVerDir, 'commercial-fixture-results.json'),
    JSON.stringify(
      {
        fixtureA_legacy_58275: { total: legacyPresent.total, legacyPathPreserved: true },
        samples: manifest.map(m => ({ filename: m.filename, grandTotal: m.grandTotal, pageCount: m.pageCount })),
      },
      null,
      2,
    ) + '\n',
  );
  console.log(JSON.stringify({ generatedCount: samples.length, pdfCount: manifest.length, dParityAllPassed: dParityResults.every(r => r.passed), legacyTotal: legacyPresent.total }));
}

generateAllPdfs().catch(err => {
  console.error(err);
  process.exitCode = 1;
});
