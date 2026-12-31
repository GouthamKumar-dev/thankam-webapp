import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { normalizePrivateNote, normalizeServiceDetails } from './service-details';
import { customerQuotation } from './customer-projection';
import { makeAgreementSnapshot } from './agreement-snapshot';

const details = () => ({ schemaVersion: 1, description: ' Stage ', specifications: [{ label: 'Dimensions', value: '24 × 12 ft' }], components: [{ name: 'Lights', quantity: '8.125', unit: 'Nos' }], inclusions: ['Installation'], exclusions: ['Venue'], customerNotes: 'Approval needed' });
test('service details validate and normalize ordered scope without changing decimal quantities', () => { const normalized = normalizeServiceDetails(details()); assert.equal(normalized.description, 'Stage'); assert.equal(normalized.components[0].quantity, '8.125'); assert.deepEqual(normalized.inclusions, ['Installation']); assert.equal(normalizeServiceDetails(null), null); assert.equal(normalizePrivateNote('  setup  '), 'setup'); });
test('service details reject unknown keys, malformed quantities, scripts, excess sizes and invalid versions', () => {
  for (const value of [{ ...details(), schemaVersion: 2 }, { ...details(), unsafe: true }, { ...details(), specifications: [{ label: '', value: 'x' }] }, { ...details(), components: [{ name: 'x', quantity: '1.2345' }] }, { ...details(), components: [{ name: 'x', quantity: '-1' }] }, { ...details(), components: [{ name: 'x', quantity: 1 }] }, { ...details(), components: [{ name: 'x', quantity: '9999999999' }] }, { ...details(), description: '<script>' }, { ...details(), description: 'https://example.test/image.png' }, { ...details(), components: Array(51).fill({ name: 'x' }) }, { ...details(), components: Array(30).fill({ name: 'x', description: 'x'.repeat(2000) }) }, {}, { ...details(), description: 'x'.repeat(5001) }]) assert.throws(() => normalizeServiceDetails(value));
});
test('customer and agreement projections exclude private markers at all nested levels', () => {
  const marker = 'FICTIONAL_PRIVATE_MARKER_2D4'; const quote: any = { id: 'q', privateOperationalNotes: marker, items: [{ id: 'i', name: 'Stage', quantity: 1, unitPrice: 1, amount: 1, privateOperationalNotes: marker, privateNote: { note: marker }, serviceDetails: { ...details(), privateOperationalNotes: marker, components: [{ name: 'Light', privateNote: marker }] }, item: { id: 'catalog', name: 'Stage', privateOperationalNotes: marker, category: { id: 'category', name: 'Stage', privateOperationalNotes: marker } } }], subTotal: 1, discountAmount: 0, extraChargesAmount: 0, gstPercent: 0, gstAmount: 0, grandTotal: 1 };
  assert.equal(JSON.stringify(customerQuotation(quote)).includes(marker), false);
  assert.equal(JSON.stringify(makeAgreementSnapshot(quote, {}, 'a', new Date())).includes(marker), false);
});
