import { BadRequestException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { calculateQuotationTotals, priceQuotationLines } from './quotation-pricing';
import { presentQuotation } from './quotation-presentation';
import { validatePresentation } from './quotation-sections';
import { normalizeServiceDetails } from './service-details';

type DecimalValue = Prisma.Decimal.Value;
export type CustomerPresentationInputLine = {
  id: string; itemId?: string | null; name: string; pricingKind: string | null; pricingGroupId: string | null;
  groupPricingMode: string | null; quantity: DecimalValue; unit: string | null;
  unitPrice: DecimalValue; amount: DecimalValue; sortOrder: number;
  sectionId: string | null; presentationSortOrder: number | null; serviceDetails?: unknown;
};
export type CustomerReferenceImage = {
  id: string;
  assetId?: string;
  mimeType: 'image/png' | 'image/jpeg';
  sha256: string;
  width: number;
  height: number;
  caption: string | null;
  sortOrder: number;
};
export type CustomerPresentationInputReferenceImage = {
  id: string;
  sectionId: string | null;
  quotationItemId: string | null;
  assetId?: string;
  caption: string | null;
  sortOrder: number;
  isCustomerVisible: boolean;
  asset?: { id?: string; mimeType: string; sha256: string; width: number; height: number } | null;
};
export type CustomerPresentationInput = {
  quotationNumber: string; status?: string; createdAt?: Date | string; eventDate: Date | string;
  eventType: string; venue: string; guestCount: number; customerName: string;
  notes?: string | null; terms?: string | null; commercialVersion?: number; reviewVersion?: number;
  presentationSchemaVersion: number | null; items: CustomerPresentationInputLine[];
  sections?: Array<{ id: string; parentId: string | null; title: string; description: string | null; sortOrder: number }>;
  referenceImages?: CustomerPresentationInputReferenceImage[];
  subTotal: DecimalValue; discountAmount: DecimalValue; extraChargesAmount: DecimalValue;
  gstPercent: DecimalValue; gstAmount: DecimalValue; grandTotal: DecimalValue;
};
export type CustomerServiceDetails = {
  schemaVersion: 1; description: string | null;
  specifications: Array<{ label: string; value: string }>;
  components: Array<{ name: string; description: string | null; quantity: string | null; unit: string | null; notes: string | null }>;
  inclusions: string[]; exclusions: string[]; customerNotes: string | null;
};
export type CustomerPresentationEntry = {
  id: string; name: string; kind: 'PACKAGE' | 'INCLUDED_DISH' | 'ITEM' | 'SERVICE' | 'LEGACY';
  packageId: string | null; serviceDetails: CustomerServiceDetails | null;
  referenceImages?: CustomerReferenceImage[];
};
export type CustomerPresentationSection = { id: string; title: string; description: string | null; sortOrder: number; entries: CustomerPresentationEntry[]; children: CustomerPresentationSection[]; referenceImages?: CustomerReferenceImage[] };
export type CustomerCommercialRow = { id: string; name: string; kind: string; packageId: string | null; quantity: string; unit: string | null; rate: string; amount: string };
export type CustomerQuotationPresentationV1 = {
  projectionSchemaVersion: 1; presentationMode: 'STRUCTURED' | 'LEGACY';
  quotation: { reference: string; status: string | null; date: string | null };
  customer: { name: string }; event: { date: string; type: string; venue: string; guestCount: number };
  sections: CustomerPresentationSection[]; unsectionedEntries: CustomerPresentationEntry[];
  commercialPackages: Array<{ id: string; lineId: string; name: string; displayReference: string; pricingMode: string; quantity: string; unit: string | null; rate: string; amount: string; includedEntryIds: string[]; sectionId: string | null; serviceDetails: CustomerServiceDetails | null; referenceImages?: CustomerReferenceImage[] }>;
  commercialSummary: { rows: CustomerCommercialRow[]; subtotal: string; discount: string; extraCharges: string; taxable: string; gstPercent: string; gst: string; total: string };
  terms: { notes: string | null; terms: string | null }; review: { commercialVersion: number | null; reviewVersion: number | null };
};
const compareId = (a: string, b: string) => a < b ? -1 : a > b ? 1 : 0;
const sectionOrder = (a: {sortOrder: number; id: string}, b: {sortOrder: number; id: string}) => a.sortOrder - b.sortOrder || compareId(a.id,b.id);
const lineOrder = (a: CustomerPresentationInputLine, b: CustomerPresentationInputLine) => (a.presentationSortOrder ?? a.sortOrder) - (b.presentationSortOrder ?? b.sortOrder) || compareId(a.id,b.id);
const commercialOrder = (a: CustomerPresentationInputLine, b: CustomerPresentationInputLine) => a.sortOrder - b.sortOrder || compareId(a.id,b.id);
const iso = (v: Date | string) => { const d = new Date(v); if (!Number.isFinite(d.getTime())) throw new BadRequestException('Invalid saved presentation date'); return d.toISOString(); };
const decimal = (v: DecimalValue) => new Prisma.Decimal(v).toString();
const label = (index: number) => { let n=index+1, result=''; while(n>0){n--;result=String.fromCharCode(65+n%26)+result;n=Math.floor(n/26)} return 'Package ' + result; };

/** Pure, internal projection of persisted rows. Structured records fail closed; legacy records remain permissive. */
export function projectCustomerQuotation(q: CustomerPresentationInput): CustomerQuotationPresentationV1 {
  if (q.presentationSchemaVersion != null && q.presentationSchemaVersion !== 1) throw new BadRequestException('Unsupported quotation presentation version');
  const structured = q.presentationSchemaVersion === 1;
  const lines = [...q.items].sort(commercialOrder);
  const sectionRows = q.sections ?? [];
  if (structured) {
    if (!Array.isArray(q.sections)) throw new BadRequestException('Saved presentation sections are required');
    validatePresentation(sectionRows, lines);
    if (lines.some(line => !['GROUP','GROUP_DISH','ITEM','SERVICE'].includes(line.pricingKind ?? '') || (line.pricingKind === 'GROUP_DISH' && line.serviceDetails != null))) throw new BadRequestException('Invalid structured line');
    const priced = priceQuotationLines(lines.map(line => ({ ...line, itemId: line.itemId ?? undefined })));
    for (let i=0; i<lines.length; i++) if (!priced[i].amount.eq(lines[i].amount)) throw new BadRequestException('Saved line amount does not match pricing');
    const totals = calculateQuotationTotals(priced, q);
    for (const key of ['subTotal','discountAmount','extraChargesAmount','gstPercent','gstAmount','grandTotal'] as const) if (!totals[key].eq(q[key])) throw new BadRequestException('Saved quotation totals do not match pricing');
  }
  const groups = new Map<string, number>();
  for (const line of lines) if (line.pricingKind === 'GROUP' && line.pricingGroupId) groups.set(line.pricingGroupId,(groups.get(line.pricingGroupId) ?? 0)+1);
  const resolvedChild = (l: CustomerPresentationInputLine) => l.pricingKind === 'GROUP_DISH' && !!l.pricingGroupId && groups.get(l.pricingGroupId) === 1;
  const visibleRefImages = (q.referenceImages ?? [])
    .filter((img) => img && img.isCustomerVisible === true && img.asset && (img.asset.mimeType === 'image/png' || img.asset.mimeType === 'image/jpeg'))
    .sort((a, b) => a.sortOrder - b.sortOrder || compareId(a.id, b.id));
  const mapRefImage = (img: CustomerPresentationInputReferenceImage): CustomerReferenceImage => ({
    id: img.id,
    assetId: img.asset?.id ?? img.assetId,
    mimeType: img.asset!.mimeType as 'image/png' | 'image/jpeg',
    sha256: img.asset!.sha256,
    width: img.asset!.width,
    height: img.asset!.height,
    caption: img.caption ?? null,
    sortOrder: img.sortOrder,
  });
  const sectionImages = (id: string): CustomerReferenceImage[] | undefined => {
    const matched = visibleRefImages.filter((img) => img.sectionId === id).map(mapRefImage);
    return matched.length > 0 ? matched : undefined;
  };
  const itemImages = (id: string): CustomerReferenceImage[] | undefined => {
    const matched = visibleRefImages.filter((img) => img.quotationItemId === id).map(mapRefImage);
    return matched.length > 0 ? matched : undefined;
  };
  const details = (line: CustomerPresentationInputLine): CustomerServiceDetails | null => line.serviceDetails == null ? null : normalizeServiceDetails(line.serviceDetails);
  const entry = (line: CustomerPresentationInputLine): CustomerPresentationEntry => {
    const kind = line.pricingKind === 'GROUP' ? 'PACKAGE' : resolvedChild(line) ? 'INCLUDED_DISH' : line.pricingKind === 'ITEM' ? 'ITEM' : line.pricingKind === 'SERVICE' ? 'SERVICE' : 'LEGACY';
    const refImgs = kind === 'ITEM' || kind === 'SERVICE' ? itemImages(line.id) : undefined;
    return {
      id: line.id,
      name: line.name,
      kind,
      packageId: line.pricingKind === 'GROUP' || resolvedChild(line) ? line.pricingGroupId : null,
      serviceDetails: line.pricingKind === 'GROUP' ? null : details(line),
      ...(refImgs ? { referenceImages: refImgs } : {}),
    };
  };
  const bySection = (id: string | null) => lines.filter(l => (structured ? l.sectionId : null) === id).sort(lineOrder).map(entry);
  const makeSection = (s: typeof sectionRows[number]): CustomerPresentationSection | null => {
    const children = sectionRows.filter(c=>c.parentId===s.id).sort(sectionOrder).map(makeSection).filter((c): c is CustomerPresentationSection=>c!==null);
    const entries = bySection(s.id);
    const refImgs = sectionImages(s.id);
    if (!entries.length && !children.length && !s.description?.trim() && !refImgs?.length) return null;
    return { id:s.id,title:s.title,description:s.description,sortOrder:s.sortOrder,entries,children,...(refImgs ? { referenceImages: refImgs } : {}) };
  };
  const commercial = presentQuotation({ items: lines, subTotal:q.subTotal, discountAmount:q.discountAmount, extraChargesAmount:q.extraChargesAmount, gstPercent:q.gstPercent, gstAmount:q.gstAmount, grandTotal:q.grandTotal });
  const rows: CustomerCommercialRow[] = lines.filter(l=>!resolvedChild(l)).map(l=>({ id:l.id,name:l.name,kind:l.pricingKind ?? 'LEGACY',packageId:l.pricingKind==='GROUP'?l.pricingGroupId:null,quantity:decimal(l.quantity),unit:l.unit ?? null,rate:decimal(l.unitPrice),amount:decimal(l.amount) }));
  const commercialPackages = lines.filter(l=>l.pricingKind==='GROUP' && l.pricingGroupId).map((l,i)=> {
    const pkgImgs = itemImages(l.id);
    return {id:l.pricingGroupId!,lineId:l.id,name:l.name,displayReference:label(i),pricingMode:l.groupPricingMode ?? 'PER_PERSON',quantity:decimal(l.quantity),unit:l.unit ?? null,rate:decimal(l.unitPrice),amount:decimal(l.amount),includedEntryIds:lines.filter(c=>resolvedChild(c)&&c.pricingGroupId===l.pricingGroupId).sort(lineOrder).map(c=>c.id),sectionId:structured?l.sectionId:null,serviceDetails:details(l),...(pkgImgs ? { referenceImages: pkgImgs } : {})};
  });
  return { projectionSchemaVersion:1,presentationMode:structured?'STRUCTURED':'LEGACY',quotation:{reference:q.quotationNumber,status:q.status ?? null,date:q.createdAt ? iso(q.createdAt) : null},customer:{name:q.customerName},event:{date:iso(q.eventDate),type:q.eventType,venue:q.venue,guestCount:q.guestCount},sections:structured?sectionRows.filter(s=>s.parentId===null).sort(sectionOrder).map(makeSection).filter((s):s is CustomerPresentationSection=>s!==null):[],unsectionedEntries:bySection(null),commercialPackages,commercialSummary:{rows,subtotal:commercial.subtotal,discount:commercial.discount,extraCharges:commercial.extraCharges,taxable:commercial.taxable,gstPercent:commercial.gstPercent,gst:commercial.gst,total:commercial.total},terms:{notes:q.notes ?? null,terms:q.terms ?? null},review:{commercialVersion:q.commercialVersion ?? null,reviewVersion:q.reviewVersion ?? null} };
}
