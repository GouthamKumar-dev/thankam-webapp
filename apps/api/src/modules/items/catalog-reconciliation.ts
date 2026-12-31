import { BadRequestException, ConflictException } from '@nestjs/common';
import {
  EventServiceCatalogCategory,
  EventServiceCatalogKind,
  Prisma,
  PrismaClient,
} from '@prisma/client';
import { normalizeItemSearch } from './item-name-normalization';

/**
 * Authoritative runtime capability flag for live-counter Food -> EventServiceCatalogItem conversion.
 * Remains false until per-counter customer portal discovery -> exact named request -> staff-visible
 * EventServiceCatalogItem identity workflow exists and is verified; manifests/flags cannot bypass it.
 */
export const CUSTOMER_PORTAL_EVENT_SERVICE_WORKFLOW_SUPPORTED = false;

const NON_FOOD_ROOT_NAMES = new Set([
  'Stage Decoration',
  'Seating & Furniture',
  'Audio & Visual',
  'Hospitality & Service',
  'Photography & Media',
]);

export type ReconciliationActionType =
  | 'KEEP'
  | 'RENAME_WITH_ALIAS'
  | 'MOVE_CATEGORY'
  | 'ADD_SECONDARY_VISIBILITY'
  | 'COMPOUND_UPDATE'
  | 'RETIRE_DUPLICATE_MERGE'
  | 'CONVERT_TO_LIVE_COUNTER';

export type ReconciliationApprovalStatus =
  | 'APPROVED'
  | 'PENDING'
  | 'PENDING_BUSINESS_APPROVAL'
  | 'REJECTED';

export interface CatalogReconciliationEntry {
  readonly itemId: string;
  readonly expectedCurrentName: string;
  readonly expectedCategoryId: string;
  readonly approvalStatus: ReconciliationApprovalStatus;
  readonly action: ReconciliationActionType;
  readonly approvedDisplayName?: string;
  readonly targetCategoryId?: string;
  readonly secondaryCategoryIds?: readonly string[];
  readonly removeSecondaryCategoryIds?: readonly string[];
  readonly survivorItemId?: string;
  readonly addSourceCategoryAsSecondaryVisibility?: boolean;
  readonly targetServiceCode?: string;
  readonly targetServiceName?: string;
  readonly targetServiceUnit?: string;
  readonly targetServiceDescription?: string;
  readonly counterType?: string;
  readonly preparationMethod?: string;
  readonly equipmentSummary?: string;
  readonly staffingSummary?: string;
  readonly linkedFoodItemIds?: readonly string[];
  readonly expectedMenuRefCount?: number;
  readonly expectedQuotationRefCount?: number;
  readonly expectedTemplateRefCount?: number;
  readonly expectedEventServiceRefCount?: number;
  readonly simulatedTarget?: boolean;
  readonly expectedCurrentUnit?: string | null;
  readonly approvedUnit?: string | null;
  readonly expectedCurrentDescription?: string | null;
  readonly approvedDescription?: string | null;
  readonly expectedCurrentImageUrl?: string | null;
  readonly approvedImageUrl?: string | null;
  readonly additionalAliases?: readonly string[];
  readonly contentConflictReason?: string;
  readonly requireCustomerPortalDiscovery?: boolean;
  readonly customerWorkflowBlockedReason?: string;
}

export interface CatalogReconciliationManifest {
  readonly manifestVersion: 1;
  readonly manifestId?: string;
  readonly approvedBy?: string;
  readonly approvedAt?: string;
  readonly approvalReference?: string;
  readonly dryRunOnly?: boolean;
  readonly entries: readonly CatalogReconciliationEntry[];
}

export interface ReconciliationApplyOptions {
  readonly requireApprovalMetadata?: boolean;
}

export interface EntryEvaluationResult {
  readonly itemId: string;
  readonly action: ReconciliationActionType;
  readonly status: 'READY' | 'ALREADY_APPLIED' | 'BLOCKED';
  readonly reason: string;
}

export interface ReconciliationRunResult {
  readonly mode: 'DRY_RUN' | 'APPLY';
  readonly committed: boolean;
  readonly readyCount: number;
  readonly appliedCount: number;
  readonly alreadyAppliedCount: number;
  readonly blockedCount: number;
  readonly entries: readonly EntryEvaluationResult[];
}

type CatNode = {
  id: string;
  name: string;
  parentId: string | null;
  childCount: number;
};

function assertValidManifestShape(manifest: CatalogReconciliationManifest): void {
  if (!manifest || manifest.manifestVersion !== 1 || !Array.isArray(manifest.entries) || manifest.entries.length === 0) {
    throw new BadRequestException('Reconciliation manifest must define manifestVersion=1 and at least one entry.');
  }
  const seenIds = new Set<string>();
  for (const entry of manifest.entries) {
    if (!entry || typeof entry.itemId !== 'string' || !entry.itemId.trim()) {
      throw new BadRequestException('Every reconciliation entry must specify a valid itemId.');
    }
    if (seenIds.has(entry.itemId)) {
      throw new BadRequestException(`Duplicate itemId "${entry.itemId}" in reconciliation manifest.`);
    }
    seenIds.add(entry.itemId);
  }
}

export function assertAllEntriesApproved(
  manifest: CatalogReconciliationManifest,
  options?: ReconciliationApplyOptions,
): void {
  assertValidManifestShape(manifest);
  if (manifest.dryRunOnly === true) {
    throw new BadRequestException(
      'Manifest is marked dryRunOnly=true. A dry run never authorizes catalog execution.',
    );
  }
  const simulatedEntry = manifest.entries.find(
    (e) =>
      e.simulatedTarget === true ||
      e.targetCategoryId?.startsWith('SIMULATED:') ||
      e.secondaryCategoryIds?.some((id) => id.startsWith('SIMULATED:')),
  );
  if (simulatedEntry) {
    throw new BadRequestException(
      `Manifest contains simulated category target on item ${simulatedEntry.itemId}. Simulated targets are never executable.`,
    );
  }
  if (options?.requireApprovalMetadata) {
    if (!manifest.approvedBy?.trim() || !manifest.approvalReference?.trim()) {
      throw new BadRequestException(
        'Executable reconciliation manifests require explicit approvedBy and approvalReference metadata.',
      );
    }
  }
  const unapproved = manifest.entries.filter((e) => e.approvalStatus !== 'APPROVED');
  if (unapproved.length > 0) {
    throw new BadRequestException(
      `Refusing unapproved reconciliation: ${unapproved.length} entr${unapproved.length === 1 ? 'y lacks' : 'ies lack'} explicit approvalStatus="APPROVED" (first: ${unapproved[0].itemId} = ${unapproved[0].approvalStatus}).`,
    );
  }
}

function buildIsFoodCategory(catById: Map<string, CatNode>) {
  return (catId: string): boolean => {
    const visited = new Set<string>();
    let cur = catById.get(catId);
    while (cur && !visited.has(cur.id)) {
      visited.add(cur.id);
      if (cur.name === 'Food') return true;
      if (NON_FOOD_ROOT_NAMES.has(cur.name)) return false;
      cur = cur.parentId ? catById.get(cur.parentId) : undefined;
    }
    return false;
  };
}

/**
 * Allows retaining direct `Food > SADYA` membership (where `SADYA` already holds canonical Sadya
 * dishes directly alongside its nested child) without loosening leaf checks for any other category.
 */
function isDirectFoodSadyaRetention(
  itemCategoryId: string,
  targetCategoryId: string,
  catById: Map<string, CatNode>,
): boolean {
  if (itemCategoryId !== targetCategoryId) return false;
  const targetCat = catById.get(targetCategoryId);
  if (!targetCat || targetCat.name !== 'SADYA' || !targetCat.parentId) return false;
  const parent = catById.get(targetCat.parentId);
  return Boolean(parent && parent.name === 'Food' && parent.parentId === null);
}

