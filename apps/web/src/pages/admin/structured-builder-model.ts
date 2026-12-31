import { hundredths, roundRatio } from './quotation-builder-helpers.ts';

export type Section = { key: string; saved: boolean; parentId: string | null; title: string; description: string; sortOrder: number };
export type ServiceDetails = { schemaVersion: 1; description: string | null; specifications: Array<{ key: string; label: string; value: string }>; components: Array<{ key: string; name: string; description: string | null; quantity: string | null; unit: string | null; notes: string | null }>; inclusions: Array<{ key: string; text: string }>; exclusions: Array<{ key: string; text: string }>; customerNotes: string | null };
export type Line = { key: string; saved: boolean; itemId: string | null; name: string; pricingKind: 'GROUP' | 'GROUP_DISH' | 'ITEM' | 'SERVICE'; pricingGroupId: string | null; groupPricingMode: 'PER_PERSON' | 'FIXED' | null; quantity: number; unit: string; unitPrice: number; sectionId: string | null; presentationSortOrder: number | null; sortOrder?: number; serviceDetails?: ServiceDetails | null; privateOperationalNotes?: string | null };
export type Draft = { sections: Section[]; lines: Line[]; removedIds: string[] };
export const newId = () => crypto.randomUUID();
export const emptyServiceDetails = (): ServiceDetails => ({ schemaVersion: 1, description: null, specifications: [], components: [], inclusions: [], exclusions: [], customerNotes: null });
export function serviceDetailsFromServer(value: any): ServiceDetails | null {
  if (!value) return null;
  if (value.schemaVersion !== 1 || !Array.isArray(value.specifications) || !Array.isArray(value.components) || !Array.isArray(value.inclusions) || !Array.isArray(value.exclusions)) throw new Error('Unsupported service details format.');
  return { schemaVersion: 1, description: value.description ?? null, specifications: value.specifications.map((row: any) => ({ key: newId(), label: row.label, value: row.value })), components: value.components.map((row: any) => ({ key: newId(), name: row.name, description: row.description ?? null, quantity: row.quantity ?? null, unit: row.unit ?? null, notes: row.notes ?? null })), inclusions: value.inclusions.map((text: string) => ({ key: newId(), text })), exclusions: value.exclusions.map((text: string) => ({ key: newId(), text })), customerNotes: value.customerNotes ?? null };
}
export function serializeServiceDetails(value: ServiceDetails | null | undefined) {
  if (value === undefined) return undefined;
  if (value === null) return null;
  return { schemaVersion: 1, description: value.description, specifications: value.specifications.map(({ label, value: entry }) => ({ label, value: entry })), components: value.components.map(({ name, description, quantity, unit, notes }) => ({ name, description, quantity, unit, notes })), inclusions: value.inclusions.map(row => row.text), exclusions: value.exclusions.map(row => row.text), customerNotes: value.customerNotes };
}

export function changedFields<T extends object>(current: T, previous: T): Partial<T> {
  return Object.fromEntries(Object.entries(current).filter(([key, value]) => value !== previous[key as keyof T])) as Partial<T>;
}

export function menuConflicts(lines: Line[], itemIds: string[], sectionId: string | null, kind: Line['pricingKind'], groupId: string) {
  return itemIds.filter(id => lines.some(line => line.itemId === id && line.sectionId === sectionId && line.pricingKind === kind && (kind !== 'GROUP_DISH' || line.pricingGroupId === groupId)));
}

