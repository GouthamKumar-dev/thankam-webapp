import 'reflect-metadata';
import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { randomUUID } from 'node:crypto';
import { PrismaClient, Role } from '@prisma/client';
import { config } from 'dotenv';
import { QuotationsService } from './quotations.service';
import { QuotationPdfService } from './quotation-pdf.service';
import { sampleCompany } from './quotation-renderer.fixture';

config({ path: '.env', quiet: true });

test('independent PostgreSQL connections resolve competing quotation and agreement responses', async () => {
  const url = new URL(process.env.DATABASE_URL!);
  assert.equal(url.hostname, 'localhost');
  assert.equal(url.pathname, '/thankam_events');
  const db = new PrismaClient();
  const other = new PrismaClient();
  const createdIds: string[] = [];
  const service = (client: PrismaClient) => {
    const s: any = Object.create(QuotationsService.prototype);
    s.prisma = client; s.pdfService = new QuotationPdfService();
    s.getCompanyBranding = async () => sampleCompany;
    s.notifyCustomerByEmail = async () => undefined;
    s.workflowGateway = new Proxy({}, { get: () => () => undefined });
    return s;
  };
  try {
    const admin = await db.user.findFirstOrThrow({ where: { role: Role.ADMIN }, select: { id: true } });
    const id = randomUUID(); createdIds.push(id);
    await db.quotation.create({ data: { id, quotationNumber: `CONCURRENCY-${id}`, createdById: admin.id, customerName: 'Fictional Test', customerPhone: '0000000000', eventDate: new Date('2030-01-01'), eventType: 'Test', venue: 'Test', guestCount: 5, source: 'CUSTOMER_PORTAL', requestStatus: 'QUOTED', items: { create: [{ name: 'Test dish', pricingKind: 'ITEM', quantity: 1, unit: 'plate', unitPrice: 1, amount: 1 }] } } });
    const first = service(db), second = service(other);
    const reviewVersion = (await first.getMyPortalQuotationById('0000000000', id)).reviewVersion;
    let arrivals = 0; let release!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    for (const instance of [first, second]) {
      const original = instance.getMyPortalQuotationById.bind(instance);
      instance.getMyPortalQuotationById = async (...args: any[]) => {
        const value = await original(...args);
        if (++arrivals === 2) release();
        await gate;
        return value;
      };
    }
    const responses = await Promise.allSettled([
      first.respondMyPortalQuotation('0000000000', id, 'ACCEPT', undefined, reviewVersion),
      second.respondMyPortalQuotation('0000000000', id, 'DECLINE', 'Test reason', reviewVersion),
    ]);
    assert.equal(responses.filter(result => result.status === 'fulfilled').length, 1);
    assert.equal(responses.filter(result => result.status === 'rejected').length, 1);
    const persisted = await db.quotation.findUniqueOrThrow({ where: { id } });
    assert.ok(['CONVERTED', 'CLOSED_REJECTED'].includes(persisted.requestStatus!));
    // Reconfigure this isolated fixture to exercise the existing eligible agreement path.
    await db.quotation.update({ where: { id }, data: { requestStatus: 'CONVERTED' } });
    const initiator = service(db);
    const agreement = await initiator.initiateAgreement(id);
    const accepting = service(db), rejecting = service(other);
    let agreementArrivals = 0; let releaseAgreement!: () => void;
    const agreementGate = new Promise<void>(resolve => { releaseAgreement = resolve; });
    for (const [instance, client] of [[accepting, db], [rejecting, other]] as const) {
      const origTx = client.$transaction.bind(client);
      let barrierHit = false;
      instance.prisma = new Proxy(client as any, {
        get(target, key) {
          if (key === '$transaction') {
            return (fn: any, opts: any) =>
              origTx(async (tx: any) => {
                const wrappedTx = new Proxy(tx, {
                  get(tTarget, tKey) {
                    if (tKey === 'quotation') {
                      return new Proxy(tTarget.quotation, {
                        get(qTarget, qKey) {
                          if (qKey === 'findFirst') {
                            return async (...qArgs: any[]) => {
                              const row = await qTarget.findFirst(...qArgs);
                              if (!barrierHit && row) {
                                barrierHit = true;
                                if (++agreementArrivals === 2) releaseAgreement();
                                await agreementGate;
                              }
                              return row;
                            };
                          }
                          return (qTarget as any)[qKey];
                        },
                      });
                    }
                    return (tTarget as any)[tKey];
                  },
                });
                return fn(wrappedTx);
              }, opts);
          }
          return (target as any)[key];
        },
      });
    }
    const agreementResponses = await Promise.allSettled([
      accepting.acceptMyPortalAgreement('0000000000', id, agreement.agreementId, 1),
      rejecting.rejectMyPortalAgreement('0000000000', id, 'Correction requested', agreement.agreementId, 1),
    ]);
    assert.equal(agreementResponses.filter(result => result.status === 'fulfilled').length, 1);
    assert.equal(agreementResponses.filter(result => result.status === 'rejected').length, 1);
    const final = await db.quotation.findUniqueOrThrow({ where: { id } });
    assert.ok(['ACCEPTED', 'REJECTED'].includes(final.agreementStatus));
    if (final.agreementStatus === 'ACCEPTED') assert.equal(final.acceptedAgreementId, agreement.agreementId);

    const raceId = randomUUID(); createdIds.push(raceId);
    await db.quotation.create({ data: { id: raceId, quotationNumber: `CONCURRENCY-${raceId}`, createdById: admin.id, customerName: 'Fictional Test', customerPhone: '0000000000', eventDate: new Date('2030-01-01'), eventType: 'Test', venue: 'Test', guestCount: 5, source: 'CUSTOMER_PORTAL', requestStatus: 'QUOTED', items: { create: [{ name: 'Test dish', pricingKind: 'ITEM', quantity: 1, unit: 'plate', unitPrice: 1, amount: 1 }] } } });
    const editor = service(db), customer = service(other);
    let reads = 0; let releaseRace!: () => void;
    const raceGate = new Promise<void>(resolve => { releaseRace = resolve; });
    for (const [instance, method] of [[editor, 'findOne'], [customer, 'getMyPortalQuotationById']] as const) {
      const original = instance[method].bind(instance);
      instance[method] = async (...args: any[]) => { const result = await original(...args); if (++reads === 2) releaseRace(); await raceGate; return result; };
    }
    const version = (await db.quotation.findUniqueOrThrow({ where: { id: raceId } })).reviewVersion;
    const conflicting = await Promise.allSettled([
      editor.update(raceId, { venue: 'Revised venue' }),
      customer.respondMyPortalQuotation('0000000000', raceId, 'ACCEPT', undefined, version),
    ]);
    assert.equal(conflicting.filter(result => result.status === 'fulfilled').length, 1);
    assert.equal(conflicting.filter(result => result.status === 'rejected').length, 1);
    const afterRace = await db.quotation.findUniqueOrThrow({ where: { id: raceId } });
    assert.ok(afterRace.requestStatus !== 'CONVERTED' || afterRace.venue === 'Test');

    const failedId = randomUUID(); createdIds.push(failedId);
    await db.quotation.create({ data: { id: failedId, quotationNumber: `CONCURRENCY-${failedId}`, createdById: admin.id, customerName: 'Fictional Test', customerPhone: '0000000000', eventDate: new Date('2030-01-01'), eventType: 'Test', venue: 'Test', guestCount: 5, source: 'CUSTOMER_PORTAL', requestStatus: 'CONVERTED', items: { create: [{ name: 'Test dish', pricingKind: 'ITEM', quantity: 1, unit: 'plate', unitPrice: 1, amount: 1 }] } } });
    const failure = service(db); failure.pdfService = { generateAgreementPdf: async () => { throw new Error('controlled generation failure'); } };
    await assert.rejects(failure.initiateAgreement(failedId), /controlled generation failure/);
    const failed = await db.quotation.findUniqueOrThrow({ where: { id: failedId } });
    assert.equal(failed.agreementStatus, 'NOT_INITIATED'); assert.equal(failed.activeAgreementId, null);
    assert.equal(await db.agreementRevision.count({ where: { quotationId: failedId } }), 0);

    const initiateId = randomUUID(); createdIds.push(initiateId);
    await db.quotation.create({ data: { id: initiateId, quotationNumber: `CONCURRENCY-${initiateId}`, createdById: admin.id, customerName: 'Fictional Test', customerPhone: '0000000000', eventDate: new Date('2030-01-01'), eventType: 'Test', venue: 'Test', guestCount: 5, source: 'CUSTOMER_PORTAL', requestStatus: 'CONVERTED', items: { create: [{ name: 'Test dish', pricingKind: 'ITEM', quantity: 1, unit: 'plate', unitPrice: 1, amount: 1 }] } } });
    const issuing = service(db), revising = service(other);
    let issueReads = 0; let releaseIssue!: () => void;
    const issueGate = new Promise<void>(resolve => { releaseIssue = resolve; });
    const origRevisingFindOne = revising.findOne.bind(revising);
    revising.findOne = async (...args: any[]) => {
      const result = await origRevisingFindOne(...args);
      if (++issueReads === 2) releaseIssue();
      await issueGate;
      return result;
    };
    const origDbTx = db.$transaction.bind(db);
    let firedBarrier = false;
    issuing.prisma = new Proxy(db as any, {
      get(target, key) {
        if (key === '$transaction') {
          return (fn: any, opts: any) =>
            origDbTx(async (tx: any) => {
              const wrappedTx = new Proxy(tx, {
                get(tTarget, tKey) {
                  if (tKey === 'quotation') {
                    return new Proxy(tTarget.quotation, {
                      get(qTarget, qKey) {
                        if (qKey === 'findFirst') {
                          return async (...qArgs: any[]) => {
                            const row = await qTarget.findFirst(...qArgs);
                            if (!firedBarrier && row && row.agreementStatus === 'NOT_INITIATED') {
                              firedBarrier = true;
                              if (++issueReads === 2) releaseIssue();
                              await issueGate;
                            }
                            return row;
                          };
                        }
                        return (qTarget as any)[qKey];
                      },
                    });
                  }
                  return (tTarget as any)[tKey];
                },
              });
              return fn(wrappedTx);
            }, opts);
        }
        return (target as any)[key];
      },
    });
    const issueRace = await Promise.allSettled([issuing.initiateAgreement(initiateId), revising.update(initiateId, { venue: 'Revised' })]);
    assert.equal(issueRace.filter(result => result.status === 'fulfilled').length, 1);
    assert.equal(issueRace.filter(result => result.status === 'rejected').length, 1);
    let current = await db.quotation.findUniqueOrThrow({ where: { id: initiateId } });
    if (!current.activeAgreementId) { await service(db).initiateAgreement(initiateId); current = await db.quotation.findUniqueOrThrow({ where: { id: initiateId } }); }
    const snapshot = await db.agreementRevision.findUniqueOrThrow({ where: { id: current.activeAgreementId! } });
    assert.equal(snapshot.commercialVersion, current.commercialVersion);
    await assert.rejects(service(db).acceptMyPortalAgreement('0000000000', initiateId, randomUUID(), current.commercialVersion), (e: any) => e.status === 409);
    const acceptA = service(db), acceptB = service(other);
    let acceptReads = 0; let releaseAccept!: () => void;
    const acceptGate = new Promise<void>(resolve => { releaseAccept = resolve; });
    for (const [instance, client] of [[acceptA, db], [acceptB, other]] as const) {
      const origTx = client.$transaction.bind(client);
      let barrierHit = false;
      instance.prisma = new Proxy(client as any, {
        get(target, key) {
          if (key === '$transaction') {
            return (fn: any, opts: any) =>
              origTx(async (tx: any) => {
                const wrappedTx = new Proxy(tx, {
                  get(tTarget, tKey) {
                    if (tKey === 'quotation') {
                      return new Proxy(tTarget.quotation, {
                        get(qTarget, qKey) {
                          if (qKey === 'findFirst') {
                            return async (...qArgs: any[]) => {
                              const row = await qTarget.findFirst(...qArgs);
                              if (!barrierHit && row) {
                                barrierHit = true;
                                if (++acceptReads === 2) releaseAccept();
                                await acceptGate;
                              }
                              return row;
                            };
                          }
                          return (qTarget as any)[qKey];
                        },
                      });
                    }
                    return (tTarget as any)[tKey];
                  },
                });
                return fn(wrappedTx);
              }, opts);
          }
          return (target as any)[key];
        },
      });
    }
    const repeated = await Promise.allSettled([
      acceptA.acceptMyPortalAgreement('0000000000', initiateId, current.activeAgreementId, current.commercialVersion),
      acceptB.acceptMyPortalAgreement('0000000000', initiateId, current.activeAgreementId, current.commercialVersion),
    ]);
    assert.equal(repeated.filter(result => result.status === 'fulfilled').length, 1);
    assert.equal(repeated.filter(result => result.status === 'rejected').length, 1);
  } finally {
    for (const id of createdIds) {
      await db.agreementRevision.deleteMany({ where: { quotationId: id } });
      await db.quotationItem.deleteMany({ where: { quotationId: id } });
      await db.quotation.deleteMany({ where: { id, quotationNumber: `CONCURRENCY-${id}` } });
    }
    await other.$disconnect(); await db.$disconnect();
  }
});
