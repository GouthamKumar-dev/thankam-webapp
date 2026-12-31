/** Typed rows use the normalized server presentation, including a single group. */
export function requiresNewPresentation(items: Array<{ pricingKind?: string | null; groupPricingMode?: string | null }> = []): boolean {
  return items.some(item => Boolean(item.pricingKind));
}
