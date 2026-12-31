import { BadRequestException } from '@nestjs/common';

type Obj = Record<string, unknown>;
function fail(message: string): never { throw new BadRequestException(message); }
function object(value: unknown, allowed: string[], label: string): Obj {
  if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).some(key => !allowed.includes(key))) fail(`Invalid ${label} fields`);
  return value as Obj;
}
function text(value: unknown, label: string, max: number, required = false): string | null {
  if (value == null && !required) return null;
  if (typeof value !== 'string') return fail(`Invalid ${label}`);
  const trimmed = value.trim();
  if ((required && !trimmed) || trimmed.length > max || /[<>]|data:image\/|https?:\/\//i.test(trimmed)) fail(`Invalid ${label}`);
  return trimmed || null;
}
function list(value: unknown, label: string): unknown[] {
  if (!Array.isArray(value) || value.length > 50) fail(`Invalid ${label} collection`);
  return value;
}

/** Strictly validate and deterministically normalize a complete customer-visible scope. */
export function normalizeServiceDetails(value: unknown): any {
  if (value === null) return null;
  const src = object(value, ['schemaVersion', 'description', 'specifications', 'components', 'inclusions', 'exclusions', 'customerNotes'], 'service details');
  if (src.schemaVersion !== 1) fail('Unsupported service details schema version');
  if (Buffer.byteLength(JSON.stringify(src), 'utf8') > 50000) fail('Service details exceed 50 KB');
  const specifications = list(src.specifications, 'specifications').map(value => { const row = object(value, ['label', 'value'], 'specification'); return { label: text(row.label, 'specification label', 200, true), value: text(row.value, 'specification value', 500, true) }; });
  const components = list(src.components, 'components').map(value => {
    const row = object(value, ['name', 'description', 'quantity', 'unit', 'notes'], 'component');
    const quantity = row.quantity == null || row.quantity === '' ? null : row.quantity;
    if (quantity !== null && (typeof quantity !== 'string' || !/^(?:0|[1-9]\d{0,8})(?:\.\d{1,3})?$/.test(quantity))) fail('Component quantity must be a non-negative decimal string with at most 9 integer and 3 fractional digits');
    return { name: text(row.name, 'component name', 200, true), description: text(row.description, 'component description', 2000), quantity, unit: text(row.unit, 'component unit', 100), notes: text(row.notes, 'component notes', 2000) };
  });
  const inclusions = list(src.inclusions, 'inclusions').map(value => text(value, 'inclusion', 1000, true));
  const exclusions = list(src.exclusions, 'exclusions').map(value => text(value, 'exclusion', 1000, true));
  return { schemaVersion: 1, description: text(src.description, 'description', 5000), specifications, components, inclusions, exclusions, customerNotes: text(src.customerNotes, 'customer notes', 5000) };
}

export function normalizePrivateNote(value: unknown) { return text(value, 'private operational note', 5000); }
