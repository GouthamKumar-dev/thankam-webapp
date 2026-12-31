import type { Prisma, PrismaClient } from '@prisma/client';
import { normalizeItemSearch } from '../src/modules/items/item-name-normalization';
import { approvedSeedName } from './approved-naming';

/** Narrow seed compatibility: never merge two existing rows or overwrite their metadata. */
export async function seedApprovedName(db: PrismaClient, categoryId: string, categoryPath: string, item: { name: string; description?: string; unit?: string; imageUrl?: string }) {
  const approved = approvedSeedName(categoryPath, item.name);
  if (!approved) return false;
  await db.$transaction(async (tx: Prisma.TransactionClient) => {
    const matches = await tx.item.findMany({ where: { categoryId, name: { in: [approved.oldName, approved.newName] } } });
    if (matches.length > 1) throw new Error(`Ambiguous approved seed names in ${categoryPath}: ${approved.oldName} / ${approved.newName}`);
    const current = matches[0];
    const row = current ? (current.name === approved.oldName ? await tx.item.update({ where: { id: current.id, name: approved.oldName }, data: { name: approved.newName } }) : current) : await tx.item.create({ data: { categoryId, name: approved.newName, description: item.description, unit: item.unit, imageUrl: item.imageUrl } });
    await tx.itemAlias.upsert({ where: { itemId_normalizedAlias: { itemId: row.id, normalizedAlias: normalizeItemSearch(approved.oldName) } }, create: { itemId: row.id, alias: approved.oldName, normalizedAlias: normalizeItemSearch(approved.oldName) }, update: {} });
  }, { isolationLevel: 'Serializable' });
  return true;
}
