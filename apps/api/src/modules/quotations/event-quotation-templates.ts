import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import { Prisma, QuotationSource, QuotationStatus, TemplateStyle } from '@prisma/client';
import { randomUUID } from 'crypto';
import { calculateQuotationTotals, priceQuotationLines } from './quotation-pricing';
import { validatePresentation, type PresentationSection } from './quotation-sections';
import { normalizeServiceDetails } from './service-details';
import {
  cleanupOrphanedReferenceAssetIfUnused,
  finalizeDeferredReferenceAssetCleanup,
  MAX_IMAGES_PER_TARGET,
  readVerifiedReferenceAssetBytes,
  sanitizeReferenceImageCaption,
  upsertReferenceImageAssetRecord,
  type ReferenceTargetType,
  type ValidatedReferenceImage,
} from './quotation-reference-images';

const ALLOWED_STYLES = new Set<string>(Object.values(TemplateStyle));

export interface TemplateSectionInput {
  id?: string;
  clientId?: string;
  parentId?: string | null;
  title: string;
  description?: string | null;
  sortOrder: number;
}

export interface TemplateItemInput {
  id?: string;
  clientId?: string;
  itemId?: string | null;
  name: string;
  pricingKind: 'GROUP' | 'GROUP_DISH' | 'ITEM' | 'SERVICE';
  pricingGroupId?: string | null;
  groupPricingMode?: 'PER_PERSON' | 'FIXED' | null;
  quantity: number;
  unit?: string | null;
  unitPrice: number;
  sectionId?: string | null;
  presentationSortOrder?: number | null;
  serviceDetails?: unknown | null;
}

export interface EventTemplateWriteInput {
  name: string;
  description?: string | null;
  eventType?: string | null;
  templateStyle?: TemplateStyle;
  defaultGuestCount?: number | null;
  suggestedDiscountAmount?: number;
  suggestedExtraChargesAmount?: number;
  suggestedGstPercent?: number;
  paymentPolicyMode?: 'COMPANY_DEFAULT' | 'CUSTOM' | null;
  paymentTerms?: string | null;
  sections?: TemplateSectionInput[];
  items: TemplateItemInput[];
  images?: Array<{
    assetId: string;
    targetType: ReferenceTargetType;
    targetKey: string; // id or clientId of section or item
    caption?: string | null;
    sortOrder?: number;
    isCustomerVisible?: boolean;
  }>;
}

export interface ApplyEventTemplateInput {
  customerName: string;
  customerPhone: string;
  customerEmail?: string | null;
  customerAddress?: string | null;
  eventDate: string;
  eventType?: string | null;
  venue: string;
  guestCount?: number;
  notes?: string | null;
  terms?: string | null;
  paymentPolicyMode?: 'COMPANY_DEFAULT' | 'CUSTOM' | null;
  scalePerPersonToGuestCount?: boolean;
}

function assertFeatureEnabled(): void {
  if (process.env.QUOTATION_PRESENTATION_FOUNDATION !== 'true') {
    throw new BadRequestException('Structured presentation is unavailable');
  }
}

function cleanTemplateText(value: unknown, label: string, maxLen: number, required = false): string | null {
  if (value === undefined || value === null) {
    if (required) throw new BadRequestException(`${label} is required`);
    return null;
  }
  if (typeof value !== 'string') {
    throw new BadRequestException(`${label} must be plain text`);
  }
  const trimmed = value.trim();
  if (!trimmed) {
    if (required) throw new BadRequestException(`${label} is required`);
    return null;
  }
  if (trimmed.length > maxLen) {
    throw new BadRequestException(`${label} exceeds maximum length of ${maxLen} characters`);
  }
  if (/[<>]/.test(trimmed)) {
    throw new BadRequestException(`${label} contains disallowed HTML angle brackets`);
  }
  return trimmed;
}

function normalizeStyle(style?: unknown): TemplateStyle {
  if (!style) return TemplateStyle.MODERN_MINIMAL;
  if (typeof style === 'string' && ALLOWED_STYLES.has(style)) {
    return style as TemplateStyle;
  }
  throw new BadRequestException(`Unsupported template style: ${String(style)}`);
}

function normalizePolicyMode(mode: unknown): 'COMPANY_DEFAULT' | 'CUSTOM' | null {
  if (mode === undefined || mode === null || mode === '') return null;
  if (mode === 'COMPANY_DEFAULT' || mode === 'CUSTOM') return mode;
  throw new BadRequestException('paymentPolicyMode must be COMPANY_DEFAULT or CUSTOM');
}

