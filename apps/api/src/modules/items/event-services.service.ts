import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  EventServiceCatalogCategory,
  EventServiceCatalogKind,
  Prisma,
} from '@prisma/client';
import { randomUUID } from 'crypto';
import { PrismaService } from '../../common/prisma/prisma.service';
import {
  cleanupOrphanedReferenceAssetIfUnused,
  finalizeDeferredReferenceAssetCleanup,
  readVerifiedReferenceAssetBytes,
  sanitizeAndValidateReferenceImage,
  upsertReferenceImageAssetRecord,
} from '../quotations/quotation-reference-images';
import {
  CURATED_EVENT_SERVICE_BLUEPRINTS,
  EVENT_SERVICE_CATEGORY_META,
  mapLegacyNonFoodCategoryToServiceCategory,
  type ServiceSpecDefault,
} from './event-service-catalog.data';

const NON_FOOD_ROOT_NAMES = [
  'Stage Decoration',
  'Seating & Furniture',
  'Audio & Visual',
  'Hospitality & Service',
  'Photography & Media',
];

export interface EventServiceWriteInput {
  code?: string | null;
  name: string;
  category: EventServiceCatalogCategory;
  serviceKind?: EventServiceCatalogKind;
  description?: string | null;
  defaultUnit?: string | null;
  counterType?: string | null;
  preparationMethod?: string | null;
  equipmentSummary?: string | null;
  staffingSummary?: string | null;
  dimensions?: string | null;
  materials?: string | null;
  defaultSpecifications?: ServiceSpecDefault[];
  defaultInclusions?: string[];
  defaultExclusions?: string[];
  linkedFoodItemIds?: string[];
  referenceAssetId?: string | null;
  isProposalOnly?: boolean;
  isActive?: boolean;
  sortOrder?: number;
}

export type LiveCounterQuotationPricingMode =
  | 'INCLUDED_IN_PACKAGE'
  | 'FIXED_SERVICE'
  | 'PER_PERSON_GROUP'
  | 'INDIVIDUAL_ITEMS'
  | 'COMBINED_FOOD_AND_SERVICE';

function cleanPlainText(value: unknown, label: string, maxLen: number, required = false): string | null {
  if (value === undefined || value === null) {
    if (required) throw new BadRequestException(`${label} is required`);
    return null;
  }
  if (typeof value !== 'string') throw new BadRequestException(`${label} must be plain text`);
  const trimmed = value.trim();
  if (!trimmed) {
    if (required) throw new BadRequestException(`${label} is required`);
    return null;
  }
  if (trimmed.length > maxLen) {
    throw new BadRequestException(`${label} exceeds ${maxLen} characters`);
  }
  if (/[<>]/.test(trimmed)) {
    throw new BadRequestException(`${label} contains disallowed angle brackets`);
  }
  return trimmed;
}

function assertNoCatalogPricingFields(raw: Record<string, unknown>): void {
  const forbidden = ['basePrice', 'defaultPrice', 'unitPrice', 'price', 'rate', 'amount'];
  for (const key of forbidden) {
    if (raw[key] !== undefined) {
      throw new BadRequestException(
        `Catalog field "${key}" is prohibited. Rates must be configured per quotation, not stored on event-service catalog entries.`,
      );
    }
  }
}

function normalizeSpecs(input: unknown): ServiceSpecDefault[] {
  if (!Array.isArray(input)) return [];
  return input
    .filter((r) => r && typeof r === 'object')
    .map((r: any) => ({
      label: cleanPlainText(r.label, 'Specification label', 200, true)!,
      value: cleanPlainText(r.value, 'Specification value', 500, true)!,
    }));
}

function normalizeTextList(input: unknown, label: string): string[] {
  if (!Array.isArray(input)) return [];
  return input
    .map((item) => cleanPlainText(item, label, 500, false))
    .filter((x): x is string => Boolean(x));
}

@Injectable()
export class EventServicesService {
  constructor(private readonly prisma: PrismaService) {}

