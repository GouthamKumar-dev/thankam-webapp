import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { validatePresentation } from './quotation-sections';
import { priceQuotationLines, calculateQuotationTotals } from './quotation-pricing';

const section = (id: string, parentId: string | null = null) => ({ id, parentId, title: id, description: null, sortOrder: 0 });
test('allows roots, children, empty headings, duplicate titles and unsectioned items', () => {
  const sections = [section('a'), { ...section('b', 'a'), title: 'a' }, section('c')];
  assert.equal(validatePresentation(sections, [{ id: 'one', sectionId: 'a', presentationSortOrder: 0 }, { id: 'two', sectionId: 'b', presentationSortOrder: null }, { id: 'three', sectionId: null, presentationSortOrder: null }]).sections.length, 3);
});
test('rejects blank names, invalid order, duplicates, missing parents, cycles and third level', () => {
  for (const sections of [[{ ...section('a'), title: ' ' }], [{ ...section('a'), sortOrder: -1 }], [section('a'), section('a')], [section('a', 'missing')], [section('a', 'a')], [section('a', 'b'), section('b', 'a')], [section('a'), section('b', 'a'), section('c', 'b')]]) assert.throws(() => validatePresentation(sections, []));
});
test('rejects unknown section, repeated line ID and invalid presentation order', () => {
  assert.throws(() => validatePresentation([section('a')], [{ id: 'one', sectionId: 'foreign', presentationSortOrder: 0 }]));
  assert.throws(() => validatePresentation([], [{ id: 'one', sectionId: null, presentationSortOrder: null }, { id: 'one', sectionId: null, presentationSortOrder: null }]));
  assert.throws(() => validatePresentation([], [{ id: 'one', sectionId: null, presentationSortOrder: -1 }]));
});

test('presentation placement is independent of the ₹56,175 mixed pricing fixture', () => {
  const names = ['welcome', 'starters', 'main', 'thattukada', 'desserts'];
  const sections = [section('catering'), ...names.map(name => section(name, 'catering')), section('stage'), section('sound')];
  const lines = [
    { id: 'catering-charge', name: 'Catering', pricingKind: 'GROUP', pricingGroupId: 'catering-group', groupPricingMode: 'PER_PERSON', quantity: 100, unitPrice: 300, sectionId: 'catering' },
    ...names.map((name, index) => ({ id: `dish-${index}`, name: `Dish ${index}`, pricingKind: 'GROUP_DISH', pricingGroupId: 'catering-group', quantity: 0, unitPrice: 0, sectionId: name })),
    { id: 'food', name: 'Food item', pricingKind: 'ITEM', quantity: 50, unitPrice: 40, sectionId: 'starters' },
    { id: 'stage-charge', name: 'Stage', pricingKind: 'GROUP', pricingGroupId: 'stage-group', groupPricingMode: 'FIXED', quantity: 1, unitPrice: 15000, sectionId: 'stage' },
    { id: 'stage-child', name: 'Stage component', pricingKind: 'GROUP_DISH', pricingGroupId: 'stage-group', quantity: 0, unitPrice: 0, sectionId: 'stage' },
    { id: 'sound-line', name: 'Sound', pricingKind: 'SERVICE', quantity: 2, unitPrice: 2500, sectionId: 'sound' },
    { id: 'counter', name: 'Counter setup', pricingKind: 'SERVICE', quantity: 1, unitPrice: 2000, sectionId: 'thattukada' },
  ];
  const total = () => calculateQuotationTotals(priceQuotationLines(lines), { discountAmount: 1000, extraChargesAmount: 500, gstPercent: 5 }).grandTotal.toFixed(2);
  assert.equal(total(), '56175.00');
  validatePresentation(sections, lines.map((line, index) => ({ id: line.id, sectionId: line.sectionId, presentationSortOrder: index })));
  lines[1].sectionId = 'main'; lines[lines.length - 1].sectionId = 'sound'; sections[0].title = 'Renamed catering';
  validatePresentation(sections, lines.map((line, index) => ({ id: line.id, sectionId: line.sectionId, presentationSortOrder: index })));
  assert.equal(total(), '56175.00');
});
