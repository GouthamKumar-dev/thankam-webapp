import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { priceQuotationLines, calculateQuotationTotals, type PricingLine } from './quotation-pricing';
import { presentQuotation } from './quotation-presentation';

const group = (id: string, quantity: number, unitPrice: number, groupPricingMode: 'PER_PERSON' | 'FIXED' = 'PER_PERSON'): PricingLine[] => [
  { name: id, pricingKind: 'GROUP', pricingGroupId: id, groupPricingMode, quantity, unitPrice },
  { name: 'Dish', pricingKind: 'GROUP_DISH', pricingGroupId: id, quantity: 0, unitPrice: 0 },
];
const item = (name: string, quantity: number, unitPrice: number, pricingKind = 'ITEM'): PricingLine => ({ name, quantity, unitPrice, pricingKind });
const total = (lines: PricingLine[], discountAmount = 0, extraChargesAmount = 0, gstPercent = 0) =>
  calculateQuotationTotals(priceQuotationLines(lines), { discountAmount, extraChargesAmount, gstPercent });

test('per-person, fixed, individual and multiple groups', () => {
  assert.equal(total(group('sadya', 100, 300)).subTotal.toString(), '30000');
  assert.equal(total(group('snacks', 1, 10000, 'FIXED')).subTotal.toString(), '10000');
  assert.equal(total([item('appam', 200, 15)]).subTotal.toString(), '3000');
  assert.equal(total([...group('one', 100, 300), ...group('two', 50, 100)]).subTotal.toString(), '35000');
});
test('combined pricing, adjustments and GST', () => {
  const result = total([...group('sadya', 100, 300), ...group('snacks', 1, 10000, 'FIXED'), item('drinks', 100, 40), item('counter', 1, 2000, 'SERVICE'), ...group('dinner', 50, 200)], 1000, 500, 5);
  assert.equal(result.subTotal.toString(), '56000');
  assert.equal(result.gstAmount.toString(), '2775');
  assert.equal(result.grandTotal.toString(), '58275');
});
test('line amounts round half-up before summing', () => {
  const rows = priceQuotationLines([item('weight', 1.25, 19.99)]);
  assert.equal(rows[0].amount.toString(), '24.99');
  assert.equal(calculateQuotationTotals(rows, {}).grandTotal.toString(), '24.99');
  assert.equal(priceQuotationLines([item('half-paise', 0.5, 1.01)])[0].amount.toString(), '0.51');
});
test('legacy and mixed lines remain present and legacy group defaults to per-person', () => {
  const rows = priceQuotationLines([{ name: 'Custom', quantity: 2, unitPrice: 5 }, ...group('legacy', 2, 8).map(x => ({ ...x, groupPricingMode: undefined }))]);
  assert.equal(rows.length, 3);
  assert.equal(rows[0].name, 'Custom');
  assert.equal(rows[1].groupPricingMode, 'PER_PERSON');
  assert.equal(calculateQuotationTotals(rows, {}).subTotal.toString(), '26');
});
test('rejects invalid group structure and pricing', () => {
  const cases: PricingLine[][] = [
    [...group('a', 1, 1), ...group('a', 1, 1)],
    [{ name: 'orphan', pricingKind: 'GROUP_DISH', pricingGroupId: 'missing', quantity: 0, unitPrice: 0 }],
    [group('empty', 1, 1)[0]],
    group('fixed', 2, 10, 'FIXED'),
    [{ ...group('fixed-unit', 1, 10, 'FIXED')[0], unit: 'person' }, group('fixed-unit', 1, 10, 'FIXED')[1]],
    group('fraction', 1.5, 10),
    [{ name: 'negative', quantity: 1, unitPrice: -1 }],
    [{ name: 'bad', quantity: 1, unitPrice: 1, pricingKind: 'GROUP', pricingGroupId: 'x', groupPricingMode: 'INVALID' }],
    [{ ...group('charged', 1, 1)[0] }, { ...group('charged', 1, 1)[1], unitPrice: 1 }],
    [{ name: 'bad', quantity: 0, unitPrice: 1, pricingKind: 'ITEM' }],
    [{ name: 'bad', quantity: 1, unitPrice: Number.NaN, pricingKind: 'ITEM' }],
    [{ name: 'bad', quantity: 1, unitPrice: 1, pricingKind: 'ITEM', pricingGroupId: 'wrong' }],
    [{ name: 'bad', quantity: 1, unitPrice: 1, pricingKind: 'SERVICE', groupPricingMode: 'FIXED' }],
  ];
  for (const rows of cases) assert.throws(() => priceQuotationLines(rows));
  assert.throws(() => total([item('x', 1, 1)], 2));
});

test('presentation preserves order, fixed basis, children and legacy lines', () => {
  const rows = [
    { id: 'i', name: 'Drink', pricingKind: 'ITEM', quantity: 2, unitPrice: 4, amount: 8 },
    { id: 'g', name: 'Snacks', pricingKind: 'GROUP', pricingGroupId: 'g', groupPricingMode: 'FIXED', quantity: 1, unitPrice: 10, amount: 10 },
    { id: 'd', name: 'Tea', pricingKind: 'GROUP_DISH', pricingGroupId: 'g', quantity: 0, unitPrice: 0, amount: 0 },
    { id: 'legacy', name: 'Custom', quantity: 1, unitPrice: 3, amount: 3 },
  ];
  const view = presentQuotation({ items: rows, subTotal: 21, discountAmount: 0, extraChargesAmount: 0, gstPercent: 0, gstAmount: 0, grandTotal: 21 });
  assert.deepEqual(view.sections.map(section => section.basis), ['ITEM', 'FIXED', 'LEGACY']);
  assert.equal(view.sections[1].includedDishes[0].name, 'Tea');
  assert.equal(view.total, '21');
  assert.equal(view.taxable, '21.00');
});

test('ambiguous and orphaned included dishes remain visible for review', () => {
  const rows = [
    { id: 'g1', name: 'Group 1', pricingKind: 'GROUP', pricingGroupId: 'same', quantity: 1, unitPrice: 10, amount: 10 },
    { id: 'g2', name: 'Group 2', pricingKind: 'GROUP', pricingGroupId: 'same', quantity: 1, unitPrice: 10, amount: 10 },
    { id: 'ambiguous', name: 'Ambiguous dish', pricingKind: 'GROUP_DISH', pricingGroupId: 'same', quantity: 0, unitPrice: 0, amount: 0 },
    { id: 'orphan', name: 'Orphan dish', pricingKind: 'GROUP_DISH', pricingGroupId: 'missing', quantity: 0, unitPrice: 0, amount: 0 },
  ];
  const view = presentQuotation({ items: rows, subTotal: 20, discountAmount: 1, extraChargesAmount: 2, gstPercent: 0, gstAmount: 0, grandTotal: 21 });
  assert.equal(view.sections.length, 4);
  assert.deepEqual(view.sections.slice(2).map(section => section.basis), ['LEGACY', 'LEGACY']);
  assert.equal(view.taxable, '21.00');
});
