import 'reflect-metadata';
import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { createHash } from 'node:crypto';
import { PrismaClient, Role } from '@prisma/client';
import { config } from 'dotenv';
import { QuotationsService } from './quotations.service';
import { QuotationPdfService } from './quotation-pdf.service';
import { combinedQuotationFixture, sampleCompany } from './quotation-renderer.fixture';
import { presentQuotation } from './quotation-presentation';

config({ path: '.env', quiet: true });
const rollback = new Error('rollback lifecycle fixture');

test('combined quotation through saved draft, issue, response, agreement and duplicate', async () => {
  const url = new URL(process.env.DATABASE_URL!);
  assert.equal(url.hostname, 'localhost'); assert.equal(url.pathname, '/thankam_events');
  const db = new PrismaClient();
  try {
    await assert.rejects(db.$transaction(async tx => {
      const admin = await tx.user.findFirstOrThrow({ where: { role: Role.ADMIN }, select: { id: true } });
      const service: any = Object.create(QuotationsService.prototype);
      service.prisma = new Proxy(tx as any, { get(target, key) { return key === '$transaction' ? async (fn: any) => fn(tx) : target[key]; } });
      service.pdfService = new QuotationPdfService();
      service.getCompanyBranding = async () => sampleCompany;
      service.notifyCustomerByEmail = async () => undefined;
      service.workflowGateway = new Proxy({}, { get: () => () => undefined });
      let number = 0; service.generateQuotationNumber = async () => `LIFECYCLE-${Date.now()}-${number++}`;
      const fixture = combinedQuotationFixture();
      const dto = { ...fixture, eventDate: fixture.eventDate.toISOString(), customerPhone: '0000000000', items: fixture.items.map(({ name, pricingKind, pricingGroupId, groupPricingMode, quantity, unit, unitPrice }: any) => ({ name, pricingKind, pricingGroupId, groupPricingMode, quantity, unit, unitPrice })) };
      const created = await service.create(dto, admin.id);
      await tx.quotation.update({ where: { id: created.id }, data: { source: 'CUSTOMER_PORTAL', requestStatus: 'NEW' } });
      const updated = await service.update(created.id, { terms: 'Controlled fictional terms' });
      assert.equal(updated.commercialVersion, 2);
      const saved = await service.findOne(created.id);
      const expected = ['Lime Juice', 'Traditional Sadya', 'Live Appam Counter', 'Evening Snacks', 'Additional Dinner'];
      assert.deepEqual(presentQuotation(saved).sections.map(s => s.name), expected);
      assert.equal(saved.grandTotal.toString(), '58275');
      const quotationHtml = (await service.getPrintableHtml(saved.id)).html;
      for (const name of expected) assert.ok(quotationHtml.includes(name));
      assert.ok(quotationHtml.includes('58,275.00'));
      assert.ok((await service.generatePdfStream(saved.id, 'QUOTATION')).buffer.length > 1000);
      await service.updateCustomerRequestStatus(saved.id, 'QUOTED');
      const issuedQuote = await service.getMyPortalQuotationById('0000000000', saved.id);
      await assert.rejects(service.respondMyPortalQuotation('0000000000', saved.id, 'ACCEPT', undefined, issuedQuote.reviewVersion - 1), (e: any) => e.status === 409);
      await service.respondMyPortalQuotation('0000000000', saved.id, 'ACCEPT', undefined, issuedQuote.reviewVersion);
      const issued = await service.initiateAgreement(saved.id);
      const html = await service.getMyPortalAgreementHtml('0000000000', saved.id);
      assert.equal(html.agreementId, issued.agreementId);
      for (const name of expected) assert.ok(html.html.includes(name));
      const revision = await tx.agreementRevision.findUniqueOrThrow({ where: { id: issued.agreementId } });
      const document = await service.generatePortalPdfStream('0000000000', saved.id, 'AGREEMENT');
      assert.equal(createHash('sha256').update(document.buffer).digest('hex'), revision.pdfSha256);
      await service.acceptMyPortalAgreement('0000000000', saved.id, issued.agreementId, 2);
      const after = await service.getMyPortalAgreementHtml('0000000000', saved.id);
      assert.equal(after.html, html.html);
      const duplicate = await service.duplicate(saved.id, admin.id);
      assert.equal(duplicate.grandTotal.toString(), '58275');
      assert.equal(duplicate.activeAgreementId, null);
      assert.deepEqual(presentQuotation(duplicate).sections.map(s => s.name), expected);
      throw rollback;
    }, { timeout: 30000 }), error => error === rollback);
  } finally { await db.$disconnect(); }
});

