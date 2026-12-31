import 'reflect-metadata';
import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { PrismaClient, Role } from '@prisma/client';
import { config } from 'dotenv';
import { normalizeItemSearch } from './item-name-normalization';
import { ItemsService } from './items.service';
import { randomUUID } from 'node:crypto';

config({ path: '.env', quiet: true });
const rollback = new Error('rollback alias test');

test('normalization handles Unicode, punctuation, case and whitespace without fuzzy substitutions', () => {
  assert.equal(normalizeItemSearch('  ＰＡＺＨＡＭ---Pori  '), 'pazham pori');
  assert.equal(normalizeItemSearch(' Mutta   Mala '), 'mutta mala');
  assert.notEqual(normalizeItemSearch('Mandhi'), normalizeItemSearch('Mandi'));
});

test('late rename failure rolls back the automatically created historical alias', async () => {
  const url = new URL(process.env.DATABASE_URL!); assert.equal(url.hostname, 'localhost'); assert.equal(url.pathname, '/thankam_events');
  const db = new PrismaClient(); const suffix = randomUUID();
  let categoryId: string | undefined; let itemId: string | undefined;
  try {
    const category = await db.category.create({ data: { name: `ROLLBACK-ALIAS-${suffix}` } }); categoryId = category.id;
    const item = await db.item.create({ data: { name: 'Before', categoryId: category.id } }); itemId = item.id;
    const facade: any = { item: db.item, $transaction: (work: any) => db.$transaction(async tx => {
      const itemProxy = new Proxy(tx.item, { get(target, property, receiver) { if (property === 'update') return async () => { throw new Error('controlled late failure'); }; return Reflect.get(target, property, receiver); } });
      return work(new Proxy(tx, { get(target, property, receiver) { return property === 'item' ? itemProxy : Reflect.get(target, property, receiver); } }));
    }) };
    await assert.rejects(new ItemsService(facade).update(item.id, { name: 'After' }), /controlled late failure/);
    assert.equal((await db.item.findUniqueOrThrow({ where: { id: item.id } })).name, 'Before');
    assert.equal(await db.itemAlias.count({ where: { itemId: item.id } }), 0);
  } finally {
    if (itemId) await db.item.deleteMany({ where: { id: itemId, name: 'Before' } });
    if (categoryId) await db.category.deleteMany({ where: { id: categoryId, name: `ROLLBACK-ALIAS-${suffix}` } });
    await db.$disconnect();
  }
});