function buildValidatedTemplateGraph(input: EventTemplateWriteInput) {
  const name = cleanTemplateText(input.name, 'Template name', 140, true)!;
  const description = cleanTemplateText(input.description, 'Template description', 1000, false);
  const eventType = cleanTemplateText(input.eventType, 'Event type', 120, false);
  const templateStyle = normalizeStyle(input.templateStyle);
  const defaultGuestCount =
    input.defaultGuestCount === undefined || input.defaultGuestCount === null
      ? null
      : Math.max(1, Math.floor(Number(input.defaultGuestCount)));
  if (defaultGuestCount !== null && (!Number.isInteger(defaultGuestCount) || defaultGuestCount < 1)) {
    throw new BadRequestException('Default guest count must be a positive whole number');
  }

  const suggestedDiscountAmount = Number(input.suggestedDiscountAmount ?? 0);
  const suggestedExtraChargesAmount = Number(input.suggestedExtraChargesAmount ?? 0);
  const suggestedGstPercent = Number(input.suggestedGstPercent ?? 5);
  if (
    !Number.isFinite(suggestedDiscountAmount) || suggestedDiscountAmount < 0 ||
    !Number.isFinite(suggestedExtraChargesAmount) || suggestedExtraChargesAmount < 0 ||
    !Number.isFinite(suggestedGstPercent) || suggestedGstPercent < 0 || suggestedGstPercent > 100
  ) {
    throw new BadRequestException('Suggested commercial adjustments are invalid');
  }

  const paymentPolicyMode = normalizePolicyMode(input.paymentPolicyMode);
  const paymentTerms =
    typeof input.paymentTerms === 'string' && input.paymentTerms.trim().length > 0
      ? input.paymentTerms.trim().slice(0, 10000)
      : null;

  const sectionAliases = new Map<string, string>();
  const rawSections = Array.isArray(input.sections) ? input.sections : [];
  if (rawSections.length > 500) throw new BadRequestException('Too many template sections');
  const seenSecKeys = new Set<string>();
  let sections: PresentationSection[] = rawSections.map((s) => {
    const key = s.id ?? s.clientId ?? randomUUID();
    if (seenSecKeys.has(key)) throw new BadRequestException(`Duplicate section key "${key}"`);
    seenSecKeys.add(key);
    const id = randomUUID();
    sectionAliases.set(key, id);
    return {
      id,
      parentId: s.parentId ?? null,
      title: String(s.title ?? '').trim(),
      description: s.description ? String(s.description).trim() : null,
      sortOrder: Number.isInteger(s.sortOrder) ? s.sortOrder : 0,
    };
  });
  sections = sections.map((s) => ({
    ...s,
    parentId: s.parentId === null ? null : (sectionAliases.get(s.parentId) ?? (() => { throw new BadRequestException('Unknown parent section in template'); })()),
  }));

  if (!Array.isArray(input.items) || input.items.length === 0 || input.items.length > 5000) {
    throw new BadRequestException('Template requires between 1 and 5000 lines');
  }
  const itemAliases = new Map<string, string>();
  const seenItemKeys = new Set<string>();
  const items = input.items.map((row, idx) => {
    const key = row.id ?? row.clientId ?? randomUUID();
    if (seenItemKeys.has(key)) throw new BadRequestException(`Duplicate template line key "${key}"`);
    seenItemKeys.add(key);
    const id = randomUUID();
    itemAliases.set(key, id);

    const sectionId =
      row.sectionId == null
        ? null
        : (sectionAliases.get(row.sectionId) ?? (() => { throw new BadRequestException('Unknown sectionId on template item'); })());

    const pricingKind = row.pricingKind;
    if (!['GROUP', 'GROUP_DISH', 'ITEM', 'SERVICE'].includes(pricingKind)) {
      throw new BadRequestException(`Unsupported template line pricingKind: ${String(pricingKind)}`);
    }
    const serviceDetails =
      row.serviceDetails === undefined || row.serviceDetails === null
        ? null
        : normalizeServiceDetails(row.serviceDetails);
    if (pricingKind === 'GROUP_DISH' && serviceDetails != null) {
      throw new BadRequestException('Included dishes cannot carry service details');
    }

    return {
      id,
      itemId: row.itemId ?? null,
      name: cleanTemplateText(row.name, 'Template item name', 200, true)!,
      pricingKind,
      pricingGroupId: row.pricingGroupId ?? null,
      groupPricingMode: row.groupPricingMode ?? null,
      quantity: Number(row.quantity ?? 0),
      unit: row.unit ? String(row.unit).trim() : null,
      unitPrice: Number(row.unitPrice ?? 0),
      sortOrder: idx,
      presentationSortOrder: row.presentationSortOrder ?? idx,
      sectionId,
      serviceDetails,
    };
  });

  validatePresentation(sections, items);

  const normalizedImages = (input.images ?? []).map((img, idx) => {
    if (!img || typeof img.assetId !== 'string' || !img.assetId.trim()) {
      throw new BadRequestException('Template image requires assetId');
    }
    const caption = sanitizeReferenceImageCaption(img.caption);
    const sortOrder = Number.isInteger(img.sortOrder) && (img.sortOrder ?? 0) >= 0 ? Number(img.sortOrder) : idx;
    if (img.targetType === 'SECTION') {
      const sectionId = sectionAliases.get(img.targetKey);
      if (!sectionId) throw new BadRequestException('Template image references unknown section');
      return {
        assetId: img.assetId,
        sectionId,
        templateItemId: null as string | null,
        caption,
        sortOrder,
        isCustomerVisible: img.isCustomerVisible === true,
      };
    }
    if (img.targetType === 'ITEM') {
      const templateItemId = itemAliases.get(img.targetKey);
      if (!templateItemId) throw new BadRequestException('Template image references unknown item');
      return {
        assetId: img.assetId,
        sectionId: null as string | null,
        templateItemId,
        caption,
        sortOrder,
        isCustomerVisible: img.isCustomerVisible === true,
      };
    }
    throw new BadRequestException('Unsupported template image targetType');
  });

  return {
    name,
    description,
    eventType,
    templateStyle,
    defaultGuestCount,
    suggestedDiscountAmount,
    suggestedExtraChargesAmount,
    suggestedGstPercent,
    paymentPolicyMode,
    paymentTerms,
    sections,
    items,
    normalizedImages,
  };
}

export const EVENT_TEMPLATE_INCLUDE = {
  sections: { orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }] },
  items: {
    orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }],
    include: {
      item: {
        select: {
          id: true,
          name: true,
          isActive: true,
          unit: true,
          category: { select: { id: true, name: true } },
        },
      },
    },
  },
  images: {
    orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }],
    include: { asset: true },
  },
  createdBy: { select: { id: true, name: true } },
} as const;

