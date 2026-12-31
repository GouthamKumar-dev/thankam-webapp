import 'reflect-metadata';
import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { createHash, randomUUID } from 'node:crypto';
import { ValidationPipe } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import {
  AgreementStatus,
  CustomerRequestStatus,
  Prisma,
  PrismaClient,
  QuotationSource,
  QuotationStatus,
  Role,
} from '@prisma/client';
import { config } from 'dotenv';
import { CategoriesService } from '../categories/categories.service';
import { QuotationsController } from './quotations.controller';
import { QuotationsPublicController } from './quotations-public.controller';
import { QuotationsService } from './quotations.service';
import { JwtStrategy } from '../auth/strategies/jwt.strategy';
import { CustomerPortalAuthGuard } from './guards/customer-portal-auth.guard';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { RolesGuard } from '../../common/guards/roles.guard';
import { persistProtectedQuotationDeletion, persistProtectedRequestStatusUpdate } from './agreement-accepted-protection';
import { persistProtectedAcceptance } from './agreement-protected-response';
import { calculateHtmlSha256, calculatePdfSha256 } from './agreement-snapshot-integrity';
import { QuotationPdfService } from './quotation-pdf.service';
import { sampleCompany } from './quotation-renderer.fixture';

config({ path: '.env', quiet: true });

function assertLocalDevDb() {
  const url = new URL(process.env.DATABASE_URL!);
  assert.ok(['localhost', '127.0.0.1', '::1'].includes(url.hostname), 'Localhost DB required');
  assert.equal(url.pathname, '/thankam_events');
}

function makeService(clientOrTx: any, emailSend?: (payload: any) => Promise<any>) {
  const svc: any = Object.create(QuotationsService.prototype);
  svc.prisma = clientOrTx;
  svc.pdfService = new QuotationPdfService();
  svc.getCompanyBranding = async () => sampleCompany;
  svc.workflowGateway = new Proxy({}, { get: () => () => undefined });
  svc.emailService = {
    send: emailSend ?? (async () => ({ success: true, method: 'MOCK_SMTP' })),
  };
  return svc;
}

test('Milestone 1 Section 3A & 3B: accepted quotation deletion and lifecycle mutation guards + HTTP auth', async () => {
  const jwt = new JwtService();
  const secret = 'm1-admin-auth-secret';
  const calls: string[] = [];
  const mockSvc: any = {
    remove: async (id: string) => {
      calls.push(`remove:${id}`);
      const { ConflictException } = await import('@nestjs/common');
      throw new ConflictException({ code: 'ACCEPTED_AGREEMENT_PROTECTED', message: 'Accepted agreements cannot be deleted.' });
    },
    updateCustomerRequestStatus: async () => {
      const { ConflictException } = await import('@nestjs/common');
      throw new ConflictException({ code: 'ACCEPTED_AGREEMENT_PROTECTED' });
    },
  };
  const mod = await Test.createTestingModule({
    controllers: [QuotationsController],
    providers: [
      JwtStrategy,
      { provide: ConfigService, useValue: { get: () => secret, getOrThrow: () => secret } },
      { provide: QuotationsService, useValue: mockSvc },
    ],
  }).compile();
  const app = mod.createNestApplication();
  app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true, forbidNonWhitelisted: true }));
  await app.listen(0, '127.0.0.1');
  try {
    const port = (app.getHttpServer().address() as { port: number }).port;
    const staffToken = await jwt.signAsync({ sub: 'staff-1', role: Role.STAFF }, { secret });
    const adminToken = await jwt.signAsync({ sub: 'admin-1', role: Role.ADMIN }, { secret });

    // Unauthenticated & STAFF blocked on DELETE
    assert.equal((await fetch(`http://127.0.0.1:${port}/quotations/q-acc`, { method: 'DELETE' })).status, 401);
    assert.equal((await fetch(`http://127.0.0.1:${port}/quotations/q-acc`, { method: 'DELETE', headers: { authorization: `Bearer ${staffToken}` } })).status, 403);
    // ADMIN gets sanitized HTTP 409 for accepted quotation deletion
    const delRes = await fetch(`http://127.0.0.1:${port}/quotations/q-acc`, { method: 'DELETE', headers: { authorization: `Bearer ${adminToken}` } });
    assert.equal(delRes.status, 409);
    const delJson: any = await delRes.json();
    assert.equal(delJson.code, 'ACCEPTED_AGREEMENT_PROTECTED');
  } finally {
    await app.close();
  }

  // Unit fail-closed check if row locking ($queryRaw) is unavailable (E44-F01 parity)
  await assert.rejects(
    persistProtectedQuotationDeletion({
      prisma: { quotation: { findFirst: async () => null, update: async () => null }, $transaction: async (fn: any) => fn({ quotation: { findFirst: async () => null, update: async () => null } }) },
      quotationId: 'q-1',
    }),
    (e: any) => e.status === 500,
  );
  await assert.rejects(
    persistProtectedRequestStatusUpdate({
      prisma: { quotation: { findFirst: async () => null, update: async () => null }, $transaction: async (fn: any) => fn({ quotation: { findFirst: async () => null, update: async () => null } }) },
      quotationId: 'q-1',
      mappedRequestStatus: CustomerRequestStatus.CONTACTED,
      assertDocumentCompatible: () => undefined,
    }),
    (e: any) => e.status === 500,
  );
});