  async listCatalog(includeInactive = false) {
    const dbRows = await this.prisma.eventServiceCatalogItem.findMany({
      where: includeInactive ? {} : { isActive: true },
      include: {
        referenceAsset: {
          select: { id: true, sha256: true, mimeType: true, width: true, height: true, byteSize: true, storageKey: true },
        },
      },
      orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
    });

    const dbCodes = new Set(dbRows.map((r) => r.code).filter(Boolean));
    const blueprints = CURATED_EVENT_SERVICE_BLUEPRINTS.filter((b) => !dbCodes.has(b.code));

    // Also include existing legacy non-food database items cleanly so none are duplicated or hidden
    const allCats = await this.prisma.category.findMany({
      select: { id: true, name: true, parentId: true },
    });
    const catMap = new Map(allCats.map((c) => [c.id, c]));
    const getPath = (cid: string): string[] => {
      const parts: string[] = [];
      let cur = catMap.get(cid);
      while (cur) {
        parts.unshift(cur.name);
        cur = cur.parentId ? catMap.get(cur.parentId) : undefined;
      }
      return parts;
    };

    const legacyItemsRaw = await this.prisma.item.findMany({
      where: { isActive: true },
      include: { category: true, aliases: { orderBy: { alias: 'asc' } } },
      orderBy: [{ name: 'asc' }],
    });
    const legacyNonFoodItems = legacyItemsRaw
      .filter((it) => {
        const path = getPath(it.categoryId);
        return path.length > 0 && NON_FOOD_ROOT_NAMES.includes(path[0]);
      })
      .map((it) => {
        const path = getPath(it.categoryId);
        return {
          id: it.id,
          source: 'LEGACY_NON_FOOD_ITEM' as const,
          name: it.name,
          category: mapLegacyNonFoodCategoryToServiceCategory(path.join(' > ')),
          categoryPath: path.join(' > '),
          defaultUnit: it.unit ?? 'service',
          description: it.description ?? null,
          imageUrl: it.imageUrl ?? null,
          aliases: it.aliases,
        };
      });

    const categories = (Object.entries(EVENT_SERVICE_CATEGORY_META) as Array<
      [EventServiceCatalogCategory, (typeof EVENT_SERVICE_CATEGORY_META)[EventServiceCatalogCategory]]
    >)
      .map(([key, meta]) => ({ key, ...meta }))
      .sort((a, b) => a.sortOrder - b.sortOrder);

    return {
      categories,
      services: [
        ...dbRows.map((row) => ({
          ...row,
          source: 'DATABASE' as const,
          defaultSpecifications: Array.isArray(row.defaultSpecifications) ? row.defaultSpecifications : [],
          defaultInclusions: Array.isArray(row.defaultInclusions) ? row.defaultInclusions : [],
          defaultExclusions: Array.isArray(row.defaultExclusions) ? row.defaultExclusions : [],
          linkedFoodItemIds: Array.isArray(row.linkedFoodItemIds) ? row.linkedFoodItemIds : [],
        })),
        ...blueprints,
      ],
      legacyNonFoodItems,
    };
  }

  private async validateLinkedFoodItems(tx: any, ids: unknown): Promise<string[]> {
    if (!Array.isArray(ids) || ids.length === 0) return [];
    const unique = Array.from(new Set(ids.map((x) => String(x).trim()).filter(Boolean)));
    const found = await tx.item.findMany({
      where: { id: { in: unique }, isActive: true },
      select: { id: true, categoryId: true },
    });
    if (found.length !== unique.length) {
      throw new BadRequestException('One or more linked canonical food item IDs do not exist or are inactive.');
    }
    const categories = await tx.category.findMany({
      select: { id: true, name: true, parentId: true },
    });
    const catById = new Map<string, { id: string; name: string; parentId: string | null }>(
      categories.map((c: any) => [c.id, c]),
    );
    const isUnderFoodRoot = (catId: string): boolean => {
      let cur = catById.get(catId);
      while (cur) {
        if (cur.name === 'Food') return true;
        if (NON_FOOD_ROOT_NAMES.includes(cur.name)) return false;
        cur = cur.parentId ? catById.get(cur.parentId) : undefined;
      }
      return false;
    };
    const nonFood = found.filter((it: any) => !isUnderFoodRoot(it.categoryId));
    if (nonFood.length > 0) {
      throw new BadRequestException(
        'Live counter linked dishes must be active canonical items under the Food category branch.',
      );
    }
    return unique;
  }