export function serializeEventTemplate(template: any) {
  const catalogWarnings = (template.items ?? [])
    .filter((line: any) => !line.pricingKind || line.pricingKind !== 'GROUP')
    .filter((line: any) => line.itemId !== undefined)
    .flatMap((line: any) => {
      // Only warn when an explicit catalog link was recorded originally OR check item status when present.
      if (line.itemId && line.item && line.item.isActive === false) {
        return [{
          templateItemId: line.id,
          itemId: line.itemId,
          itemName: line.name,
          status: 'ARCHIVED' as const,
          message: `Catalog item "${line.name}" is archived. Review or replace before finalizing.`,
        }];
      }
      if (line.itemId && !line.item) {
        return [{
          templateItemId: line.id,
          itemId: line.itemId,
          itemName: line.name,
          status: 'DELETED' as const,
          message: `Catalog item "${line.name}" is no longer available. Retained as custom template line.`,
        }];
      }
      return [];
    });

  return {
    id: template.id,
    name: template.name,
    description: template.description ?? null,
    eventType: template.eventType ?? null,
    templateStyle: template.templateStyle,
    defaultGuestCount: template.defaultGuestCount ?? null,
    suggestedDiscountAmount: Number(template.suggestedDiscountAmount ?? 0),
    suggestedExtraChargesAmount: Number(template.suggestedExtraChargesAmount ?? 0),
    suggestedGstPercent: Number(template.suggestedGstPercent ?? 5),
    paymentPolicyMode: template.paymentPolicyMode ?? null,
    paymentTerms: template.paymentTerms ?? null,
    isArchived: Boolean(template.isArchived),
    createdBy: template.createdBy ?? null,
    createdAt: template.createdAt,
    updatedAt: template.updatedAt,
    sections: (template.sections ?? []).map((s: any) => ({
      id: s.id,
      parentId: s.parentId ?? null,
      title: s.title,
      description: s.description ?? null,
      sortOrder: s.sortOrder,
    })),
    items: (template.items ?? []).map((row: any) => ({
      id: row.id,
      sectionId: row.sectionId ?? null,
      itemId: row.itemId ?? null,
      name: row.name,
      pricingKind: row.pricingKind ?? 'ITEM',
      pricingGroupId: row.pricingGroupId ?? null,
      groupPricingMode: row.groupPricingMode ?? null,
      quantity: Number(row.quantity ?? 1),
      unit: row.unit ?? null,
      unitPrice: Number(row.unitPrice ?? 0),
      sortOrder: row.sortOrder,
      presentationSortOrder: row.presentationSortOrder ?? null,
      serviceDetails: row.serviceDetails ?? null,
      catalogItemActive: row.item ? Boolean(row.item.isActive) : null,
    })),
    images: (template.images ?? []).map((img: any) => ({
      id: img.id,
      templateId: img.templateId,
      sectionId: img.sectionId ?? null,
      templateItemId: img.templateItemId ?? null,
      targetType: img.sectionId ? ('SECTION' as const) : ('ITEM' as const),
      targetId: img.sectionId ?? img.templateItemId,
      assetId: img.assetId,
      caption: img.caption ?? null,
      sortOrder: img.sortOrder,
      isCustomerVisible: Boolean(img.isCustomerVisible),
      mimeType: img.asset?.mimeType ?? null,
      width: img.asset?.width ?? null,
      height: img.asset?.height ?? null,
      byteSize: img.asset?.byteSize ?? null,
      sha256: img.asset?.sha256 ?? null,
    })),
    catalogWarnings,
  };
}

export async function createEventQuotationTemplate(
  prisma: any,
  input: EventTemplateWriteInput,
  adminUserId: string,
) {
  assertFeatureEnabled();
  const parsed = buildValidatedTemplateGraph(input);

  return prisma.$transaction(async (tx: any) => {
    const assetIds = Array.from(new Set(parsed.normalizedImages.map((i) => i.assetId)));
    if (assetIds.length > 0) {
      const foundAssets = await tx.referenceImageAsset.findMany({
        where: { id: { in: assetIds } },
        select: { id: true },
      });
      if (foundAssets.length !== assetIds.length) {
        throw new BadRequestException('One or more reference image assets do not exist');
      }
    }

    const template = await tx.eventQuotationTemplate.create({
      data: {
        name: parsed.name,
        description: parsed.description,
        eventType: parsed.eventType,
        templateStyle: parsed.templateStyle,
        defaultGuestCount: parsed.defaultGuestCount,
        suggestedDiscountAmount: parsed.suggestedDiscountAmount,
        suggestedExtraChargesAmount: parsed.suggestedExtraChargesAmount,
        suggestedGstPercent: parsed.suggestedGstPercent,
        paymentPolicyMode: parsed.paymentPolicyMode,
        paymentTerms: parsed.paymentTerms,
        createdById: adminUserId,
      },
    });

    // Root sections first, then children
    for (const s of parsed.sections.filter((sec) => sec.parentId === null)) {
      await tx.eventQuotationTemplateSection.create({
        data: { id: s.id, templateId: template.id, parentId: null, title: s.title, description: s.description, sortOrder: s.sortOrder },
      });
    }
    for (const s of parsed.sections.filter((sec) => sec.parentId !== null)) {
      await tx.eventQuotationTemplateSection.create({
        data: { id: s.id, templateId: template.id, parentId: s.parentId, title: s.title, description: s.description, sortOrder: s.sortOrder },
      });
    }

    for (const row of parsed.items) {
      await tx.eventQuotationTemplateItem.create({
        data: {
          id: row.id,
          templateId: template.id,
          sectionId: row.sectionId,
          itemId: row.itemId,
          name: row.name,
          pricingKind: row.pricingKind,
          pricingGroupId: row.pricingGroupId,
          groupPricingMode: row.groupPricingMode,
          quantity: row.quantity,
          unit: row.unit,
          unitPrice: row.unitPrice,
          sortOrder: row.sortOrder,
          presentationSortOrder: row.presentationSortOrder,
          serviceDetails: row.serviceDetails ?? Prisma.DbNull,
        },
      });
    }

    for (const img of parsed.normalizedImages) {
      await tx.eventQuotationTemplateImage.create({
        data: {
          templateId: template.id,
          sectionId: img.sectionId,
          templateItemId: img.templateItemId,
          assetId: img.assetId,
          caption: img.caption,
          sortOrder: img.sortOrder,
          isCustomerVisible: img.isCustomerVisible,
        },
      });
    }

    const full = await tx.eventQuotationTemplate.findUniqueOrThrow({
      where: { id: template.id },
      include: EVENT_TEMPLATE_INCLUDE,
    });
    return serializeEventTemplate(full);
  }, { isolationLevel: 'Serializable', timeout: 30000 });
}