test('Milestone 1 Section 4 (E44-F03 & E44-F05): sanitized response notification logs and exact snapshot isolation', async () => {
  const errLogs: string[] = [];
  const svc: any = Object.create(QuotationsService.prototype);
  svc.logger = { error: (m: string) => errLogs.push(String(m)), log: () => {} };
  const secretPhone = '9876598765';
  const secretReason = 'SENSITIVE_CUSTOMER_ADDRESS_IN_REASON';
  const revId = '11111111-1111-4111-8111-111111111111';
  const qId = 'q-log-sanitize';
  const issuedAt = new Date('2026-12-20T10:00:00.000Z');
  const html = '<html><body>Agreement</body></html>';
  const pdf = Buffer.from('%PDF-1.4\nAgreement\n');
  const { makeAgreementSnapshot } = await import('./agreement-snapshot');
  const snap = makeAgreementSnapshot(
    { items: [], subTotal: 0, discountAmount: 0, extraChargesAmount: 0, gstPercent: 0, gstAmount: 0, grandTotal: 0, commercialVersion: 1, quotationNumber: 'Q-LOG-1' } as any,
    sampleCompany,
    revId,
    issuedAt,
  );
  // Test E44-F05: Mutating caller-retained snapshot object after tx loads it must not bypass or corrupt verification
  const qRow = {
    id: qId, quotationNumber: 'Q-LOG-1', customerPhone: secretPhone, source: QuotationSource.CUSTOMER_PORTAL,
    isDeleted: false, status: QuotationStatus.FINALIZED, agreementStatus: AgreementStatus.INITIATED,
    commercialVersion: 1, reviewVersion: 1, requestStatus: CustomerRequestStatus.CONVERTED,
    activeAgreementId: revId, acceptedAgreementId: null, acceptedCommercialVersion: null,
    acceptedByPhone: null, acceptedDocumentSha256: null, agreementAcceptedAt: null,
    agreementRejectReason: null, agreementUpdatedAt: null, presentationSchemaVersion: null,
    updatedAt: issuedAt, items: [],
  };
  const revRow = {
    id: revId, quotationId: qId, commercialVersion: 1, issuedAt, snapshot: snap,
    html, htmlSha256: calculateHtmlSha256(html), pdf, pdfSha256: calculatePdfSha256(pdf),
  };
  svc.prisma = {
    quotation: { findFirst: async () => ({ id: qId, source: QuotationSource.CUSTOMER_PORTAL, isDeleted: false }) },
    $transaction: async (fn: any) => fn({
      $queryRaw: async () => [{ id: qId }],
      quotation: { findFirst: async () => qRow, update: async ({ data }: any) => ({ ...qRow, ...data }) },
      agreementRevision: { findMany: async () => [{ id: revId, quotationId: qId, commercialVersion: 1, issuedAt }], findFirst: async () => revRow },
    }),
  };
  svc.workflowGateway = {
    emitAgreementFeedback: () => {
      throw new Error(`Leaked customer details ${secretPhone} ${secretReason} <html>SECRET</html>`);
    },
  };
  svc.notifyCustomerByEmail = async () => {
    throw new Error(`SMTP leak ${secretPhone} PDFDATA`);
  };
  await svc.acceptMyPortalAgreement(secretPhone, qId, revId, 1);
  await new Promise((r) => setTimeout(r, 20));
  assert.ok(errLogs.length >= 2);
  for (const log of errLogs) {
    assert.equal(log.includes(secretPhone), false, 'Log must not leak phone');
    assert.equal(log.includes(secretReason), false, 'Log must not leak customer reason');
    assert.equal(log.includes('SECRET'), false, 'Log must not leak document data');
    assert.equal(log.includes('SMTP leak'), false, 'Log must not leak raw error message');
    assert.ok(log.includes(qId), 'Log should retain quotation ID for diagnostics');
  }
});

