import 'reflect-metadata';
import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { PrismaClient } from '@prisma/client';
import { config } from 'dotenv';
import { ItemsService } from '../src/modules/items/items.service';
import { approvedNaming } from '../prisma/approved-naming';

config({ path: '.env', quiet: true });
test('mid-batch failure rolls back every rename and alias', async () => {
  const url = new URL(process.env.DATABASE_URL!); assert.equal(url.hostname, 'localhost'); assert.equal(url.pathname, '/thankam_events');
  const db = new PrismaClient(); const ids = approvedNaming.slice(0, 2).map(row => row.id);
  try {
    const before = await db.item.findMany({ where: { id: { in: ids } }, include: { aliases: true }, orderBy: { id: 'asc' } });
    await assert.rejects(db.$transaction(async tx => {
      const facade: any = { item: tx.item, itemAlias: tx.itemAlias, $transaction: (work: any) => work(tx) };
      const service = new ItemsService(facade);
      for (const row of approvedNaming.slice(0, 2)) { const current = before.find(item => item.id === row.id)!; await service.update(row.id, { name: current.name === row.oldName ? row.newName : row.oldName }); }
      throw new Error('controlled mid-batch failure');
    }, { isolationLevel: 'Serializable', timeout: 30000 }), /controlled mid-batch failure/);
    const after = await db.item.findMany({ where: { id: { in: ids } }, include: { aliases: true }, orderBy: { id: 'asc' } });
    assert.deepEqual(after, before);
  } finally { await db.$disconnect(); }
});