  async create(input: EventServiceWriteInput & Record<string, unknown>, adminUserId: string) {
    assertNoCatalogPricingFields(input);
    const name = cleanPlainText(input.name, 'Service name', 160, true)!;
    const code = cleanPlainText(input.code, 'Service code', 120, false);
    if (!Object.values(EventServiceCatalogCategory).includes(input.category)) {
      throw new BadRequestException(`Unsupported service category: ${String(input.category)}`);
    }
    const serviceKind = input.serviceKind ?? EventServiceCatalogKind.EVENT_SERVICE;
    if (!Object.values(EventServiceCatalogKind).includes(serviceKind)) {
      throw new BadRequestException(`Unsupported service kind: ${String(serviceKind)}`);
    }

    const description = cleanPlainText(input.description, 'Description', 5000, false);
    const defaultUnit = cleanPlainText(input.defaultUnit, 'Default unit', 40, false);
    const counterType = cleanPlainText(input.counterType, 'Counter type', 160, false);
    const preparationMethod = cleanPlainText(input.preparationMethod, 'Preparation method', 300, false);
    const equipmentSummary = cleanPlainText(input.equipmentSummary, 'Equipment summary', 1000, false);
    const staffingSummary = cleanPlainText(input.staffingSummary, 'Staffing summary', 500, false);
    const dimensions = cleanPlainText(input.dimensions, 'Dimensions', 240, false);
    const materials = cleanPlainText(input.materials, 'Materials', 400, false);
    const defaultSpecifications = normalizeSpecs(input.defaultSpecifications);
    const defaultInclusions = normalizeTextList(input.defaultInclusions, 'Inclusion');
    const defaultExclusions = normalizeTextList(input.defaultExclusions, 'Exclusion');
    const linkedFoodItemIds = await this.validateLinkedFoodItems(this.prisma, input.linkedFoodItemIds);

    const created = await this.prisma.eventServiceCatalogItem.create({
      data: {
        code,
        name,
        category: input.category,
        serviceKind,
        description,
        defaultUnit,
        counterType,
        preparationMethod,
        equipmentSummary,
        staffingSummary,
        dimensions,
        materials,
        defaultSpecifications: defaultSpecifications as unknown as Prisma.InputJsonValue,
        defaultInclusions: defaultInclusions as unknown as Prisma.InputJsonValue,
        defaultExclusions: defaultExclusions as unknown as Prisma.InputJsonValue,
        linkedFoodItemIds: linkedFoodItemIds as unknown as Prisma.InputJsonValue,
        referenceAssetId: input.referenceAssetId ?? null,
        isProposalOnly: Boolean(input.isProposalOnly),
        isActive: input.isActive !== false,
        sortOrder: Number.isInteger(input.sortOrder) ? Number(input.sortOrder) : 0,
        createdById: adminUserId,
      },
      include: { referenceAsset: true },
    });
    return { ...created, source: 'DATABASE' as const };
  }

