import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { duplicateQuotationGroup, filterQuotationCatalog } from './src/pages/admin/quotation-builder-helpers.ts';

test('catalog search reaches all items and filters by category', () => {
  const catalog = Array.from({ length: 650 }, (_, index) => ({ id: String(index), name: `Dish ${index}`, categoryName: index % 2 ? 'Food › General' : 'Food › Sadya' }));
  assert.equal(filterQuotationCatalog(catalog, '', '').length, 650);
  assert.equal(filterQuotationCatalog(catalog, 'Dish 649', '')[0].id, '649');
  assert.equal(filterQuotationCatalog(catalog, '', 'Food › Sadya').length, 325);
});

test('duplicated groups have independent identity and dishes', () => {
  const original = { id: 'one', name: 'Sadya', order: 1, dishes: [{ id: 'rice', name: 'Rice' }] };
  const copy = duplicateQuotationGroup(original, 'two', 2);
  copy.dishes[0].name = 'Changed';
  assert.equal(original.dishes[0].name, 'Rice');
  assert.equal(copy.id, 'two'); assert.equal(copy.order, 2);
});

test('alias search retains separate matching item identities without duplicate rows', () => {
  const rows = [{ id: 'one', name: 'Mutton Mandi', categoryName: 'Food', aliases: [{ alias: 'Mutton Mandhi', normalizedAlias: 'mutton mandhi' }, { alias: 'MUTTON MANDHI!', normalizedAlias: 'mutton mandhi' }] }, { id: 'two', name: 'Mutton Mandhi', categoryName: 'Food', aliases: [] }];
  assert.deepEqual(filterQuotationCatalog(rows, ' MUTTON--MANDHI ', '').map(item => item.id), ['one', 'two']);
});

test('secondary category visibility filters accurately without returning duplicate canonical item IDs', () => {
  const rows = [
    {
      id: 'canon-sambar',
      name: 'Sambar',
      categoryName: 'Food › SADYA',
      secondaryCategoryNames: ['Food › GENERAL › Special Thattukada'],
      aliases: [{ alias: 'Kerala Sambar', normalizedAlias: 'kerala sambar' }],
    },
    // Even if an unmerged duplicate occurrence appears in input, dedup returns ID once
    {
      id: 'canon-sambar',
      name: 'Sambar',
      categoryName: 'Food › GENERAL › Special Thattukada',
      secondaryCategoryNames: [],
      aliases: [{ alias: 'Kerala Sambar', normalizedAlias: 'kerala sambar' }],
    },
  ];
  assert.deepEqual(filterQuotationCatalog(rows, 'sambar', '').map((r) => r.id), ['canon-sambar']);
  assert.deepEqual(
    filterQuotationCatalog(rows, '', 'Food › GENERAL › Special Thattukada').map((r) => r.id),
    ['canon-sambar'],
  );
  assert.deepEqual(
    filterQuotationCatalog(rows, 'kerala sambar', 'Food › SADYA').map((r) => r.id),
    ['canon-sambar'],
  );
});

test('excludes retired/inactive items and enforces Food-only filtering for live counter pickers (M4-F01)', () => {
  const mixedCatalog = [
    { id: 'food-active', name: 'Palappam', categoryName: 'Food › GENERAL', isActive: true, isFood: true },
    { id: 'food-retired', name: 'Old Appam Duplicate', categoryName: 'Food › GENERAL', isActive: false, isFood: true },
    { id: 'stage-active', name: 'Wedding Floral Arch', categoryName: 'Stage Decoration › Floral', isActive: true, isFood: false },
  ];
  assert.deepEqual(
    filterQuotationCatalog(mixedCatalog, '', '').map((d) => d.id),
    ['food-active', 'stage-active'],
  );
  assert.deepEqual(
    filterQuotationCatalog(mixedCatalog, '', '', true).map((d) => d.id),
    ['food-active'],
  );
  assert.deepEqual(filterQuotationCatalog(mixedCatalog, 'Old Appam', '', false), []);
});