export async function saveQuotationAsEventTemplate(
  prisma: any,
  quotationId: string,
  args: { name: string; description?: string | null; includeInternalImages?: boolean },
  adminUserId: string,
) {
  assertFeatureEnabled();
  const quotation = await prisma.quotation.findFirst({
    where: { id: quotationId, isDeleted: false },
    include: {
      sections: { orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }] },
      items: { orderBy: { sortOrder: 'asc' } },
      referenceImages: { orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }] },
    },
  });
  if (!quotation) throw new NotFoundException('Quotation not found');
  if (quotation.presentationSchemaVersion !== 1) {
    throw new BadRequestException('Only structured quotations can be saved as reusable event quotation templates');
  }

  // Group IDs remapped cleanly; NO customer PII, NO event dates, NO venue bookings,
  // NO private operational notes, and NO agreement acceptance evidence are ever copied.
  const groupIdMap = new Map<string, string>();
  for (const item of quotation.items) {
    if (item.pricingKind === 'GROUP' && item.pricingGroupId && !groupIdMap.has(item.pricingGroupId)) {
      groupIdMap.set(item.pricingGroupId, randomUUID());
    }
  }

  const includeInternal = args.includeInternalImages !== false;
  const images = (quotation.referenceImages ?? [])
    .filter((img: any) => includeInternal || img.isCustomerVisible === true)
    .map((img: any, idx: number) => ({
      assetId: img.assetId,
      targetType: img.sectionId ? ('SECTION' as const) : ('ITEM' as const),
      targetKey: img.sectionId ?? img.quotationItemId,
      caption: img.caption ?? null,
      sortOrder: idx,
      isCustomerVisible: Boolean(img.isCustomerVisible),
    }));

  return createEventQuotationTemplate(
    prisma,
    {
      name: args.name,
      description: args.description ?? null,
      eventType: quotation.eventType ?? null,
      templateStyle: quotation.templateStyle,
      defaultGuestCount: quotation.guestCount,
      suggestedDiscountAmount: Number(quotation.discountAmount ?? 0),
      suggestedExtraChargesAmount: Number(quotation.extraChargesAmount ?? 0),
      suggestedGstPercent: Number(quotation.gstPercent ?? 5),
      paymentPolicyMode:
        quotation.paymentPolicyMode === 'COMPANY_DEFAULT' || quotation.paymentPolicyMode === 'CUSTOM'
          ? quotation.paymentPolicyMode
          : null,
      paymentTerms: quotation.terms ?? null,
      sections: quotation.sections.map((s: any) => ({
        id: s.id,
        parentId: s.parentId ?? null,
        title: s.title,
        description: s.description ?? null,
        sortOrder: s.sortOrder,
      })),
      items: quotation.items.map((item: any) => ({
        id: item.id,
        itemId: item.itemId ?? null,
        name: item.name,
        pricingKind: (item.pricingKind ?? 'ITEM') as any,
        pricingGroupId: item.pricingGroupId ? (groupIdMap.get(item.pricingGroupId) ?? item.pricingGroupId) : null,
        groupPricingMode: (item.groupPricingMode ?? null) as any,
        quantity: Number(item.quantity ?? 1),
        unit: item.unit ?? null,
        unitPrice: Number(item.unitPrice ?? 0),
        sectionId: item.sectionId ?? null,
        presentationSortOrder: item.presentationSortOrder ?? null,
        serviceDetails: item.serviceDetails ?? null,
      })),
      images,
    },
    adminUserId,
  );
}

export async function listEventQuotationTemplates(
  prisma: any,
  query: { search?: string; includeArchived?: boolean },
) {
  assertFeatureEnabled();
  const trimmed = query.search?.trim();
  const rows = await prisma.eventQuotationTemplate.findMany({
    where: {
      ...(query.includeArchived ? {} : { isArchived: false }),
      ...(trimmed
        ? {
            OR: [
              { name: { contains: trimmed, mode: 'insensitive' } },
              { description: { contains: trimmed, mode: 'insensitive' } },
              { eventType: { contains: trimmed, mode: 'insensitive' } },
            ],
          }
        : {}),
    },
    include: EVENT_TEMPLATE_INCLUDE,
    orderBy: [{ isArchived: 'asc' }, { updatedAt: 'desc' }, { name: 'asc' }],
  });
  return rows.map(serializeEventTemplate);
}

export async function getEventQuotationTemplateById(prisma: any, templateId: string) {
  assertFeatureEnabled();
  const row = await prisma.eventQuotationTemplate.findUnique({
    where: { id: templateId },
    include: EVENT_TEMPLATE_INCLUDE,
  });
  if (!row) throw new NotFoundException('Event quotation template not found');
  return serializeEventTemplate(row);
}