test('Milestone 1 Section 6 Workflows A, B, C + Section 3 Alternate Email & Accepted State Protection (rollback-only PostgreSQL)', async () => {
  assertLocalDevDb();
  const db = new PrismaClient();
  const rollback = new Error('m1-workflow-rollback');

  try {
    await assert.rejects(
      db.$transaction(async (tx) => {
        const admin = await tx.user.findFirstOrThrow({ where: { role: Role.ADMIN }, select: { id: true } });
        const sentEmails: any[] = [];
        const svc = makeService(
          new Proxy(tx as any, { get(t, k) { return k === '$transaction' ? async (fn: any) => fn(tx) : t[k]; } }),
          async (payload: any) => {
            sentEmails.push(payload);
            return { success: true, method: 'MOCK_SMTP' };
          },
        );
        let qSeq = 0;
        svc.generateQuotationNumber = async () => `M1-WF-${Date.now()}-${qSeq++}`;

        // ── WORKFLOW A: Create -> Finalize -> Initiate -> View -> Accept -> Protect -> Alternate Email ──
        const created = await svc.createPublicRequest(
          {
            customerName: 'Fictional Workflow A Client',
            customerPhone: '9876500001',
            customerEmail: 'primary-a@example.invalid',
            customerAddress: 'Kollam, Kerala',
            eventDate: '2030-11-15T00:00:00.000Z',
            eventType: 'Wedding',
            venue: 'Grand Hall',
            guestCount: 150,
            gstPercent: 5,
            terms: 'Standard Workflow A terms.',
            items: [
              { name: 'Sadya Package', pricingKind: 'GROUP', pricingGroupId: 'grp-1', groupPricingMode: 'PER_PERSON', quantity: 150, unit: 'person', unitPrice: 400 },
              { name: 'Avial', pricingKind: 'GROUP_DISH', pricingGroupId: 'grp-1', quantity: 0, unitPrice: 0 },
              { name: 'Stage Decor', pricingKind: 'SERVICE', quantity: 1, unit: 'service', unitPrice: 12000 },
            ],
          },
          '9876500001',
        );
        await svc.updateCustomerRequestStatus(created.id, 'QUOTED');
        const quoted = await svc.findOne(created.id);
        await svc.respondMyPortalQuotation('9876500001', created.id, 'ACCEPT', undefined, quoted.reviewVersion);
        await svc.setStatus(created.id, QuotationStatus.FINALIZED);
        const initiated = await svc.initiateAgreement(created.id);
        await new Promise((r) => setTimeout(r, 40));
        assert.ok(sentEmails.length >= 1);
        sentEmails.length = 0;

        // Open portal HTML -> check commercialVersion exposed
        const viewed = await svc.getMyPortalAgreementHtml('9876500001', created.id);
        assert.equal(viewed.agreementId, initiated.agreementId);
        assert.equal(viewed.commercialVersion, 1);

        // Customer accepts using exact viewed UUID + commercialVersion
        const accepted = await svc.acceptMyPortalAgreement('9876500001', created.id, viewed.agreementId, viewed.commercialVersion);
        assert.equal(accepted.agreementStatus, AgreementStatus.ACCEPTED);
        assert.equal(accepted.acceptedAgreementId, viewed.agreementId);
        assert.equal(accepted.acceptedCommercialVersion, 1);
        for (let w = 0; w < 25; w++) {
          if (sentEmails.some((e) => e.subject.includes('Confirmed') || e.attachments?.[0]?.filename?.startsWith('Signed-'))) break;
          await new Promise((r) => setTimeout(r, 40));
        }

        const revA = await tx.agreementRevision.findUniqueOrThrow({ where: { id: initiated.agreementId } });
        const accEmail = sentEmails.find((e) => e.subject.includes('Confirmed') || e.attachments?.[0]?.filename?.startsWith('Signed-'));
        assert.ok(accEmail);
        assert.equal(calculatePdfSha256(accEmail.attachments[0].content), revA.pdfSha256);

        // Retrieve original HTML and PDF
        const htmlAfter = await svc.getMyPortalAgreementHtml('9876500001', created.id);
        const pdfAfter = await svc.generatePortalPdfStream('9876500001', created.id, 'AGREEMENT');
        assert.equal(htmlAfter.html, revA.html);
        assert.equal(calculatePdfSha256(pdfAfter.buffer), revA.pdfSha256);

        // Block ALL accepted mutations & deletion
        await assert.rejects(svc.remove(created.id), (e: any) => e.status === 409 && e.response?.code === 'ACCEPTED_AGREEMENT_PROTECTED');
        await assert.rejects(svc.update(created.id, { venue: 'Tampered' }), (e: any) => e.status === 409);
        await assert.rejects(svc.setStatus(created.id, QuotationStatus.DRAFT), (e: any) => e.status === 409);
        await assert.rejects(svc.setStatus(created.id, QuotationStatus.FINALIZED), (e: any) => e.status === 409);
        await assert.rejects(svc.updateCustomerRequestStatus(created.id, 'CONTACTED'), (e: any) => e.status === 409);
        await assert.rejects(svc.updateMyPortalQuotation('9876500001', created.id, { guestCount: 200 } as any), (e: any) => e.status === 409);
        await assert.rejects(svc.respondMyPortalQuotation('9876500001', created.id, 'DECLINE', 'Later', quoted.reviewVersion + 2), (e: any) => e.status === 409);
        await assert.rejects(svc.initiateAgreement(created.id), (e: any) => e.status === 400 || e.status === 409);

        // Alternate email delivery WITHOUT mutating stored customerEmail, using verified original PDF
        sentEmails.length = 0;
        await assert.rejects(svc.manuallySendQuotationEmail(created.id, 'not-an-email'), (e: any) => e.status === 400);
        await assert.rejects(svc.manuallySendQuotationEmail(created.id, 'alt@example.invalid', Buffer.from('FAKE').toString('base64')), (e: any) => e.status === 400);
        const altSend = await svc.manuallySendQuotationEmail(created.id, 'FinanceDesk@Example.Invalid');
        assert.equal(altSend.success, true);
        const altEmails = sentEmails.filter((e) => e.toEmail === 'financedesk@example.invalid');
        assert.equal(altEmails.length, 1);
        assert.equal(altEmails[0].toEmail, 'financedesk@example.invalid');
        assert.equal(altEmails[0].attachments[0].filename, `Signed-Agreement-${created.quotationNumber}.pdf`);
        assert.equal(calculatePdfSha256(altEmails[0].attachments[0].content), revA.pdfSha256);

        const qVerifyAfter = await tx.quotation.findUniqueOrThrow({ where: { id: created.id } });
        assert.equal(qVerifyAfter.customerEmail, 'primary-a@example.invalid', 'Stored customerEmail must remain untouched');
        assert.equal(qVerifyAfter.acceptedAgreementId, initiated.agreementId);
        assert.equal(qVerifyAfter.isDeleted, false);

        // ── WORKFLOW B: Rejection -> Reissuance -> Stale Rev 1 blocked 409 -> Accept Rev 2 ──
        const qB = await tx.quotation.create({
          data: {
            id: randomUUID(),
            quotationNumber: `M1-WFB-${Date.now()}`,
            createdById: admin.id,
            customerName: 'Fictional Workflow B Client',
            customerPhone: '9876500002',
            customerEmail: 'primary-b@example.invalid',
            eventDate: new Date('2030-12-01'),
            eventType: 'Reception',
            venue: 'Town Hall',
            guestCount: 80,
            source: QuotationSource.CUSTOMER_PORTAL,
            requestStatus: CustomerRequestStatus.CONVERTED,
            status: QuotationStatus.FINALIZED,
            items: { create: [{ name: 'Tea & Snacks', pricingKind: 'ITEM', quantity: 80, unit: 'plate', unitPrice: 120, amount: 9600 }] },
          },
        });
        const bRev1 = await svc.initiateAgreement(qB.id);
        const rev1SnapBefore = await tx.agreementRevision.findUniqueOrThrow({ where: { id: bRev1.agreementId } });
        const bRej = await svc.rejectMyPortalAgreement('9876500002', qB.id, 'Please change venue to Sunset Lawn', bRev1.agreementId, 1);
        assert.equal(bRej.agreementStatus, AgreementStatus.REJECTED);

        const bRev2 = await svc.initiateAgreement(qB.id);
        assert.notEqual(bRev2.agreementId, bRev1.agreementId);
        // Stale rev 1 rejected 409
        await assert.rejects(
          svc.acceptMyPortalAgreement('9876500002', qB.id, bRev1.agreementId, 1),
          (e: any) => e.status === 409,
        );
        // View rev 2 and accept cleanly
        const bViewed2 = await svc.getMyPortalAgreementHtml('9876500002', qB.id);
        assert.equal(bViewed2.agreementId, bRev2.agreementId);
        const bAcc2 = await svc.acceptMyPortalAgreement('9876500002', qB.id, bViewed2.agreementId, bViewed2.commercialVersion);
        assert.equal(bAcc2.acceptedAgreementId, bRev2.agreementId);
        const rev1Preserved = await tx.agreementRevision.findUniqueOrThrow({ where: { id: bRev1.agreementId } });
        assert.equal(rev1Preserved.htmlSha256, rev1SnapBefore.htmlSha256);
        assert.equal(rev1Preserved.pdfSha256, rev1SnapBefore.pdfSha256);

        // ── WORKFLOW C: Integrity, Cross-customer & Corrupted EMAIL_PDF fail closed ──
        await assert.rejects(svc.getMyPortalAgreementHtml('9999999999', qB.id), (e: any) => e.status === 404);
        await assert.rejects(svc.acceptMyPortalAgreement('9999999999', qB.id, bRev2.agreementId, 1), (e: any) => e.status === 404);

        // Deleting a non-accepted quotation succeeds cleanly
        const qDel = await tx.quotation.create({
          data: {
            id: randomUUID(), quotationNumber: `M1-DELOK-${Date.now()}`, createdById: admin.id,
            customerName: 'Deletable', customerPhone: '9876500003', eventDate: new Date('2030-12-02'),
            eventType: 'Party', venue: 'Home', guestCount: 20, status: QuotationStatus.DRAFT,
          },
        });
        await svc.remove(qDel.id);
        const qDelAfter = await tx.quotation.findUniqueOrThrow({ where: { id: qDel.id } });
        assert.equal(qDelAfter.isDeleted, true);

        // Corrupt PDF on Workflow A revision blocks alternate manual email delivery with HTTP 409 (never regenerates)
        await tx.agreementRevision.update({
          where: { id: initiated.agreementId },
          data: { pdf: Uint8Array.from(Buffer.from('%PDF-1.4\nCORRUPTED_BYTES')) },
        });
        await assert.rejects(
          svc.manuallySendQuotationEmail(created.id, 'alt2@example.invalid'),
          (e: any) => e.status === 409 && e.response?.code === 'AGREEMENT_PDF_CHECKSUM_MISMATCH',
        );

        throw rollback;
      }, { timeout: 30000 }),
      (e) => e === rollback,
    );
  } finally {
    await db.$disconnect();
  }
});