export function validateDraft(draft: Draft): string | null {
  if (draft.sections.length > 500 || draft.lines.length > 5000) return 'Too many sections or items.';
  const ids = new Set(draft.sections.map(s => s.key));
  if (ids.size !== draft.sections.length) return 'Duplicate section identity.';
  for (const section of draft.sections) {
    if (!section.title.trim() || section.title.length > 200 || section.description.length > 5000) return 'Each heading needs a title of at most 200 characters and a description of at most 5,000 characters.';
    if (section.parentId) { const parent = draft.sections.find(s => s.key === section.parentId); if (!parent || parent.parentId || parent.key === section.key) return 'Headings support at most two levels.'; }
  }
  if (!draft.lines.length) return 'Add at least one item, package or service.';
  const groups = draft.lines.filter(line => line.pricingKind === 'GROUP');
  if (groups.some(group => !group.pricingGroupId || !draft.lines.some(line => line.pricingKind === 'GROUP_DISH' && line.pricingGroupId === group.pricingGroupId))) return 'Each package needs at least one included item.';
  for (const line of draft.lines) {
    if (!line.name.trim() || (line.sectionId && !ids.has(line.sectionId))) return 'Check item names and section assignments.';
    if (line.pricingKind === 'GROUP_DISH' && !groups.some(group => group.pricingGroupId === line.pricingGroupId)) return 'Every included item needs a package.';
    if (line.pricingKind !== 'GROUP_DISH' && (!Number.isFinite(line.quantity) || line.quantity <= 0 || !Number.isFinite(line.unitPrice) || line.unitPrice < 0)) return 'Check quantities and rates.';
    if (line.pricingKind === 'GROUP' && line.groupPricingMode === 'PER_PERSON' && !Number.isInteger(line.quantity)) return 'A per-person package needs a whole number of guests.';
    if (line.pricingKind === 'GROUP_DISH' && (line.serviceDetails || line.privateOperationalNotes)) return 'Clear service details and private notes before marking an item as included.';
    const details = line.serviceDetails;
    if (details && (details.specifications.length > 50 || details.components.length > 50 || details.inclusions.length > 50 || details.exclusions.length > 50 || (details.description?.length ?? 0) > 5000 || (details.customerNotes?.length ?? 0) > 5000 || details.specifications.some(s => !s.label.trim() || !s.value.trim() || s.label.length > 200 || s.value.length > 500) || details.components.some(c => !c.name.trim() || c.name.length > 200 || (c.description?.length ?? 0) > 2000 || (c.notes?.length ?? 0) > 2000 || (c.unit?.length ?? 0) > 100 || (c.quantity != null && c.quantity !== '' && !/^(?:0|[1-9]\d{0,8})(?:\.\d{1,3})?$/.test(c.quantity))) || details.inclusions.some(v => !v.text.trim() || v.text.length > 1000) || details.exclusions.some(v => !v.text.trim() || v.text.length > 1000) || new TextEncoder().encode(JSON.stringify(serializeServiceDetails(details))).length > 50000 || /[<>]/.test(JSON.stringify(serializeServiceDetails(details))) || /(?:data:image\/|https?:\/\/)/i.test(JSON.stringify(serializeServiceDetails(details))))) return 'Check service detail lengths, required text and component quantities (up to 3 decimal places).';
    if ((line.privateOperationalNotes?.length ?? 0) > 5000 || /[<>]|data:image\/|https?:\/\//i.test(line.privateOperationalNotes ?? '')) return 'Check private operational notes.';
  }
  return null;
}

export function payloadForDraft(draft: Draft) {
  return {
    presentationSchemaVersion: 1,
    presentationSections: draft.sections.map(s => ({ ...(s.saved ? { id: s.key } : { clientId: s.key }), parentId: s.parentId, title: s.title, description: s.description || null, sortOrder: s.sortOrder })),
    items: draft.lines.map(l => ({ ...(l.saved ? { id: l.key } : { clientId: l.key }), itemId: l.itemId, name: l.name, pricingKind: l.pricingKind, pricingGroupId: l.pricingGroupId, groupPricingMode: l.groupPricingMode, quantity: l.quantity, unit: l.unit || null, unitPrice: l.unitPrice, sectionId: l.sectionId, presentationSortOrder: l.presentationSortOrder, ...(l.serviceDetails !== undefined ? { serviceDetails: serializeServiceDetails(l.serviceDetails) } : {}), ...(l.privateOperationalNotes !== undefined ? { privateOperationalNotes: l.privateOperationalNotes } : {}) })),
    removeItemIds: draft.removedIds,
  };
}

export function applyIdentityMap(draft: Draft, map: { sections?: Record<string, string>; items?: Record<string, string> }): Draft {
  if (draft.sections.some(s => !s.saved && !map.sections?.[s.key]) || draft.lines.some(l => !l.saved && !map.items?.[l.key])) throw new Error('The server did not return all new identities. Reload the saved quotation.');
  const section = (id: string | null) => id === null ? null : map.sections?.[id] ?? id;
  return { sections: draft.sections.map(s => ({ ...s, key: section(s.key)!, parentId: section(s.parentId), saved: true })), lines: draft.lines.map(l => ({ ...l, key: map.items?.[l.key] ?? l.key, sectionId: section(l.sectionId), saved: true })), removedIds: [] };
}

export function unsectionAndRemove(draft: Draft, sectionId: string): Draft {
  return { ...draft, sections: draft.sections.filter(s => s.key !== sectionId).map(s => s.parentId === sectionId ? { ...s, parentId: null } : s), lines: draft.lines.map(line => line.sectionId === sectionId ? { ...line, sectionId: null } : line) };
}

/** Build the internal review in presentation order without changing draft or charge order. */
export function orderedReview(draft: Draft) {
  const byKey = (a: { key: string }, b: { key: string }) => a.key < b.key ? -1 : a.key > b.key ? 1 : 0;
  const sectionOrder = (a: Section, b: Section) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0) || byKey(a, b);
  const lineOrder = (a: Line, b: Line) => (a.presentationSortOrder ?? a.sortOrder ?? 0) - (b.presentationSortOrder ?? b.sortOrder ?? 0) || byKey(a, b);
  const roots = draft.sections.filter(section => section.parentId === null).sort(sectionOrder);
  const sections = roots.flatMap(root => [root, ...draft.sections.filter(section => section.parentId === root.key).sort(sectionOrder)]);
  return [...sections.map(section => ({ section, lines: draft.lines.filter(line => line.sectionId === section.key).sort(lineOrder) })),
    { section: null, lines: draft.lines.filter(line => line.sectionId === null).sort(lineOrder) }];
}

export function totals(lines: Line[], discount: number, extra: number, gst: number) {
  const subtotal = lines.filter(l => l.pricingKind !== 'GROUP_DISH').reduce((sum, line) => sum + roundRatio(hundredths(line.quantity) * hundredths(line.unitPrice), 100n), 0n);
  const taxable = subtotal - hundredths(discount) + hundredths(extra);
  const tax = roundRatio((taxable < 0n ? 0n : taxable) * hundredths(gst), 10000n);
  return { subtotal: Number(subtotal) / 100, taxable: Number(taxable) / 100, tax: Number(tax) / 100, total: Number(taxable + tax) / 100 };
}
