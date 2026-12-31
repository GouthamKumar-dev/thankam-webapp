import 'reflect-metadata';
import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { createHash } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { PrismaClient, Role } from '@prisma/client';
import { config } from 'dotenv';
import { makeAgreementSnapshot } from './agreement-snapshot';
import {
  AgreementIntegrityError,
  CANONICAL_JSON_V1,
  calculateHtmlSha256,
  calculatePdfSha256,
  canonicalSerialize,
  sha256Utf8,
  verifyHtmlArtifactIntegrity,
  verifyPdfArtifactIntegrity,
} from './agreement-snapshot-integrity';
import {
  createAgreementSnapshotV2,
  projectAgreementPresentation,
  verifyAgreementSnapshotV2,
} from './agreement-snapshot-v2';
import { readAgreementSnapshot } from './agreement-snapshot-reader';
import { projectCustomerQuotation, type CustomerPresentationInput, type CustomerPresentationInputLine } from './quotation-customer-presentation';
import { prepareLocalLogoDataUri, type DocumentBranding } from './quotation-document-tokens';
import { combinedQuotationFixture, sampleCompany } from './quotation-renderer.fixture';

config({ path: '.env', quiet: true });

const branding: DocumentBranding = {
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

function makeEvidenceDir() {
  const dir = resolve('../../artifacts/phase-2d5-3b');
  for (const sub of ['contracts', 'fixtures', 'integrity', 'compatibility', 'tests', 'verification']) {
    mkdirSync(resolve(dir, sub), { recursive: true });
  }
  return dir;
}

function resignEnvelope(env: any) {
  const canon = canonicalSerialize(env.payload);
  return {
    schemaVersion: 2 as const,
    payload: env.payload,
    integrity: {
      algorithm: 'SHA-256' as const,
      canonicalization: CANONICAL_JSON_V1,
      payloadSha256: sha256Utf8(canon),
    },
  };
}

/** Original established ₹56,175 structured fixture (quotation-sections.test.ts). */
function fixtureBInput(): CustomerPresentationInput {
  const names = ['welcome', 'starters', 'main', 'thattukada', 'desserts'];
  return {
    quotationNumber: 'Q-2030-B-56175',
    status: 'FINALIZED',
    createdAt: '2026-12-15T10:00:00.000Z',
    eventDate: '2030-02-10',
    eventType: 'Wedding',
    venue: 'Fictional Venue B',
    guestCount: 100,
    customerName: 'Fictional Client B',
    commercialVersion: 1,
    reviewVersion: 1,
    presentationSchemaVersion: 1,
    subTotal: 54000,
    discountAmount: 1000,
    extraChargesAmount: 500,
    gstPercent: 5,
    gstAmount: 2675,
    grandTotal: 56175,
    terms: '1. Fictional term B.',
    sections: [
      { id: 'catering', parentId: null, title: 'Catering', description: null, sortOrder: 0 },
      ...names.map((name, i) => ({ id: name, parentId: 'catering', title: name, description: null, sortOrder: i })),
      { id: 'stage', parentId: null, title: 'Stage', description: null, sortOrder: 1 },
      { id: 'sound', parentId: null, title: 'Sound', description: null, sortOrder: 2 },
    ],
    items: [
      { id: 'catering-charge', name: 'Catering', pricingKind: 'GROUP', pricingGroupId: 'catering-group', groupPricingMode: 'PER_PERSON', quantity: 100, unit: 'person', unitPrice: 300, amount: 30000, sectionId: 'catering', sortOrder: 0, presentationSortOrder: 0 },
      ...names.map((name, index) => ({ id: `dish-${index}`, name: `Dish ${index}`, pricingKind: 'GROUP_DISH', pricingGroupId: 'catering-group', groupPricingMode: null, quantity: 0, unit: null, unitPrice: 0, amount: 0, sectionId: name, sortOrder: 1 + index, presentationSortOrder: index })),
      { id: 'food', name: 'Food item', pricingKind: 'ITEM', pricingGroupId: null, groupPricingMode: null, quantity: 50, unit: 'plate', unitPrice: 40, amount: 2000, sectionId: 'starters', sortOrder: 6, presentationSortOrder: 1 },
      { id: 'stage-charge', name: 'Stage', pricingKind: 'GROUP', pricingGroupId: 'stage-group', groupPricingMode: 'FIXED', quantity: 1, unit: 'set', unitPrice: 15000, amount: 15000, sectionId: 'stage', sortOrder: 7, presentationSortOrder: 0 },
      { id: 'stage-child', name: 'Stage component', pricingKind: 'GROUP_DISH', pricingGroupId: 'stage-group', groupPricingMode: null, quantity: 0, unit: null, unitPrice: 0, amount: 0, sectionId: 'stage', sortOrder: 8, presentationSortOrder: 1 },
      { id: 'sound-line', name: 'Sound', pricingKind: 'SERVICE', pricingGroupId: null, groupPricingMode: null, quantity: 2, unit: 'service', unitPrice: 2500, amount: 5000, sectionId: 'sound', sortOrder: 9, presentationSortOrder: 0 },
      { id: 'counter', name: 'Counter setup', pricingKind: 'SERVICE', pricingGroupId: null, groupPricingMode: null, quantity: 1, unit: 'service', unitPrice: 2000, amount: 2000, sectionId: 'thattukada', sortOrder: 10, presentationSortOrder: 1 },
    ],
  };
}

function fixtureBAlternativeInput(): CustomerPresentationInput {
  return {
    quotationNumber: 'Q-2030-B-ALT-56175',
    status: 'FINALIZED',
    createdAt: '2026-12-15T10:00:00.000Z',
    eventDate: '2030-02-10',
    eventType: 'Wedding',
    venue: 'Fictional Venue B',
    guestCount: 100,
    customerName: 'Fictional Client B Alt',
    commercialVersion: 1,
    reviewVersion: 1,
    presentationSchemaVersion: 1,
    subTotal: 53500,
    discountAmount: 0,
    extraChargesAmount: 0,
    gstPercent: 5,
    gstAmount: 2675,
    grandTotal: 56175,
    terms: '1. Fictional term B.',
    sections: [
      { id: 'cat', parentId: null, title: 'Catering', description: null, sortOrder: 0 },
      { id: 'thattu', parentId: 'cat', title: 'Old Kerala Style Thattukada', description: null, sortOrder: 0 },
    ],
    items: [
      { id: 'g1', name: 'Sadya Package', pricingKind: 'GROUP', pricingGroupId: 'fg', groupPricingMode: 'PER_PERSON', quantity: 100, unit: 'person', unitPrice: 400, amount: 40000, sectionId: 'cat', sortOrder: 0, presentationSortOrder: 0 },
      { id: 'd1', name: 'Matta Rice', pricingKind: 'GROUP_DISH', pricingGroupId: 'fg', groupPricingMode: null, quantity: 0, unit: null, unitPrice: 0, amount: 0, sectionId: 'cat', sortOrder: 1, presentationSortOrder: 1 },
      { id: 'f1', name: 'Thattukada Fixed', pricingKind: 'GROUP', pricingGroupId: 'tg', groupPricingMode: 'FIXED', quantity: 1, unit: 'set', unitPrice: 10000, amount: 10000, sectionId: 'thattu', sortOrder: 2, presentationSortOrder: 0 },
      { id: 'd2', name: 'Pazhampori', pricingKind: 'GROUP_DISH', pricingGroupId: 'tg', groupPricingMode: null, quantity: 0, unit: null, unitPrice: 0, amount: 0, sectionId: 'thattu', sortOrder: 3, presentationSortOrder: 1 },
      { id: 'i1', name: 'Welcome Drink', pricingKind: 'ITEM', pricingGroupId: null, groupPricingMode: null, quantity: 100, unit: 'glass', unitPrice: 20, amount: 2000, sectionId: 'cat', sortOrder: 4, presentationSortOrder: 2 },
      { id: 's1', name: 'Service Crew', pricingKind: 'SERVICE', pricingGroupId: null, groupPricingMode: null, quantity: 1, unit: 'service', unitPrice: 1500, amount: 1500, sectionId: null, sortOrder: 5, presentationSortOrder: 0 },
    ],
  };
}

function fixtureCInput(): CustomerPresentationInput {
  return {
    quotationNumber: 'Q-2030-C-244125',
    status: 'FINALIZED',
    createdAt: '2026-12-15T10:00:00.000Z',
    eventDate: '2030-03-10',
    eventType: 'Wedding Reception',
    venue: 'Fictional Grand Auditorium',
    guestCount: 150,
    customerName: 'Fictional Client C',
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
      { id: 'cat', parentId: null, title: 'Catering', description: 'Curated menu', sortOrder: 0 },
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
          specifications: [{ label: 'Dimensions', value: '24 × 12 ft' }, { label: 'Theme', value: 'Ivory & Gold' }, { label: 'Materials', value: 'Fresh floral' }, { label: 'Lighting', value: 'Warm white' }],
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

function fixtureDInput(): CustomerPresentationInput {
  return {
    quotationNumber: 'Q-2030-D-61000',
    status: 'FINALIZED',
    createdAt: '2026-12-15T10:00:00.000Z',
    eventDate: '2030-05-01',
    eventType: 'Corporate',
    venue: 'Hall D',
    guestCount: 100,
    customerName: 'Fictional Multi',
    commercialVersion: 1,
    reviewVersion: 1,
    presentationSchemaVersion: 1,
    subTotal: 61000,
    discountAmount: 0,
    extraChargesAmount: 0,
    gstPercent: 0,
    gstAmount: 0,
    grandTotal: 61000,
    sections: [
      { id: 'a', parentId: null, title: 'Catering', description: null, sortOrder: 0 },
      { id: 'b', parentId: null, title: 'Catering', description: null, sortOrder: 1 },
    ],
    items: [
      { id: 'g1', name: 'Gold Package', pricingKind: 'GROUP', pricingGroupId: 'p1', groupPricingMode: 'PER_PERSON', quantity: 100, unit: 'person', unitPrice: 250, amount: 25000, sectionId: 'a', sortOrder: 0, presentationSortOrder: 0, serviceDetails: { schemaVersion: 1, description: 'Gold A Scope', specifications: [], components: [], inclusions: [], exclusions: [], customerNotes: null } },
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

/** Exact Phase 2D.5.2 accepted Premium Wedding Full Menu fixture (42 dishes, 9 sections, 2 packages, 5 services, ₹4,31,550). */
function fixtureEOriginalWeddingInput(): CustomerPresentationInput {
  const ln = (
    id: string,
    name: string,
    pricingKind: string,
    pricingGroupId: string | null,
    quantity: number,
    unitPrice: number,
    sectionId: string | null,
    order: number,
    extra: Partial<CustomerPresentationInputLine> = {},
  ): CustomerPresentationInputLine => ({
    id,
    name,
    pricingKind,
    pricingGroupId,
    groupPricingMode: pricingKind === 'GROUP' ? (extra.groupPricingMode ?? 'PER_PERSON') : null,
    quantity,
    unit: extra.unit ?? (pricingKind === 'GROUP' ? 'person' : pricingKind === 'GROUP_DISH' ? null : 'unit'),
    unitPrice,
    amount: pricingKind === 'GROUP_DISH' ? 0 : quantity * unitPrice,
    sectionId,
    sortOrder: order,
    presentationSortOrder: order,
    ...extra,
  });

  return {
    quotationNumber: 'Q-2030-SAMPLE-WEDDING',
    status: 'FINALIZED',
    createdAt: '2026-12-15T10:00:00.000Z',
    eventDate: '2030-11-24',
    eventType: 'Wedding Reception & Sadya',
    venue: 'Fictional Lakefront Convention Centre, Kollam',
    guestCount: 300,
    customerName: 'Fictional Wedding Host',
    commercialVersion: 1,
    reviewVersion: 1,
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
      ln('pkg-main', 'Royal Reception Banquet Package', 'GROUP', 'pkg-banquet', 300, 950, 'catering', 0, {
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
      ln('pkg-thattu', 'Evening Thattukada Food Package', 'GROUP', 'pkg-tht', 1, 28000, 'thattukada', 1, { groupPricingMode: 'FIXED', unit: 'set' }),
      ...['Mint Lime Cooler', 'Watermelon Basil Fresher', 'Pineapple Ginger Fizz', 'Tender Coconut Water'].map((n, i) => ln(`wd-${i}`, n, 'GROUP_DISH', 'pkg-banquet', 0, 0, 'welcome', 10 + i)),
      ...['Chicken Tikka Skewers', 'Paneer Malai Tikka', 'Crispy Cauliflower Manchurian', 'Mutton Pepper Fry', 'Fish Finger with Tartar', 'Vegetable Spring Rolls'].map((n, i) => ln(`st-${i}`, n, 'GROUP_DISH', 'pkg-banquet', 0, 0, 'starters', 20 + i)),
      ...['Malabar Chicken Biriyani', 'Ghee Rice', 'Appam', 'Kerala Parotta', 'Butter Naan', 'Malabar Chicken Curry', 'Mutton Rogan Josh', 'Fish Moilee', 'Paneer Butter Masala', 'Dal Tadka', 'Vegetable Kurma', 'Steamed Matta Rice'].map((n, i) => ln(`mc-${i}`, n, 'GROUP_DISH', 'pkg-banquet', 0, 0, 'mains', 30 + i)),
      ...['Garden Green Salad', 'Pineapple Raita', 'Kachumber Salad', 'Roasted Papad', 'Mango Pickle', 'Dates & Tamarind Chutney'].map((n, i) => ln(`sl-${i}`, n, 'GROUP_DISH', 'pkg-banquet', 0, 0, 'salads', 50 + i)),
      ...['Pazhampori', 'Onion Pakoda', 'Live Dosa', 'Uzhunnu Vada', 'Parippu Vada', 'Kappa & Chammanthi'].map((n, i) => ln(`th-${i}`, n, 'GROUP_DISH', 'pkg-tht', 0, 0, 'thattukada', 60 + i)),
      ...['Ada Pradhaman', 'Palada Payasam', 'Vanilla Ice Cream', 'Gulab Jamun', 'Fresh Fruit Trifle'].map((n, i) => ln(`ds-${i}`, n, 'GROUP_DISH', 'pkg-banquet', 0, 0, 'desserts', 70 + i)),
      ...['Live Samovar Tea', 'Filter Coffee', 'Sulaimani'].map((n, i) => ln(`hb-${i}`, n, 'GROUP_DISH', 'pkg-banquet', 0, 0, 'beverages', 80 + i)),
      ln('svc-stage', 'Stage & Decoration', 'SERVICE', null, 1, 45000, 'event-services', 90, {
        unit: 'service',
        serviceDetails: {
          schemaVersion: 1,
          description: 'Custom floral & fabric reception stage',
          specifications: [{ label: 'Dimensions', value: '28 × 14 ft' }, { label: 'Theme', value: 'Ivory, Navy & Gold' }],
          components: [{ name: 'Stage platform & skirting', quantity: '1', unit: 'Set' }, { name: 'Bridal sofa & side chairs', quantity: '1', unit: 'Set' }, { name: 'Fresh floral backdrop', quantity: '1', unit: 'Lot' }],
          inclusions: ['Installation', 'Dismantling', 'Transport'],
          exclusions: ['Venue rigging fees'],
          customerNotes: null,
        },
      }),
      ln('svc-ent', 'Entrance Decoration', 'SERVICE', null, 1, 15000, 'event-services', 91, {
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
      ln('svc-snd', 'Sound & Lighting', 'SERVICE', null, 1, 22000, 'event-services', 92, {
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
      ln('svc-fur', 'Furniture & Seating', 'SERVICE', null, 1, 16000, 'event-services', 93, {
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
      ln('svc-tht', 'Thattukada Counter Setup & Infrastructure', 'SERVICE', null, 1, 5000, 'thattukada', 94, {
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
  };
}

test('B-06 & B-05: preserves exact commercial projections for Fixtures A-E and exports complete verifiable envelopes', () => {
  const dir = makeEvidenceDir();
  const v1Quote = combinedQuotationFixture();
  const v1Snap = makeAgreementSnapshot(v1Quote, sampleCompany, 'legacy-agr-1', new Date('2030-01-01T00:00:00.000Z'));
  const v1Read = readAgreementSnapshot(v1Snap, { agreementId: 'legacy-agr-1', issuedAt: '2030-01-01T00:00:00.000Z' });
  assert.equal(v1Read.schemaVersion, 1);
  assert.equal(v1Read.snapshot.presentation.total, '58275');

  const cases = [
    { name: 'structured-v2-fixture', input: fixtureBInput(), expectedTotal: '56175', agreementId: '11111111-1111-4111-8111-111111111111', quotationId: 'q-b' },
    { name: 'complete-event-v2-fixture', input: fixtureCInput(), expectedTotal: '244125', agreementId: '22222222-2222-4222-8222-222222222222', quotationId: 'q-c' },
    { name: 'multiple-package-v2-fixture', input: fixtureDInput(), expectedTotal: '61000', agreementId: '33333333-3333-4333-8333-333333333333', quotationId: 'q-d' },
    { name: 'premium-wedding-v2-fixture', input: fixtureEOriginalWeddingInput(), expectedTotal: '431550', agreementId: '44444444-4444-4444-8444-444444444444', quotationId: 'q-e' },
  ];

  const comparisonSummary: any[] = [];
  for (const c of cases) {
    const proj = projectCustomerQuotation(c.input);
    const termsObj = proj.terms.terms
      ? ({ schemaVersion: 1, source: 'SAVED_QUOTATION_TERMS', content: proj.terms.terms } as const)
      : ({ schemaVersion: 1, source: 'EXPLICIT_NONE', content: '' } as const);
    const env = createAgreementSnapshotV2({
      identity: {
        agreementId: c.agreementId,
        quotationId: c.quotationId,
        quotationReference: proj.quotation.reference,
        commercialVersion: proj.review.commercialVersion ?? 1,
        issuedAt: '2026-12-17T10:00:00.000Z',
      },
      presentation: proj,
      branding,
      applicableTerms: termsObj,
    });
    const verified = verifyAgreementSnapshotV2(env, {
      agreementId: c.agreementId,
      quotationId: c.quotationId,
      commercialVersion: proj.review.commercialVersion ?? 1,
      issuedAt: '2026-12-17T10:00:00.000Z',
    });
    const adapted = projectAgreementPresentation(verified);
    assert.deepEqual(adapted.presentation, proj);
    assert.equal(adapted.presentation.commercialSummary.total, c.expectedTotal);

    const canonicalPayload = canonicalSerialize(env.payload);
    assert.equal(sha256Utf8(canonicalPayload), env.integrity.payloadSha256);

    comparisonSummary.push({
      fixture: c.name,
      exactProjectionMatch: true,
      total: adapted.presentation.commercialSummary.total,
      sectionsCount: proj.sections.length,
      commercialRowsCount: proj.commercialSummary.rows.length,
      payloadSha256: env.integrity.payloadSha256,
    });

    // Export complete verifiable V2 envelope, canonical payload, and AgreementPresentationV1
    writeFileSync(resolve(dir, `fixtures/${c.name}-envelope.json`), JSON.stringify(env, null, 2) + '\n');
    writeFileSync(resolve(dir, `fixtures/${c.name}-canonical.json`), canonicalPayload, 'utf8');
    writeFileSync(resolve(dir, `fixtures/${c.name}-presentation.json`), JSON.stringify(adapted, null, 2) + '\n');
  }
  writeFileSync(resolve(dir, 'fixtures/original-fixture-comparison.json'), JSON.stringify({ legacyV1Total: v1Read.snapshot.presentation.total, structuredFixtures: comparisonSummary }, null, 2) + '\n');
});

test('B-01: revision-context verification status distinguishes NOT_CHECKED, PARTIALLY_VERIFIED, VERIFIED, and UNAVAILABLE_HISTORICAL', () => {
  const proj = projectCustomerQuotation(fixtureCInput());
  const ctx = { agreementId: '22222222-2222-4222-8222-222222222222', quotationId: 'q-c', commercialVersion: 2, issuedAt: '2026-12-17T10:00:00.000Z' };
  const env = createAgreementSnapshotV2({
    identity: { ...ctx, quotationReference: proj.quotation.reference },
    presentation: proj,
    branding,
    applicableTerms: { schemaVersion: 1, source: 'SAVED_QUOTATION_TERMS', content: proj.terms.terms! },
  });

  const noCtx = verifyAgreementSnapshotV2(env);
  assert.equal(noCtx.contextVerification.status, 'NOT_CHECKED');
  assert.equal(noCtx.contextVerified, false);

  const emptyCtx = verifyAgreementSnapshotV2(env, {});
  assert.equal(emptyCtx.contextVerification.status, 'NOT_CHECKED');
  assert.equal(emptyCtx.contextVerified, false);

  const agrOnly = verifyAgreementSnapshotV2(env, { agreementId: ctx.agreementId });
  assert.equal(agrOnly.contextVerification.status, 'PARTIALLY_VERIFIED');
  assert.equal(agrOnly.contextVerified, false);
  assert.equal(agrOnly.contextVerification.fields.agreementId, 'MATCHED');
  assert.equal(agrOnly.contextVerification.fields.quotationId, 'NOT_SUPPLIED');

  const partial = verifyAgreementSnapshotV2(env, { agreementId: ctx.agreementId, quotationId: ctx.quotationId });
  assert.equal(partial.contextVerification.status, 'PARTIALLY_VERIFIED');
  assert.equal(partial.contextVerified, false);

  const full = verifyAgreementSnapshotV2(env, ctx);
  assert.equal(full.contextVerification.status, 'VERIFIED');
  assert.equal(full.contextVerified, true);

  assert.throws(() => verifyAgreementSnapshotV2(env, { ...ctx, agreementId: 'wrong' }), (e: any) => e.code === 'AGREEMENT_IDENTITY_MISMATCH');
  assert.throws(() => verifyAgreementSnapshotV2(env, { ...ctx, quotationId: 'wrong' }), (e: any) => e.code === 'QUOTATION_IDENTITY_MISMATCH');
  assert.throws(() => verifyAgreementSnapshotV2(env, { ...ctx, commercialVersion: 99 }), (e: any) => e.code === 'COMMERCIAL_VERSION_MISMATCH');
  assert.throws(() => verifyAgreementSnapshotV2(env, { ...ctx, issuedAt: '2026-12-18T10:00:00.000Z' }), (e: any) => e.code === 'ISSUED_AT_MISMATCH');

  // Historical V1 unavailable fields & invalid timestamp
  const v1Snap = makeAgreementSnapshot(combinedQuotationFixture(), sampleCompany, 'v1-hist', new Date('2030-01-01T00:00:00.000Z'));
  delete (v1Snap.quotation as any).id;
  delete (v1Snap.quotation as any).commercialVersion;
  const v1Res = readAgreementSnapshot(v1Snap, { agreementId: 'v1-hist', quotationId: 'q-1', commercialVersion: 1, issuedAt: '2030-01-01T00:00:00.000Z' });
  assert.equal(v1Res.schemaVersion, 1);
  assert.equal(v1Res.contextVerification.status, 'PARTIALLY_VERIFIED');
  assert.equal(v1Res.contextVerified, false);
  assert.equal(v1Res.contextVerification.fields.quotationId, 'UNAVAILABLE_HISTORICAL');
  assert.equal(v1Res.contextVerification.fields.commercialVersion, 'UNAVAILABLE_HISTORICAL');
  assert.throws(() => readAgreementSnapshot({ ...v1Snap, issuedAt: 'not-a-date' }), (e: any) => e.code === 'INVALID_SNAPSHOT_STRUCTURE');

  const dir = makeEvidenceDir();
  writeFileSync(resolve(dir, 'integrity/revision-context-results.json'), JSON.stringify({
    noCtx: noCtx.contextVerification,
    emptyCtx: emptyCtx.contextVerification,
    agrOnly: agrOnly.contextVerification,
    full: full.contextVerification,
    v1Unavailable: v1Res.contextVerification,
  }, null, 2) + '\n');
});

test('B-02 & B-03: semantic negative tests with recalculated valid SHA-256 and applicable terms consistency', () => {
  const proj = projectCustomerQuotation(fixtureCInput());
  const baseEnv = createAgreementSnapshotV2({
    identity: { agreementId: '22222222-2222-4222-8222-222222222222', quotationId: 'q-c', quotationReference: proj.quotation.reference, commercialVersion: 2, issuedAt: '2026-12-17T10:00:00.000Z' },
    presentation: proj,
    branding,
    applicableTerms: { schemaVersion: 1, source: 'SAVED_QUOTATION_TERMS', content: proj.terms.terms! },
  });

  const semanticMutators: Array<{ name: string; expectedCode: string; mutate: (p: any) => void }> = [
    { name: 'unsupported_entry_kind', expectedCode: 'INVALID_PRESENTATION', mutate: p => { p.presentation.sections[1].entries[0].kind = 'BOGUS'; } },
    { name: 'unsupported_commercial_row_kind', expectedCode: 'INVALID_PRESENTATION', mutate: p => { p.presentation.commercialSummary.rows[1].kind = 'GROUP_DISH'; } },
    { name: 'unsupported_package_pricing_mode', expectedCode: 'INVALID_PRESENTATION', mutate: p => { p.presentation.commercialPackages[0].pricingMode = 'HOURLY'; } },
    { name: 'duplicate_entry_id', expectedCode: 'INVALID_PRESENTATION', mutate: p => { p.presentation.unsectionedEntries.push({ ...p.presentation.sections[1].entries[1] }); } },
    { name: 'duplicate_package_id', expectedCode: 'INVALID_PRESENTATION', mutate: p => { p.presentation.commercialPackages.push({ ...p.presentation.commercialPackages[0], lineId: 'dup-line' }); } },
    { name: 'duplicate_commercial_row_id', expectedCode: 'INVALID_PRESENTATION', mutate: p => { p.presentation.commercialSummary.rows.push({ ...p.presentation.commercialSummary.rows[1] }); } },
    { name: 'invalid_package_ref', expectedCode: 'INVALID_PRESENTATION', mutate: p => { p.presentation.sections[0].children[0].entries[0].packageId = 'missing-pkg'; } },
    { name: 'orphan_included_dish', expectedCode: 'INVALID_PRESENTATION', mutate: p => { p.presentation.commercialPackages[0].includedEntryIds = []; } },
    { name: 'duplicate_package_charge', expectedCode: 'INVALID_PRESENTATION', mutate: p => { p.presentation.commercialSummary.rows.push({ ...p.presentation.commercialSummary.rows[0], id: 'dup-grp' }); } },
    { name: 'package_to_row_mismatch', expectedCode: 'INVALID_PRESENTATION', mutate: p => { p.presentation.commercialSummary.rows[0].amount = '127501.00'; } },
    { name: 'package_qty_rate_amount_inconsistency', expectedCode: 'INVALID_PRESENTATION', mutate: p => { p.presentation.commercialPackages[0].rate = '999.00'; p.presentation.commercialSummary.rows[0].rate = '999.00'; } },
    { name: 'invalid_section_id_on_pkg', expectedCode: 'INVALID_PRESENTATION', mutate: p => { p.presentation.commercialPackages[0].sectionId = 'no-such-sec'; } },
    { name: 'inconsistent_summary_total', expectedCode: 'INVALID_PRESENTATION', mutate: p => { p.presentation.commercialSummary.total = '244126.00'; } },
    { name: 'missing_commercial_version', expectedCode: 'INVALID_PRESENTATION', mutate: p => { p.presentation.review.commercialVersion = null; } },
    { name: 'mismatched_saved_quotation_terms', expectedCode: 'INVALID_APPLICABLE_TERMS', mutate: p => { p.applicableTerms.content = '1. Fictional booking term one. '; } },
    { name: 'duplicate_package_presentation_occurrence', expectedCode: 'INVALID_PRESENTATION', mutate: p => { p.presentation.unsectionedEntries.push({ ...p.presentation.sections[0].entries[0], id: 'dup-pkg-entry' }); } },
    { name: 'package_entry_line_id_mismatch', expectedCode: 'INVALID_PRESENTATION', mutate: p => { p.presentation.sections[0].entries[0].id = 'wrong-line-id'; } },
    { name: 'package_entry_name_mismatch', expectedCode: 'INVALID_PRESENTATION', mutate: p => { p.presentation.sections[0].entries[0].name = 'Wrong Package Name'; } },
    { name: 'package_entry_section_mismatch', expectedCode: 'INVALID_PRESENTATION', mutate: p => { const pkgEntry = p.presentation.sections[0].entries.shift(); p.presentation.unsectionedEntries.push(pkgEntry); } },
    { name: 'package_entry_duplicated_service_details', expectedCode: 'INVALID_PRESENTATION', mutate: p => { p.presentation.sections[0].entries[0].serviceDetails = { schemaVersion: 1, description: 'Dup scope', specifications: [], components: [], inclusions: [], exclusions: [], customerNotes: null }; } },
    { name: 'negative_taxable_clamped_to_zero', expectedCode: 'INVALID_PRESENTATION', mutate: p => { p.presentation.commercialSummary.discount = '300000.00'; p.presentation.commercialSummary.taxable = '0.00'; p.presentation.commercialSummary.gst = '0.00'; p.presentation.commercialSummary.total = '0.00'; } },
  ];

  const semanticResults: any[] = [];
  for (const m of semanticMutators) {
    const cloned = JSON.parse(JSON.stringify(baseEnv));
    m.mutate(cloned.payload);
    const resigned = resignEnvelope(cloned);
    assert.throws(
      () => verifyAgreementSnapshotV2(resigned),
      (e: unknown) => {
        assert.ok(e instanceof AgreementIntegrityError);
        assert.equal(e.code, m.expectedCode, `${m.name}: expected ${m.expectedCode}, got ${e.code} (${e.message})`);
        semanticResults.push({ scenario: m.name, recalculatedValidSha256: resigned.integrity.payloadSha256, expectedCode: m.expectedCode, actualCode: e.code });
        return true;
      },
    );
  }
  assert.equal(semanticResults.length, 21);

  // Ambiguous displayReference across multiple packages & FIXED unit='person' with valid recalculated SHA-256
  const multiProj = projectCustomerQuotation(fixtureDInput());
  const multiEnv = createAgreementSnapshotV2({
    identity: { agreementId: 'multi-1', quotationId: 'q-d', quotationReference: multiProj.quotation.reference, commercialVersion: 1, issuedAt: '2026-12-17T10:00:00.000Z' },
    presentation: multiProj,
    branding,
    applicableTerms: { schemaVersion: 1, source: 'EXPLICIT_NONE', content: '' },
  });
  const dupRefClone = JSON.parse(JSON.stringify(multiEnv));
  dupRefClone.payload.presentation.commercialPackages[1].displayReference = 'Package A';
  assert.throws(() => verifyAgreementSnapshotV2(resignEnvelope(dupRefClone)), (e: any) => e.code === 'INVALID_PRESENTATION');

  const fixedPerPersonClone = JSON.parse(JSON.stringify(multiEnv));
  fixedPerPersonClone.payload.presentation.commercialPackages[2].unit = 'person';
  fixedPerPersonClone.payload.presentation.commercialSummary.rows[2].unit = 'person';
  assert.throws(() => verifyAgreementSnapshotV2(resignEnvelope(fixedPerPersonClone)), (e: any) => e.code === 'INVALID_PRESENTATION');

  // Package-without-entry fallback remains supported
  const fallbackClone = JSON.parse(JSON.stringify(multiEnv));
  fallbackClone.payload.presentation.sections[0].entries.shift();
  assert.equal(verifyAgreementSnapshotV2(resignEnvelope(fallbackClone)).integrityStatus, 'SNAPSHOT_CHECKSUM_VERIFIED');

  // Alternative simplified 56175 fixture remains valid as an additional fixture
  const altBProj = projectCustomerQuotation(fixtureBAlternativeInput());
  const altBEnv = createAgreementSnapshotV2({
    identity: { agreementId: 'alt-b-1', quotationId: 'q-b-alt', quotationReference: altBProj.quotation.reference, commercialVersion: 1, issuedAt: '2026-12-17T10:00:00.000Z' },
    presentation: altBProj,
    branding,
    applicableTerms: { schemaVersion: 1, source: 'SAVED_QUOTATION_TERMS', content: altBProj.terms.terms! },
  });
  assert.equal(verifyAgreementSnapshotV2(altBEnv).payload.presentation.commercialSummary.total, '56175');

  // Explicit approved terms & Unicode/multiline preservation
  const altEnv = createAgreementSnapshotV2({
    identity: { agreementId: 'alt-1', quotationId: 'q-c', quotationReference: proj.quotation.reference, commercialVersion: 2, issuedAt: '2026-12-17T10:00:00.000Z' },
    presentation: proj,
    branding,
    applicableTerms: { schemaVersion: 1, source: 'EXPLICIT_APPROVED_TERMS', content: '  Line 1 ₹500\nമലയാളം  ' },
  });
  assert.equal(verifyAgreementSnapshotV2(altEnv).payload.applicableTerms.content, '  Line 1 ₹500\nമലയാളം  ');

  const dir = makeEvidenceDir();
  writeFileSync(resolve(dir, 'integrity/semantic-negative-results.json'), JSON.stringify({ totalScenarios: semanticResults.length, allRejectedWithValidResignedSha256: true, scenarios: semanticResults }, null, 2) + '\n');
});

test('B-04 & B-07: unsafe-input canonicalization hardening and exact stored-payload tamper checks', () => {
  const getterArr: any[] = [1];
  Object.defineProperty(getterArr, 1, { enumerable: true, get() { throw new Error('getter invoked'); } });
  const setterArr: any[] = [1];
  Object.defineProperty(setterArr, 1, { enumerable: true, set() {} });
  const inheritedArr: any[] = [];
  Object.setPrototypeOf(inheritedArr, { 0: 'inherited' });
  inheritedArr.length = 1;
  const extraPropArr: any = [1];
  extraPropArr.extra = 'bad';
  const symObj: any = { a: 1 };
  symObj[Symbol('s')] = 2;
  const nonEnumObj: any = { a: 1 };
  Object.defineProperty(nonEnumObj, 'hidden', { enumerable: false, value: 2 });
  const getterObj: any = {};
  Object.defineProperty(getterObj, 'x', { enumerable: true, get() { throw new Error('obj getter invoked'); } });

  for (const bad of [getterArr, setterArr, inheritedArr, extraPropArr, symObj, nonEnumObj, getterObj]) {
    assert.throws(() => canonicalSerialize(bad), (e: any) => e instanceof AgreementIntegrityError && e.code === 'UNSUPPORTED_CANONICALIZATION');
    assert.throws(() => verifyAgreementSnapshotV2(bad), (e: any) => e instanceof AgreementIntegrityError);
    assert.throws(() => readAgreementSnapshot(bad), (e: any) => e instanceof AgreementIntegrityError);
  }

  // B-07: exact stored-payload checks with original checksum retained
  const proj = projectCustomerQuotation(fixtureCInput());
  const baseEnv = createAgreementSnapshotV2({
    identity: { agreementId: '22222222-2222-4222-8222-222222222222', quotationId: 'q-c', quotationReference: proj.quotation.reference, commercialVersion: 2, issuedAt: '2026-12-17T10:00:00.000Z' },
    presentation: proj,
    branding,
    applicableTerms: { schemaVersion: 1, source: 'SAVED_QUOTATION_TERMS', content: proj.terms.terms! },
  });

  const exactTamperCases: Array<{ name: string; mutate: (e: any) => void }> = [
    { name: 'remove_required_property', mutate: e => { delete e.payload.identity.quotationId; } },
    { name: 'remove_nullable_property', mutate: e => { delete e.payload.branding.gstNumber; } },
    { name: 'equivalent_issued_at_offset', mutate: e => { e.payload.identity.issuedAt = '2026-12-17T10:00:00+00:00'; } },
    { name: 'equivalent_event_date_offset', mutate: e => { e.payload.presentation.event.date = '2030-03-10T00:00:00+00:00'; } },
    { name: 'add_unknown_stored_property', mutate: e => { e.payload.branding.extra = 'leak'; } },
    { name: 'modify_terms_whitespace', mutate: e => { e.payload.applicableTerms.content += ' '; } },
    { name: 'reorder_array', mutate: e => { e.payload.presentation.commercialSummary.rows.reverse(); } },
    { name: 'modify_nested_commercial', mutate: e => { e.payload.presentation.commercialSummary.total = '1'; } },
    { name: 'modify_nested_branding', mutate: e => { e.payload.branding.address = 'Changed'; } },
  ];
  for (const tc of exactTamperCases) {
    const cloned = JSON.parse(JSON.stringify(baseEnv));
    tc.mutate(cloned);
    assert.throws(
      () => verifyAgreementSnapshotV2(cloned),
      (err: any) => err instanceof AgreementIntegrityError && err.code === 'SNAPSHOT_CHECKSUM_MISMATCH',
      `Expected SNAPSHOT_CHECKSUM_MISMATCH for ${tc.name}`,
    );
  }

  // Reordering object keys in stored payload MUST still pass
  const reordered = JSON.parse(JSON.stringify(baseEnv));
  reordered.payload = {
    applicableTerms: reordered.payload.applicableTerms,
    branding: reordered.payload.branding,
    presentation: reordered.payload.presentation,
    identity: reordered.payload.identity,
  };
  assert.equal(verifyAgreementSnapshotV2(reordered).integrityStatus, 'SNAPSHOT_CHECKSUM_VERIFIED');

  // Privacy across all 7 levels
  const privacyLevels = [
    (e: any) => { e.leak = 'PRIVATE'; },
    (e: any) => { e.payload.leak = 'PRIVATE'; },
    (e: any) => { e.payload.presentation.leak = 'PRIVATE'; },
    (e: any) => { e.payload.presentation.sections[1].entries[0].leak = 'PRIVATE'; },
    (e: any) => { e.payload.presentation.sections[1].entries[0].serviceDetails.leak = 'PRIVATE'; },
    (e: any) => { e.payload.branding.leak = 'PRIVATE'; },
    (e: any) => { e.payload.applicableTerms.leak = 'PRIVATE'; },
  ];
  for (const mut of privacyLevels) {
    const cloned = JSON.parse(JSON.stringify(baseEnv));
    mut(cloned);
    assert.throws(() => verifyAgreementSnapshotV2(cloned), (err: any) => err instanceof AgreementIntegrityError);
  }

  // Artifact integrity + mutation isolation
  const html = '<!doctype html><html><body>₹56,175.00</body></html>';
  const htmlSha = calculateHtmlSha256(html);
  assert.equal(verifyHtmlArtifactIntegrity(html, htmlSha).status, 'VERIFIED');
  assert.equal(verifyHtmlArtifactIntegrity(html + ' ', htmlSha).status, 'CHECKSUM_MISMATCH');
  const pdf = Buffer.from('%PDF-1.3\n%%EOF');
  const pdfSha = calculatePdfSha256(pdf);
  assert.equal(verifyPdfArtifactIntegrity(pdf, pdfSha).status, 'VERIFIED');
  assert.equal(verifyPdfArtifactIntegrity(Buffer.from('%PDF-1.3\n'), pdfSha).status, 'CHECKSUM_MISMATCH');

  const dir = makeEvidenceDir();
  writeFileSync(resolve(dir, 'integrity/exact-stored-payload-results.json'), JSON.stringify({ exactTamperCases: exactTamperCases.map(t => t.name), keyReorderingPassed: true }, null, 2) + '\n');
});

test('rollback-only PostgreSQL: AgreementSnapshotV2 survives JSONB key reordering and verifies against revision context', async () => {
  const url = new URL(process.env.DATABASE_URL!);
  assert.ok(['localhost', '127.0.0.1', '::1'].includes(url.hostname), 'Only local database allowed');
  const db = new PrismaClient();
  const rollback = new Error('intentional rollback');
  const proj = projectCustomerQuotation(fixtureCInput());
  const agrId = '77777777-7777-4777-8777-777777777777';
  const issuedAt = new Date('2026-12-17T10:00:00.000Z');
  let roundTripOk = false;
  let originalSha = '';
  let reloadedSha = '';

  try {
    await assert.rejects(
      db.$transaction(async tx => {
        const admin = await tx.user.findFirstOrThrow({ where: { role: Role.ADMIN }, select: { id: true } });
        const q = await tx.quotation.create({
          data: {
            quotationNumber: `V2-RT-${Date.now()}`,
            status: 'FINALIZED',
            customerName: proj.customer.name,
            customerPhone: '0000000000',
            eventDate: new Date('2030-03-10'),
            eventType: proj.event.type,
            venue: proj.event.venue,
            guestCount: proj.event.guestCount,
            commercialVersion: 2,
            reviewVersion: 2,
            presentationSchemaVersion: 1,
            createdById: admin.id,
          },
        });
        const projForQ = { ...proj, quotation: { ...proj.quotation, reference: q.quotationNumber } };
        const env = createAgreementSnapshotV2({
          identity: { agreementId: agrId, quotationId: q.id, quotationReference: q.quotationNumber, commercialVersion: 2, issuedAt },
          presentation: projForQ,
          branding,
          applicableTerms: { schemaVersion: 1, source: 'SAVED_QUOTATION_TERMS', content: proj.terms.terms ?? '' },
        });
        originalSha = env.integrity.payloadSha256;
        const html = '<!doctype html><html><body>Controlled Test Artifact</body></html>';
        const pdf = Buffer.from('%PDF-1.3\n%Controlled Test\n%%EOF');
        await tx.agreementRevision.create({
          data: {
            id: agrId,
            quotationId: q.id,
            commercialVersion: 2,
            snapshot: env as any,
            html,
            htmlSha256: calculateHtmlSha256(html),
            pdf: Uint8Array.from(pdf),
            pdfSha256: calculatePdfSha256(pdf),
            issuedAt,
          },
        });
        const reloaded = await tx.agreementRevision.findUniqueOrThrow({ where: { id: agrId } });
        const res = readAgreementSnapshot(reloaded.snapshot, {
          agreementId: reloaded.id,
          quotationId: reloaded.quotationId,
          commercialVersion: reloaded.commercialVersion,
          issuedAt: reloaded.issuedAt,
        });
        assert.equal(res.schemaVersion, 2);
        assert.equal(res.integrityStatus, 'SNAPSHOT_CHECKSUM_VERIFIED');
        assert.equal(res.contextVerification.status, 'VERIFIED');
        assert.equal(res.contextVerified, true);
        reloadedSha = res.integrity.payloadSha256;
        assert.equal(reloadedSha, originalSha);
        assert.equal(res.payload.presentation.commercialSummary.total, '244125');
        roundTripOk = true;
        throw rollback;
      }),
      e => e === rollback,
    );
  } finally {
    await db.$disconnect();
  }
  assert.equal(roundTripOk, true);
  const dir = makeEvidenceDir();
  writeFileSync(resolve(dir, 'verification/postgres-roundtrip-results.json'), JSON.stringify({ roundTripOk, originalSha, reloadedSha, checksumPreservedAcrossJsonb: originalSha === reloadedSha }, null, 2) + '\n');
});
