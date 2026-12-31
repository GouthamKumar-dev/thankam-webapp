import { Prisma } from '@prisma/client';

type PresentationLine = {
  id?: string;
  name: string;
  itemId?: string | null;
  item?: { description?: string | null } | null;
  pricingKind?: string | null;
  pricingGroupId?: string | null;
  groupPricingMode?: string | null;
  quantity: unknown;
  unit?: string | null;
  unitPrice: unknown;
  amount: unknown;
  sortOrder?: number;
};

/** Preserves input order and leaves untyped historical lines explicitly marked LEGACY. */
export function presentQuotation(quotation: { items: PresentationLine[]; subTotal: unknown; discountAmount: unknown; extraChargesAmount: unknown; gstPercent: unknown; gstAmount: unknown; grandTotal: unknown }) {
  const lines = quotation.items.map((item, index) => ({ ...item, order: item.sortOrder ?? index })).sort((a, b) => a.order - b.order);
  const groupCounts = new Map<string, number>();
  for (const line of lines) {
    if (line.pricingKind === 'GROUP' && line.pricingGroupId) groupCounts.set(line.pricingGroupId, (groupCounts.get(line.pricingGroupId) ?? 0) + 1);
  }
  // An orphan or ambiguous child must remain visible for manual review.
  const isResolvedChild = (line: typeof lines[number]) => line.pricingKind === 'GROUP_DISH' && !!line.pricingGroupId && groupCounts.get(line.pricingGroupId) === 1;
  const sections = lines.filter(line => !isResolvedChild(line)).map(line => {
    const basis = line.pricingKind === 'GROUP' ? line.groupPricingMode ?? 'PER_PERSON' : line.pricingKind === 'GROUP_DISH' ? 'LEGACY' : line.pricingKind ?? 'LEGACY';
    return {
      id: line.pricingGroupId ?? line.id ?? String(line.order),
      name: line.name,
      basis,
      order: line.order,
      itemId: line.itemId ?? null,
      description: line.pricingKind === 'SERVICE' ? line.item?.description ?? null : null,
      quantity: String(line.quantity),
      unit: line.unit ?? null,
      guestCount: basis === 'PER_PERSON' ? String(line.quantity) : null,
      rate: basis === 'FIXED' ? null : String(line.unitPrice),
      fixedAmount: basis === 'FIXED' ? String(line.amount) : null,
      amount: String(line.amount),
      includedDishes: line.pricingKind === 'GROUP'
        ? lines.filter(child => isResolvedChild(child) && child.pricingGroupId === line.pricingGroupId).map(child => ({ id: child.id, itemId: child.itemId ?? null, name: child.name, order: child.order }))
        : [],
    };
  });
  return {
    sections,
    subtotal: String(quotation.subTotal),
    discount: String(quotation.discountAmount),
    extraCharges: String(quotation.extraChargesAmount),
    taxable: Prisma.Decimal.max(new Prisma.Decimal(0), new Prisma.Decimal(String(quotation.subTotal)).minus(String(quotation.discountAmount)).plus(String(quotation.extraChargesAmount))).toFixed(2),
    gstPercent: String(quotation.gstPercent),
    gst: String(quotation.gstAmount),
    total: String(quotation.grandTotal),
  };
}
