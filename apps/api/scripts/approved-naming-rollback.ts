import type { Prisma } from '@prisma/client';

/** Conditional inverse intended for a separately authorized future rollback. No CLI applies it. */
export async function rollbackApprovedName(tx: Prisma.TransactionClient, entry: any) {
  const item = await tx.item.findUniqueOrThrow({ where: { id: entry.itemId } });
  if (JSON.stringify(item) !== JSON.stringify(entry.expectedPostState)) throw new Error('Item changed since reconciliation; rollback blocked');
  const currentAliases = await tx.itemAlias.findMany({ where: { itemId: entry.itemId }, orderBy: { id: 'asc' } });
  const previousIds = new Set((entry.preExistingAliases ?? []).map((alias: any) => alias.id));
  if ((entry.preExistingAliases ?? []).some((alias: any) => !currentAliases.some(value => JSON.stringify(value) === JSON.stringify(alias)))) throw new Error('A pre-existing alias changed; rollback blocked');
  const created = entry.createdAliasId ? currentAliases.find(alias => alias.id === entry.createdAliasId && alias.alias === entry.originalName) : null;
  if (entry.createdAliasId && !created) throw new Error('Created alias changed; rollback blocked');
  if (currentAliases.some(alias => !previousIds.has(alias.id) && alias.id !== entry.createdAliasId)) throw new Error('Aliases changed since reconciliation; rollback blocked');
  await tx.item.update({ where: { id: item.id, name: entry.appliedName, updatedAt: item.updatedAt }, data: { name: entry.originalName } });
  if (created) {
    const removed = await tx.itemAlias.deleteMany({ where: { id: created.id, itemId: item.id, alias: entry.originalName } });
    if (removed.count !== 1) throw new Error('Created alias could not be removed safely');
  }
}
