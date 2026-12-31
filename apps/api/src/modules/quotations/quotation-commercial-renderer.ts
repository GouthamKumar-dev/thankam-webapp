import type { presentQuotation } from './quotation-presentation';

export type CommercialPresentation = ReturnType<typeof presentQuotation>;
const escapeHtml = (value: unknown) => String(value ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
const money = (value: string | null) => '₹' + new Intl.NumberFormat('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(Number(value ?? 0));

/** Renders saved amounts only. Pricing calculations remain the backend engine's responsibility. */
export function renderCommercialSectionsHtml(presentation: CommercialPresentation): string {
  return presentation.sections.map((section, index) => {
    const calculation = section.basis === 'PER_PERSON'
      ? `${escapeHtml(section.guestCount)} people × ${money(section.rate)} per person`
      : section.basis === 'FIXED' ? 'Fixed group amount'
      : `${escapeHtml(section.quantity)} ${escapeHtml(section.unit || 'units')} × ${money(section.rate)}${section.basis === 'LEGACY' ? ' (original line)' : ''}`;
    const dishes = section.includedDishes.length
      ? `<div>Included dishes:</div><ul>${section.includedDishes.map(dish => `<li>${escapeHtml(dish.name)}</li>`).join('')}</ul>`
      : '';
    return `<section class="commercial-section" data-basis="${escapeHtml(section.basis)}"><h4>${index + 1}. ${escapeHtml(section.name)}</h4>${section.description ? `<p>${escapeHtml(section.description)}</p>` : ''}<p>${calculation} — <strong>${money(section.amount)}</strong></p>${dishes}</section>`;
  }).join('');
}

export function renderCommercialTotalsHtml(presentation: CommercialPresentation): string {
  return `<div class="commercial-totals"><p>Subtotal: ${money(presentation.subtotal)}</p><p>Discount: ${money(presentation.discount)}</p><p>Extra charges: ${money(presentation.extraCharges)}</p><p>Taxable amount: ${money(presentation.taxable)}</p><p>GST (${escapeHtml(presentation.gstPercent)}%): ${money(presentation.gst)}</p><p><strong>Grand total: ${money(presentation.total)}</strong></p></div>`;
}