function resolveBatchConflicts(
  entries: readonly CatalogReconciliationEntry[],
): Map<string, string> {
  const blockedByBatch = new Map<string, string>();
  const retiredOrConvertedIds = new Set(
    entries
      .filter((e) => e.action === 'RETIRE_DUPLICATE_MERGE' || e.action === 'CONVERT_TO_LIVE_COUNTER')
      .map((e) => e.itemId),
  );

  for (const entry of entries) {
    if (entry.action === 'RETIRE_DUPLICATE_MERGE' && entry.survivorItemId) {
      if (retiredOrConvertedIds.has(entry.survivorItemId)) {
        blockedByBatch.set(
          entry.itemId,
          `Intra-batch conflict: designated survivor ${entry.survivorItemId} is also scheduled for retirement or conversion in this batch.`,
        );
      }
    }
    if (entry.action === 'CONVERT_TO_LIVE_COUNTER' && Array.isArray(entry.linkedFoodItemIds)) {
      const badLinked = entry.linkedFoodItemIds.find((fid) => retiredOrConvertedIds.has(fid));
      if (badLinked) {
        blockedByBatch.set(
          entry.itemId,
          `Intra-batch conflict: linkedFoodItemId ${badLinked} is scheduled for retirement or conversion in this batch.`,
        );
      }
    }
  }

  // Detect intra-batch target (categoryId + normalizedName) collisions among surviving items
  const claimedTargets = new Map<string, string>();
  for (const entry of entries) {
    if (entry.action === 'RETIRE_DUPLICATE_MERGE' || entry.action === 'CONVERT_TO_LIVE_COUNTER') {
      continue;
    }
    const targetCat = entry.targetCategoryId ?? entry.expectedCategoryId;
    const targetName = normalizeItemSearch(entry.approvedDisplayName ?? entry.expectedCurrentName);
    if (!targetCat || !targetName) continue;
    const sig = `${targetCat}::${targetName}`;
    const prior = claimedTargets.get(sig);
    if (prior && prior !== entry.itemId) {
      blockedByBatch.set(
        entry.itemId,
        `Intra-batch target name/category collision with entry ${prior} in category ${targetCat}.`,
      );
    } else {
      claimedTargets.set(sig, entry.itemId);
    }
  }

  return blockedByBatch;
}

async function countItemReferences(tx: any, itemId: string) {
  const [menuCount, quoteCount, templateCount, allServices] = await Promise.all([
    tx.menuItem.count({ where: { itemId } }),
    tx.quotationItem.count({ where: { itemId } }),
    typeof tx?.eventQuotationTemplateItem?.count === 'function'
      ? tx.eventQuotationTemplateItem.count({ where: { itemId } })
      : Promise.resolve(0),
    typeof tx?.eventServiceCatalogItem?.findMany === 'function'
      ? tx.eventServiceCatalogItem.findMany({
          select: { id: true, linkedFoodItemIds: true },
        })
      : Promise.resolve([]),
  ]);

  const serviceRefIds = (allServices as Array<{ id: string; linkedFoodItemIds: unknown }>)
    .filter((svc) => Array.isArray(svc.linkedFoodItemIds) && svc.linkedFoodItemIds.includes(itemId))
    .map((svc) => svc.id);

  return {
    menuCount,
    quoteCount,
    templateCount,
    serviceCount: serviceRefIds.length,
    serviceRefIds,
  };
}

function defaultLiveCounterCode(itemId: string, suppliedCode?: string): string {
  const clean = suppliedCode?.trim();
  return clean && clean.length > 0 ? clean : `converted-live-counter-${itemId}`;
}

const MERGE_LEDGER_SETTING_KEY = 'catalog_reconciliation_merge_ledger';
const CONVERSION_LEDGER_SETTING_KEY = 'catalog_reconciliation_conversion_ledger';

interface MergeLedgerRecord {
  survivorItemId: string;
  sourceName: string;
  sourceCategoryId: string;
  mergedAt: string;
  preMergeRefs: {
    menuCount: number;
    quoteCount: number;
    templateCount: number;
    serviceCount: number;
  };
}

interface ConversionLedgerRecord {
  eventServiceId: string;
  serviceCode: string;
  sourceName: string;
  sourceCategoryId: string;
  convertedAt: string;
  preConversionRefs: {
    menuCount: number;
    quoteCount: number;
    templateCount: number;
    serviceCount: number;
  };
}

async function readSettingMap<T>(tx: any, key: string): Promise<Record<string, T>> {
  if (typeof tx?.setting?.findUnique !== 'function') {
    return {};
  }
  const row = await tx.setting.findUnique({ where: { key } });
  if (!row || !row.value || typeof row.value !== 'object' || Array.isArray(row.value)) {
    return {};
  }
  return row.value as Record<string, T>;
}

async function readMergeLedger(tx: any): Promise<Record<string, MergeLedgerRecord>> {
  return readSettingMap<MergeLedgerRecord>(tx, MERGE_LEDGER_SETTING_KEY);
}

async function readConversionLedger(tx: any): Promise<Record<string, ConversionLedgerRecord>> {
  return readSettingMap<ConversionLedgerRecord>(tx, CONVERSION_LEDGER_SETTING_KEY);
}

async function recordMergeLedgerEntry(
  tx: any,
  sourceItemId: string,
  entry: MergeLedgerRecord,
): Promise<void> {
  if (typeof tx?.setting?.upsert !== 'function') {
    return;
  }
  const current = await readMergeLedger(tx);
  const next = { ...current, [sourceItemId]: entry };
  await tx.setting.upsert({
    where: { key: MERGE_LEDGER_SETTING_KEY },
    create: { key: MERGE_LEDGER_SETTING_KEY, value: next as unknown as Prisma.InputJsonValue },
    update: { value: next as unknown as Prisma.InputJsonValue },
  });
}

async function recordConversionLedgerEntry(
  tx: any,
  sourceItemId: string,
  entry: ConversionLedgerRecord,
): Promise<void> {
  if (typeof tx?.setting?.upsert !== 'function') {
    return;
  }
  const current = await readConversionLedger(tx);
  const next = { ...current, [sourceItemId]: entry };
  await tx.setting.upsert({
    where: { key: CONVERSION_LEDGER_SETTING_KEY },
    create: { key: CONVERSION_LEDGER_SETTING_KEY, value: next as unknown as Prisma.InputJsonValue },
    update: { value: next as unknown as Prisma.InputJsonValue },
  });
}

