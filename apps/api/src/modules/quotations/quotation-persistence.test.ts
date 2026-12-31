import 'reflect-metadata';
import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { PrismaClient, Role } from '@prisma/client';
import { QuotationsService } from './quotations.service';
import { presentQuotation } from './quotation-presentation';
import { config } from 'dotenv';

config({ path: '.env', quiet: true });
const rollback = new Error('intentional test rollback');

test('transactional create, update and duplicate preserve mixed pricing and section order', async () => {
  const db = new PrismaClient();
  try {
    await assert.rejects(db.$transaction(async tx => {
      const admin = await tx.user.findFirst({ where: { role: Role.ADMIN }, select: { id: true } });
      assert.ok(admin, 'Local database needs an existing admin for this rollback-only test');
      const service: any = Object.create(QuotationsService.prototype);
      service.prisma = tx;
      service.workflowGateway = { emitRequestCreated: () => {}, emitRequestUpdated: () => {} };
      service.notifyCustomerByEmail = async () => undefined;
      let n = 0;
      service.generateQuotationNumber = async () => `TEST-${Date.now()}-${n++}`;
      service.findOne = (id: string) => tx.quotation.findUniqueOrThrow({ where: { id }, include: { items: { orderBy: { sortOrder: 'asc' } } } });
      const items = [
        { name: 'Lime Juice', pricingKind: 'ITEM', quantity: 100, unit: 'glass', unitPrice: 40 },
        { name: 'Traditional Sadya', pricingKind: 'GROUP', pricingGroupId: 'sadya', groupPricingMode: 'PER_PERSON', quantity: 100, unit: 'person', unitPrice: 300 },
        { name: 'Matta Rice', pricingKind: 'GROUP_DISH', pricingGroupId: 'sadya', quantity: 0, unitPrice: 0 },
        { name: 'Sambar', pricingKind: 'GROUP_DISH', pricingGroupId: 'sadya', quantity: 0, unitPrice: 0 },
        { name: 'Avial', pricingKind: 'GROUP_DISH', pricingGroupId: 'sadya', quantity: 0, unitPrice: 0 },
        { name: 'Thoran', pricingKind: 'GROUP_DISH', pricingGroupId: 'sadya', quantity: 0, unitPrice: 0 },
        { name: 'Payasam', pricingKind: 'GROUP_DISH', pricingGroupId: 'sadya', quantity: 0, unitPrice: 0 },
        { name: 'Live Appam Counter', pricingKind: 'SERVICE', quantity: 1, unit: 'service', unitPrice: 2000 },
        { name: 'Evening Snacks', pricingKind: 'GROUP', pricingGroupId: 'snacks', groupPricingMode: 'FIXED', quantity: 1, unit: 'group', unitPrice: 10000 },
        { name: 'Pazhampori', pricingKind: 'GROUP_DISH', pricingGroupId: 'snacks', quantity: 0, unitPrice: 0 },
        { name: 'Chicken Cutlet', pricingKind: 'GROUP_DISH', pricingGroupId: 'snacks', quantity: 0, unitPrice: 0 },
        { name: 'Tea', pricingKind: 'GROUP_DISH', pricingGroupId: 'snacks', quantity: 0, unitPrice: 0 },
        { name: 'Additional Dinner', pricingKind: 'GROUP', pricingGroupId: 'dinner', groupPricingMode: 'PER_PERSON', quantity: 50, unit: 'person', unitPrice: 200 },
        { name: 'Chicken Biriyani', pricingKind: 'GROUP_DISH', pricingGroupId: 'dinner', quantity: 0, unitPrice: 0 },
        { name: 'Salad', pricingKind: 'GROUP_DISH', pricingGroupId: 'dinner', quantity: 0, unitPrice: 0 },
        { name: 'Pickle', pricingKind: 'GROUP_DISH', pricingGroupId: 'dinner', quantity: 0, unitPrice: 0 },
      ];
      const dto = { customerName: 'Test', customerPhone: '0000000000', eventDate: '2030-01-01', eventType: 'Test', venue: 'Test', guestCount: 100, gstPercent: 5, discountAmount: 1000, extraChargesAmount: 500, items };
      const created = await service.create(dto, admin.id);
      const updated = await service.update(created.id, { notes: 'transaction test' });
      const copied = await service.duplicate(updated.id, admin.id);
      const reloaded = await service.findOne(created.id);
      for (const quote of [created, updated, copied, reloaded]) {
        assert.equal(quote.subTotal.toString(), '56000');
        assert.equal(quote.gstAmount.toString(), '2775');
        assert.equal(quote.grandTotal.toString(), '58275');
        assert.deepEqual(quote.items.map((row: any) => row.name), items.map(row => row.name));
        assert.equal(quote.items[8].groupPricingMode, 'FIXED');
        assert.equal(quote.items[9].pricingGroupId, 'snacks');
      }
      const captured = presentQuotation(reloaded);
      assert.deepEqual(captured.sections.map(section => section.name), ['Lime Juice', 'Traditional Sadya', 'Live Appam Counter', 'Evening Snacks', 'Additional Dinner']);
      assert.deepEqual(captured.sections.map(section => section.amount), ['4000', '30000', '2000', '10000', '10000']);
      assert.equal(captured.taxable, '55500.00');
      console.log('CAPTURED_SANITIZED_PRESENTATION=' + JSON.stringify(captured));
      const menu = await tx.menu.findFirst({ include: { menuItems: true } });
      assert.ok(menu && menu.menuItems.length, 'Local database needs a saved menu for this rollback-only test');
      const withMenu = await service.create({ ...dto, menuId: menu.id }, admin.id);
      const duplicatedMenuQuote = await service.duplicate(withMenu.id, admin.id);
      assert.equal(duplicatedMenuQuote.menuId, menu.id);
      assert.deepEqual(duplicatedMenuQuote.items.map((row: any) => [row.itemId, row.name, row.pricingKind, row.groupPricingMode]), withMenu.items.map((row: any) => [row.itemId, row.name, row.pricingKind, row.groupPricingMode]));
      assert.equal(duplicatedMenuQuote.grandTotal.toString(), withMenu.grandTotal.toString());
      const snapshot = await service.findOne(created.id);
      await tx.quotation.update({ where: { id: created.id }, data: { updatedAt: new Date(snapshot.updatedAt.getTime() + 10000) } });
      service.findOne = async () => snapshot;
      await assert.rejects(service.update(created.id, { notes: 'stale edit' }), (error: any) => error.status === 409);
      throw rollback;
    }, { timeout: 15000 }), error => error === rollback);
  } finally {
    await db.$disconnect();
  }
});