  async update(id: string, input: Partial<EventServiceWriteInput> & Record<string, unknown>) {
    assertNoCatalogPricingFields(input);
    const existing = await this.prisma.eventServiceCatalogItem.findUnique({ where: { id } });
    if (!existing) throw new NotFoundException('Event service catalog entry not found');

    const data: Prisma.EventServiceCatalogItemUpdateInput = {};
    if (input.name !== undefined) data.name = cleanPlainText(input.name, 'Service name', 160, true)!;
    if (input.category !== undefined) {
      if (!Object.values(EventServiceCatalogCategory).includes(input.category)) {
        throw new BadRequestException(`Unsupported service category: ${String(input.category)}`);
      }
      data.category = input.category;
    }
    if (input.serviceKind !== undefined) {
      if (!Object.values(EventServiceCatalogKind).includes(input.serviceKind)) {
        throw new BadRequestException(`Unsupported service kind: ${String(input.serviceKind)}`);
      }
      data.serviceKind = input.serviceKind;
    }
    if (input.description !== undefined) data.description = cleanPlainText(input.description, 'Description', 5000, false);
    if (input.defaultUnit !== undefined) data.defaultUnit = cleanPlainText(input.defaultUnit, 'Default unit', 40, false);
    if (input.counterType !== undefined) data.counterType = cleanPlainText(input.counterType, 'Counter type', 160, false);
    if (input.preparationMethod !== undefined) data.preparationMethod = cleanPlainText(input.preparationMethod, 'Preparation method', 300, false);
    if (input.equipmentSummary !== undefined) data.equipmentSummary = cleanPlainText(input.equipmentSummary, 'Equipment summary', 1000, false);
    if (input.staffingSummary !== undefined) data.staffingSummary = cleanPlainText(input.staffingSummary, 'Staffing summary', 500, false);
    if (input.dimensions !== undefined) data.dimensions = cleanPlainText(input.dimensions, 'Dimensions', 240, false);
    if (input.materials !== undefined) data.materials = cleanPlainText(input.materials, 'Materials', 400, false);
    if (input.defaultSpecifications !== undefined) {
      data.defaultSpecifications = normalizeSpecs(input.defaultSpecifications) as unknown as Prisma.InputJsonValue;
    }
    if (input.defaultInclusions !== undefined) {
      data.defaultInclusions = normalizeTextList(input.defaultInclusions, 'Inclusion') as unknown as Prisma.InputJsonValue;
    }
    if (input.defaultExclusions !== undefined) {
      data.defaultExclusions = normalizeTextList(input.defaultExclusions, 'Exclusion') as unknown as Prisma.InputJsonValue;
    }
    if (input.linkedFoodItemIds !== undefined) {
      data.linkedFoodItemIds = (await this.validateLinkedFoodItems(this.prisma, input.linkedFoodItemIds)) as unknown as Prisma.InputJsonValue;
    }
    if (input.isProposalOnly !== undefined) data.isProposalOnly = Boolean(input.isProposalOnly);
    if (input.isActive !== undefined) data.isActive = Boolean(input.isActive);
    if (input.sortOrder !== undefined && Number.isInteger(input.sortOrder)) data.sortOrder = Number(input.sortOrder);

    const updated = await this.prisma.eventServiceCatalogItem.update({
      where: { id },
      data,
      include: { referenceAsset: true },
    });
    return { ...updated, source: 'DATABASE' as const };
  }

  async remove(id: string) {
    const deferredDeletes: string[] = [];
    const result = await this.prisma.$transaction(async (tx) => {
      const existing = await tx.eventServiceCatalogItem.findUnique({ where: { id } });
      if (!existing) throw new NotFoundException('Event service catalog entry not found');
      await tx.eventServiceCatalogItem.delete({ where: { id } });
      if (existing.referenceAssetId) {
        await cleanupOrphanedReferenceAssetIfUnused(tx, existing.referenceAssetId, deferredDeletes);
      }
      return { deleted: true, id };
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable, timeout: 15000 });

    if (deferredDeletes.length > 0) {
      await finalizeDeferredReferenceAssetCleanup(this.prisma, deferredDeletes);
    }
    return result;
  }

  async attachReferenceImage(id: string, file: Express.Multer.File, adminUserId: string) {
    if (!file) throw new BadRequestException('Image file is required');
    const validated = sanitizeAndValidateReferenceImage(file.buffer, file.mimetype, file.originalname);
    const deferredDeletes: string[] = [];

    const updated = await this.prisma.$transaction(async (tx) => {
      const existing = await tx.eventServiceCatalogItem.findUnique({ where: { id } });
      if (!existing) throw new NotFoundException('Event service catalog entry not found');
      const asset = await upsertReferenceImageAssetRecord(tx, validated, adminUserId, null);
      const next = await tx.eventServiceCatalogItem.update({
        where: { id },
        data: { referenceAssetId: asset.id },
        include: { referenceAsset: true },
      });
      if (existing.referenceAssetId && existing.referenceAssetId !== asset.id) {
        await cleanupOrphanedReferenceAssetIfUnused(tx, existing.referenceAssetId, deferredDeletes);
      }
      return next;
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable, timeout: 20000 });

    if (deferredDeletes.length > 0) {
      await finalizeDeferredReferenceAssetCleanup(this.prisma, deferredDeletes);
    }
    return { ...updated, source: 'DATABASE' as const };
  }

