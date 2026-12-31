import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import * as fs from 'fs';
import * as path from 'path';
import { preflight, verifyDifference } from './approved-naming-reconcile';
import { normalizeItemSearch } from '../src/modules/items/item-name-normalization';

const root = path.resolve('../..');
const manifest: any[] = JSON.parse(fs.readFileSync(path.join(root, 'artifacts/phase-3b2/approved-naming-manifest.json'), 'utf8'));
const items: any[] = JSON.parse(fs.readFileSync(path.join(root, 'artifacts/phase-3a/food-catalog-current.json'), 'utf8'));
const trees: any[] = JSON.parse(fs.readFileSync(path.join(root, 'artifacts/phase-3a/food-category-tree.json'), 'utf8'));
const categories: any[] = []; const walk = (node: any) => { categories.push(node); node.children.forEach(walk); }; trees.forEach(walk);
const mock = () => ({ items: structuredClone(items), categories, aliases: [] as any[], menuItems: manifest.flatMap(row => row.expectedReferences.menus.map(([id, menuId]: string[]) => ({ id, menuId, itemId: row.itemId }))), quotationItems: manifest.flatMap(row => row.expectedReferences.quotations.map(([id, quotationId]: string[]) => ({ id, quotationId, itemId: row.itemId }))), quotations: [] as any[], agreements: [] as any[] });

test('manifest allowlist rejects missing, duplicate, unknown and modified approved entries', () => {
  const snapshot = mock(); assert.equal(preflight(manifest, snapshot).filter(row => row.status === 'READY').length, 10);
  assert.throws(() => preflight(manifest.slice(1), snapshot));
  assert.throws(() => preflight([...manifest.slice(0, 9), manifest[0]], snapshot));
  assert.throws(() => preflight([{ ...manifest[0], itemId: 'unknown' }, ...manifest.slice(1)], snapshot));
  assert.throws(() => preflight([{ ...manifest[0], approvedDisplayName: 'Unapproved name' }, ...manifest.slice(1)], snapshot));
});

test('preflight blocks missing items, stale names, category drift and normalized collisions', () => {
  const missing = mock(); missing.items = missing.items.filter(item => item.id !== manifest[0].itemId); assert.ok(preflight(manifest, missing)[0].problems.includes('MISSING_ITEM'));
  const stale = mock(); stale.items.find(item => item.id === manifest[0].itemId)!.name = 'Changed'; assert.ok(preflight(manifest, stale)[0].problems.includes('STALE_SOURCE_NAME'));
  const moved = mock(); moved.items.find(item => item.id === manifest[0].itemId)!.categoryId = 'elsewhere'; assert.ok(preflight(manifest, moved)[0].problems.includes('CATEGORY_DRIFT'));
  const collision = mock(); collision.items.push({ id: 'other', name: manifest[0].approvedDisplayName.toUpperCase(), categoryId: manifest[0].expectedCategoryId }); assert.ok(preflight(manifest, collision)[0].problems.includes('NORMALIZED_NAME_COLLISION'));
});

test('already-applied status requires the exact historical alias and no partial state', () => {
  const snapshot = mock(); const row = manifest[0]; snapshot.items.find(item => item.id === row.itemId)!.name = row.approvedDisplayName;
  assert.ok(preflight(manifest, snapshot)[0].problems.includes('PARTIAL_RECONCILIATION'));
  snapshot.aliases.push({ itemId: row.itemId, alias: row.requiredHistoricalAlias, normalizedAlias: normalizeItemSearch(row.requiredHistoricalAlias) });
  assert.equal(preflight(manifest, snapshot)[0].status, 'ALREADY_APPLIED');
});

test('difference validation detects unauthorized item or relationship changes', () => {
  const before = mock(); const after = structuredClone(before); after.items.find(item => item.id === manifest[0].itemId)!.name = manifest[0].approvedDisplayName;
  assert.equal(verifyDifference(before, after).itemFields, true);
  after.items.find(item => item.id !== manifest[0].itemId)!.description = 'unexpected'; assert.equal(verifyDifference(before, after).itemFields, false);
  after.menuItems.push({ id: 'unexpected', menuId: 'other', itemId: manifest[0].itemId }); assert.equal(verifyDifference(before, after).menuItems, false);
});