export async function updateEventQuotationTemplate(
  prisma: any,
  templateId: string,
  input: Partial<EventTemplateWriteInput> & { isArchived?: boolean },
) {
  assertFeatureEnabled();
  const deferredDeletes: string[] = [];
  const result = await prisma.$transaction(async (tx: any) => {
    const existing = await tx.eventQuotationTemplate.findUnique({
      where: { id: templateId },
      include: { sections: true, items: true, images: true },
    });
    if (!existing) throw new NotFoundException('Event quotation template not found');

    if (input.isArchived !== undefined && Object.keys(input).every((k) => ['isArchived'].includes(k))) {
      await tx.eventQuotationTemplate.update({
        where: { id: templateId },
        data: { isArchived: Boolean(input.isArchived) },
      });
      const updated = await tx.eventQuotationTemplate.findUniqueOrThrow({
        where: { id: templateId },
        include: EVENT_TEMPLATE_INCLUDE,
      });
      return serializeEventTemplate(updated);
    }

    const oldAssetIds = existing.images.map((i: any) => i.assetId);

    const parsed = buildValidatedTemplateGraph({
      name: input.name ?? existing.name,
      description: input.description !== undefined ? input.description : existing.description,
      eventType: input.eventType !== undefined ? input.eventType : existing.eventType,
      templateStyle: input.templateStyle ?? existing.templateStyle,
      defaultGuestCount:
        input.defaultGuestCount !== undefined ? input.defaultGuestCount : existing.defaultGuestCount,
      suggestedDiscountAmount:
        input.suggestedDiscountAmount !== undefined
          ? input.suggestedDiscountAmount
          : Number(existing.suggestedDiscountAmount ?? 0),
      suggestedExtraChargesAmount:
        input.suggestedExtraChargesAmount !== undefined
          ? input.suggestedExtraChargesAmount
          : Number(existing.suggestedExtraChargesAmount ?? 0),
      suggestedGstPercent:
        input.suggestedGstPercent !== undefined
          ? input.suggestedGstPercent
          : Number(existing.suggestedGstPercent ?? 5),
      paymentPolicyMode:
        input.paymentPolicyMode !== undefined
          ? input.paymentPolicyMode
          : existing.paymentPolicyMode,
      paymentTerms:
        input.paymentTerms !== undefined ? input.paymentTerms : existing.paymentTerms,
      sections:
        input.sections ??
        existing.sections.map((s: any) => ({
          id: s.id,
          parentId: s.parentId ?? null,
          title: s.title,
          description: s.description ?? null,
          sortOrder: s.sortOrder,
        })),
      items:
        input.items ??
        existing.items.map((row: any) => ({
          id: row.id,
          itemId: row.itemId ?? null,
          name: row.name,
          pricingKind: row.pricingKind ?? 'ITEM',
          pricingGroupId: row.pricingGroupId ?? null,
          groupPricingMode: row.groupPricingMode ?? null,
          quantity: Number(row.quantity ?? 1),
          unit: row.unit ?? null,
          unitPrice: Number(row.unitPrice ?? 0),
          sectionId: row.sectionId ?? null,
          presentationSortOrder: row.presentationSortOrder ?? null,
          serviceDetails: row.serviceDetails ?? null,
        })),
      images:
        input.images ??
        existing.images.map((img: any) => ({
          assetId: img.assetId,
          targetType: img.sectionId ? ('SECTION' as const) : ('ITEM' as const),
          targetKey: img.sectionId ?? img.templateItemId,
          caption: img.caption ?? null,
          sortOrder: img.sortOrder,
          isCustomerVisible: Boolean(img.isCustomerVisible),
        })),
    });

    await tx.eventQuotationTemplate.update({
      where: { id: templateId },
      data: {
        name: parsed.name,
        description: parsed.description,
        eventType: parsed.eventType,
        templateStyle: parsed.templateStyle,
        defaultGuestCount: parsed.defaultGuestCount,
        suggestedDiscountAmount: parsed.suggestedDiscountAmount,
        suggestedExtraChargesAmount: parsed.suggestedExtraChargesAmount,
        suggestedGstPercent: parsed.suggestedGstPercent,
        paymentPolicyMode: parsed.paymentPolicyMode,
        paymentTerms: parsed.paymentTerms,
        ...(input.isArchived !== undefined ? { isArchived: Boolean(input.isArchived) } : {}),
      },
    });

    // Replace normalized template child rows cleanly without touching quotations created from this template.
    await tx.eventQuotationTemplateImage.deleteMany({ where: { templateId } });
    await tx.eventQuotationTemplateItem.deleteMany({ where: { templateId } });
    await tx.eventQuotationTemplateSection.deleteMany({ where: { templateId } });

    for (const s of parsed.sections.filter((sec) => sec.parentId === null)) {
      await tx.eventQuotationTemplateSection.create({
        data: { id: s.id, templateId, parentId: null, title: s.title, description: s.description, sortOrder: s.sortOrder },
      });
    }
    for (const s of parsed.sections.filter((sec) => sec.parentId !== null)) {
      await tx.eventQuotationTemplateSection.create({
        data: { id: s.id, templateId, parentId: s.parentId, title: s.title, description: s.description, sortOrder: s.sortOrder },
      });
    }
    for (const row of parsed.items) {
      await tx.eventQuotationTemplateItem.create({
        data: {
          id: row.id,
          templateId,
          sectionId: row.sectionId,
          itemId: row.itemId,
          name: row.name,
          pricingKind: row.pricingKind,
          pricingGroupId: row.pricingGroupId,
          groupPricingMode: row.groupPricingMode,
          quantity: row.quantity,
          unit: row.unit,
          unitPrice: row.unitPrice,
          sortOrder: row.sortOrder,
          presentationSortOrder: row.presentationSortOrder,
          serviceDetails: row.serviceDetails ?? Prisma.DbNull,
        },
      });
    }
    for (const img of parsed.normalizedImages) {
      await tx.eventQuotationTemplateImage.create({
        data: {
          templateId,
          sectionId: img.sectionId,
          templateItemId: img.templateItemId,
          assetId: img.assetId,
          caption: img.caption,
          sortOrder: img.sortOrder,
          isCustomerVisible: img.isCustomerVisible,
        },
      });
    }

    const removedAssetIds = oldAssetIds.filter(
      (id: string) => !parsed.normalizedImages.some((n) => n.assetId === id),
    );
    for (const assetId of new Set<string>(removedAssetIds)) {
      await cleanupOrphanedReferenceAssetIfUnused(tx, assetId, deferredDeletes);
    }

    const updated = await tx.eventQuotationTemplate.findUniqueOrThrow({
      where: { id: templateId },
      include: EVENT_TEMPLATE_INCLUDE,
    });
    return serializeEventTemplate(updated);
  }, { isolationLevel: 'Serializable', timeout: 30000 });
  if (deferredDeletes.length > 0) {
    await finalizeDeferredReferenceAssetCleanup(prisma, deferredDeletes);
  }
  return result;
}

