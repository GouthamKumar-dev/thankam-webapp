import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { config } from 'dotenv';
import { PrismaClient } from '@prisma/client';
import * as fs from 'fs';
import * as path from 'path';
import { rollbackApprovedName } from './approved-naming-rollback';

config({ path: '.env', quiet: true });
test('rollback-only inverse restores a name without generating a new alias and blocks stale state', async () => {
  const url = new URL(process.env.DATABASE_URL!); assert.equal(url.hostname, 'localhost'); assert.equal(url.pathname, '/thankam_events');
  const manifest = JSON.parse(fs.readFileSync(path.resolve('../../artifacts/phase-3b2/naming-rollback-manifest.json'), 'utf8'));
  assert.equal(manifest.status, 'COMMITTED'); const entry = manifest.items[0];
  const db = new PrismaClient(); const rollback = new Error('intentional rollback test');
  try {
    const before = await db.item.findUniqueOrThrow({ where: { id: entry.itemId }, include: { aliases: true } });
    await assert.rejects(db.$transaction(async tx => {
      await assert.rejects(rollbackApprovedName(tx, { ...entry, expectedPostState: { ...entry.expectedPostState, description: 'changed' } }), /changed since reconciliation/);
      await rollbackApprovedName(tx, entry);
      const temporary = await tx.item.findUniqueOrThrow({ where: { id: entry.itemId }, include: { aliases: true } });
      assert.equal(temporary.name, entry.originalName); assert.equal(temporary.aliases.some(alias => alias.id === entry.createdAliasId), false);
      assert.equal(temporary.aliases.some(alias => alias.alias === entry.appliedName), false);
      throw rollback;
    }, { isolationLevel: 'Serializable' }), error => error === rollback);
    assert.deepEqual(await db.item.findUniqueOrThrow({ where: { id: entry.itemId }, include: { aliases: true } }), before);
  } finally { await db.$disconnect(); }
});
