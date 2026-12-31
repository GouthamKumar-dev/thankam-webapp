import { BadRequestException, ConflictException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { randomUUID } from 'crypto';
import { priceQuotationLines, calculateQuotationTotals } from './quotation-pricing';
import { validatePresentation, PresentationSection } from './quotation-sections';
import { normalizePrivateNote, normalizeServiceDetails } from './service-details';

const keys = ['customerName', 'customerPhone', 'customerEmail', 'customerAddress', 'eventDate', 'eventType', 'venue', 'guestCount', 'menuId', 'notes', 'terms', 'paymentPolicyMode', 'templateStyle'] as const;
const lineKey = (x: any) => [x.id, x.itemId ?? null, x.name, x.pricingKind ?? null, x.pricingGroupId ?? null, x.groupPricingMode ?? null, String(x.quantity), x.unit ?? null, String(x.unitPrice), x.sortOrder, x.sectionId ?? null, x.presentationSortOrder ?? null, x.serviceDetails == null ? null : normalizeServiceDetails(x.serviceDetails)];
const canonical = (x: any) => JSON.stringify(x);
function fail(message: string): never { throw new BadRequestException(message); }
function featureEnabled() { if (process.env.QUOTATION_PRESENTATION_FOUNDATION !== 'true') fail('Structured presentation is unavailable'); }

/** Writes an explicitly enabled structured draft as one atomic pricing/presentation operation. */
export async function writeStructured(prisma: any, dto: any, options: { id?: string; expectedUpdatedAt?: Date; createdById?: string; quotationNumber?: string }) {
  featureEnabled();
  if (dto.presentationSchemaVersion !== undefined && dto.presentationSchemaVersion !== 1) fail('Unsupported presentation schema version');
  if (!options.id && dto.presentationSchemaVersion !== 1) fail('Structured creation requires presentation schema version 1');
  if (options.id && (dto.items !== undefined || dto.presentationSections !== undefined || dto.removeItemIds !== undefined) && dto.presentationSchemaVersion !== 1) fail('Presentation-aware version 1 is required for section or item changes');
  if (options.id && !options.expectedUpdatedAt) throw new ConflictException('Structured updates require expectedUpdatedAt');
  return prisma.$transaction(async (tx: any) => {
    const old = options.id ? await tx.quotation.findFirst({ where: { id: options.id, isDeleted: false }, include: { sections: true, items: { orderBy: { sortOrder: 'asc' } } } }) : null;
    if (options.id && !old) fail('Quotation not found');
    if (old && old.presentationSchemaVersion !== 1) fail('Legacy quotations cannot be implicitly converted');
    if (old && new Date(old.updatedAt).getTime() !== options.expectedUpdatedAt!.getTime()) throw new ConflictException('Quotation changed; reload before editing');
    if (old && (old.status === 'FINALIZED' || old.agreementStatus === 'INITIATED' || old.agreementStatus === 'ACCEPTED' || (old.agreementStatus === 'NOT_INITIATED' && old.activeAgreementId) || old.acceptedAgreementId || old.acceptedCommercialVersion != null || old.acceptedByPhone != null || old.acceptedDocumentSha256 != null || old.agreementAcceptedAt != null)) fail('Commercial details cannot be changed while finalized or an agreement is active');
    if (dto.menuId !== undefined && old && dto.menuId !== old.menuId) fail('Menu changes are not supported in structured drafts');
    const oldSections: any[] = old?.sections ?? [];
    const oldItems: any[] = old?.items ?? [];
    const oldPrivate: Array<{ quotationItemId: string; note: string }> = old ? await tx.quotationItemPrivateNote.findMany({ where: { item: { quotationId: old.id } } }) : [];
    const privateNotes = new Map<string, string | null>(oldPrivate.map(row => [row.quotationItemId, row.note]));
    const sectionAliases = new Map<string, string>();
    let sections: PresentationSection[];
    if (dto.presentationSections === undefined) sections = oldSections.map(({ id, parentId, title, description, sortOrder }) => ({ id, parentId, title, description, sortOrder }));
    else {
      if (!Array.isArray(dto.presentationSections) || dto.presentationSections.length > 500) fail('Invalid section collection');
      const seen = new Set<string>();
      sections = dto.presentationSections.map((s: any) => {
        if (!s || typeof s !== 'object' || (!!s.id === !!s.clientId)) fail('Each section requires exactly one id or clientId');
        const key = s.id ?? s.clientId;
        if (typeof key !== 'string' || !key.trim() || key.length > 128 || seen.has(key)) fail('Invalid or duplicate section identity');
        seen.add(key);
        if (s.id && !oldSections.some(v => v.id === s.id)) fail('Unknown or foreign section ID');
        const id = s.id ?? randomUUID(); sectionAliases.set(key, id);
        return { id, parentId: s.parentId ?? null, title: s.title, description: s.description ?? null, sortOrder: s.sortOrder };
      });
      sections = sections.map(s => ({ ...s, parentId: s.parentId === null ? null : sectionAliases.get(s.parentId) ?? fail('Unknown section parent') }));
    }
    for (const s of sections) if (!sectionAliases.has(s.id)) sectionAliases.set(s.id, s.id);
    const removals: string[] = dto.removeItemIds ?? [];
    if (!Array.isArray(removals) || new Set(removals).size !== removals.length || removals.some(id => !oldItems.some(v => v.id === id))) fail('Unknown, foreign or duplicate removed line ID');
    const changes: any[] = dto.items ?? [];
    if (!Array.isArray(changes) || changes.length > 5000) fail('Invalid line collection');
    const seenLines = new Set<string>(); const mapping: Record<string, string> = {};
    const items = oldItems.filter(row => !removals.includes(row.id)).map(row => ({ ...row }));
    for (const row of changes) {
      if (!row || (!!row.id === !!row.clientId)) fail('Each line requires exactly one id or clientId');
      const key = row.id ?? row.clientId;
      if (typeof key !== 'string' || !key.trim() || key.length > 128 || seenLines.has(key) || removals.includes(key)) fail('Invalid or duplicate line identity');
      seenLines.add(key);
      const index = row.id ? items.findIndex(v => v.id === row.id) : -1;
      if (row.id && index < 0) fail('Unknown or foreign line ID');
      const prior = index >= 0 ? items[index] : null;
      const id = prior?.id ?? randomUUID(); if (row.clientId) mapping[row.clientId] = id;
      const serviceDetails = row.serviceDetails === undefined ? prior?.serviceDetails ?? null : normalizeServiceDetails(row.serviceDetails);
      if (row.privateOperationalNotes !== undefined) privateNotes.set(id, normalizePrivateNote(row.privateOperationalNotes));
      const sectionId = row.sectionId === undefined ? prior?.sectionId ?? null : row.sectionId === null ? null : sectionAliases.get(row.sectionId) ?? fail('Unknown or foreign line section');
      const next = { id, itemId: row.itemId === undefined ? prior?.itemId ?? null : row.itemId, name: row.name, pricingKind: row.pricingKind === undefined ? prior?.pricingKind ?? null : row.pricingKind, pricingGroupId: row.pricingGroupId === undefined ? prior?.pricingGroupId ?? null : row.pricingGroupId, groupPricingMode: row.groupPricingMode === undefined ? prior?.groupPricingMode ?? null : row.groupPricingMode, quantity: row.quantity, unit: row.unit === undefined ? prior?.unit ?? null : row.unit, unitPrice: row.unitPrice, sortOrder: prior?.sortOrder ?? (Math.max(-1, ...items.map(item => item.sortOrder)) + 1), sectionId, presentationSortOrder: row.presentationSortOrder === undefined ? prior?.presentationSortOrder ?? null : row.presentationSortOrder, serviceDetails };
      if (index >= 0) items[index] = next; else items.push(next);
    }
    if (!items.length) fail('At least one quotation line is required');
    const newlyLinkedItemIds = Array.from(
      new Set(
        items
          .filter((item) => {
            if (!item.itemId) return false;
            const prev = oldItems.find((v) => v.id === item.id);
            return !prev || prev.itemId !== item.itemId;
          })
          .map((item) => item.itemId as string),
      ),
    );
    if (newlyLinkedItemIds.length > 0 && typeof tx?.item?.findMany === 'function') {
      const activeRows = await tx.item.findMany({
        where: { id: { in: newlyLinkedItemIds }, isActive: true },
        select: { id: true },
      });
      if (activeRows.length !== newlyLinkedItemIds.length) {
        fail('Inactive or retired catalog items cannot be newly selected on a quotation.');
      }
    }
    for (const item of items) if (!['SERVICE', 'ITEM', 'GROUP'].includes(item.pricingKind) && (item.serviceDetails != null || privateNotes.get(item.id))) fail('Clear service details and private notes before changing to an included dish');
    validatePresentation(sections, items);
    const priced = priceQuotationLines(items);
    const adjustment = { discountAmount: dto.discountAmount ?? old?.discountAmount ?? 0, extraChargesAmount: dto.extraChargesAmount ?? old?.extraChargesAmount ?? 0, gstPercent: dto.gstPercent ?? old?.gstPercent ?? 5 };
    const totals = calculateQuotationTotals(priced, adjustment);
    const sectionSignature = (values: any[]) => values.map(({id,parentId,title,description,sortOrder}) => [id,parentId,title,description ?? null,sortOrder]).sort((a,b) => String(a[0]).localeCompare(String(b[0])));
    const fieldsChanged = !old || keys.some(key => dto[key] !== undefined && String(key === 'eventDate' ? new Date(dto[key]).getTime() : dto[key] ?? '') !== String(key === 'eventDate' ? new Date(old[key]).getTime() : old[key] ?? '')) || ['discountAmount','extraChargesAmount','gstPercent'].some(key => dto[key] !== undefined && !new Prisma.Decimal(dto[key]).eq(old[key]));
    const changed = !old || fieldsChanged || canonical(sectionSignature(sections)) !== canonical(sectionSignature(oldSections)) || canonical(priced.map(lineKey)) !== canonical(oldItems.map(lineKey));
    const privateChanged = items.some(item => (privateNotes.get(item.id) ?? null) !== (oldPrivate.find(row => row.quotationItemId === item.id)?.note ?? null));
    if (old && !changed && !privateChanged) return { quotation: await tx.quotation.findUniqueOrThrow({ where: { id: old.id }, include: { items: { orderBy: { sortOrder: 'asc' } }, sections: true } }), sectionIds: Object.fromEntries(sectionAliases), itemIds: mapping };
    const fields: any = {}; for (const key of keys) if (dto[key] !== undefined) fields[key] = key === 'eventDate' ? new Date(dto[key]) : dto[key];
    let quotation: any;
    if (old) {
      const result = await tx.quotation.updateMany({ where: { id: old.id, updatedAt: options.expectedUpdatedAt, status: { not: 'FINALIZED' }, agreementStatus: { notIn: ['INITIATED', 'ACCEPTED'] }, OR: [{ agreementStatus: 'REJECTED' }, { activeAgreementId: null }], acceptedAgreementId: null, acceptedCommercialVersion: null, acceptedByPhone: null, acceptedDocumentSha256: null, agreementAcceptedAt: null, isDeleted: false }, data: { ...fields, ...totals, commercialVersion: changed ? { increment: 1 } : undefined, reviewVersion: changed ? { increment: 1 } : undefined } });
      if (result.count !== 1) throw new ConflictException('Quotation changed; reload before editing');
      quotation = { id: old.id };
    } else quotation = await tx.quotation.create({ data: { ...fields, ...totals, quotationNumber: options.quotationNumber, createdById: options.createdById, presentationSchemaVersion: 1 } });
    const quotationId = quotation.id;
    // Create roots before children; retain existing IDs. Detach old parents first so valid reparenting cannot violate FKs.
    for (const s of oldSections) if (s.parentId) await tx.quotationSection.update({ where: { id: s.id }, data: { parentId: null } });
    for (const s of sections) await tx.quotationSection.upsert({ where: { id: s.id }, create: { ...s, parentId: null, quotationId }, update: { title: s.title, description: s.description, sortOrder: s.sortOrder, parentId: null } });
    for (const s of sections) if (s.parentId) await tx.quotationSection.update({ where: { id: s.id }, data: { parentId: s.parentId } });
    if (removals.length) await tx.quotationItem.deleteMany({ where: { quotationId, id: { in: removals } } });
    for (const row of priced) {
      const { id, itemId, name, pricingKind, pricingGroupId, groupPricingMode, quantity, unit, unitPrice, amount, sortOrder, sectionId, presentationSortOrder, serviceDetails } = row;
      const data = { itemId, name, pricingKind, pricingGroupId, groupPricingMode, quantity, unit, unitPrice, amount, sortOrder, sectionId, presentationSortOrder, serviceDetails: serviceDetails ?? Prisma.DbNull };
      if (oldItems.some(v => v.id === id)) await tx.quotationItem.update({ where: { id }, data });
      else await tx.quotationItem.create({ data: { id, quotationId, ...data } });
      const note = privateNotes.get(id);
      if (note) await tx.quotationItemPrivateNote.upsert({ where: { quotationItemId: id }, create: { quotationItemId: id, note }, update: { note } });
      else if (oldPrivate.some(value => value.quotationItemId === id)) await tx.quotationItemPrivateNote.deleteMany({ where: { quotationItemId: id } });
    }
    const removeSections = oldSections.filter(s => !sections.some(next => next.id === s.id)).map(s => s.id);
    if (removeSections.length) await tx.quotationSection.deleteMany({ where: { quotationId, id: { in: removeSections } } });
    const result = await tx.quotation.findUniqueOrThrow({ where: { id: quotationId }, include: { items: { orderBy: { sortOrder: 'asc' } }, sections: { orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }] } } });
    return { quotation: result, sectionIds: Object.fromEntries(sectionAliases), itemIds: mapping };
  }, { isolationLevel: 'Serializable', timeout: 30000 }).catch((error: any) => { if (error?.code === 'P2034' || error?.code === 'P2025') throw new ConflictException('Quotation changed; reload before editing'); throw error; });
}