  async readReferenceImageContent(id: string) {
    const row = await this.prisma.eventServiceCatalogItem.findUnique({
      where: { id },
      include: { referenceAsset: true },
    });
    if (!row || !row.referenceAsset) {
      throw new NotFoundException('Reference image not found for this event service');
    }
    const buffer = readVerifiedReferenceAssetBytes({
      id: row.referenceAsset.id,
      sha256: row.referenceAsset.sha256,
      mimeType: row.referenceAsset.mimeType,
      storageKey: row.referenceAsset.storageKey,
      caption: row.name,
    });
    return {
      buffer,
      mimeType: row.referenceAsset.mimeType,
      sha256: row.referenceAsset.sha256,
    };
  }
}

/**
 * Composes an independently editable quotation section + lines for any Event Service,
 * Live Counter, or Old Kerala Style Thattukada experience.
 * Preserves existing quotation pricing rules and never assigns mandatory catalog rates or auto-bundles Live Appam accompaniments.
 */
export function buildExperienceOrCounterQuotationBlock(args: {
  headingTitle: string;
  headingDescription?: string | null;
  pricingMode: LiveCounterQuotationPricingMode;
  targetSectionId?: string | null;
  existingPackageGroupId?: string | null;
  serviceName: string;
  serviceUnit?: string | null;
  guestCount: number;
  serviceQuantity?: number;
  serviceRate?: number;
  serviceDescription?: string | null;
  counterType?: string | null;
  preparationMethod?: string | null;
  equipmentSummary?: string | null;
  staffingSummary?: string | null;
  dimensions?: string | null;
  materials?: string | null;
  specifications?: ReadonlyArray<{ label: string; value: string }>;
  inclusions?: readonly string[];
  exclusions?: readonly string[];
  selectedDishes: ReadonlyArray<{
    itemId: string;
    name: string;
    unit?: string | null;
    rate?: number;
    quantity?: number;
  }>;
}) {
  const headingTitle = args.headingTitle.trim();
  if (!headingTitle) throw new BadRequestException('Heading title is required');
  if (
    args.pricingMode === 'INCLUDED_IN_PACKAGE' &&
    (!args.existingPackageGroupId || !args.existingPackageGroupId.trim())
  ) {
    throw new BadRequestException('existingPackageGroupId is required when pricingMode is INCLUDED_IN_PACKAGE');
  }

  const specs: Array<{ label: string; value: string }> = [
    ...(args.counterType ? [{ label: 'Counter Type', value: args.counterType }] : []),
    ...(args.preparationMethod ? [{ label: 'Preparation', value: args.preparationMethod }] : []),
    ...(args.dimensions ? [{ label: 'Dimensions', value: args.dimensions }] : []),
    ...(args.materials ? [{ label: 'Materials', value: args.materials }] : []),
    ...(args.equipmentSummary ? [{ label: 'Equipment', value: args.equipmentSummary }] : []),
    ...(args.staffingSummary ? [{ label: 'Staffing', value: args.staffingSummary }] : []),
    ...(args.specifications ?? []),
  ];
  const dedupSpecs = specs.filter(
    (s, idx, arr) =>
      arr.findIndex((x) => x.label.toLowerCase() === s.label.toLowerCase()) === idx,
  );

  const serviceDetails = {
    schemaVersion: 1 as const,
    description: args.serviceDescription ?? null,
    specifications: dedupSpecs,
    components: [],
    inclusions: [...(args.inclusions ?? [])],
    exclusions: [...(args.exclusions ?? [])],
    customerNotes: null,
  };

  const sectionClientId = args.targetSectionId ?? `exp-sec-${randomUUID()}`;
  const serviceRate = Number.isFinite(args.serviceRate) && Number(args.serviceRate) >= 0 ? Number(args.serviceRate) : 0;
  const guestCount = Math.max(1, Math.floor(args.guestCount || 1));

  const lines: Array<{
    clientId: string;
    itemId: string | null;
    name: string;
    pricingKind: 'GROUP' | 'GROUP_DISH' | 'ITEM' | 'SERVICE';
    pricingGroupId: string | null;
    groupPricingMode: 'PER_PERSON' | 'FIXED' | null;
    quantity: number;
    unit: string;
    unitPrice: number;
    sectionId: string;
    serviceDetails: typeof serviceDetails | null;
  }> = [];

  if (args.pricingMode === 'PER_PERSON_GROUP') {
    const groupId = `exp-grp-${randomUUID()}`;
    lines.push({
      clientId: `${groupId}-pkg`,
      itemId: null,
      name: args.serviceName,
      pricingKind: 'GROUP',
      pricingGroupId: groupId,
      groupPricingMode: 'PER_PERSON',
      quantity: guestCount,
      unit: 'person',
      unitPrice: serviceRate,
      sectionId: sectionClientId,
      serviceDetails,
    });
    args.selectedDishes.forEach((d, idx) => {
      lines.push({
        clientId: `${groupId}-dish-${idx}`,
        itemId: d.itemId,
        name: d.name,
        pricingKind: 'GROUP_DISH',
        pricingGroupId: groupId,
        groupPricingMode: null,
        quantity: 0,
        unit: d.unit || 'dish',
        unitPrice: 0,
        sectionId: sectionClientId,
        serviceDetails: null,
      });
    });
  } else if (args.pricingMode === 'INCLUDED_IN_PACKAGE') {
    lines.push({
      clientId: `exp-inc-svc-${randomUUID()}`,
      itemId: null,
      name: `${args.serviceName} (Included Counter Setup)`,
      pricingKind: 'SERVICE',
      pricingGroupId: null,
      groupPricingMode: null,
      quantity: args.serviceQuantity ?? 1,
      unit: args.serviceUnit || 'setup',
      unitPrice: 0,
      sectionId: sectionClientId,
      serviceDetails,
    });
    args.selectedDishes.forEach((d, idx) => {
      lines.push({
        clientId: `exp-inc-dish-${idx}-${randomUUID()}`,
        itemId: d.itemId,
        name: d.name,
        pricingKind: 'GROUP_DISH',
        pricingGroupId: args.existingPackageGroupId!,
        groupPricingMode: null,
        quantity: 0,
        unit: d.unit || 'dish',
        unitPrice: 0,
        sectionId: sectionClientId,
        serviceDetails: null,
      });
    });
  } else if (args.pricingMode === 'INDIVIDUAL_ITEMS') {
    args.selectedDishes.forEach((d, idx) => {
      lines.push({
        clientId: `exp-item-${idx}-${randomUUID()}`,
        itemId: d.itemId,
        name: d.name,
        pricingKind: 'ITEM',
        pricingGroupId: null,
        groupPricingMode: null,
        quantity: d.quantity ?? guestCount,
        unit: d.unit || 'plate',
        unitPrice: Number.isFinite(d.rate) && Number(d.rate) >= 0 ? Number(d.rate) : 0,
        sectionId: sectionClientId,
        serviceDetails: idx === 0 ? serviceDetails : null,
      });
    });
  } else {
    // FIXED_SERVICE or COMBINED_FOOD_AND_SERVICE
    lines.push({
      clientId: `exp-svc-${randomUUID()}`,
      itemId: null,
      name: args.serviceName,
      pricingKind: 'SERVICE',
      pricingGroupId: null,
      groupPricingMode: null,
      quantity: args.serviceQuantity ?? 1,
      unit: args.serviceUnit || 'setup',
      unitPrice: serviceRate,
      sectionId: sectionClientId,
      serviceDetails,
    });
    args.selectedDishes.forEach((d, idx) => {
      if (args.pricingMode === 'COMBINED_FOOD_AND_SERVICE' && args.existingPackageGroupId) {
        lines.push({
          clientId: `exp-comb-dish-${idx}-${randomUUID()}`,
          itemId: d.itemId,
          name: d.name,
          pricingKind: 'GROUP_DISH',
          pricingGroupId: args.existingPackageGroupId,
          groupPricingMode: null,
          quantity: 0,
          unit: d.unit || 'dish',
          unitPrice: 0,
          sectionId: sectionClientId,
          serviceDetails: null,
        });
      } else {
        lines.push({
          clientId: `exp-comb-item-${idx}-${randomUUID()}`,
          itemId: d.itemId,
          name: d.name,
          pricingKind: 'ITEM',
          pricingGroupId: null,
          groupPricingMode: null,
          quantity: d.quantity ?? guestCount,
          unit: d.unit || 'plate',
          unitPrice: Number.isFinite(d.rate) && Number(d.rate) >= 0 ? Number(d.rate) : 0,
          sectionId: sectionClientId,
          serviceDetails: null,
        });
      }
    });
  }

  return {
    section: {
      clientId: sectionClientId,
      parentId: null,
      title: headingTitle,
      description: args.headingDescription ?? null,
    },
    lines,
  };
}
