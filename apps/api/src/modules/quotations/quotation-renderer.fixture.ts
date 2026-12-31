/** Fictional sample; no database, customer data or external notifications are used. */
export function combinedQuotationFixture() {
  const items: any[] = [];
  const add = (item: any) => items.push({ ...item, id: 'row-' + items.length, sortOrder: items.length, itemId: null });
  add({ name: 'Lime Juice', pricingKind: 'ITEM', quantity: 100, unit: 'glass', unitPrice: 40, amount: 4000 });
  add({ name: 'Traditional Sadya', pricingKind: 'GROUP', pricingGroupId: 'sadya', groupPricingMode: 'PER_PERSON', quantity: 100, unit: 'person', unitPrice: 300, amount: 30000 });
  for (const name of ['Matta Rice', 'Sambar', 'Avial', 'Thoran', 'Payasam']) add({ name, pricingKind: 'GROUP_DISH', pricingGroupId: 'sadya', quantity: 0, unitPrice: 0, amount: 0 });
  add({ name: 'Live Appam Counter', pricingKind: 'SERVICE', quantity: 1, unit: 'service', unitPrice: 2000, amount: 2000 });
  add({ name: 'Evening Snacks', pricingKind: 'GROUP', pricingGroupId: 'snacks', groupPricingMode: 'FIXED', quantity: 1, unit: 'group', unitPrice: 10000, amount: 10000 });
  for (const name of ['Pazhampori', 'Chicken Cutlet', 'Tea']) add({ name, pricingKind: 'GROUP_DISH', pricingGroupId: 'snacks', quantity: 0, unitPrice: 0, amount: 0 });
  add({ name: 'Additional Dinner', pricingKind: 'GROUP', pricingGroupId: 'dinner', groupPricingMode: 'PER_PERSON', quantity: 50, unit: 'person', unitPrice: 200, amount: 10000 });
  for (const name of ['Chicken Biriyani', 'Salad', 'Pickle']) add({ name, pricingKind: 'GROUP_DISH', pricingGroupId: 'dinner', quantity: 0, unitPrice: 0, amount: 0 });
  return {
    quotationNumber: 'SAMPLE-001', customerName: 'Example Customer', customerPhone: '0000000000',
    customerEmail: '', customerAddress: '', eventType: 'Example Event', eventDate: new Date('2030-01-01'),
    venue: 'Example Venue', guestCount: 100, createdAt: new Date('2026-01-01'),
    templateStyle: 'MODERN_MINIMAL', terms: '', notes: '', status: 'FINALIZED',
    agreementStatus: 'NOT_INITIATED', agreementAcceptedAt: null,
    subTotal: 56000, discountAmount: 1000, extraChargesAmount: 500,
    gstPercent: 5, gstAmount: 2775, grandTotal: 58275, items,
  };
}

export const sampleCompany = {
  name: 'Thankam Events', legalName: 'Thankam Events', logoName: 'Thankam Events',
  logoUrl: '', faviconUrl: '', website: '', contact: '', address: '', email: '',
};
