import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { seedApprovedName } from './approved-seed';

function fixture(initial: string[]) {
  const rows = initial.map((name, index) => ({ id: `id-${index}`, name, categoryId: 'cat', description: 'preserved' }));
  const aliases = new Map<string, string>();
  const tx: any = { item: {
    findMany: async () => rows.filter(row => ['Beef Mandhi', 'Beef Mandi'].includes(row.name)),
    update: async ({ where, data }: any) => { const row = rows.find(value => value.id === where.id && value.name === where.name); if (!row) throw new Error('stale'); row.name = data.name; return row; },
    create: async ({ data }: any) => { const row = { id: `id-${rows.length}`, ...data }; rows.push(row); return row; },
  }, itemAlias: { upsert: async ({ where, create }: any) => { const key = where.itemId_normalizedAlias.itemId + ':' + where.itemId_normalizedAlias.normalizedAlias; if (!aliases.has(key)) aliases.set(key, create.alias); } } };
  return { rows, aliases, db: { $transaction: async (callback: any) => callback(tx) } as any };
}

test('approved seed compatibility creates new names and aliases and is idempotent', async () => {
  const f = fixture([]); const item = { name: 'Beef Mandhi', unit: 'plate' };
  assert.equal(await seedApprovedName(f.db, 'cat', 'Food > GENERAL > Mandhi', item), true);
  await seedApprovedName(f.db, 'cat', 'Food > GENERAL > Mandhi', item);
  assert.equal(f.rows.length, 1); assert.equal(f.rows[0].name, 'Beef Mandi'); assert.equal(f.aliases.size, 1);
});

test('legacy identity and metadata are retained; ambiguous coexistence fails', async () => {
  const f = fixture(['Beef Mandhi']);
  await seedApprovedName(f.db, 'cat', 'Food > GENERAL > Mandhi', { name: 'Beef Mandhi' });
  assert.equal(f.rows[0].id, 'id-0'); assert.equal(f.rows[0].description, 'preserved'); assert.equal(f.rows[0].name, 'Beef Mandi');
  const ambiguous = fixture(['Beef Mandhi', 'Beef Mandi']);
  await assert.rejects(seedApprovedName(ambiguous.db, 'cat', 'Food > GENERAL > Mandhi', { name: 'Beef Mandhi' }), /Ambiguous/);
  assert.deepEqual(ambiguous.rows.map(row => row.name), ['Beef Mandhi', 'Beef Mandi']);
  assert.equal(await seedApprovedName(f.db, 'cat', 'Food > OTHER', { name: 'Beef Mandhi' }), false);
});