async function evaluateEntry(
  tx: any,
  entry: CatalogReconciliationEntry,
  catById: Map<string, CatNode>,
  isFoodCategory: (catId: string) => boolean,
  batchConflictReason?: string,
  mergeLedger: Record<string, MergeLedgerRecord> = {},
  retiredOrConvertedIds: Set<string> = new Set<string>(),
  conversionLedger: Record<string, ConversionLedgerRecord> = {},
): Promise<EntryEvaluationResult> {
  if (entry.approvalStatus !== 'APPROVED') {
    return {
      itemId: entry.itemId,
      action: entry.action,
      status: 'BLOCKED',
      reason: `Approval status is "${entry.approvalStatus}"; only APPROVED entries can execute.`,
    };
  }
  if (
    entry.simulatedTarget === true ||
    entry.targetCategoryId?.startsWith('SIMULATED:') ||
    entry.secondaryCategoryIds?.some((id) => id.startsWith('SIMULATED:'))
  ) {
    return {
      itemId: entry.itemId,
      action: entry.action,
      status: 'BLOCKED',
      reason: `Target category "${entry.targetCategoryId ?? '(secondary)'}" is a simulated placeholder and does not exist in the live database.`,
    };
  }
  if (batchConflictReason) {
    return {
      itemId: entry.itemId,
      action: entry.action,
      status: 'BLOCKED',
      reason: batchConflictReason,
    };
  }

  const item = await tx.item.findUnique({
    where: { id: entry.itemId },
    include: {
      aliases: true,
      secondaryCategories: true,
    },
  });
  if (!item) {
    return {
      itemId: entry.itemId,
      action: entry.action,
      status: 'BLOCKED',
      reason: 'Target item ID does not exist in database.',
    };
  }

  const refs = await countItemReferences(tx, item.id);

  const isRetriedMergeCheck = entry.action === 'RETIRE_DUPLICATE_MERGE' && !item.isActive;
  // Enforce expected reference counts across active operations (RETIRE_DUPLICATE_MERGE also verifies post-merge ledger refs on retries)
  if (!isRetriedMergeCheck && entry.expectedMenuRefCount !== undefined && refs.menuCount !== entry.expectedMenuRefCount) {
    return {
      itemId: entry.itemId,
      action: entry.action,
      status: 'BLOCKED',
      reason: `Saved-menu reference count drifted (expected ${entry.expectedMenuRefCount}, found ${refs.menuCount}).`,
    };
  }
  if (entry.expectedQuotationRefCount !== undefined && refs.quoteCount !== entry.expectedQuotationRefCount) {
    return {
      itemId: entry.itemId,
      action: entry.action,
      status: 'BLOCKED',
      reason: `Quotation-item reference count drifted (expected ${entry.expectedQuotationRefCount}, found ${refs.quoteCount}).`,
    };
  }
  if (!isRetriedMergeCheck && entry.expectedTemplateRefCount !== undefined && refs.templateCount !== entry.expectedTemplateRefCount) {
    return {
      itemId: entry.itemId,
      action: entry.action,
      status: 'BLOCKED',
      reason: `Template-item reference count drifted (expected ${entry.expectedTemplateRefCount}, found ${refs.templateCount}).`,
    };
  }
  if (!isRetriedMergeCheck && entry.expectedEventServiceRefCount !== undefined && refs.serviceCount !== entry.expectedEventServiceRefCount) {
    return {
      itemId: entry.itemId,
      action: entry.action,
      status: 'BLOCKED',
      reason: `Event-service reference count drifted (expected ${entry.expectedEventServiceRefCount}, found ${refs.serviceCount}).`,
    };
  }

  if (entry.action === 'KEEP') {
    if (!item.isActive || item.name !== entry.expectedCurrentName || item.categoryId !== entry.expectedCategoryId) {
      return {
        itemId: entry.itemId,
        action: entry.action,
        status: 'BLOCKED',
        reason: `Inventory drift for KEEP: expected active "${entry.expectedCurrentName}" in ${entry.expectedCategoryId}, found isActive=${item.isActive} "${item.name}" in ${item.categoryId}.`,
      };
    }
    return { itemId: entry.itemId, action: entry.action, status: 'ALREADY_APPLIED', reason: 'Verified intact.' };
  }

  if (entry.action === 'RENAME_WITH_ALIAS') {
    if (!item.isActive) {
      return { itemId: entry.itemId, action: entry.action, status: 'BLOCKED', reason: 'Cannot rename an inactive item.' };
    }
    const nextName = entry.approvedDisplayName?.trim();
    if (!nextName || !normalizeItemSearch(nextName)) {
      return { itemId: entry.itemId, action: entry.action, status: 'BLOCKED', reason: 'Missing valid approvedDisplayName.' };
    }
    if (item.categoryId !== entry.expectedCategoryId) {
      return { itemId: entry.itemId, action: entry.action, status: 'BLOCKED', reason: 'Item categoryId does not match expectedCategoryId.' };
    }
    const oldNorm = normalizeItemSearch(entry.expectedCurrentName);
    const hasHistAlias = item.aliases.some((a: any) => a.normalizedAlias === oldNorm);
    if (item.name === nextName && (oldNorm === normalizeItemSearch(nextName) || hasHistAlias)) {
      return { itemId: entry.itemId, action: entry.action, status: 'ALREADY_APPLIED', reason: 'Approved display name and historical alias already present.' };
    }
    if (item.name !== entry.expectedCurrentName) {
      return {
        itemId: entry.itemId,
        action: entry.action,
        status: 'BLOCKED',
        reason: `Name drifted: expected "${entry.expectedCurrentName}", found "${item.name}".`,
      };
    }
    const conflict = await tx.item.findFirst({
      where: { categoryId: item.categoryId, id: { not: item.id }, name: nextName },
      select: { id: true },
    });
    if (conflict) {
      return { itemId: entry.itemId, action: entry.action, status: 'BLOCKED', reason: `Target name "${nextName}" collides with existing item ${conflict.id} in same category.` };
    }
    return { itemId: entry.itemId, action: entry.action, status: 'READY', reason: `Ready to rename "${item.name}" -> "${nextName}".` };
  }

  if (entry.action === 'MOVE_CATEGORY') {
    if (!item.isActive) {
      return { itemId: entry.itemId, action: entry.action, status: 'BLOCKED', reason: 'Cannot move category of an inactive item.' };
    }
    if (!entry.targetCategoryId) {
      return { itemId: entry.itemId, action: entry.action, status: 'BLOCKED', reason: 'Missing targetCategoryId.' };
    }
    const targetCat = catById.get(entry.targetCategoryId);
    if (!targetCat || targetCat.childCount > 0) {
      return { itemId: entry.itemId, action: entry.action, status: 'BLOCKED', reason: 'Target category must exist and be a leaf category.' };
    }
    if (isFoodCategory(entry.expectedCategoryId) !== isFoodCategory(entry.targetCategoryId)) {
      return {
        itemId: entry.itemId,
        action: entry.action,
        status: 'BLOCKED',
        reason: 'Category move cannot cross between Food and non-Food branches.',
      };
    }
    if (item.categoryId === entry.targetCategoryId && item.name === entry.expectedCurrentName) {
      return { itemId: entry.itemId, action: entry.action, status: 'ALREADY_APPLIED', reason: 'Item is already in targetCategoryId.' };
    }
    if (item.categoryId !== entry.expectedCategoryId || item.name !== entry.expectedCurrentName) {
      return { itemId: entry.itemId, action: entry.action, status: 'BLOCKED', reason: 'Source item name or category drifted before move.' };
    }
    const conflict = await tx.item.findFirst({
      where: { categoryId: entry.targetCategoryId, id: { not: item.id }, name: item.name },
      select: { id: true },
    });
    if (conflict) {
      return { itemId: entry.itemId, action: entry.action, status: 'BLOCKED', reason: `Destination category already has item named "${item.name}" (${conflict.id}).` };
    }
    return { itemId: entry.itemId, action: entry.action, status: 'READY', reason: `Ready to move category to ${targetCat.name}.` };
  }

  if (entry.action === 'ADD_SECONDARY_VISIBILITY') {
    if (!item.isActive) {
      return { itemId: entry.itemId, action: entry.action, status: 'BLOCKED', reason: 'Cannot add secondary visibility to an inactive item.' };
    }
    const secIds = Array.from(new Set(entry.secondaryCategoryIds ?? []));
    if (secIds.length === 0) {
      return { itemId: entry.itemId, action: entry.action, status: 'BLOCKED', reason: 'No secondaryCategoryIds supplied.' };
    }
    if (item.name !== entry.expectedCurrentName || item.categoryId !== entry.expectedCategoryId) {
      return { itemId: entry.itemId, action: entry.action, status: 'BLOCKED', reason: 'Source item name or primary category drifted.' };
    }
    const existingSet = new Set(item.secondaryCategories.map((s: any) => s.categoryId));
    const itemIsFood = isFoodCategory(item.categoryId);
    for (const cid of secIds) {
      const cat = catById.get(cid);
      if (!cat || cat.childCount > 0 || cid === item.categoryId) {
        return { itemId: entry.itemId, action: entry.action, status: 'BLOCKED', reason: `Secondary category "${cid}" must be an existing distinct leaf category.` };
      }
      if (isFoodCategory(cid) !== itemIsFood) {
        return { itemId: entry.itemId, action: entry.action, status: 'BLOCKED', reason: `Secondary visibility category "${cid}" cannot cross between Food and non-Food branches.` };
      }
    }
    const missing = secIds.filter((cid) => !existingSet.has(cid));
    if (missing.length === 0) {
      return { itemId: entry.itemId, action: entry.action, status: 'ALREADY_APPLIED', reason: 'Secondary visibility links already present.' };
    }
    return { itemId: entry.itemId, action: entry.action, status: 'READY', reason: `Ready to add ${missing.length} secondary category visibility link(s).` };
  }

  if (entry.action === 'COMPOUND_UPDATE') {
    if (!item.isActive) {
      return { itemId: entry.itemId, action: entry.action, status: 'BLOCKED', reason: 'Cannot update an inactive item.' };
    }
    if (entry.contentConflictReason?.trim()) {
      return {
        itemId: entry.itemId,
        action: entry.action,
        status: 'BLOCKED',
        reason: entry.contentConflictReason.trim(),
      };
    }
    const nextName = entry.approvedDisplayName?.trim() || item.name;
    if (!normalizeItemSearch(nextName)) {
      return { itemId: entry.itemId, action: entry.action, status: 'BLOCKED', reason: 'Missing valid approvedDisplayName.' };
    }
    const nextCategoryId = entry.targetCategoryId ?? item.categoryId;
    const targetCat = catById.get(nextCategoryId);
    const directFoodSadyaOk = isDirectFoodSadyaRetention(item.categoryId, nextCategoryId, catById);
    if (!targetCat || (targetCat.childCount > 0 && !directFoodSadyaOk)) {
      return { itemId: entry.itemId, action: entry.action, status: 'BLOCKED', reason: 'Target category must exist and be a leaf category.' };
    }
    const expectedIsFood = isFoodCategory(entry.expectedCategoryId);
    if (isFoodCategory(nextCategoryId) !== expectedIsFood) {
      return {
        itemId: entry.itemId,
        action: entry.action,
        status: 'BLOCKED',
        reason: 'Compound update cannot cross between Food and non-Food branches.',
      };
    }

    const addSecIds = Array.from(new Set(entry.secondaryCategoryIds ?? [])).filter((cid) => cid !== nextCategoryId);
    const removeSecIds = Array.from(new Set(entry.removeSecondaryCategoryIds ?? []));
    for (const cid of addSecIds) {
      const cat = catById.get(cid);
      if (!cat || cat.childCount > 0) {
        return { itemId: entry.itemId, action: entry.action, status: 'BLOCKED', reason: `Secondary category "${cid}" must be an existing leaf category.` };
      }
      if (isFoodCategory(cid) !== expectedIsFood) {
        return { itemId: entry.itemId, action: entry.action, status: 'BLOCKED', reason: `Secondary category "${cid}" cannot cross between Food and non-Food branches.` };
      }
    }

    const nextUnit = entry.approvedUnit !== undefined ? entry.approvedUnit : (item.unit ?? null);
    const nextDescription = entry.approvedDescription !== undefined ? entry.approvedDescription : (item.description ?? null);
    const nextImageUrl = entry.approvedImageUrl !== undefined ? entry.approvedImageUrl : (item.imageUrl ?? null);

    if (
      entry.expectedCurrentUnit !== undefined &&
      (item.unit ?? null) !== nextUnit &&
      (item.unit ?? null) !== entry.expectedCurrentUnit
    ) {
      return {
        itemId: entry.itemId,
        action: entry.action,
        status: 'BLOCKED',
        reason: `Unit drifted: expected "${entry.expectedCurrentUnit}", found "${item.unit ?? null}".`,
      };
    }
    if (
      entry.expectedCurrentDescription !== undefined &&
      (item.description ?? null) !== nextDescription &&
      (item.description ?? null) !== entry.expectedCurrentDescription
    ) {
      return {
        itemId: entry.itemId,
        action: entry.action,
        status: 'BLOCKED',
        reason: 'Item description drifted before compound update.',
      };
    }
    if (
      entry.expectedCurrentImageUrl !== undefined &&
      (item.imageUrl ?? null) !== nextImageUrl &&
      (item.imageUrl ?? null) !== entry.expectedCurrentImageUrl
    ) {
      return {
        itemId: entry.itemId,
        action: entry.action,
        status: 'BLOCKED',
        reason: 'Item imageUrl drifted before compound update.',
      };
    }

    const existingSecSet = new Set(item.secondaryCategories.map((s: any) => s.categoryId));
    const oldNorm = normalizeItemSearch(entry.expectedCurrentName);
    const nextNorm = normalizeItemSearch(nextName);
    const needsAlias = oldNorm !== nextNorm;
    const hasHistAlias = item.aliases.some((a: any) => a.normalizedAlias === oldNorm);
    const extraAliases = Array.from(new Set((entry.additionalAliases ?? []).map((a) => a.trim()).filter(Boolean)));
    const extraAliasesPresent = extraAliases.every((a) => {
      const n = normalizeItemSearch(a);
      return !n || n === nextNorm || item.aliases.some((al: any) => al.normalizedAlias === n);
    });
    const nameMatchesFinal = item.name === nextName && (!needsAlias || hasHistAlias) && extraAliasesPresent;
    const catMatchesFinal = item.categoryId === nextCategoryId;
    const unitMatchesFinal = (item.unit ?? null) === nextUnit;
    const descMatchesFinal = (item.description ?? null) === nextDescription;
    const imageMatchesFinal = (item.imageUrl ?? null) === nextImageUrl;
    const secMatchesFinal =
      addSecIds.every((cid) => existingSecSet.has(cid)) &&
      removeSecIds.every((cid) => !existingSecSet.has(cid)) &&
      !existingSecSet.has(nextCategoryId);

    if (nameMatchesFinal && catMatchesFinal && unitMatchesFinal && descMatchesFinal && imageMatchesFinal && secMatchesFinal) {
      return { itemId: entry.itemId, action: entry.action, status: 'ALREADY_APPLIED', reason: 'Compound update already applied cleanly.' };
    }

    const sourceNameOk = item.name === entry.expectedCurrentName || item.name === nextName;
    const sourceCatOk = item.categoryId === entry.expectedCategoryId || item.categoryId === nextCategoryId;
    if (!sourceNameOk || !sourceCatOk) {
      return {
        itemId: entry.itemId,
        action: entry.action,
        status: 'BLOCKED',
        reason: `Item drifted before compound update: found "${item.name}" in ${item.categoryId}.`,
      };
    }

    const conflict = await tx.item.findFirst({
      where: { categoryId: nextCategoryId, id: { not: item.id }, name: nextName },
      select: { id: true },
    });
    if (conflict) {
      return {
        itemId: entry.itemId,
        action: entry.action,
        status: 'BLOCKED',
        reason: `Target "${nextName}" in category ${targetCat.name} collides with existing item ${conflict.id}.`,
      };
    }

    return {
      itemId: entry.itemId,
      action: entry.action,
      status: 'READY',
      reason: `Ready for compound update ("${item.name}" -> "${nextName}", category ${targetCat.name}).`,
    };
  }

  if (entry.action === 'RETIRE_DUPLICATE_MERGE') {
    const hasExplicitCounts =
      Number.isInteger(entry.expectedMenuRefCount) &&
      (entry.expectedMenuRefCount as number) >= 0 &&
      Number.isInteger(entry.expectedQuotationRefCount) &&
      (entry.expectedQuotationRefCount as number) >= 0 &&
      Number.isInteger(entry.expectedTemplateRefCount) &&
      (entry.expectedTemplateRefCount as number) >= 0 &&
      Number.isInteger(entry.expectedEventServiceRefCount) &&
      (entry.expectedEventServiceRefCount as number) >= 0;
    if (!hasExplicitCounts) {
      return {
        itemId: entry.itemId,
        action: entry.action,
        status: 'BLOCKED',
        reason:
          'RETIRE_DUPLICATE_MERGE requires explicit non-negative expectedMenuRefCount, expectedQuotationRefCount, expectedTemplateRefCount, and expectedEventServiceRefCount.',
      };
    }
    if (!entry.survivorItemId || entry.survivorItemId === entry.itemId) {
      return { itemId: entry.itemId, action: entry.action, status: 'BLOCKED', reason: 'Valid distinct survivorItemId is required for RETIRE_DUPLICATE_MERGE.' };
    }
    const survivor = await tx.item.findUnique({
      where: { id: entry.survivorItemId },
      include: { aliases: true, secondaryCategories: true },
    });
    if (!survivor || !survivor.isActive) {
      return { itemId: entry.itemId, action: entry.action, status: 'BLOCKED', reason: 'Survivor item must exist and be active.' };
    }
    if (isFoodCategory(item.categoryId) !== isFoodCategory(survivor.categoryId)) {
      return {
        itemId: entry.itemId,
        action: entry.action,
        status: 'BLOCKED',
        reason: 'Duplicate merge cannot cross between Food and non-Food branches.',
      };
    }
    if (entry.addSourceCategoryAsSecondaryVisibility && entry.expectedCategoryId !== survivor.categoryId) {
      const srcCat = catById.get(entry.expectedCategoryId);
      if (!srcCat || srcCat.childCount > 0 || isFoodCategory(srcCat.id) !== isFoodCategory(survivor.categoryId)) {
        return {
          itemId: entry.itemId,
          action: entry.action,
          status: 'BLOCKED',
          reason: 'Source category is not eligible as same-branch leaf secondary visibility on survivor.',
        };
      }
    }

    if (!item.isActive) {
      // Strictly verify exact intended survivor provenance via internal merge ledger rather than inferring from name/alias alone
      if (item.name !== entry.expectedCurrentName || item.categoryId !== entry.expectedCategoryId) {
        return {
          itemId: entry.itemId,
          action: entry.action,
          status: 'BLOCKED',
          reason: 'Inactive source item does not match expectedCurrentName/expectedCategoryId; refusing to assume prior merge.',
        };
      }
      if (refs.menuCount > 0 || refs.templateCount > 0 || refs.serviceCount > 0 || item.secondaryCategories.length > 0) {
        return {
          itemId: entry.itemId,
          action: entry.action,
          status: 'BLOCKED',
          reason: 'Source item is inactive but still retains unmigrated menu/template/service/visibility links.',
        };
      }
      const ledgerRecord = mergeLedger[item.id];
      if (!ledgerRecord || ledgerRecord.survivorItemId !== survivor.id) {
        return {
          itemId: entry.itemId,
          action: entry.action,
          status: 'BLOCKED',
          reason: `Source item is inactive without recorded merge-ledger provenance confirming exact survivor ${survivor.id}.`,
        };
      }
      if (
        ledgerRecord.sourceName !== entry.expectedCurrentName ||
        ledgerRecord.sourceCategoryId !== entry.expectedCategoryId ||
        ledgerRecord.preMergeRefs.menuCount !== entry.expectedMenuRefCount ||
        ledgerRecord.preMergeRefs.quoteCount !== entry.expectedQuotationRefCount ||
        ledgerRecord.preMergeRefs.templateCount !== entry.expectedTemplateRefCount ||
        ledgerRecord.preMergeRefs.serviceCount !== entry.expectedEventServiceRefCount
      ) {
        return {
          itemId: entry.itemId,
          action: entry.action,
          status: 'BLOCKED',
          reason: 'Recorded merge-ledger provenance does not match expected source details or pre-merge reference counts.',
        };
      }
      const srcNorm = normalizeItemSearch(item.name);
      const survNorm = normalizeItemSearch(survivor.name);
      const hasAlias = srcNorm === survNorm || survivor.aliases.some((a: any) => a.normalizedAlias === srcNorm);
      if (!hasAlias) {
        return {
          itemId: entry.itemId,
          action: entry.action,
          status: 'BLOCKED',
          reason: `Source item is inactive, but intended survivor ${survivor.id} does not hold historical alias "${item.name}".`,
        };
      }
      return {
        itemId: entry.itemId,
        action: entry.action,
        status: 'ALREADY_APPLIED',
        reason: `Verified via merge ledger as already merged into canonical survivor ${survivor.id} ("${survivor.name}") and retired.`,
      };
    }

    if (item.name !== entry.expectedCurrentName || item.categoryId !== entry.expectedCategoryId) {
      return { itemId: entry.itemId, action: entry.action, status: 'BLOCKED', reason: 'Duplicate source item drifted before merge.' };
    }
    if (entry.expectedCurrentUnit !== undefined && (item.unit ?? null) !== entry.expectedCurrentUnit) {
      return { itemId: entry.itemId, action: entry.action, status: 'BLOCKED', reason: 'Duplicate source item unit drifted before merge.' };
    }
    if (entry.expectedCurrentDescription !== undefined && (item.description ?? null) !== entry.expectedCurrentDescription) {
      return { itemId: entry.itemId, action: entry.action, status: 'BLOCKED', reason: 'Duplicate source item description drifted before merge.' };
    }
    if (entry.expectedCurrentImageUrl !== undefined && (item.imageUrl ?? null) !== entry.expectedCurrentImageUrl) {
      return { itemId: entry.itemId, action: entry.action, status: 'BLOCKED', reason: 'Duplicate source item imageUrl drifted before merge.' };
    }
    if (entry.contentConflictReason?.trim()) {
      return { itemId: entry.itemId, action: entry.action, status: 'BLOCKED', reason: entry.contentConflictReason.trim() };
    }
    return {
      itemId: entry.itemId,
      action: entry.action,
      status: 'READY',
      reason: `Ready to merge duplicate "${item.name}" into canonical survivor ${survivor.id} ("${survivor.name}") and retire duplicate row.`,
    };
  }

  if (entry.action === 'CONVERT_TO_LIVE_COUNTER') {
    const hasExplicitCounts =
      Number.isInteger(entry.expectedMenuRefCount) &&
      (entry.expectedMenuRefCount as number) >= 0 &&
      Number.isInteger(entry.expectedQuotationRefCount) &&
      (entry.expectedQuotationRefCount as number) >= 0 &&
      Number.isInteger(entry.expectedTemplateRefCount) &&
      (entry.expectedTemplateRefCount as number) >= 0 &&
      Number.isInteger(entry.expectedEventServiceRefCount) &&
      (entry.expectedEventServiceRefCount as number) >= 0;
    if (!hasExplicitCounts) {
      return {
        itemId: entry.itemId,
        action: entry.action,
        status: 'BLOCKED',
        reason:
          'CONVERT_TO_LIVE_COUNTER requires explicit non-negative expectedMenuRefCount, expectedQuotationRefCount, expectedTemplateRefCount, and expectedEventServiceRefCount.',
      };
    }

    const code = defaultLiveCounterCode(item.id, entry.targetServiceCode);
    const serviceName = entry.targetServiceName?.trim() || item.name;
    if (!normalizeItemSearch(serviceName)) {
      return { itemId: entry.itemId, action: entry.action, status: 'BLOCKED', reason: 'Valid targetServiceName is required for live-counter conversion.' };
    }
    const existingService = typeof tx?.eventServiceCatalogItem?.findFirst === 'function'
      ? await tx.eventServiceCatalogItem.findFirst({ where: { code } })
      : null;

    if (!item.isActive) {
      const convRecord = conversionLedger[item.id];
      const ledgerMatches =
        convRecord &&
        existingService &&
        convRecord.eventServiceId === existingService.id &&
        convRecord.serviceCode === code &&
        convRecord.sourceName === entry.expectedCurrentName &&
        convRecord.sourceCategoryId === entry.expectedCategoryId &&
        convRecord.preConversionRefs?.menuCount === entry.expectedMenuRefCount &&
        convRecord.preConversionRefs?.quoteCount === entry.expectedQuotationRefCount &&
        convRecord.preConversionRefs?.templateCount === entry.expectedTemplateRefCount &&
        convRecord.preConversionRefs?.serviceCount === entry.expectedEventServiceRefCount;
      if (
        existingService &&
        existingService.isActive &&
        ledgerMatches &&
        item.name === entry.expectedCurrentName &&
        item.categoryId === entry.expectedCategoryId &&
        refs.menuCount === 0 &&
        refs.templateCount === 0 &&
        refs.serviceCount === 0 &&
        item.secondaryCategories.length === 0
      ) {
        return {
          itemId: entry.itemId,
          action: entry.action,
          status: 'ALREADY_APPLIED',
          reason: `Verified via conversion ledger as already converted to EventServiceCatalogItem ${existingService.id} (${code}).`,
        };
      }
      return {
        itemId: entry.itemId,
        action: entry.action,
        status: 'BLOCKED',
        reason: 'Source item is already inactive without a matching verified EventServiceCatalogItem conversion provenance.',
      };
    }

    if (item.name !== entry.expectedCurrentName || item.categoryId !== entry.expectedCategoryId) {
      return { itemId: entry.itemId, action: entry.action, status: 'BLOCKED', reason: 'Source live-counter item drifted before conversion.' };
    }
    if (entry.expectedCurrentUnit !== undefined && (item.unit ?? null) !== entry.expectedCurrentUnit) {
      return { itemId: entry.itemId, action: entry.action, status: 'BLOCKED', reason: 'Source live-counter item unit drifted before conversion.' };
    }
    if (entry.expectedCurrentDescription !== undefined && (item.description ?? null) !== entry.expectedCurrentDescription) {
      return { itemId: entry.itemId, action: entry.action, status: 'BLOCKED', reason: 'Source live-counter item description drifted before conversion.' };
    }
    if (entry.expectedCurrentImageUrl !== undefined && (item.imageUrl ?? null) !== entry.expectedCurrentImageUrl) {
      return { itemId: entry.itemId, action: entry.action, status: 'BLOCKED', reason: 'Source live-counter item imageUrl drifted before conversion.' };
    }
    if (!isFoodCategory(item.categoryId)) {
      return { itemId: entry.itemId, action: entry.action, status: 'BLOCKED', reason: 'Only Food catalog items can be converted via CONVERT_TO_LIVE_COUNTER.' };
    }
    if (refs.menuCount > 0 || refs.quoteCount > 0 || refs.templateCount > 0 || refs.serviceCount > 0) {
      return {
        itemId: entry.itemId,
        action: entry.action,
        status: 'BLOCKED',
        reason: `Conversion blocked: retiring Food item would strand ${refs.menuCount} saved menu(s), ${refs.quoteCount} quotation item(s), ${refs.templateCount} template(s), and ${refs.serviceCount} event service link(s).`,
      };
    }

    // Validate optional explicitly approved linkedFoodItemIds (never auto-bundled)
    const linkedIds = Array.from(new Set((entry.linkedFoodItemIds ?? []).map((x) => x.trim()).filter(Boolean)));
    if (linkedIds.includes(item.id)) {
      return { itemId: entry.itemId, action: entry.action, status: 'BLOCKED', reason: 'Converted live counter cannot link to itself.' };
    }
    if (linkedIds.length > 0) {
      const linkedRows = await tx.item.findMany({
        where: { id: { in: linkedIds }, isActive: true },
        select: { id: true, categoryId: true },
      });
      if (linkedRows.length !== linkedIds.length || linkedRows.some((r: any) => !isFoodCategory(r.categoryId))) {
        return { itemId: entry.itemId, action: entry.action, status: 'BLOCKED', reason: 'All linkedFoodItemIds must be active Food items.' };
      }
    }

    if (existingService) {
      return {
        itemId: entry.itemId,
        action: entry.action,
        status: 'BLOCKED',
        reason: `Target service code "${code}" already exists on an active item.`,
      };
    }

    if (entry.customerWorkflowBlockedReason?.trim()) {
      return {
        itemId: entry.itemId,
        action: entry.action,
        status: 'BLOCKED',
        reason: entry.customerWorkflowBlockedReason.trim(),
      };
    }

    // Hard unconditional customer-workflow gate: block live Food conversion regardless of remaining
    // sibling items in category or requireCustomerPortalDiscovery=false/omitted until per-counter
    // customer portal discovery -> exact named request -> staff-visible identity exists for services.
    if (!CUSTOMER_PORTAL_EVENT_SERVICE_WORKFLOW_SUPPORTED) {
      const excludeIds = Array.from(new Set([item.id, ...retiredOrConvertedIds]));
      const remainingActiveInCategory = await tx.item.count({
        where: {
          categoryId: item.categoryId,
          isActive: true,
          id: { notIn: excludeIds },
        },
      });
      const leafNote =
        remainingActiveInCategory === 0
          ? `Retiring "${item.name}" also empties category ${item.categoryId} (hidden by CategoriesService.findPublicTree).`
          : `${remainingActiveInCategory} unrelated item(s) remain in category ${item.categoryId}, but per-counter customer portal discovery -> request -> staff workflow is unavailable once "${item.name}" is retired.`;
      return {
        itemId: entry.itemId,
        action: entry.action,
        status: 'BLOCKED',
        reason: `Customer portal workflow blocked: no public EventServiceCatalogItem discovery/request pathway exists to preserve "${item.name}" for customer requests and staff review. ${leafNote}`,
      };
    }

    return {
      itemId: entry.itemId,
      action: entry.action,
      status: 'READY',
      reason: `Ready to convert "${item.name}" to pricing-free EventServiceCatalogItem (${code}) and retire placeholder Food item.`,
    };
  }

  return { itemId: entry.itemId, action: entry.action, status: 'BLOCKED', reason: `Unsupported action: ${entry.action}` };
}

