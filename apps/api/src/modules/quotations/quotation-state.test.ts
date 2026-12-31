import 'reflect-metadata';
import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { createHash } from 'node:crypto';
import { AgreementStatus, QuotationSource, QuotationStatus, Prisma } from '@prisma/client';
import { QuotationsService } from './quotations.service';
import { makeAgreementSnapshot } from './agreement-snapshot';
import { sampleCompany } from './quotation-renderer.fixture';

function service(status: QuotationStatus, agreementStatus: AgreementStatus) {
  const instance: any = Object.create(QuotationsService.prototype);
  instance.findOne = async () => ({ id: 'test', status, agreementStatus }) as any;
  instance.prisma = { quotation: { update: async ({ data }: any) => ({ id: 'test', ...data }) } };
  instance.workflowGateway = { emitQuotationStatusUpdated: () => {} };
  instance.notifyCustomerByEmail = () => {};
  return instance;
}

test('finalized, initiated and accepted commercial updates are rejected', async () => {
  for (const [status, agreement] of [
    [QuotationStatus.FINALIZED, AgreementStatus.NOT_INITIATED],
    [QuotationStatus.DRAFT, AgreementStatus.INITIATED],
    [QuotationStatus.DRAFT, AgreementStatus.ACCEPTED],
  ] as const) await assert.rejects(service(status, agreement).update('test', { notes: 'change' }));
});

test('draft transition is blocked for initiated and accepted agreements', async () => {
  for (const agreement of [AgreementStatus.INITIATED, AgreementStatus.ACCEPTED]) {
    await assert.rejects(service(QuotationStatus.FINALIZED, agreement).setStatus('test', QuotationStatus.DRAFT));
  }
});

test('finalized and rejected agreements can return to draft', async () => {
  for (const agreement of [AgreementStatus.NOT_INITIATED, AgreementStatus.REJECTED]) {
    const result = await service(QuotationStatus.FINALIZED, agreement).setStatus('test', QuotationStatus.DRAFT);
    assert.equal(result.status, QuotationStatus.DRAFT);
  }
});

test('ambiguous group relationships remain guarded', async () => {
  const instance: any = service(QuotationStatus.DRAFT, AgreementStatus.NOT_INITIATED);
  for (const items of [
    [{ pricingKind: 'GROUP', groupPricingMode: 'FIXED' }],
    [{ pricingKind: 'GROUP_DISH', pricingGroupId: 'orphan' }],
  ]) {
    instance.findOne = async () => ({ id: 'test', status: QuotationStatus.DRAFT, agreementStatus: AgreementStatus.NOT_INITIATED, items });
    await assert.rejects(instance.setStatus('test', QuotationStatus.FINALIZED));
  }
});

test('a concurrent change rejects a stale commercial update and agreement acceptance', async () => {
  const instance: any = Object.create(QuotationsService.prototype);
  const stale = new Prisma.PrismaClientKnownRequestError('stale', { code: 'P2025', clientVersion: 'test' });
  const base = { id: 'test', updatedAt: new Date('2026-01-01T00:00:00Z'), isDeleted: false, items: [], discountAmount: 0, extraChargesAmount: 0, gstPercent: 0, customerEmail: null, notes: '', customerAddress: '' };
  instance.prisma = { quotation: { update: async () => { throw stale; } } };
  instance.findOne = async () => ({ ...base, status: QuotationStatus.DRAFT, agreementStatus: AgreementStatus.NOT_INITIATED });
  await assert.rejects(instance.update('test', { notes: 'change' }), (error: any) => error.status === 409);

  const agreementId = '11111111-1111-4111-8111-111111111111';
  const issuedAt = new Date('2026-01-01T00:00:00Z');
  const html = '<html><body>Fictional agreement</body></html>';
  const pdf = Buffer.from('%PDF-1.4\nfictional');
  const htmlSha256 = createHash('sha256').update(html, 'utf8').digest('hex');
  const pdfSha256 = createHash('sha256').update(pdf).digest('hex');
  const snapshot = makeAgreementSnapshot(
    { ...base, quotationNumber: 'Q-STATE-1', customerName: 'Test', customerPhone: '0000000000', eventDate: issuedAt, eventType: 'Test', venue: 'Test', guestCount: 1, commercialVersion: 1, subTotal: 0, gstAmount: 0, grandTotal: 0 } as any,
    sampleCompany,
    agreementId,
    issuedAt,
  );
  const qRow = { ...base, quotationNumber: 'Q-STATE-1', customerPhone: '0000000000', source: QuotationSource.CUSTOMER_PORTAL, status: QuotationStatus.FINALIZED, agreementStatus: AgreementStatus.INITIATED, commercialVersion: 1, reviewVersion: 1, requestStatus: null, activeAgreementId: agreementId, acceptedAgreementId: null, acceptedCommercialVersion: null, acceptedByPhone: null, acceptedDocumentSha256: null, agreementAcceptedAt: null, agreementRejectReason: null, agreementUpdatedAt: null, presentationSchemaVersion: null };
  const revRow = { id: agreementId, quotationId: 'test', commercialVersion: 1, issuedAt, snapshot, html, htmlSha256, pdf, pdfSha256 };
  const txMock = {
    $queryRaw: async () => [{ id: 'test' }],
    quotation: {
      findFirst: async () => qRow,
      update: async () => { throw stale; },
    },
    agreementRevision: {
      findMany: async () => [{ id: agreementId, quotationId: 'test', commercialVersion: 1, issuedAt }],
      findFirst: async () => revRow,
    },
  };
  instance.prisma = {
    quotation: { findFirst: async () => ({ id: 'test', source: QuotationSource.CUSTOMER_PORTAL, isDeleted: false }) },
    $transaction: async (fn: any) => fn(txMock),
  };
  await assert.rejects(instance.acceptMyPortalAgreement('0000000000', 'test', agreementId, 1), (error: any) => error.status === 409);
});

