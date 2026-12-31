import { PrismaClient } from '@prisma/client';
import { mkdirSync, writeFileSync } from 'fs';
import { resolve } from 'path';
import { snapshot, baselineReport, verifyTarget } from './approved-naming-reconcile';

async function main() {
  const db = new PrismaClient();
  try {
    const target = await verifyTarget(db);
    const snap = await db.$transaction(async tx => { await tx.$executeRaw`SET TRANSACTION READ ONLY`; return snapshot(tx); });
    // Compare the pre-existing columns separately from any additive presentation fields.
    snap.quotations = snap.quotations.map(({ presentationSchemaVersion, ...row }: any) => row);
    snap.quotationItems = snap.quotationItems.map(({ sectionId, presentationSortOrder, ...row }: any) => row);
    const report = baselineReport(snap);
    const ids = new Set(snap.categories.filter((c: any) => !c.parentId && c.name.toLowerCase() === 'food').map((c: any) => c.id));
    let changed = true;
    while (changed) { changed = false; for (const c of snap.categories as any[]) if (c.parentId && ids.has(c.parentId) && !ids.has(c.id)) { ids.add(c.id); changed = true; } }
    const food = snap.items.filter((item: any) => ids.has(item.categoryId));
    const output = { target, counts: { ...report.counts, foodCategories: ids.size, foodItems: food.length, activeFoodItems: food.filter((i: any) => i.isActive).length }, fingerprints: report.fingerprints };
    const dir = resolve('../../artifacts/phase-2d2'); mkdirSync(dir, { recursive: true });
    const which = process.argv[2]; if (!['before', 'after'].includes(which)) throw new Error('Use before or after');
    writeFileSync(resolve(dir, `inventory-${which}.json`), JSON.stringify(output, null, 2) + '\n');
    console.log(JSON.stringify(output));
  } finally { await db.$disconnect(); }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