export async function duplicateEventQuotationTemplate(
  prisma: any,
  templateId: string,
  adminUserId: string,
  customName?: string,
) {
  assertFeatureEnabled();
  const source = await prisma.eventQuotationTemplate.findUnique({
    where: { id: templateId },
    include: { sections: true, items: true, images: true },
  });
  if (!source) throw new NotFoundException('Event quotation template not found');

  const groupMap = new Map<string, string>();
  for (const item of source.items) {
    if (item.pricingKind === 'GROUP' && item.pricingGroupId && !groupMap.has(item.pricingGroupId)) {
      groupMap.set(item.pricingGroupId, randomUUID());
    }
  }

  return createEventQuotationTemplate(
    prisma,
    {
      name: customName?.trim() || `${source.name} (Copy)`.slice(0, 140),
      description: source.description ?? null,
      eventType: source.eventType ?? null,
      templateStyle: source.templateStyle,
      defaultGuestCount: source.defaultGuestCount ?? null,
      suggestedDiscountAmount: Number(source.suggestedDiscountAmount ?? 0),
      suggestedExtraChargesAmount: Number(source.suggestedExtraChargesAmount ?? 0),
      suggestedGstPercent: Number(source.suggestedGstPercent ?? 5),
      paymentPolicyMode:
        source.paymentPolicyMode === 'COMPANY_DEFAULT' || source.paymentPolicyMode === 'CUSTOM'
          ? source.paymentPolicyMode
          : null,
      paymentTerms: source.paymentTerms ?? null,
      sections: source.sections.map((s: any) => ({
        id: s.id,
        parentId: s.parentId ?? null,
        title: s.title,
        description: s.description ?? null,
        sortOrder: s.sortOrder,
      })),
      items: source.items.map((item: any) => ({
        id: item.id,
        itemId: item.itemId ?? null,
        name: item.name,
        pricingKind: (item.pricingKind ?? 'ITEM') as any,
        pricingGroupId: item.pricingGroupId ? (groupMap.get(item.pricingGroupId) ?? item.pricingGroupId) : null,
        groupPricingMode: (item.groupPricingMode ?? null) as any,
        quantity: Number(item.quantity ?? 1),
        unit: item.unit ?? null,
        unitPrice: Number(item.unitPrice ?? 0),
        sectionId: item.sectionId ?? null,
        presentationSortOrder: item.presentationSortOrder ?? null,
        serviceDetails: item.serviceDetails ?? null,
      })),
      images: source.images.map((img: any) => ({
        assetId: img.assetId,
        targetType: img.sectionId ? ('SECTION' as const) : ('ITEM' as const),
        targetKey: img.sectionId ?? img.templateItemId,
        caption: img.caption ?? null,
        sortOrder: img.sortOrder,
        isCustomerVisible: Boolean(img.isCustomerVisible),
      })),
    },
    adminUserId,
  );
}

export async function attachUploadedImageToTemplate(
  prisma: any,
  templateId: string,
  adminUserId: string,
  args: {
    targetType: ReferenceTargetType;
    targetId: string;
    validated: ValidatedReferenceImage;
    caption?: string | null;
    isCustomerVisible?: boolean;
    sourceMediaId?: string | null;
  },
) {
  assertFeatureEnabled();
  return prisma.$transaction(async (tx: any) => {
    const template = await tx.eventQuotationTemplate.findUnique({ where: { id: templateId } });
    if (!template) throw new NotFoundException('Event quotation template not found');

    let sectionId: string | null = null;
    let templateItemId: string | null = null;
    if (args.targetType === 'SECTION') {
      const s = await tx.eventQuotationTemplateSection.findFirst({ where: { id: args.targetId, templateId } });
      if (!s) throw new BadRequestException('Target section does not belong to this template');
      sectionId = s.id;
    } else {
      const it = await tx.eventQuotationTemplateItem.findFirst({ where: { id: args.targetId, templateId } });
      if (!it || !['ITEM', 'SERVICE', 'GROUP'].includes(it.pricingKind ?? '')) {
        throw new BadRequestException('Target template item does not belong to this template or cannot hold images');
      }
      templateItemId = it.id;
    }

    const existingCount = await tx.eventQuotationTemplateImage.count({
      where: { templateId, ...(sectionId ? { sectionId } : { templateItemId }) },
    });
    if (existingCount >= MAX_IMAGES_PER_TARGET) {
      throw new BadRequestException(`Template target cannot exceed ${MAX_IMAGES_PER_TARGET} images`);
    }

    const asset = await upsertReferenceImageAssetRecord(tx, args.validated, adminUserId, args.sourceMediaId);
    const maxSort = await tx.eventQuotationTemplateImage.aggregate({
      where: { templateId, ...(sectionId ? { sectionId } : { templateItemId }) },
      _max: { sortOrder: true },
    });
    const created = await tx.eventQuotationTemplateImage.create({
      data: {
        templateId,
        sectionId,
        templateItemId,
        assetId: asset.id,
        caption: sanitizeReferenceImageCaption(args.caption),
        sortOrder: (maxSort._max?.sortOrder ?? -1) + 1,
        isCustomerVisible: args.isCustomerVisible === true,
      },
      include: { asset: true },
    });
    return created;
  }, { isolationLevel: 'Serializable', timeout: 30000 });
}