async function loadCategoryLookup(tx: any): Promise<Map<string, CatNode>> {
  const cats = await tx.category.findMany({
    select: { id: true, name: true, parentId: true, _count: { select: { children: true } } },
  });
  return new Map<string, CatNode>(
    cats.map((c: any) => [c.id, { id: c.id, name: c.name, parentId: c.parentId, childCount: c._count.children }]),
  );
}

export async function dryRunCatalogReconciliation(
  prisma: PrismaClient | any,
  manifest: CatalogReconciliationManifest,
): Promise<ReconciliationRunResult> {
  assertValidManifestShape(manifest);
  const [catById, mergeLedger, conversionLedger] = await Promise.all([
    loadCategoryLookup(prisma),
    readMergeLedger(prisma),
    readConversionLedger(prisma),
  ]);
  const isFoodCategory = buildIsFoodCategory(catById);
  const batchConflicts = resolveBatchConflicts(manifest.entries);
  const retiredOrConvertedIds = new Set(
    manifest.entries
      .filter((e) => e.action === 'RETIRE_DUPLICATE_MERGE' || e.action === 'CONVERT_TO_LIVE_COUNTER')
      .map((e) => e.itemId),
  );
  const entries: EntryEvaluationResult[] = [];
  for (const entry of manifest.entries) {
    entries.push(
      await evaluateEntry(
        prisma,
        entry,
        catById,
        isFoodCategory,
        batchConflicts.get(entry.itemId),
        mergeLedger,
        retiredOrConvertedIds,
        conversionLedger,
      ),
    );
  }
  return {
    mode: 'DRY_RUN',
    committed: false,
    readyCount: entries.filter((e) => e.status === 'READY').length,
    appliedCount: 0,
    alreadyAppliedCount: entries.filter((e) => e.status === 'ALREADY_APPLIED').length,
    blockedCount: entries.filter((e) => e.status === 'BLOCKED').length,
    entries,
  };
}