test('rollback-only: rename, aliases, search, shared aliases and saved references preserve identities', async () => {
  const url = new URL(process.env.DATABASE_URL!); assert.equal(url.hostname, 'localhost'); assert.equal(url.pathname, '/thankam_events');
  const db = new PrismaClient();
  try {
    await assert.rejects(db.$transaction(async tx => {
      const admin = await tx.user.findFirstOrThrow({ where: { role: Role.ADMIN }, select: { id: true } });
      const category = await tx.category.create({ data: { name: `Alias test ${Date.now()}` } });
      const first = await tx.item.create({ data: { name: 'Fixture Mandhi', categoryId: category.id, description: 'Test dish', unit: 'plate' } });
      const second = await tx.item.create({ data: { name: 'Fixture Mandi Alternative', categoryId: category.id } });
      const inactive = await tx.item.create({ data: { name: 'Fixture Hidden', categoryId: category.id, isActive: false } });
      const menu = await tx.menu.create({ data: { name: `Alias fixture ${Date.now()}`, menuItems: { create: { itemId: first.id } } } });
      const quote = await tx.quotation.create({ data: { quotationNumber: `ALIAS-${Date.now()}`, createdById: admin.id, customerName: 'Fictional', customerPhone: '0000000000', eventDate: new Date('2030-01-01'), eventType: 'Test', venue: 'Test', guestCount: 1, subTotal: 20, grandTotal: 20, items: { create: { itemId: first.id, name: 'Fixture Mandhi', quantity: 1, unitPrice: 20, amount: 20 } } }, include: { items: true } });
      const revision = await tx.agreementRevision.create({ data: { id: `revision-${Date.now()}`, quotationId: quote.id, commercialVersion: 1, snapshot: { name: 'Fixture Mandhi', total: 20 }, html: '<p>Fixture Mandhi</p>', htmlSha256: 'fixture-html-hash', pdf: Uint8Array.from([1, 2, 3]), pdfSha256: 'fixture-pdf-hash' } });
      const facade: any = { item: tx.item, itemAlias: tx.itemAlias, $queryRaw: tx.$queryRaw.bind(tx), $transaction: (work: any) => Array.isArray(work) ? Promise.all(work) : work(tx) };
      const service = new ItemsService(facade);
      const renamed = await service.update(first.id, { name: 'Fixture Mandi' });
      assert.equal(renamed.id, first.id); assert.equal(renamed.categoryId, category.id); assert.equal(renamed.description, 'Test dish');
      assert.ok(renamed.aliases.some(alias => alias.alias === 'Fixture Mandhi'));
      await service.addAlias(first.id, 'Old-Food Name');
      await assert.rejects(service.addAlias(first.id, '  OLD FOOD  NAME '), (e: any) => e.status === 409);
      await assert.rejects(service.addAlias(first.id, 'fixture-mandi'), (e: any) => e.status === 400);
      await assert.rejects(service.update(second.id, { name: 'Fixture Mandi' }), (e: any) => e.status === 409);
      assert.equal((await tx.item.findUniqueOrThrow({ where: { id: second.id } })).name, 'Fixture Mandi Alternative');
      assert.equal(await tx.itemAlias.count({ where: { itemId: second.id } }), 0);
      await service.addAlias(second.id, 'Old Food Name');
      await service.addAlias(inactive.id, 'Old Food Name');
      await assert.rejects(service.addAlias(first.id, '   '), (e: any) => e.status === 400);
      const result = await service.findAll({ search: ' OLD  food-name ', categoryId: category.id, page: 1, limit: 10 });
      assert.deepEqual(new Set(result.data.map(row => row.id)), new Set([first.id, second.id]));
      assert.equal(result.meta.total, 2);
      const paged = await service.findAll({ search: 'old food name', categoryId: category.id, page: 1, limit: 1 });
      assert.equal(paged.data.length, 1); assert.equal(paged.meta.total, 2);
      const old = await service.findAll({ search: 'FIXTURE  MANDHI', categoryId: category.id, page: 1, limit: 10 });
      assert.ok(old.data.some(row => row.id === first.id));
      const current = await service.findAll({ search: 'fixture-mandi', categoryId: category.id, page: 1, limit: 10 });
      assert.ok(current.data.some(row => row.id === first.id));
      const alias = renamed.aliases.find(value => value.alias === 'Fixture Mandhi')!;
      await service.removeAlias(first.id, alias.id);
      assert.equal(await tx.menuItem.count({ where: { menuId: menu.id, itemId: first.id } }), 1);
      const historical = await tx.quotationItem.findUniqueOrThrow({ where: { id: quote.items[0].id } });
      assert.equal(historical.name, 'Fixture Mandhi'); assert.equal(historical.amount.toString(), '20');
      const preserved = await tx.agreementRevision.findUniqueOrThrow({ where: { id: revision.id } });
      assert.deepEqual(preserved.snapshot, revision.snapshot); assert.equal(preserved.html, revision.html); assert.deepEqual(preserved.pdf, revision.pdf); assert.equal(preserved.pdfSha256, revision.pdfSha256);
      throw rollback;
    }, { timeout: 30000 }), error => error === rollback);
  } finally { await db.$disconnect(); }
});

test('rollback-only: four referenced Mandhi items retain IDs and saved-menu membership', async () => {
  const url = new URL(process.env.DATABASE_URL!); assert.equal(url.hostname, 'localhost'); assert.equal(url.pathname, '/thankam_events');
  const db = new PrismaClient();
  const fixtures = [['b29d2efc-bb12-44ce-8c93-85abddf489aa','Alfahm Mandhi','Alfahm Mandi'], ['06ec7bb3-9c94-4cde-81a1-91f784f9a3f8','Beef Mandhi','Beef Mandi'], ['23d6c7d3-6f54-4ef2-9b78-306e3556eb25','Chicken Mandhi','Chicken Mandi'], ['a9a45589-e405-47d8-9967-603a10944e6a','Mutton Mandhi','Mutton Mandi']];
  try {
    await assert.rejects(db.$transaction(async tx => {
      const facade: any = { item: tx.item, itemAlias: tx.itemAlias, $queryRaw: tx.$queryRaw.bind(tx), $transaction: (work: any) => Array.isArray(work) ? Promise.all(work) : work(tx) };
      const service = new ItemsService(facade);
      for (const [id, oldName, newName] of fixtures) {
        const old = await tx.item.findUniqueOrThrow({ where: { id } }); assert.ok([oldName, newName].includes(old.name));
        const temporaryName = old.name === oldName ? newName : oldName;
        const before = await tx.menuItem.findMany({ where: { itemId: id }, orderBy: { id: 'asc' } }); assert.ok(before.length);
        const updated = await service.update(id, { name: temporaryName });
        assert.equal(updated.id, id); assert.equal(updated.categoryId, old.categoryId); assert.ok(updated.aliases.some(alias => alias.alias === old.name));
        assert.deepEqual(await tx.menuItem.findMany({ where: { itemId: id }, orderBy: { id: 'asc' } }), before);
        const menus = await tx.menu.findMany({ where: { menuItems: { some: { itemId: id } } }, include: { menuItems: { include: { item: true } } } });
        assert.ok(menus.some(menu => menu.menuItems.some(entry => entry.itemId === id && entry.item.name === temporaryName)));
      }
      throw rollback;
    }, { timeout: 30000 }), error => error === rollback);
  } finally { await db.$disconnect(); }
});