export async function removeTemplateReferenceImage(
  prisma: any,
  templateId: string,
  imageId: string,
) {
  assertFeatureEnabled();
  const deferredDeletes: string[] = [];
  const result = await prisma.$transaction(async (tx: any) => {
    const row = await tx.eventQuotationTemplateImage.findFirst({
      where: { id: imageId, templateId },
    });
    if (!row) throw new NotFoundException('Template reference image not found');
    await tx.eventQuotationTemplateImage.delete({ where: { id: imageId } });
    await cleanupOrphanedReferenceAssetIfUnused(tx, row.assetId, deferredDeletes);
    return { deleted: true, id: imageId };
  }, { isolationLevel: 'Serializable', timeout: 30000 });
  if (deferredDeletes.length > 0) {
    await finalizeDeferredReferenceAssetCleanup(prisma, deferredDeletes);
  }
  return result;
}

export async function deleteOrArchiveEventTemplate(prisma: any, templateId: string) {
  assertFeatureEnabled();
  const deferredDeletes: string[] = [];
  const result = await prisma.$transaction(async (tx: any) => {
    const existing = await tx.eventQuotationTemplate.findUnique({
      where: { id: templateId },
      include: { images: true },
    });
    if (!existing) throw new NotFoundException('Event quotation template not found');

    const assetIds = existing.images.map((i: any) => i.assetId);
    await tx.eventQuotationTemplate.delete({ where: { id: templateId } });
    for (const assetId of new Set<string>(assetIds)) {
      await cleanupOrphanedReferenceAssetIfUnused(tx, assetId, deferredDeletes);
    }
    return { deleted: true, id: templateId };
  }, { isolationLevel: 'Serializable', timeout: 30000 });
  if (deferredDeletes.length > 0) {
    await finalizeDeferredReferenceAssetCleanup(prisma, deferredDeletes);
  }
  return result;
}

