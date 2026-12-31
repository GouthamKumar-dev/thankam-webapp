import 'reflect-metadata';
import { strict as assert } from 'assert';
import { config } from 'dotenv';
import { PrismaClient } from '@prisma/client';
import * as fs from 'fs';
import * as path from 'path';
import { approvedNaming } from '../prisma/approved-naming';
import { ItemsService } from '../src/modules/items/items.service';
import { CategoriesService } from '../src/modules/categories/categories.service';
import { snapshot, baselineReport, verifyTarget } from './approved-naming-reconcile';

config({ path: '.env', quiet: true });
const root = path.resolve('../..'); const out = path.join(root, 'artifacts/phase-3b2');
async function main() {
  const db = new PrismaClient();
  try {
    await verifyTarget(db);
    const snap = await db.$transaction(async tx => { await tx.$executeRaw`SET TRANSACTION READ ONLY`; return snapshot(tx); });
    const inventory = JSON.parse(fs.readFileSync(path.join(out, 'inventory-verification.json'), 'utf8'));
    const current = baselineReport(snap); assert.deepEqual(current.fingerprints, inventory.after.fingerprints);
    const categories = snap.categories as any[]; const ids = new Set(categories.filter(c => !c.parentId && c.name.toLowerCase() === 'food').map(c => c.id));
    let changed = true; while (changed) { changed = false; for (const c of categories) if (c.parentId && ids.has(c.parentId) && !ids.has(c.id)) { ids.add(c.id); changed = true; } }
    const food = snap.items.filter((item: any) => ids.has(item.categoryId));
    assert.equal(food.length, 627); assert.equal(food.filter((item: any) => item.isActive).length, 627); assert.equal(ids.size, 34); assert.equal(snap.aliases.length, 10);
    const service = new ItemsService(db as any); const tree = await new CategoriesService(db as any).findPublicTree();
    const flatten = (nodes: any[]): any[] => nodes.flatMap(node => [...node.items, ...flatten(node.children)]); const publicItems = flatten(tree);
    const fixtures: any[] = [];
    for (const approved of approvedNaming) {
      const item = snap.items.find((value: any) => value.id === approved.id); assert.equal(item.name, approved.newName);
      const alias = snap.aliases.find((value: any) => value.itemId === approved.id && value.alias === approved.oldName); assert.ok(alias);
      for (const term of [approved.newName, approved.oldName, approved.oldName.toLowerCase(), approved.oldName.toUpperCase(), `  ${approved.oldName.replace(/ /g, '--')}  `]) {
        const result = await service.findAll({ search: term, categoryId: item.categoryId, page: 1, limit: 100 });
        assert.equal(result.data.filter(value => value.id === approved.id).length, 1, `${approved.id}: ${term}`);
        assert.equal(result.data.find(value => value.id === approved.id)?.name, approved.newName);
      }
      const shown = publicItems.find(value => value.id === approved.id); assert.equal(shown?.name, approved.newName); assert.ok(shown.aliases.some((value: any) => value.alias === approved.oldName));
      fixtures.push({ id: approved.id, name: approved.newName, categoryName: 'Food', aliases: [{ alias: alias.alias, normalizedAlias: alias.normalizedAlias }], oldName: approved.oldName });
    }
    const menuRows = await db.menuItem.findMany({ where: { itemId: { in: approvedNaming.map(row => row.id) } }, include: { item: true } });
    assert.equal(menuRows.length, 4); assert.ok(menuRows.every(row => approvedNaming.some(item => item.id === row.itemId && item.newName === row.item.name)));
    inventory.postVerification = { foodItems: food.length, activeFoodItems: food.filter((item: any) => item.isActive).length, foodCategories: ids.size, catalogItems: snap.items.length, categories: categories.length, aliases: snap.aliases.length, menuItems: snap.menuItems.length, quotationItems: snap.quotationItems.length, agreementRevisions: snap.agreements.length, fingerprintsMatchCommittedState: true, backendSearchQueries: approvedNaming.length * 5, publicCatalogItemsVerified: approvedNaming.length, referencedMenuItemsVerified: menuRows.length };
    fs.writeFileSync(path.join(out, 'inventory-verification.json'), JSON.stringify(inventory, null, 2) + '\n');
    fs.writeFileSync(path.join(out, 'search-fixtures.json'), JSON.stringify(fixtures, null, 2) + '\n');
    console.log(JSON.stringify(inventory.postVerification));
  } finally { await db.$disconnect(); }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
