import { BadRequestException } from '@nestjs/common';
import { Prisma } from '@prisma/client';

type DecimalInput = Prisma.Decimal.Value;
export type PricingLine = {
  itemId?: string;
  name: string;
  pricingKind?: string | null;
  pricingGroupId?: string | null;
  groupPricingMode?: string | null;
  quantity: DecimalInput;
  unit?: string | null;
  unitPrice: DecimalInput;
};

const money = (value: Prisma.Decimal) => value.toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);
const maxMoney = new Prisma.Decimal('9999999999.99');
function nonNegative(value: DecimalInput, label: string): Prisma.Decimal {
  let result: Prisma.Decimal;
  try { result = new Prisma.Decimal(value); } catch { throw new BadRequestException(`Invalid ${label}`); }
  if (!result.isFinite() || result.isNegative()) throw new BadRequestException(`Invalid ${label}`);
  return result;
}

/** Validates the complete row structure and rounds each chargeable line half-up. */
export function priceQuotationLines<T extends PricingLine>(items: T[]) {
  const groups = new Map<string, T>();
  const allowed = new Set(['GROUP', 'GROUP_DISH', 'ITEM', 'SERVICE']);
  for (const item of items) {
    if (!item.name?.trim()) throw new BadRequestException('Every quotation line needs a name');
    const qty = nonNegative(item.quantity, 'quantity');
    const unitPrice = nonNegative(item.unitPrice, 'unit price');
    if (qty.decimalPlaces() > 2 || unitPrice.decimalPlaces() > 2) throw new BadRequestException('Quantity and rate support at most two decimal places');
    if (qty.gt('99999999.99') || unitPrice.gt(maxMoney) || money(qty.mul(unitPrice)).gt(maxMoney)) throw new BadRequestException('Quotation line exceeds the supported amount');
    if (item.pricingKind && !allowed.has(item.pricingKind)) throw new BadRequestException('Unknown pricing kind');
    if (item.pricingKind === 'GROUP') {
      const id = item.pricingGroupId?.trim();
      if (!id || groups.has(id)) throw new BadRequestException('Dish groups need a unique ID');
      const mode = item.groupPricingMode ?? 'PER_PERSON';
      if (mode !== 'PER_PERSON' && mode !== 'FIXED') throw new BadRequestException('Invalid group pricing mode');
      if (mode === 'FIXED' && ['person', 'people', 'guest', 'guests', 'pax'].includes((item.unit ?? '').trim().toLowerCase())) throw new BadRequestException('Fixed groups cannot use a per-person unit');
      if (mode === 'FIXED' ? !qty.eq(1) : !qty.isInteger() || qty.lt(1)) {
        throw new BadRequestException(mode === 'FIXED' ? 'Fixed groups require quantity one' : 'People must be a positive whole number');
      }
      groups.set(id, item);
    } else {
      if (item.groupPricingMode) throw new BadRequestException('Pricing mode is only valid on a group');
      if (item.pricingKind !== 'GROUP_DISH' && item.pricingGroupId) throw new BadRequestException('Unexpected group ID');
      if ((item.pricingKind === 'ITEM' || item.pricingKind === 'SERVICE') && qty.lte(0)) throw new BadRequestException('Items and services need a positive quantity');
    }
  }
  for (const item of items) {
    if (item.pricingKind === 'GROUP_DISH') {
      if (!item.pricingGroupId || !groups.has(item.pricingGroupId) || !new Prisma.Decimal(item.quantity).isZero() || !new Prisma.Decimal(item.unitPrice).isZero()) throw new BadRequestException('Included dishes need a valid group and zero quantity and price');
    }
  }
  for (const id of groups.keys()) {
    if (!items.some(item => item.pricingKind === 'GROUP_DISH' && item.pricingGroupId === id)) throw new BadRequestException('Each group needs at least one dish');
  }
  return items.map(item => ({
    ...item,
    groupPricingMode: item.pricingKind === 'GROUP' ? item.groupPricingMode ?? 'PER_PERSON' : undefined,
    amount: money(nonNegative(item.quantity, 'quantity').mul(nonNegative(item.unitPrice, 'unit price'))),
  }));
}

/** Line amounts are rounded first; GST is rounded half-up on the non-negative taxable base. */
export function calculateQuotationTotals(items: Array<{ amount: DecimalInput }>, values: { discountAmount?: DecimalInput; extraChargesAmount?: DecimalInput; gstPercent?: DecimalInput }) {
  const subtotal = items.reduce((sum, item) => sum.plus(money(nonNegative(item.amount, 'line amount'))), new Prisma.Decimal(0));
  const discount = money(nonNegative(values.discountAmount ?? 0, 'discount'));
  const extra = money(nonNegative(values.extraChargesAmount ?? 0, 'extra charges'));
  const gstPercent = nonNegative(values.gstPercent ?? 0, 'GST percentage');
  if (discount.gt(maxMoney) || extra.gt(maxMoney) || gstPercent.gt('999.99')) throw new BadRequestException('Adjustment exceeds the supported amount');
  if ([values.discountAmount ?? 0, values.extraChargesAmount ?? 0, values.gstPercent ?? 0].some(value => nonNegative(value, 'adjustment').decimalPlaces() > 2)) throw new BadRequestException('Adjustments support at most two decimal places');
  const taxable = subtotal.minus(discount).plus(extra);
  if (taxable.isNegative()) throw new BadRequestException('Discount exceeds subtotal and extra charges');
  const gst = money(taxable.mul(gstPercent).div(100));
  if (subtotal.gt(maxMoney) || gst.gt(maxMoney) || taxable.plus(gst).gt(maxMoney)) throw new BadRequestException('Quotation total exceeds the supported amount');
  return { subTotal: subtotal, discountAmount: discount, extraChargesAmount: extra, gstPercent, gstAmount: gst, grandTotal: taxable.plus(gst) };
}