export async function applyEventQuotationTemplate(
  prisma: any,
  templateId: string,
  input: ApplyEventTemplateInput,
  adminUserId: string,
  allocateQuotationNumber: () => Promise<string>,
) {
  assertFeatureEnabled();

  const customerName = cleanTemplateText(input.customerName, 'Customer name', 120, true)!;
  const customerPhone = String(input.customerPhone ?? '').trim();
  if (!customerPhone) throw new BadRequestException('Customer phone is required');
  const customerEmail = input.customerEmail ? String(input.customerEmail).trim().toLowerCase() : null;
  const customerAddress = cleanTemplateText(input.customerAddress, 'Customer address', 300, false);
  const venue = cleanTemplateText(input.venue, 'Venue', 160, true)!;
  const eventDate = new Date(input.eventDate);
  if (Number.isNaN(eventDate.getTime())) {
    throw new BadRequestException('Valid eventDate is required');
  }

  return prisma.$transaction(async (tx: any) => {
    const template = await tx.eventQuotationTemplate.findUnique({
      where: { id: templateId },
      include: EVENT_TEMPLATE_INCLUDE,
    });
    if (!template) throw new NotFoundException('Event quotation template not found');
    if (template.isArchived) {
      throw new BadRequestException('Archived templates cannot be applied without unarchiving first');
    }

    const eventType =
      cleanTemplateText(input.eventType, 'Event type', 120, false) ??
      cleanTemplateText(template.eventType, 'Event type', 120, false) ??
      'Custom Event';
    const guestCount =
      input.guestCount !== undefined
        ? Math.max(1, Math.floor(Number(input.guestCount)))
        : (template.defaultGuestCount ?? 100);
    if (!Number.isInteger(guestCount) || guestCount < 1) {
      throw new BadRequestException('Guest count must be a positive integer');
    }

    const sectionIdMap = new Map<string, string>();
    for (const sec of template.sections) {
      sectionIdMap.set(sec.id, randomUUID());
    }
    const groupIdMap = new Map<string, string>();
    for (const item of template.items) {
      if (item.pricingKind === 'GROUP' && item.pricingGroupId && !groupIdMap.has(item.pricingGroupId)) {
        groupIdMap.set(item.pricingGroupId, randomUUID());
      }
    }

    const catalogWarnings: Array<{
      templateItemId: string;
      itemId: string;
      itemName: string;
      status: 'ARCHIVED' | 'DELETED';
      message: string;
    }> = [];

    const itemIdMap = new Map<string, string>();
    const rawLines = template.items.map((row: any, idx: number) => {
      const newId = randomUUID();
      itemIdMap.set(row.id, newId);

      // Verify live catalog compatibility without substituting another item.
      let resolvedCatalogItemId: string | null = row.itemId ?? null;
      if (row.itemId && !row.item) {
        resolvedCatalogItemId = null;
        catalogWarnings.push({
          templateItemId: row.id,
          itemId: row.itemId,
          itemName: row.name,
          status: 'DELETED',
          message: `Catalog item "${row.name}" is no longer in the catalog. Retained safely as a custom line.`,
        });
      } else if (row.itemId && row.item && row.item.isActive === false) {
        catalogWarnings.push({
          templateItemId: row.id,
          itemId: row.itemId,
          itemName: row.name,
          status: 'ARCHIVED',
          message: `Catalog item "${row.name}" is archived. Review before finalizing or replacing.`,
        });
      }

      const scalePerPerson = input.scalePerPersonToGuestCount !== false;
      const qty =
        row.pricingKind === 'GROUP' &&
        row.groupPricingMode === 'PER_PERSON' &&
        scalePerPerson
          ? guestCount
          : Number(row.quantity ?? 1);

      return {
        id: newId,
        itemId: resolvedCatalogItemId,
        name: row.name,
        pricingKind: row.pricingKind ?? 'ITEM',
        pricingGroupId: row.pricingGroupId ? (groupIdMap.get(row.pricingGroupId) ?? null) : null,
        groupPricingMode: row.groupPricingMode ?? null,
        quantity: qty,
        unit: row.unit ?? null,
        unitPrice: Number(row.unitPrice ?? 0),
        sortOrder: idx,
        sectionId: row.sectionId ? (sectionIdMap.get(row.sectionId) ?? null) : null,
        presentationSortOrder: row.presentationSortOrder ?? idx,
        serviceDetails: row.serviceDetails ? normalizeServiceDetails(row.serviceDetails) : null,
      };
    });

    const priced = priceQuotationLines(
      rawLines.map((l: any) => ({ ...l, itemId: l.itemId ?? undefined })),
    );
    const totals = calculateQuotationTotals(priced, {
      discountAmount: Number(template.suggestedDiscountAmount ?? 0),
      extraChargesAmount: Number(template.suggestedExtraChargesAmount ?? 0),
      gstPercent: Number(template.suggestedGstPercent ?? 5),
    });

    const policyMode = normalizePolicyMode(
      input.paymentPolicyMode !== undefined ? input.paymentPolicyMode : template.paymentPolicyMode,
    );
    const terms =
      input.terms !== undefined
        ? (input.terms ? String(input.terms) : null)
        : (template.paymentTerms ?? null);
    const notes =
      input.notes !== undefined
        ? (input.notes ? String(input.notes) : null)
        : null; // Never copy private operational notes

    const quotationNumber = await allocateQuotationNumber();
    const quotation = await tx.quotation.create({
      data: {
        quotationNumber,
        status: QuotationStatus.DRAFT,
        source: QuotationSource.ADMIN,
        presentationSchemaVersion: 1,
        templateStyle: template.templateStyle,
        customerName,
        customerPhone,
        customerEmail,
        customerAddress,
        eventDate,
        eventType,
        venue,
        guestCount,
        notes,
        terms,
        paymentPolicyMode: policyMode,
        ...totals,
        createdById: adminUserId,
      },
    });

    // Root sections before child sections
    for (const sec of template.sections.filter((s: any) => s.parentId === null)) {
      await tx.quotationSection.create({
        data: {
          id: sectionIdMap.get(sec.id)!,
          quotationId: quotation.id,
          parentId: null,
          title: sec.title,
          description: sec.description ?? null,
          sortOrder: sec.sortOrder,
        },
      });
    }
    for (const sec of template.sections.filter((s: any) => s.parentId !== null)) {
      await tx.quotationSection.create({
        data: {
          id: sectionIdMap.get(sec.id)!,
          quotationId: quotation.id,
          parentId: sectionIdMap.get(sec.parentId)!,
          title: sec.title,
          description: sec.description ?? null,
          sortOrder: sec.sortOrder,
        },
      });
    }

    for (let idx = 0; idx < rawLines.length; idx++) {
      const line = rawLines[idx];
      const pricedLine = priced[idx];
      await tx.quotationItem.create({
        data: {
          id: line.id,
          quotationId: quotation.id,
          itemId: line.itemId ?? null,
          name: line.name,
          pricingKind: line.pricingKind,
          pricingGroupId: line.pricingGroupId ?? null,
          groupPricingMode: pricedLine.groupPricingMode ?? null,
          quantity: line.quantity,
          unit: line.unit ?? null,
          unitPrice: line.unitPrice,
          amount: pricedLine.amount,
          sortOrder: line.sortOrder,
          sectionId: line.sectionId ?? null,
          presentationSortOrder: line.presentationSortOrder ?? null,
          serviceDetails: line.serviceDetails ?? Prisma.DbNull,
        },
      });
    }

    for (const img of template.images ?? []) {
      const targetSectionId = img.sectionId ? (sectionIdMap.get(img.sectionId) ?? null) : null;
      const targetItemId = img.templateItemId ? (itemIdMap.get(img.templateItemId) ?? null) : null;
      if (!targetSectionId && !targetItemId) continue;
      if (!img.asset) continue;
      await tx.quotationReferenceImage.create({
        data: {
          quotationId: quotation.id,
          sectionId: targetSectionId,
          quotationItemId: targetItemId,
          assetId: img.assetId,
          caption: img.caption ?? null,
          sortOrder: img.sortOrder,
          isCustomerVisible: Boolean(img.isCustomerVisible),
        },
      });
    }

    const fullQuotation = await tx.quotation.findUniqueOrThrow({
      where: { id: quotation.id },
      include: {
        sections: { orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }] },
        items: { orderBy: { sortOrder: 'asc' }, include: { item: { include: { category: true } } } },
        referenceImages: { orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }], include: { asset: true } },
      },
    });

    return {
      quotation: fullQuotation,
      templateId: template.id,
      templateName: template.name,
      catalogWarnings,
      pricingReviewRequired: true,
    };
  }, { isolationLevel: 'Serializable', timeout: 30000 });
}

export async function readTemplateReferenceImageContent(
  prisma: any,
  templateId: string,
  imageId: string,
): Promise<{ buffer: Buffer; mimeType: string; sha256: string; caption: string | null }> {
  assertFeatureEnabled();
  const row = await prisma.eventQuotationTemplateImage.findFirst({
    where: { id: imageId, templateId },
    include: { asset: true },
  });
  if (!row || !row.asset) throw new NotFoundException('Template reference image not found');
  const buffer = readVerifiedReferenceAssetBytes({
    id: row.asset.id,
    sha256: row.asset.sha256,
    mimeType: row.asset.mimeType,
    storageKey: row.asset.storageKey,
    caption: row.caption,
  });
  return {
    buffer,
    mimeType: row.asset.mimeType,
    sha256: row.asset.sha256,
    caption: row.caption ?? null,
  };
}
