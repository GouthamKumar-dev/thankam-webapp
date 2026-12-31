import 'reflect-metadata';
import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { QuotationsController } from './quotations.controller';
import { QuotationsPublicController } from './quotations-public.controller';

const quotation = {
  id: 'example',
  items: [
    { name: 'Drink', pricingKind: 'ITEM', quantity: 100, unitPrice: 40, amount: 4000 },
    { name: 'Snacks', pricingKind: 'GROUP', pricingGroupId: 'g', groupPricingMode: 'FIXED', quantity: 1, unitPrice: 10000, amount: 10000 },
    { name: 'Tea', pricingKind: 'GROUP_DISH', pricingGroupId: 'g', quantity: 0, unitPrice: 0, amount: 0 },
  ],
  subTotal: 14000, discountAmount: 0, extraChargesAmount: 0, gstPercent: 0, gstAmount: 0, grandTotal: 14000,
};

test('admin and customer detail responses include the same ordered server presentation', async () => {
  const service: any = {
    findOne: async () => quotation,
    getMyPortalQuotations: async () => [quotation],
    getMyPortalQuotationById: async () => quotation,
  };
  const admin = await new QuotationsController(service).findOne('example');
  const portal = new QuotationsPublicController(service, {} as any);
  const customer = await portal.myQuotationById('0000000000', 'example');
  const list = await portal.myQuotations('0000000000');
  assert.deepEqual(admin.presentation, customer.presentation);
  assert.deepEqual(customer.presentation, list[0].presentation);
  assert.deepEqual(customer.presentation.sections.map(section => section.basis), ['ITEM', 'FIXED']);
  assert.equal(customer.presentation.sections[1].includedDishes[0].name, 'Tea');
  assert.equal(customer.presentation.total, '14000');
});