test('customer request conversion preserves catalog and custom dishes and contact details', async () => {
  const url = new URL(process.env.DATABASE_URL!); assert.equal(url.hostname, 'localhost'); assert.equal(url.pathname, '/thankam_events');
  const db = new PrismaClient();
  try {
    await assert.rejects(db.$transaction(async tx => {
      const category = await tx.category.create({ data: { name: `CONVERSION-${Date.now()}` } });
      const dish = await tx.item.create({ data: { name: 'Test requested dish', categoryId: category.id } });
      const service: any = Object.create(QuotationsService.prototype);
      service.prisma = new Proxy(tx as any, { get(target, key) { return key === '$transaction' ? async (fn: any) => fn(tx) : target[key]; } });
      service.pdfService = new QuotationPdfService(); service.getCompanyBranding = async () => sampleCompany;
      service.notifyCustomerByEmail = async () => undefined;
      service.workflowGateway = new Proxy({}, { get: () => () => undefined });
      service.generateQuotationNumber = async () => `CONVERSION-${Date.now()}`;
      const input = { customerName: 'Fictional Customer', customerPhone: '0000000000', customerEmail: 'fictional@example.invalid', customerAddress: 'Test address', eventDate: '2030-01-01', eventType: 'Test', venue: 'Test venue', guestCount: 100, gstPercent: 0, items: [{ name: dish.name, itemId: dish.id, quantity: 1, unit: 'dish', unitPrice: 0 }, { name: 'Custom requested dish', quantity: 1, unit: 'dish', unitPrice: 0 }] };
      const request = await service.createPublicRequest(input, input.customerPhone);
      assert.equal(request.grandTotal.toString(), '0');
      const opened = await service.findOne(request.id);
      assert.equal(opened.items.length, 2);
      const converted = await service.update(request.id, { items: [
        { name: 'Requested group', pricingKind: 'GROUP', pricingGroupId: 'requested', groupPricingMode: 'PER_PERSON', quantity: 100, unit: 'person', unitPrice: 10 },
        { name: dish.name, itemId: dish.id, pricingKind: 'GROUP_DISH', pricingGroupId: 'requested', quantity: 0, unitPrice: 0 },
        { name: 'Custom requested dish', pricingKind: 'GROUP_DISH', pricingGroupId: 'requested', quantity: 0, unitPrice: 0 },
        { name: 'Live counter', pricingKind: 'SERVICE', quantity: 1, unit: 'service', unitPrice: 100 },
      ] });
      assert.equal(converted.source, 'CUSTOMER_PORTAL'); assert.equal(converted.requestStatus, 'NEW');
      const reloaded = await service.findOne(request.id);
      assert.equal(reloaded.customerEmail, input.customerEmail); assert.equal(reloaded.customerAddress, input.customerAddress); assert.equal(reloaded.guestCount, 100);
      const group = presentQuotation(reloaded).sections[0];
      assert.deepEqual(group.includedDishes.map(d => d.name), [dish.name, 'Custom requested dish']);
      assert.equal(group.includedDishes[0].itemId, dish.id);
      throw rollback;
    }, { timeout: 30000 }), error => error === rollback);
  } finally { await db.$disconnect(); }
});