export async function applyApprovedCatalogReconciliation(
  prisma: PrismaClient | any,
  manifest: CatalogReconciliationManifest,
  options?: ReconciliationApplyOptions,
): Promise<ReconciliationRunResult> {
  assertAllEntriesApproved(manifest, options);

  return prisma.$transaction(
    async (tx: any) => {
      const [catById, mergeLedger, conversionLedger] = await Promise.all([
        loadCategoryLookup(tx),
        readMergeLedger(tx),
        readConversionLedger(tx),
      ]);
      const isFoodCategory = buildIsFoodCategory(catById);
      const batchConflicts = resolveBatchConflicts(manifest.entries);
      const retiredOrConvertedIds = new Set(
        manifest.entries
          .filter((e) => e.action === 'RETIRE_DUPLICATE_MERGE' || e.action === 'CONVERT_TO_LIVE_COUNTER')
          .map((e) => e.itemId),
      );
      const evaluated: EntryEvaluationResult[] = [];
      for (const entry of manifest.entries) {
        evaluated.push(
          await evaluateEntry(
            tx,
            entry,
            catById,
            isFoodCategory,
            batchConflicts.get(entry.itemId),
            mergeLedger,
            retiredOrConvertedIds,
            conversionLedger,
          ),
        );
      }

      const blocked = evaluated.filter((e) => e.status === 'BLOCKED');
      if (blocked.length > 0) {
        throw new ConflictException({
          statusCode: 409,
          code: 'RECONCILIATION_BLOCKED',
          message: `Reconciliation aborted without writes: ${blocked.length} entry/entries blocked (first: ${blocked[0].itemId} — ${blocked[0].reason}).`,
          blocked,
        });
      }

      const finalEntries: EntryEvaluationResult[] = [];
      let appliedCount = 0;
      let alreadyAppliedCount = 0;

      for (let idx = 0; idx < manifest.entries.length; idx++) {
        const entry = manifest.entries[idx];
        const statusRes = evaluated[idx];
        if (statusRes.status === 'ALREADY_APPLIED') {
          alreadyAppliedCount++;
          finalEntries.push(statusRes);
          continue;
        }

        if (entry.action === 'RENAME_WITH_ALIAS') {
          const item = await tx.item.findUniqueOrThrow({ where: { id: entry.itemId } });
          const nextName = entry.approvedDisplayName!.trim();
          const oldNorm = normalizeItemSearch(item.name);
          const nextNorm = normalizeItemSearch(nextName);
          await tx.itemAlias.deleteMany({ where: { itemId: item.id, normalizedAlias: nextNorm } });
          if (oldNorm && oldNorm !== nextNorm) {
            await tx.itemAlias.createMany({
              data: [{ itemId: item.id, alias: item.name, normalizedAlias: oldNorm }],
              skipDuplicates: true,
            });
          }
          await tx.item.update({ where: { id: item.id }, data: { name: nextName } });
          appliedCount++;
          finalEntries.push({ ...statusRes, reason: `Renamed "${item.name}" -> "${nextName}" with historical alias preserved.` });
        } else if (entry.action === 'MOVE_CATEGORY') {
          await tx.item.update({
            where: { id: entry.itemId },
            data: { categoryId: entry.targetCategoryId! },
          });
          await tx.itemCategoryVisibility.deleteMany({
            where: { itemId: entry.itemId, categoryId: entry.targetCategoryId! },
          });
          appliedCount++;
          finalEntries.push({ ...statusRes, reason: `Moved primary categoryId to ${entry.targetCategoryId}.` });
        } else if (entry.action === 'ADD_SECONDARY_VISIBILITY') {
          const secIds = Array.from(new Set(entry.secondaryCategoryIds ?? []));
          await tx.itemCategoryVisibility.createMany({
            data: secIds.map((categoryId, orderIdx) => ({
              itemId: entry.itemId,
              categoryId,
              sortOrder: orderIdx,
            })),
            skipDuplicates: true,
          });
          appliedCount++;
          finalEntries.push({ ...statusRes, reason: `Added secondary visibility to ${secIds.length} category(s).` });
        } else if (entry.action === 'COMPOUND_UPDATE') {
          const item = await tx.item.findUniqueOrThrow({ where: { id: entry.itemId } });
          const nextName = entry.approvedDisplayName?.trim() || item.name;
          const nextCategoryId = entry.targetCategoryId ?? item.categoryId;
          const oldNorm = normalizeItemSearch(item.name);
          const nextNorm = normalizeItemSearch(nextName);

          const aliasRowsToCreate: Array<{ itemId: string; alias: string; normalizedAlias: string }> = [];
          await tx.itemAlias.deleteMany({ where: { itemId: item.id, normalizedAlias: nextNorm } });
          if (item.name !== nextName && oldNorm && oldNorm !== nextNorm) {
            aliasRowsToCreate.push({ itemId: item.id, alias: item.name, normalizedAlias: oldNorm });
          }
          for (const extra of entry.additionalAliases ?? []) {
            const cleanExtra = extra.trim();
            const extraNorm = normalizeItemSearch(cleanExtra);
            if (cleanExtra && extraNorm && extraNorm !== nextNorm) {
              aliasRowsToCreate.push({ itemId: item.id, alias: cleanExtra, normalizedAlias: extraNorm });
            }
          }
          if (aliasRowsToCreate.length > 0) {
            await tx.itemAlias.createMany({
              data: aliasRowsToCreate,
              skipDuplicates: true,
            });
          }

          await tx.item.update({
            where: { id: item.id },
            data: {
              name: nextName,
              categoryId: nextCategoryId,
              ...(entry.approvedUnit !== undefined ? { unit: entry.approvedUnit } : {}),
              ...(entry.approvedDescription !== undefined ? { description: entry.approvedDescription } : {}),
              ...(entry.approvedImageUrl !== undefined ? { imageUrl: entry.approvedImageUrl } : {}),
            },
          });

          const removeSec = Array.from(new Set([...(entry.removeSecondaryCategoryIds ?? []), nextCategoryId]));
          if (removeSec.length > 0) {
            await tx.itemCategoryVisibility.deleteMany({
              where: { itemId: item.id, categoryId: { in: removeSec } },
            });
          }

          const addSec = Array.from(new Set(entry.secondaryCategoryIds ?? [])).filter(
            (cid) => cid !== nextCategoryId,
          );
          if (addSec.length > 0) {
            await tx.itemCategoryVisibility.createMany({
              data: addSec.map((categoryId, orderIdx) => ({
                itemId: item.id,
                categoryId,
                sortOrder: orderIdx,
              })),
              skipDuplicates: true,
            });
          }

          appliedCount++;
          finalEntries.push({
            ...statusRes,
            reason: `Applied compound update ("${nextName}", category ${nextCategoryId}, +${addSec.length} visibility).`,
          });
        } else if (entry.action === 'RETIRE_DUPLICATE_MERGE') {
          const source = await tx.item.findUniqueOrThrow({
            where: { id: entry.itemId },
            include: { aliases: true, secondaryCategories: true },
          });
          const preMergeRefs = await countItemReferences(tx, source.id);
          const survivor = await tx.item.findUniqueOrThrow({ where: { id: entry.survivorItemId! } });
          if (!survivor.isActive) {
            throw new ConflictException(`Survivor ${survivor.id} is no longer active during execution.`);
          }
          const survivorNorm = normalizeItemSearch(survivor.name);

          // 1. Remap saved menu links safely without violating @@unique([menuId, itemId])
          const sourceMenuLinks = await tx.menuItem.findMany({ where: { itemId: source.id } });
          for (const link of sourceMenuLinks) {
            const existingSurvivorLink = await tx.menuItem.findUnique({
              where: { menuId_itemId: { menuId: link.menuId, itemId: survivor.id } },
            });
            if (existingSurvivorLink) {
              await tx.menuItem.delete({ where: { id: link.id } });
            } else {
              await tx.menuItem.update({
                where: { id: link.id },
                data: { itemId: survivor.id },
              });
            }
          }

          // 2. Remap reusable quotation template item links (never altering historical QuotationItem or AgreementRevisions)
          if (typeof tx?.eventQuotationTemplateItem?.updateMany === 'function') {
            await tx.eventQuotationTemplateItem.updateMany({
              where: { itemId: source.id },
              data: { itemId: survivor.id },
            });
          }

          // 3. Remap EventServiceCatalogItem.linkedFoodItemIds references cleanly (deduplicated)
          if (typeof tx?.eventServiceCatalogItem?.findMany === 'function') {
            const svcs = await tx.eventServiceCatalogItem.findMany({
              select: { id: true, linkedFoodItemIds: true },
            });
            for (const svc of svcs) {
              if (!Array.isArray(svc.linkedFoodItemIds) || !svc.linkedFoodItemIds.includes(source.id)) {
                continue;
              }
              const remapped = Array.from(
                new Set(svc.linkedFoodItemIds.map((fid: string) => (fid === source.id ? survivor.id : fid))),
              );
              await tx.eventServiceCatalogItem.update({
                where: { id: svc.id },
                data: { linkedFoodItemIds: remapped as unknown as Prisma.InputJsonValue },
              });
            }
          }

          // 4. Preserve source name and aliases on canonical survivor
          const aliasesToTransfer = [
            { alias: source.name, normalizedAlias: normalizeItemSearch(source.name) },
            ...source.aliases.map((a: any) => ({ alias: a.alias, normalizedAlias: a.normalizedAlias })),
          ].filter((a) => a.normalizedAlias && a.normalizedAlias !== survivorNorm);
          if (aliasesToTransfer.length > 0) {
            await tx.itemAlias.createMany({
              data: aliasesToTransfer.map((a) => ({
                itemId: survivor.id,
                alias: a.alias,
                normalizedAlias: a.normalizedAlias,
              })),
              skipDuplicates: true,
            });
          }

          // 5. Transfer valid same-branch leaf secondary visibility cleanly
          const secTargets = new Set<string>(
            source.secondaryCategories.map((s: any) => s.categoryId),
          );
          if (entry.addSourceCategoryAsSecondaryVisibility && source.categoryId !== survivor.categoryId) {
            const srcCat = catById.get(source.categoryId);
            if (srcCat && srcCat.childCount === 0 && isFoodCategory(srcCat.id) === isFoodCategory(survivor.categoryId)) {
              secTargets.add(source.categoryId);
            }
          }
          secTargets.delete(survivor.categoryId);
          if (secTargets.size > 0) {
            await tx.itemCategoryVisibility.createMany({
              data: Array.from(secTargets).map((categoryId, i) => ({
                itemId: survivor.id,
                categoryId,
                sortOrder: i,
              })),
              skipDuplicates: true,
            });
          }

          // 6. Never discard unique imageUrl/description on survivor when absent; retire duplicate cleanly
          const survivorCarryData: { imageUrl?: string; description?: string } = {};
          if (!survivor.imageUrl && source.imageUrl) {
            survivorCarryData.imageUrl = source.imageUrl;
          }
          if (!survivor.description && source.description) {
            survivorCarryData.description = source.description;
          }
          if (Object.keys(survivorCarryData).length > 0) {
            await tx.item.update({ where: { id: survivor.id }, data: survivorCarryData });
          }

          await tx.itemCategoryVisibility.deleteMany({ where: { itemId: source.id } });
          await tx.item.update({ where: { id: source.id }, data: { isActive: false } });
          await recordMergeLedgerEntry(tx, source.id, {
            survivorItemId: survivor.id,
            sourceName: source.name,
            sourceCategoryId: source.categoryId,
            mergedAt: new Date().toISOString(),
            preMergeRefs: {
              menuCount: preMergeRefs.menuCount,
              quoteCount: preMergeRefs.quoteCount,
              templateCount: preMergeRefs.templateCount,
              serviceCount: preMergeRefs.serviceCount,
            },
          });
          appliedCount++;
          finalEntries.push({
            ...statusRes,
            reason: `Merged duplicate "${source.name}" into canonical survivor ${survivor.id}, remapped menus/templates/services, and retired duplicate row.`,
          });
        } else if (entry.action === 'CONVERT_TO_LIVE_COUNTER') {
          const item = await tx.item.findUniqueOrThrow({ where: { id: entry.itemId } });
          const preConversionRefs = await countItemReferences(tx, item.id);
          const code = defaultLiveCounterCode(item.id, entry.targetServiceCode);
          const serviceName = entry.targetServiceName?.trim() || item.name;
          const linkedFoodItemIds = Array.from(
            new Set((entry.linkedFoodItemIds ?? []).map((x) => x.trim()).filter(Boolean)),
          );

          const createdService = await tx.eventServiceCatalogItem.create({
            data: {
              code,
              name: serviceName,
              category: EventServiceCatalogCategory.LIVE_FOOD_COUNTER,
              serviceKind: EventServiceCatalogKind.LIVE_COUNTER,
              description: entry.targetServiceDescription?.trim() || item.description || null,
              defaultUnit: entry.targetServiceUnit?.trim() || 'counter',
              counterType: entry.counterType?.trim() || 'Live Counter Service',
              preparationMethod: entry.preparationMethod?.trim() || null,
              equipmentSummary: entry.equipmentSummary?.trim() || null,
              staffingSummary: entry.staffingSummary?.trim() || null,
              linkedFoodItemIds: linkedFoodItemIds as unknown as Prisma.InputJsonValue,
              isProposalOnly: false,
              isActive: true,
            },
          });

          await tx.itemCategoryVisibility.deleteMany({ where: { itemId: item.id } });
          await tx.item.update({ where: { id: item.id }, data: { isActive: false } });
          await recordConversionLedgerEntry(tx, item.id, {
            eventServiceId: createdService.id,
            serviceCode: code,
            sourceName: item.name,
            sourceCategoryId: item.categoryId,
            convertedAt: new Date().toISOString(),
            preConversionRefs: {
              menuCount: preConversionRefs.menuCount,
              quoteCount: preConversionRefs.quoteCount,
              templateCount: preConversionRefs.templateCount,
              serviceCount: preConversionRefs.serviceCount,
            },
          });
          appliedCount++;
          finalEntries.push({
            ...statusRes,
            reason: `Converted "${item.name}" to pricing-free EventServiceCatalogItem ${createdService.id} (${code}) and retired placeholder Food item.`,
          });
        }
      }

      return {
        mode: 'APPLY' as const,
        committed: true,
        readyCount: 0,
        appliedCount,
        alreadyAppliedCount,
        blockedCount: 0,
        entries: finalEntries,
      };
    },
    { isolationLevel: Prisma.TransactionIsolationLevel.Serializable, timeout: 30000 },
  );
}
