import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { readFileSync } from 'node:fs';
import { filterQuotationCatalog } from './src/pages/admin/quotation-builder-helpers.ts';

test('quotation picker finds all approved items by current and historical names', () => {
  const rows = JSON.parse(readFileSync('../../artifacts/phase-3b2/search-fixtures.json', 'utf8'));
  assert.equal(rows.length, 10);
  for (const item of rows) {
    for (const query of [item.name, item.oldName, item.oldName.toUpperCase(), `  ${item.oldName.replaceAll(' ', '--')}  `]) {
      const matches = filterQuotationCatalog(rows, query, 'Food').filter((row: { id: string }) => row.id === item.id);
      assert.equal(matches.length, 1, `${item.name}: ${query}`);
      assert.equal(matches[0].name, item.name);
    }
  }
});