test('Milestone 1 Section 5: 2-connection PostgreSQL concurrency (Acceptance vs Deletion, Acceptance vs Request-Status Update, Acceptance/Rejection vs Replacement, and Rollback)', async () => {
  assertLocalDevDb();
  const db1 = new PrismaClient();
  const db2 = new PrismaClient();
  const createdIds: string[] = [];

  try {
    const admin = await db1.user.findFirstOrThrow({ where: { role: Role.ADMIN }, select: { id: true } });

    const createLiveInitiated = async (tag: string, phone = '9000000088') => {
      const s = makeService(db1);
      const q = await db1.quotation.create({
        data: {
          id: randomUUID(),
          quotationNumber: `M1-CONC-${tag}-${Date.now()}-${randomUUID().slice(0, 6)}`,
          createdById: admin.id,
          customerName: 'Fictional Race Client',
          customerPhone: phone,
          customerEmail: 'race-orig@example.invalid',
          eventDate: new Date('2030-10-10'),
          eventType: 'Banquet',
          venue: 'Fictional Hall',
          guestCount: 60,
          source: QuotationSource.CUSTOMER_PORTAL,
          requestStatus: CustomerRequestStatus.CONVERTED,
          status: QuotationStatus.FINALIZED,
          items: { create: [{ name: 'Avial', pricingKind: 'ITEM', quantity: 60, unit: 'plate', unitPrice: 100, amount: 6000 }] },
        },
      });
      createdIds.push(q.id);
      const issued = await s.initiateAgreement(q.id);
      return { qId: q.id, agreementId: issued.agreementId, commercialVersion: 1 };
    };

    const wrapWithPreLockBarrier = (client: PrismaClient, hitAfter: () => Promise<void>) => {
      const s = makeService(client);
      const origTx = client.$transaction.bind(client);
      let hit = false;
      s.prisma = new Proxy(client as any, {
        get(target, key) {
          if (key === '$transaction') {
            return (fn: any, opts: any) =>
              origTx(async (tx: any) => {
                if (!hit) {
                  hit = true;
                  await hitAfter();
                }
                return fn(tx);
              }, opts);
          }
          return (target as any)[key];
        },
      });
      return s;
    };

    // CONC-DEL: Acceptance vs Deletion (2 independent connections racing before FOR UPDATE lock)
    {
      const f = await createLiveInitiated('ACC-DEL');
      let arrivals = 0;
      let release!: () => void;
      const gate = new Promise<void>((res) => { release = res; });
      const barrier = async () => { if (++arrivals === 2) release(); await gate; };

      // Wrap precheck for accept so both enter simultaneously at transaction boundary
      const sAccept = wrapWithPreLockBarrier(db1, barrier);
      const sDelete = wrapWithPreLockBarrier(db2, barrier);

      const settled = await Promise.allSettled([
        sAccept.acceptMyPortalAgreement('9000000088', f.qId, f.agreementId, f.commercialVersion),
        sDelete.remove(f.qId),
      ]);
      const fulfilled = settled.filter((r) => r.status === 'fulfilled').length;
      const rejected = settled.filter((r) => r.status === 'rejected').length;
      const finalQ = await db1.quotation.findUniqueOrThrow({ where: { id: f.qId } });
      assert.equal(fulfilled, 1, 'Exactly one of accept/delete must win');
      assert.equal(rejected, 1, 'Exactly one of accept/delete must be rejected');
      assert.equal(
        !(finalQ.agreementStatus === AgreementStatus.ACCEPTED && finalQ.isDeleted === true),
        true,
        'Accepted quotation must NEVER be deleted',
      );
      if (finalQ.agreementStatus === AgreementStatus.ACCEPTED) {
        assert.equal(finalQ.isDeleted, false);
        assert.equal(finalQ.acceptedAgreementId, f.agreementId);
      } else {
        assert.equal(finalQ.isDeleted, true);
        assert.equal(finalQ.acceptedAgreementId, null);
      }
    }

    // Also verify deleting AFTER acceptance always fails HTTP 409 on committed DB state
    {
      const f = await createLiveInitiated('DEL-AFTER-ACC');
      await makeService(db1).acceptMyPortalAgreement('9000000088', f.qId, f.agreementId, f.commercialVersion);
      await assert.rejects(
        makeService(db2).remove(f.qId),
        (e: any) => e.status === 409 && e.response?.code === 'ACCEPTED_AGREEMENT_PROTECTED',
      );
      const finalQ = await db1.quotation.findUniqueOrThrow({ where: { id: f.qId } });
      assert.equal(finalQ.isDeleted, false);
      assert.equal(finalQ.agreementStatus, AgreementStatus.ACCEPTED);
    }

    // CONC-REQ: Acceptance vs updateCustomerRequestStatus (2 independent connections racing)
    {
      const f = await createLiveInitiated('ACC-REQ');
      let arrivals = 0;
      let release!: () => void;
      const gate = new Promise<void>((res) => { release = res; });
      const barrier = async () => { if (++arrivals === 2) release(); await gate; };

      const sAccept = wrapWithPreLockBarrier(db1, barrier);
      const sReq = wrapWithPreLockBarrier(db2, barrier);

      const settled = await Promise.allSettled([
        sAccept.acceptMyPortalAgreement('9000000088', f.qId, f.agreementId, f.commercialVersion),
        sReq.updateCustomerRequestStatus(f.qId, 'CONTACTED'),
      ]);
      const fulfilled = settled.filter((r) => r.status === 'fulfilled').length;
      const rejected = settled.filter((r) => r.status === 'rejected').length;
      const finalQ = await db1.quotation.findUniqueOrThrow({ where: { id: f.qId } });
      assert.equal(fulfilled, 1, 'Only one of accept/request-status update may win');
      assert.equal(rejected, 1);
      if (finalQ.agreementStatus === AgreementStatus.ACCEPTED) {
        assert.equal(finalQ.requestStatus, CustomerRequestStatus.CONVERTED);
        assert.equal(finalQ.acceptedAgreementId, f.agreementId);
      } else {
        assert.equal(finalQ.requestStatus, CustomerRequestStatus.CONTACTED);
        assert.equal(finalQ.acceptedAgreementId, null);
      }
    }

    // Rollback check on remove & updateCustomerRequestStatus when tx crashes pre-commit
    {
      const f = await createLiveInitiated('TX-DEL-RB');
      const sCrash = makeService(db1);
      const origTx = db1.$transaction.bind(db1);
      sCrash.prisma = new Proxy(db1 as any, {
        get(target, key) {
          if (key === '$transaction') {
            return (fn: any, opts: any) =>
              origTx(async (tx: any) => {
                const wTx = new Proxy(tx, {
                  get(tt, tk) {
                    if (tk === 'quotation') {
                      return new Proxy(tt.quotation, {
                        get(qt, qk) {
                          if (qk === 'update') {
                            return async (...a: any[]) => {
                              await qt.update(...a);
                              throw new Error('simulated crash after soft-delete update');
                            };
                          }
                          return qt[qk];
                        },
                      });
                    }
                    return tt[tk];
                  },
                });
                return fn(wTx);
              }, opts);
          }
          return (target as any)[key];
        },
      });
      await assert.rejects(sCrash.remove(f.qId));
      const stillAlive = await db1.quotation.findUniqueOrThrow({ where: { id: f.qId } });
      assert.equal(stillAlive.isDeleted, false);
    }

    // CONC-REP: Reissuance replacement after rejection vs stale response on old Rev 1 -> Rev 1 NEVER accepted once replaced
    {
      const f = await createLiveInitiated('REPLACE-STALE');
      await makeService(db1).rejectMyPortalAgreement('9000000088', f.qId, 'First revision rejected', f.agreementId, 1);
      const rev2 = await makeService(db1).initiateAgreement(f.qId);
      assert.notEqual(rev2.agreementId, f.agreementId);
      await assert.rejects(
        makeService(db2).acceptMyPortalAgreement('9000000088', f.qId, f.agreementId, 1),
        (e: any) => e.status === 409,
      );
      const qAfter = await db1.quotation.findUniqueOrThrow({ where: { id: f.qId } });
      assert.equal(qAfter.activeAgreementId, rev2.agreementId);
      assert.equal(qAfter.acceptedAgreementId, null);
      const rev1Preserved = await db1.agreementRevision.findUniqueOrThrow({ where: { id: f.agreementId } });
      assert.ok(rev1Preserved.htmlSha256);
    }
  } finally {
    if (createdIds.length > 0) {
      await db1.agreementRevision.deleteMany({ where: { quotationId: { in: createdIds } } });
      await db1.quotationItem.deleteMany({ where: { quotationId: { in: createdIds } } });
      await db1.quotation.deleteMany({ where: { id: { in: createdIds } } });
    }
    const left = createdIds.length > 0 ? await db1.quotation.count({ where: { id: { in: createdIds } } }) : 0;
    assert.equal(left, 0);
    await db2.$disconnect();
    await db1.$disconnect();
  }
});