test('mocked create, reload, update and duplicate preserve pricing and order without notifications', async () => {
  const records = new Map<string, any>();
  let counter = 0;
  const instance: any = Object.create(QuotationsService.prototype);
  instance.generateQuotationNumber = async () => `Q-TEST-${++counter}`;
  instance.notifyCustomerByEmail = async () => undefined;
  instance.workflowGateway = { emitRequestCreated: () => {}, emitRequestUpdated: () => {} };
  instance.prisma = { quotation: {
    create: async ({ data }: any) => {
      const id = String(counter);
      const row = { ...data, id, status: QuotationStatus.DRAFT, agreementStatus: AgreementStatus.NOT_INITIATED, items: data.items.create };
      records.set(id, row);
      return row;
    },
    update: async ({ where, data }: any) => {
      const old = records.get(where.id);
      const defined = Object.fromEntries(Object.entries(data).filter(([, value]) => value !== undefined));
      const row = { ...old, ...defined, items: data.items?.create ?? old.items };
      records.set(where.id, row);
      return row;
    },
  } };
  instance.findOne = async (id: string) => records.get(id);
  const items = [
    { name: 'Drink', pricingKind: 'ITEM', quantity: 100, unit: 'glass', unitPrice: 40 },
    { name: 'Sadya', pricingKind: 'GROUP', pricingGroupId: 'a', groupPricingMode: 'PER_PERSON', quantity: 100, unit: 'person', unitPrice: 300 },
    { name: 'Avial', pricingKind: 'GROUP_DISH', pricingGroupId: 'a', quantity: 0, unitPrice: 0 },
    { name: 'Snacks', pricingKind: 'GROUP', pricingGroupId: 'b', groupPricingMode: 'FIXED', quantity: 1, unit: 'group', unitPrice: 10000 },
    { name: 'Tea', pricingKind: 'GROUP_DISH', pricingGroupId: 'b', quantity: 0, unitPrice: 0 },
    { name: 'Counter', pricingKind: 'SERVICE', quantity: 1, unit: 'service', unitPrice: 2000 },
  ];
  const dto = { customerName: 'Test', customerPhone: '0000000000', eventDate: '2030-01-01', eventType: 'Test', venue: 'Test', guestCount: 100, gstPercent: 0, items };
  const created = await instance.create(dto, 'admin');
  assert.equal(created.subTotal.toString(), '46000');
  const updated = await instance.update(created.id, { notes: 'changed' });
  const copied = await instance.duplicate(updated.id, 'admin');
  for (const row of [created, updated, copied]) {
    assert.deepEqual(row.items.map((line: any) => line.name), items.map(line => line.name));
    assert.equal(row.items[3].groupPricingMode, 'FIXED');
    assert.equal(row.items[4].pricingGroupId, 'b');
    assert.equal(row.subTotal.toString(), '46000');
  }
});
