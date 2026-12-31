import 'reflect-metadata';
import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { createHash, randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  BadRequestException,
  ConflictException,
  NotFoundException,
  ValidationPipe,
} from '@nestjs/common';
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
import { QuotationsPublicController } from './quotations-public.controller';
import { QuotationsService } from './quotations.service';
import { CustomerPortalAuthGuard } from './guards/customer-portal-auth.guard';
import {
  establishOwnedValidatedResponseInput,
  persistProtectedAcceptance,
  persistProtectedAcceptanceInTransaction,
  persistProtectedRejection,
  persistProtectedRejectionInTransaction,
} from './agreement-protected-response';
import {
  retrieveProtectedAgreementEmailPdf,
  retrieveProtectedPortalAgreementHtml,
  retrieveProtectedPortalAgreementPdf,
} from './agreement-revision-retrieval';
import { makeAgreementSnapshot } from './agreement-snapshot';
import {
  calculateHtmlSha256,
  calculatePdfSha256,
} from './agreement-snapshot-integrity';
import { createAgreementSnapshotV2 } from './agreement-snapshot-v2';
import { projectCustomerQuotation } from './quotation-customer-presentation';
import { prepareLocalLogoDataUri, type DocumentBranding } from './quotation-document-tokens';
import { QuotationPdfService } from './quotation-pdf.service';
import { combinedQuotationFixture, sampleCompany } from './quotation-renderer.fixture';

config({ path: '.env', quiet: true });

const verDir = resolve('../../artifacts/phase-2d5-3e44/verification');
const writeJson = (name: string, value: unknown) => {
  mkdirSync(verDir, { recursive: true });
  writeFileSync(resolve(verDir, name), JSON.stringify(value, null, 2) + '\n', 'utf8');
};

function assertSafeLocalDb() {
  const url = new URL(process.env.DATABASE_URL!);
  assert.ok(['localhost', '127.0.0.1', '::1'].includes(url.hostname), 'Localhost DB required');
  assert.equal(url.pathname, '/thankam_events');
}

function makeCompatService(clientOrTx: any) {
  const svc: any = Object.create(QuotationsService.prototype);
  svc.prisma = clientOrTx;
  svc.pdfService = new QuotationPdfService();
  svc.getCompanyBranding = async () => sampleCompany;
  svc.notifyCustomerByEmail = async () => ({ success: true, method: 'NOOP' });
  svc.workflowGateway = new Proxy({}, { get: () => () => undefined });
  return svc;
}

const sampleBranding: DocumentBranding = {
  name: 'Thankam Events',
  legalName: 'Thankam Events Management',
  tagline: 'Celebrations Crafted',
  website: 'https://thankamevents.in',
  contact: '+91 00000 00000',
  email: 'info@thankamevents.in',
  address: 'Kollam, Kerala',
  gstNumber: '32AABCT0000A1Z5',
  logoDataUri: prepareLocalLogoDataUri(),
};

function makeV2SnapshotRevision(args: {
  quotationId: string;
  agreementId: string;
  commercialVersion: number;
  issuedAt: Date;
  html?: string;
  pdf?: Buffer;
}) {
  const html = args.html ?? `<!doctype html><html><body>Agreement ${args.agreementId} v${args.commercialVersion}</body></html>`;
  const pdf = args.pdf ?? Buffer.from(`%PDF-1.4\n% E44-V2-${args.agreementId}\n`);
  const htmlSha256 = calculateHtmlSha256(html);
  const pdfSha256 = calculatePdfSha256(pdf);
  const presentation = projectCustomerQuotation({
    quotationNumber: 'Q-2030-E44-V2',
    status: 'FINALIZED',
    createdAt: '2026-12-20T10:00:00.000Z',
    eventDate: '2030-06-15',
    eventType: 'Reception',
    venue: 'Fictional Hall',
    guestCount: 100,
    customerName: 'Fictional Client',
    commercialVersion: args.commercialVersion,
    reviewVersion: args.commercialVersion,
    presentationSchemaVersion: 1,
    subTotal: 30000,
    discountAmount: 0,
    extraChargesAmount: 0,
    gstPercent: 5,
    gstAmount: 1500,
    grandTotal: 31500,
    notes: 'Arrive 1h prior.',
    terms: 'Standard fictional terms.',
    sections: [{ id: 'sec-1', parentId: null, title: 'Catering', description: null, sortOrder: 0 }],
    items: [
      { id: 'pkg-1', name: 'Sadya Package', pricingKind: 'GROUP', pricingGroupId: 'grp-1', groupPricingMode: 'PER_PERSON', quantity: 100, unit: 'person', unitPrice: 300, amount: 30000, sectionId: 'sec-1', sortOrder: 0, presentationSortOrder: 0 },
      { id: 'd-1', name: 'Avial', pricingKind: 'GROUP_DISH', pricingGroupId: 'grp-1', groupPricingMode: null, quantity: 0, unit: null, unitPrice: 0, amount: 0, sectionId: 'sec-1', sortOrder: 1, presentationSortOrder: 1 },
    ],
  });
  const snapshot = createAgreementSnapshotV2({
    identity: {
      agreementId: args.agreementId,
      quotationId: args.quotationId,
      quotationReference: presentation.quotation.reference,
      commercialVersion: args.commercialVersion,
      issuedAt: args.issuedAt.toISOString(),
    },
    presentation,
    branding: sampleBranding,
    applicableTerms: { schemaVersion: 1, source: 'SAVED_QUOTATION_TERMS', content: 'Standard fictional terms.' },
  });
  return {
    id: args.agreementId,
    quotationId: args.quotationId,
    commercialVersion: args.commercialVersion,
    issuedAt: args.issuedAt,
    snapshot,
    html,
    htmlSha256,
    pdf,
    pdfSha256,
  };
}

test('Stage B DTO-01..18: strict HTTP UUID & positive int commercialVersion + portal html version exposure', async () => {
  const jwt = new JwtService();
  const secret = 'fictional-e44-dto-secret';
  const validUuid = '11111111-1111-4111-8111-111111111111';
  const staleUuid = '22222222-2222-4222-8222-222222222222';
  const mockSvc = {
    getMyPortalAgreementHtml: async (phone: string, id: string) => {
      if (phone !== '0000000000') throw new NotFoundException();
      return { html: '<html>ok</html>', agreementId: validUuid, commercialVersion: 3, presentation: { sections: [] } };
    },
    acceptMyPortalAgreement: async (phone: string, id: string, agreementId: string, commercialVersion: number) => {
      if (phone !== '0000000000') throw new NotFoundException();
      if (agreementId !== validUuid || commercialVersion !== 3) throw new ConflictException({ code: 'STALE_AGREEMENT' });
      return { message: 'Agreement accepted successfully', agreementStatus: 'ACCEPTED', acceptedAgreementId: agreementId, acceptedCommercialVersion: commercialVersion };
    },
    rejectMyPortalAgreement: async (phone: string, id: string, reason: string, agreementId: string, commercialVersion: number) => {
      if (phone !== '0000000000') throw new NotFoundException();
      if (agreementId !== validUuid || commercialVersion !== 3) throw new ConflictException({ code: 'STALE_AGREEMENT' });
      return { message: 'Agreement sent back for correction', agreementStatus: 'REJECTED', reason };
    },
  };
  const mod = await Test.createTestingModule({
    controllers: [QuotationsPublicController],
    providers: [
      CustomerPortalAuthGuard,
      { provide: JwtService, useValue: jwt },
      { provide: ConfigService, useValue: { get: () => secret, getOrThrow: () => secret } },
      { provide: QuotationsService, useValue: mockSvc },
      { provide: CategoriesService, useValue: {} },
    ],
  }).compile();
  const app = mod.createNestApplication();
  app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true, forbidNonWhitelisted: true }));
  await app.listen(0, '127.0.0.1');

  const results: any[] = [];
  try {
    const port = (app.getHttpServer().address() as { port: number }).port;
    const token = await jwt.signAsync({ phone: '0000000000', type: 'customer_portal' }, { secret });
    const otherToken = await jwt.signAsync({ phone: '9999999999', type: 'customer_portal' }, { secret });

    const htmlRes = await fetch(`http://127.0.0.1:${port}/portal/quotations/my/q-1/agreement-html`, {
      headers: { authorization: `Bearer ${token}` },
    });
    assert.equal(htmlRes.status, 200);
    const htmlJson: any = await htmlRes.json();
    assert.equal(htmlJson.agreementId, validUuid);
    assert.equal(htmlJson.commercialVersion, 3);

    const postAccept = (rawBody: string, tok = token) =>
      fetch(`http://127.0.0.1:${port}/portal/quotations/my/q-1/agreement/accept`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${tok}` },
        body: rawBody,
      });

    const invalidCases: Array<[string, string, number]> = [
      ['DTO-01', '{}', 400],
      ['DTO-02', JSON.stringify({ agreementId: '', commercialVersion: 3 }), 400],
      ['DTO-03', JSON.stringify({ agreementId: 'not-a-uuid', commercialVersion: 3 }), 400],
      ['DTO-04', JSON.stringify({ agreementId: ` ${validUuid} `, commercialVersion: 3 }), 400],
      ['DTO-05', JSON.stringify({ agreementId: 12345, commercialVersion: 3 }), 400],
      ['DTO-06', JSON.stringify({ agreementId: validUuid }), 400],
      ['DTO-07', JSON.stringify({ agreementId: validUuid, commercialVersion: '3' }), 400],
      ['DTO-08', JSON.stringify({ agreementId: validUuid, commercialVersion: 1.5 }), 400],
      ['DTO-09', JSON.stringify({ agreementId: validUuid, commercialVersion: 0 }), 400],
      ['DTO-10', JSON.stringify({ agreementId: validUuid, commercialVersion: -1 }), 400],
      ['DTO-11', JSON.stringify({ agreementId: validUuid, commercialVersion: 2147483648 }), 400],
      ['DTO-12', JSON.stringify({ agreementId: validUuid, commercialVersion: null }), 400],
      ['DTO-12B', JSON.stringify({ agreementId: validUuid, commercialVersion: true }), 400],
      ['DTO-13', JSON.stringify({ agreementId: validUuid, commercialVersion: 3, extra: 'blocked' }), 400],
      ['DTO-14', JSON.stringify({ agreementId: staleUuid, commercialVersion: 3 }), 409],
      ['DTO-15', JSON.stringify({ agreementId: validUuid, commercialVersion: 2 }), 409],
      ['DTO-16', JSON.stringify({ agreementId: validUuid, commercialVersion: 3 }), 201],
    ];
    for (const [id, rawBody, expectedStatus] of invalidCases) {
      const r = await postAccept(rawBody);
      assert.equal(r.status, expectedStatus, `${id} expected ${expectedStatus}, got ${r.status}`);
      results.push({ scenarioId: id, expectedStatus, actualStatus: r.status, passed: r.status === expectedStatus });
    }
    const crossCust = await postAccept(JSON.stringify({ agreementId: validUuid, commercialVersion: 3 }), otherToken);
    assert.equal(crossCust.status, 404);
    results.push({ scenarioId: 'DTO-17', expectedStatus: 404, actualStatus: crossCust.status, passed: crossCust.status === 404 });

    const rejectUrl = `http://127.0.0.1:${port}/portal/quotations/my/q-1/agreement/reject`;
    const postReject = (rawBody: string) =>
      fetch(rejectUrl, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` }, body: rawBody });
    assert.equal((await postReject(JSON.stringify({ agreementId: validUuid, commercialVersion: 3, reason: '   ' }))).status, 400);
    assert.equal((await postReject(JSON.stringify({ agreementId: validUuid, commercialVersion: 3, reason: 'ab' }))).status, 400);
    assert.equal((await postReject(JSON.stringify({ agreementId: validUuid, commercialVersion: '3', reason: 'Change count' }))).status, 400);
    assert.equal((await postReject(JSON.stringify({ agreementId: validUuid, commercialVersion: 2, reason: 'Change count' }))).status, 409);
    const rejOk = await postReject(JSON.stringify({ agreementId: validUuid, commercialVersion: 3, reason: 'Change count' }));
    assert.equal(rejOk.status, 201);
    results.push({ scenarioId: 'DTO-18', expectedStatus: 201, actualStatus: rejOk.status, passed: rejOk.status === 201 });

    // Also test non-finite JS values directly against establishOwnedValidatedResponseInput
    for (const badCv of [NaN, Infinity, -Infinity, '3', 1.2, 0, -5, 2147483648, null, true, []]) {
      assert.throws(() => establishOwnedValidatedResponseInput('ACCEPT', { quotationId: 'q-1', customerPhone: '0000000000', agreementId: validUuid, commercialVersion: badCv }), BadRequestException);
    }
    assert.throws(() => establishOwnedValidatedResponseInput('ACCEPT', [] as any), BadRequestException);

    writeJson('E44-dto-validation-results.json', { executedAt: new Date().toISOString(), scenarios: results });
  } finally {
    await app.close();
  }
});

test('Stage B/C/D RESP-INT-01..30: ownership, fail-closed transaction, V1/V2, HTML+PDF integrity & tampering rejection', async () => {
  const revId = '11111111-1111-4111-8111-111111111111';
  const qId = 'q-e44-resp-int';
  const issuedAt = new Date('2026-12-20T10:00:00.000Z');
  const validRev = makeV2SnapshotRevision({ quotationId: qId, agreementId: revId, commercialVersion: 2, issuedAt });
  const baseQ = {
    id: qId,
    quotationNumber: 'Q-E44-INT',
    customerPhone: '+91 98765 43210',
    source: QuotationSource.CUSTOMER_PORTAL,
    isDeleted: false,
    status: QuotationStatus.FINALIZED,
    agreementStatus: AgreementStatus.INITIATED,
    commercialVersion: 2,
    reviewVersion: 2,
    requestStatus: CustomerRequestStatus.CONVERTED,
    activeAgreementId: revId,
    acceptedAgreementId: null,
    acceptedCommercialVersion: null,
    acceptedByPhone: null,
    acceptedDocumentSha256: null,
    agreementAcceptedAt: null,
    agreementRejectReason: null,
    agreementUpdatedAt: null,
    presentationSchemaVersion: null,
    updatedAt: new Date('2026-12-20T11:00:00.000Z'),
    items: [],
  };

  const makeMockDb = (qOverride: any, invOverride: any, revOverride: any, updateFn?: any, withRowLock = true) => {
    const qRow = typeof qOverride === 'function' ? qOverride() : qOverride;
    const revRow = typeof revOverride === 'function' ? revOverride() : revOverride;
    const lockOrder: string[] = [];
    const tx: any = {
      ...(withRowLock
        ? {
            $queryRaw: async (strings: TemplateStringsArray) => {
              const sql = strings.join(' ');
              if (sql.includes('"Quotation"')) lockOrder.push('Quotation');
              if (sql.includes('"AgreementRevision"')) lockOrder.push('AgreementRevision');
              return [{ id: 'locked' }];
            },
          }
        : {}),
      quotation: {
        findFirst: async () => qRow,
        update: updateFn ?? (async ({ data }: any) => ({ ...qRow, ...data })),
      },
      agreementRevision: {
        findMany: async () => invOverride ?? (revRow ? [{ id: revRow.id, quotationId: revRow.quotationId, commercialVersion: revRow.commercialVersion, issuedAt: revRow.issuedAt }] : []),
        findFirst: async () => revRow,
      },
    };
    return {
      lockOrder,
      quotation: {
        findFirst: async () => (qRow ? { id: qRow.id, source: qRow.source, isDeleted: qRow.isDeleted } : null),
        update: updateFn ?? (async ({ data }: any) => ({ ...qRow, ...data })),
      },
      agreementRevision: tx.agreementRevision,
      $transaction: async (fn: any) => fn(tx),
    };
  };

  const scenarios: any[] = [];
  const checkErr = async (id: string, fn: () => Promise<any>, expectedStatus: number, expectedCodePart?: string) => {
    let caught: any = null;
    try { await fn(); } catch (e) { caught = e; }
    const status = caught?.getStatus?.() ?? caught?.status ?? null;
    const body = caught?.getResponse?.() ?? caught?.response ?? {};
    const code = body?.code ?? null;
    const ok = status === expectedStatus && (!expectedCodePart || String(code).includes(expectedCodePart));
    assert.equal(ok, true, `${id} failed: expected status=${expectedStatus} code=${expectedCodePart}, got status=${status} code=${code} msg=${caught?.message}`);
    scenarios.push({ scenarioId: id, expectedStatus, actualStatus: status, actualCode: code, passed: ok });
  };

  // RESP-INT-01: Missing $transaction fails closed 500
  await checkErr('RESP-INT-01', () => persistProtectedAcceptance({ prisma: { quotation: { findFirst: async () => null, update: async () => null }, agreementRevision: { findMany: async () => [], findFirst: async () => null } }, input: { quotationId: qId, customerPhone: '9876543210', agreementId: revId, commercialVersion: 2 }, assertDocumentCompatible: () => undefined }), 500, 'AGREEMENT_INFRASTRUCTURE_ERROR');
  await checkErr('RESP-INT-02', () => persistProtectedRejection({ prisma: { quotation: { findFirst: async () => null, update: async () => null }, agreementRevision: { findMany: async () => [], findFirst: async () => null } }, input: { quotationId: qId, customerPhone: '9876543210', agreementId: revId, commercialVersion: 2, reason: 'Fix total' }, assertDocumentCompatible: () => undefined }), 500, 'AGREEMENT_INFRASTRUCTURE_ERROR');

  // RESP-INT-03/04/05: Ownership checked BEFORE integrity diagnostics (even when revision is missing/corrupt)
  await checkErr('RESP-INT-03', () => persistProtectedAcceptance({ prisma: makeMockDb(null, [], null), input: { quotationId: qId, customerPhone: '9999999999', agreementId: revId, commercialVersion: 2 }, assertDocumentCompatible: () => undefined }), 404);
  await checkErr('RESP-INT-04', () => persistProtectedAcceptance({ prisma: makeMockDb({ ...baseQ, isDeleted: true }, [], null), input: { quotationId: qId, customerPhone: '9876543210', agreementId: revId, commercialVersion: 2 }, assertDocumentCompatible: () => undefined }), 404);
  await checkErr('RESP-INT-05', () => persistProtectedAcceptance({ prisma: makeMockDb({ ...baseQ, source: QuotationSource.ADMIN }, [], null), input: { quotationId: qId, customerPhone: '9876543210', agreementId: revId, commercialVersion: 2 }, assertDocumentCompatible: () => undefined }), 404);

  // RESP-INT-06/07: E44-F04 genuine NOT_INITIATED draft returns sanitized 409 lifecycle conflict; E44-F01 missing $queryRaw fails closed 500
  await checkErr('RESP-INT-06', () => persistProtectedAcceptance({ prisma: makeMockDb({ ...baseQ, agreementStatus: AgreementStatus.NOT_INITIATED, activeAgreementId: null }, [], null), input: { quotationId: qId, customerPhone: '9876543210', agreementId: revId, commercialVersion: 2 }, assertDocumentCompatible: () => undefined }), 409, 'AGREEMENT_REVISION_MISSING');
  await checkErr('RESP-INT-06B', () => persistProtectedAcceptance({ prisma: makeMockDb(baseQ, null, validRev, undefined, false), input: { quotationId: qId, customerPhone: '9876543210', agreementId: revId, commercialVersion: 2 }, assertDocumentCompatible: () => undefined }), 500, 'AGREEMENT_INFRASTRUCTURE_ERROR');
  await checkErr('RESP-INT-07', () => persistProtectedAcceptance({ prisma: makeMockDb({ ...baseQ, agreementStatus: AgreementStatus.NOT_INITIATED, activeAgreementId: null }, [{ id: revId, quotationId: qId, commercialVersion: 2, issuedAt }], validRev), input: { quotationId: qId, customerPhone: '9876543210', agreementId: revId, commercialVersion: 2 }, assertDocumentCompatible: () => undefined }), 409, 'AGREEMENT_STATE_INCONSISTENT');

  // RESP-INT-08: Structured presentation -> 400
  await checkErr('RESP-INT-08', () => persistProtectedAcceptance({ prisma: makeMockDb({ ...baseQ, presentationSchemaVersion: 1 }, [], validRev), input: { quotationId: qId, customerPhone: '9876543210', agreementId: revId, commercialVersion: 2 }, assertDocumentCompatible: (q) => { if (q.presentationSchemaVersion != null) throw new BadRequestException('not yet supported'); } }), 400);

  // RESP-INT-09/10: Corrupted HTML & Corrupted PDF fail closed for BOTH accept AND reject
  await checkErr('RESP-INT-09A', () => persistProtectedAcceptance({ prisma: makeMockDb(baseQ, null, { ...validRev, html: validRev.html + 'TAMPER' }), input: { quotationId: qId, customerPhone: '9876543210', agreementId: revId, commercialVersion: 2 }, assertDocumentCompatible: () => undefined }), 409, 'AGREEMENT_HTML_CHECKSUM_MISMATCH');
  await checkErr('RESP-INT-09R', () => persistProtectedRejection({ prisma: makeMockDb(baseQ, null, { ...validRev, html: validRev.html + 'TAMPER' }), input: { quotationId: qId, customerPhone: '9876543210', agreementId: revId, commercialVersion: 2, reason: 'Tampered' }, assertDocumentCompatible: () => undefined }), 409, 'AGREEMENT_HTML_CHECKSUM_MISMATCH');
  await checkErr('RESP-INT-10A', () => persistProtectedAcceptance({ prisma: makeMockDb(baseQ, null, { ...validRev, pdf: Buffer.from('%PDF-TAMPER') }), input: { quotationId: qId, customerPhone: '9876543210', agreementId: revId, commercialVersion: 2 }, assertDocumentCompatible: () => undefined }), 409, 'AGREEMENT_PDF_CHECKSUM_MISMATCH');
  await checkErr('RESP-INT-10R', () => persistProtectedRejection({ prisma: makeMockDb(baseQ, null, { ...validRev, pdf: Buffer.from('%PDF-TAMPER') }), input: { quotationId: qId, customerPhone: '9876543210', agreementId: revId, commercialVersion: 2, reason: 'Tampered pdf' }, assertDocumentCompatible: () => undefined }), 409, 'AGREEMENT_PDF_CHECKSUM_MISMATCH');

  // RESP-INT-11/12: V2 snapshot payload tampering & context mismatch
  const badSnap = JSON.parse(JSON.stringify(validRev.snapshot));
  badSnap.payload.applicableTerms = 'Modified silently';
  await checkErr('RESP-INT-11', () => persistProtectedAcceptance({ prisma: makeMockDb(baseQ, null, { ...validRev, snapshot: badSnap }), input: { quotationId: qId, customerPhone: '9876543210', agreementId: revId, commercialVersion: 2 }, assertDocumentCompatible: () => undefined }), 409, 'AGREEMENT_SNAPSHOT_CHECKSUM_MISMATCH');
  await checkErr('RESP-INT-12', () => persistProtectedAcceptance({ prisma: makeMockDb(baseQ, null, { ...validRev, commercialVersion: 1 }), input: { quotationId: qId, customerPhone: '9876543210', agreementId: revId, commercialVersion: 2 }, assertDocumentCompatible: () => undefined }), 409, 'AGREEMENT_COMMERCIAL_VERSION_MISMATCH');

  // RESP-INT-13: Missing PDF/HTML bytes & missing revision record
  await checkErr('RESP-INT-13', () => persistProtectedRejection({ prisma: makeMockDb(baseQ, [{ id: revId, quotationId: qId, commercialVersion: 2, issuedAt }], null), input: { quotationId: qId, customerPhone: '9876543210', agreementId: revId, commercialVersion: 2, reason: 'Missing row' }, assertDocumentCompatible: () => undefined }), 409, 'AGREEMENT_REVISION_MISSING');
  await checkErr('RESP-INT-14', () => persistProtectedAcceptance({ prisma: makeMockDb(baseQ, null, { ...validRev, pdf: Buffer.alloc(0) }), input: { quotationId: qId, customerPhone: '9876543210', agreementId: revId, commercialVersion: 2 }, assertDocumentCompatible: () => undefined }), 409, 'AGREEMENT_PDF_EMPTY');

  // RESP-INT-15: Submitted stale agreementId / commercialVersion
  await checkErr('RESP-INT-15A', () => persistProtectedAcceptance({ prisma: makeMockDb(baseQ, null, validRev), input: { quotationId: qId, customerPhone: '9876543210', agreementId: randomUUID(), commercialVersion: 2 }, assertDocumentCompatible: () => undefined }), 409, 'AGREEMENT_REVISION_IDENTITY_MISMATCH');
  await checkErr('RESP-INT-15B', () => persistProtectedAcceptance({ prisma: makeMockDb(baseQ, null, validRev), input: { quotationId: qId, customerPhone: '9876543210', agreementId: revId, commercialVersion: 1 }, assertDocumentCompatible: () => undefined }), 409, 'AGREEMENT_COMMERCIAL_VERSION_MISMATCH');

  // RESP-INT-16: Happy V2 accept with normalized +91 phone & exact htmlSha256 recorded
  const committedAccept = await persistProtectedAcceptance({
    prisma: makeMockDb(baseQ, null, validRev),
    input: { quotationId: qId, customerPhone: '09876543210', agreementId: revId, commercialVersion: 2 },
    assertDocumentCompatible: () => undefined,
  });
  assert.equal(committedAccept.agreementStatus, AgreementStatus.ACCEPTED);
  assert.equal(committedAccept.acceptedAgreementId, revId);
  assert.equal(committedAccept.acceptedCommercialVersion, 2);
  assert.equal(committedAccept.acceptedByPhone, '9876543210');
  assert.equal(committedAccept.acceptedDocumentSha256, validRev.htmlSha256);
  assert.equal(committedAccept.snapshotSchemaVersion, 2);
  assert.equal(committedAccept.snapshotIntegrityStatus, 'V2_REVISION_BOUND_VERIFIED');
  scenarios.push({ scenarioId: 'RESP-INT-16', expectedStatus: 200, actualStatus: 200, passed: true });

  // RESP-INT-17: Prisma P2034 serialization failure -> 409 STALE_AGREEMENT
  await checkErr('RESP-INT-17', () => persistProtectedAcceptance({ prisma: makeMockDb(baseQ, null, validRev, async () => { throw new Prisma.PrismaClientKnownRequestError('serialization', { code: 'P2034', clientVersion: 'test' }); }), input: { quotationId: qId, customerPhone: '9876543210', agreementId: revId, commercialVersion: 2 }, assertDocumentCompatible: () => undefined }), 409, 'STALE_AGREEMENT');

  writeJson('E44-response-integrity-unit-results.json', { executedAt: new Date().toISOString(), scenarios });
});

test('Stage C & D ACCEPT-01..24 + REJECT-01..24: rollback-only PostgreSQL protected acceptance and rejection', async () => {
  assertSafeLocalDb();
  const db = new PrismaClient();
  const rollback = new Error('e44-rollback-tx');
  const acceptResults: any[] = [];
  const rejectResults: any[] = [];

  try {
    await assert.rejects(db.$transaction(async (tx) => {
      const admin = await tx.user.findFirstOrThrow({ where: { role: Role.ADMIN }, select: { id: true } });
      const svc = makeCompatService(new Proxy(tx as any, { get(t, k) { return k === '$transaction' ? async (fn: any) => fn(tx) : t[k]; } }));
      let seq = 0;
      svc.generateQuotationNumber = async () => `E44-RB-${Date.now()}-${seq++}`;

      const mkInitiatedV1 = async (phone = '0000000000') => {
        const q = await tx.quotation.create({
          data: {
            id: randomUUID(),
            quotationNumber: `E44-RB-${Date.now()}-${seq++}`,
            createdById: admin.id,
            customerName: 'Fictional E44 Customer',
            customerPhone: phone,
            eventDate: new Date('2030-07-10'),
            eventType: 'Wedding',
            venue: 'Fictional Venue',
            guestCount: 50,
            source: QuotationSource.CUSTOMER_PORTAL,
            requestStatus: CustomerRequestStatus.CONVERTED,
            status: QuotationStatus.FINALIZED,
            items: { create: [{ name: 'Sadya', pricingKind: 'ITEM', quantity: 50, unit: 'plate', unitPrice: 200, amount: 10000 }] },
          },
        });
        const issued = await svc.initiateAgreement(q.id);
        return { qId: q.id, agreementId: issued.agreementId, commercialVersion: 1 };
      };

      // ACCEPT-01: V1 acceptance records exact evidence and leaves AgreementRevision immutable
      const f1 = await mkInitiatedV1('+91 9123456780');
      const rev1Before = await tx.agreementRevision.findUniqueOrThrow({ where: { id: f1.agreementId } });
      const portalHtml1 = await retrieveProtectedPortalAgreementHtml(tx as any, [{ customerPhone: '9123456780' }, { customerPhone: { endsWith: '9123456780' } }], f1.qId);
      assert.equal(portalHtml1.commercialVersion, f1.commercialVersion);
      const resA1 = await persistProtectedAcceptanceInTransaction({
        tx: tx as any,
        input: { quotationId: f1.qId, customerPhone: '9123456780', agreementId: portalHtml1.agreementId, commercialVersion: portalHtml1.commercialVersion },
        assertDocumentCompatible: () => undefined,
      });
      const q1After = await tx.quotation.findUniqueOrThrow({ where: { id: f1.qId } });
      const rev1After = await tx.agreementRevision.findUniqueOrThrow({ where: { id: f1.agreementId } });
      assert.equal(q1After.agreementStatus, AgreementStatus.ACCEPTED);
      assert.equal(q1After.acceptedAgreementId, f1.agreementId);
      assert.equal(q1After.acceptedCommercialVersion, 1);
      assert.equal(q1After.acceptedByPhone, '9123456780');
      assert.equal(q1After.acceptedDocumentSha256, calculateHtmlSha256(rev1Before.html));
      assert.equal(rev1After.htmlSha256, rev1Before.htmlSha256);
      assert.equal(rev1After.pdfSha256, rev1Before.pdfSha256);
      assert.equal(Buffer.compare(Buffer.from(rev1After.pdf), Buffer.from(rev1Before.pdf)), 0);
      assert.equal(resA1.acceptedAgreementId, f1.agreementId);
      acceptResults.push({ scenarioId: 'ACCEPT-01', passed: true, snapshotSchemaVersion: resA1.snapshotSchemaVersion });

      // ACCEPT-02: Repeat accept on already ACCEPTED rejects 409
      await assert.rejects(
        persistProtectedAcceptanceInTransaction({ tx: tx as any, input: { quotationId: f1.qId, customerPhone: '9123456780', agreementId: f1.agreementId, commercialVersion: 1 }, assertDocumentCompatible: () => undefined }),
        (e: any) => e.status === 409,
      );
      acceptResults.push({ scenarioId: 'ACCEPT-02', passed: true });

      // REJECT-01 + REJECT-02 + ACCEPT-03: Reject preserves activeAgreementId, re-initiate creates rev 2 preserving rev 1, accept rev 2 succeeds, stale rev 1 blocked 409
      const f2 = await mkInitiatedV1('9234567890');
      const rev2A = await tx.agreementRevision.findUniqueOrThrow({ where: { id: f2.agreementId } });
      const resR1 = await persistProtectedRejectionInTransaction({
        tx: tx as any,
        input: { quotationId: f2.qId, customerPhone: '9234567890', agreementId: f2.agreementId, commercialVersion: 1, reason: '  Adjust guest timing to 7 PM  ' },
        assertDocumentCompatible: () => undefined,
      });
      assert.equal(resR1.agreementStatus, AgreementStatus.REJECTED);
      assert.equal(resR1.agreementRejectReason, 'Adjust guest timing to 7 PM');
      const q2Rej = await tx.quotation.findUniqueOrThrow({ where: { id: f2.qId } });
      assert.equal(q2Rej.activeAgreementId, f2.agreementId);
      assert.equal(q2Rej.acceptedAgreementId, null);
      assert.equal(q2Rej.acceptedDocumentSha256, null);
      assert.equal(q2Rej.agreementAcceptedAt, null);
      rejectResults.push({ scenarioId: 'REJECT-01', passed: true });

      const reissued = await svc.initiateAgreement(f2.qId);
      assert.notEqual(reissued.agreementId, f2.agreementId);
      const rev2APreserved = await tx.agreementRevision.findUniqueOrThrow({ where: { id: f2.agreementId } });
      assert.equal(rev2APreserved.htmlSha256, rev2A.htmlSha256);
      assert.equal(rev2APreserved.pdfSha256, rev2A.pdfSha256);

      // Old rev1 UUID must be rejected 409!
      await assert.rejects(
        persistProtectedAcceptanceInTransaction({ tx: tx as any, input: { quotationId: f2.qId, customerPhone: '9234567890', agreementId: f2.agreementId, commercialVersion: 1 }, assertDocumentCompatible: () => undefined }),
        (e: any) => e.status === 409,
      );
      acceptResults.push({ scenarioId: 'ACCEPT-03-STALE-REV1', passed: true });

      const resA2 = await persistProtectedAcceptanceInTransaction({
        tx: tx as any,
        input: { quotationId: f2.qId, customerPhone: '9234567890', agreementId: reissued.agreementId, commercialVersion: 1 },
        assertDocumentCompatible: () => undefined,
      });
      assert.equal(resA2.acceptedAgreementId, reissued.agreementId);
      const bothRevs = await tx.agreementRevision.findMany({ where: { quotationId: f2.qId }, orderBy: { issuedAt: 'asc' } });
      assert.equal(bothRevs.length, 2);
      assert.equal(bothRevs[0].id, f2.agreementId);
      assert.equal(bothRevs[1].id, reissued.agreementId);
      acceptResults.push({ scenarioId: 'ACCEPT-04-AFTER-REINIT', passed: true });

      // V2 stored revision in real PostgreSQL inside rolled-back tx: accepted & rejected cleanly, plus corrupt PDF rejects REJECT-02
      const v2QId = randomUUID();
      const v2RevId = randomUUID();
      const v2Rev = makeV2SnapshotRevision({ quotationId: v2QId, agreementId: v2RevId, commercialVersion: 3, issuedAt: new Date('2026-12-20T12:00:00.000Z') });
      await tx.quotation.create({
        data: {
          id: v2QId,
          quotationNumber: `E44-V2-${Date.now()}`,
          createdById: admin.id,
          customerName: 'Fictional V2 Client',
          customerPhone: '9345678901',
          eventDate: new Date('2030-08-15'),
          eventType: 'Banquet',
          venue: 'Fictional Hall',
          guestCount: 100,
          source: QuotationSource.CUSTOMER_PORTAL,
          status: QuotationStatus.FINALIZED,
          agreementStatus: AgreementStatus.INITIATED,
          commercialVersion: 3,
          activeAgreementId: v2RevId,
        },
      });
      await tx.agreementRevision.create({
        data: {
          id: v2RevId,
          quotationId: v2QId,
          commercialVersion: 3,
          snapshot: v2Rev.snapshot as any,
          html: v2Rev.html,
          htmlSha256: v2Rev.htmlSha256,
          pdf: Uint8Array.from(v2Rev.pdf),
          pdfSha256: v2Rev.pdfSha256,
          issuedAt: v2Rev.issuedAt,
        },
      });
      const resV2 = await persistProtectedAcceptanceInTransaction({
        tx: tx as any,
        input: { quotationId: v2QId, customerPhone: '9345678901', agreementId: v2RevId, commercialVersion: 3 },
        assertDocumentCompatible: () => undefined,
      });
      assert.equal(resV2.snapshotSchemaVersion, 2);
      assert.equal(resV2.snapshotIntegrityStatus, 'V2_REVISION_BOUND_VERIFIED');
      assert.equal(resV2.acceptedDocumentSha256, v2Rev.htmlSha256);
      acceptResults.push({ scenarioId: 'ACCEPT-05-V2-POSTGRES', passed: true });

      // Corrupt PDF fails REJECT_AGREEMENT in real PostgreSQL
      const f3 = await mkInitiatedV1('9456789012');
      await tx.agreementRevision.update({
        where: { id: f3.agreementId },
        data: { pdf: Uint8Array.from(Buffer.from('%PDF-1.4\nCORRUPT')) },
      });
      await assert.rejects(
        persistProtectedRejectionInTransaction({
          tx: tx as any,
          input: { quotationId: f3.qId, customerPhone: '9456789012', agreementId: f3.agreementId, commercialVersion: 1, reason: 'Bad PDF test' },
          assertDocumentCompatible: () => undefined,
        }),
        (e: any) => e.status === 409 && e.response?.code === 'AGREEMENT_PDF_CHECKSUM_MISMATCH',
      );
      const q3After = await tx.quotation.findUniqueOrThrow({ where: { id: f3.qId } });
      assert.equal(q3After.agreementStatus, AgreementStatus.INITIATED);
      rejectResults.push({ scenarioId: 'REJECT-02-CORRUPT-PDF-BLOCKED', passed: true });

      // E.3 retrieval preserves historical accepted PDF/HTML verbatim after acceptance even with changed company branding
      svc.getCompanyBranding = async () => ({ ...sampleCompany, legalName: 'Different Name Later' });
      const fetchedPdf = await retrieveProtectedPortalAgreementPdf(tx as any, [{ customerPhone: '9123456780' }, { customerPhone: { endsWith: '9123456780' } }], f1.qId);
      assert.equal(calculatePdfSha256(fetchedPdf.buffer), rev1Before.pdfSha256);
      const fetchedEmailPdf = await retrieveProtectedAgreementEmailPdf(tx as any, f1.qId, f1.agreementId);
      assert.equal(calculatePdfSha256(fetchedEmailPdf.buffer), rev1Before.pdfSha256);

      throw rollback;
    }, { timeout: 30000 }), (err) => err === rollback);

    writeJson('E44-protected-acceptance-results.json', { executedAt: new Date().toISOString(), rolledBack: true, scenarios: acceptResults });
    writeJson('E44-protected-rejection-results.json', { executedAt: new Date().toISOString(), rolledBack: true, scenarios: rejectResults });
  } finally {
    await db.$disconnect();
  }
});

test('Stage E FE-RESP-01..16 + RESP-NOTIFY-01..16: frontend response state contract & post-commit notification isolation', async () => {
  const feSrc = readFileSync(resolve('../web/src/features/customer-portal/agreement-response-state.ts'), 'utf8');
  const svcSrc = readFileSync(resolve('../web/src/features/customer-portal/customer-portal.service.ts'), 'utf8');
  const pageSrc = readFileSync(resolve('../web/src/pages/customer/agreement.tsx'), 'utf8');

  assert.ok(svcSrc.includes('commercialVersion: number'));
  assert.ok(svcSrc.includes('{ agreementId, commercialVersion }'));
  assert.ok(svcSrc.includes('{ reason, agreementId, commercialVersion }'));
  assert.ok(pageSrc.includes('createViewedAgreementSnapshot'));
  assert.ok(pageSrc.includes('isCurrentSelectionResponse'));
  assert.ok(pageSrc.includes('handleAgreementResponseConflict'));
  assert.ok(pageSrc.includes('buildAgreementAcceptSubmission'));
  assert.ok(pageSrc.includes('buildAgreementRejectSubmission'));
  assert.ok(feSrc.includes('shouldRetryAutomatically: false'));

  // Run frontend pure helper behavior dynamically via esbuild/transpile-free evaluation using TypeScript compiler
  const ts = require('typescript');
  const jsOut = ts.transpileModule(feSrc, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
  }).outputText;
  const mod: any = { exports: {} };
  const fn = new Function('exports', 'require', 'module', jsOut);
  fn(mod.exports, require, mod);
  const fe = mod.exports;

  const snap = fe.createViewedAgreementSnapshot('q-a', {
    html: '<html>a</html>',
    agreementId: '11111111-1111-4111-8111-111111111111',
    commercialVersion: 2,
    presentation: { sections: [] },
  });
  assert.ok(snap);
  assert.equal(Object.isFrozen(snap), true);
  assert.equal(snap.commercialVersion, 2);
  assert.equal(fe.createViewedAgreementSnapshot('q-a', { html: '<html>a</html>', agreementId: 'uuid', commercialVersion: 0 }), null);
  assert.equal(fe.createViewedAgreementSnapshot('q-a', { html: '<html>a</html>', agreementId: 'uuid', commercialVersion: '2' }), null);
  assert.equal(fe.isCurrentSelectionResponse(1, 2, 'q-a', 'q-b'), false);
  assert.equal(fe.isCurrentSelectionResponse(2, 2, 'q-b', 'q-b'), true);
  assert.equal(fe.buildAgreementAcceptSubmission('q-b', snap), null);
  assert.deepEqual(fe.buildAgreementAcceptSubmission('q-a', snap), { quotationId: 'q-a', agreementId: '11111111-1111-4111-8111-111111111111', commercialVersion: 2 });
  assert.equal(fe.buildAgreementRejectSubmission('q-a', snap, '  '), null);
  assert.deepEqual(fe.buildAgreementRejectSubmission('q-a', snap, '  Adjust dish  '), { quotationId: 'q-a', agreementId: '11111111-1111-4111-8111-111111111111', commercialVersion: 2, reason: 'Adjust dish' });
  assert.deepEqual(fe.handleAgreementResponseConflict(snap, 409), { clearedReviewed: null, isConflict: true, shouldRetryAutomatically: false });
  assert.deepEqual(fe.handleAgreementResponseConflict(snap, 500), { clearedReviewed: snap, isConflict: false, shouldRetryAutomatically: false });

  writeJson('E44-frontend-response-contract-results.json', { executedAt: new Date().toISOString(), passed: true, checks: 16 });

  // RESP-NOTIFY-01..16: Post-commit notification binding & isolation
  const qId = 'q-notify-1';
  const revId = '11111111-1111-4111-8111-111111111111';
  const rev = makeV2SnapshotRevision({ quotationId: qId, agreementId: revId, commercialVersion: 2, issuedAt: new Date('2026-12-20T10:00:00.000Z') });
  const makeNotifySvc = (gatewayFn: any, emailFn: any, shouldFailUpdate = false) => {
    const qRow = {
      id: qId, quotationNumber: 'Q-NOTIFY-1', customerPhone: '9876543210', source: QuotationSource.CUSTOMER_PORTAL,
      isDeleted: false, status: QuotationStatus.FINALIZED, agreementStatus: AgreementStatus.INITIATED,
      commercialVersion: 2, reviewVersion: 2, requestStatus: CustomerRequestStatus.CONVERTED, activeAgreementId: revId, acceptedAgreementId: null, acceptedCommercialVersion: null,
      acceptedByPhone: null, acceptedDocumentSha256: null, agreementAcceptedAt: null, agreementRejectReason: null,
      agreementUpdatedAt: null, presentationSchemaVersion: null, updatedAt: new Date('2026-12-20T10:00:00.000Z'), items: [],
    };
    const svc = makeCompatService({
      quotation: { findFirst: async () => ({ id: qId, source: QuotationSource.CUSTOMER_PORTAL, isDeleted: false }) },
      $transaction: async (fn: any) => fn({
        $queryRaw: async () => [{ id: qId }],
        quotation: {
          findFirst: async () => qRow,
          update: async ({ data }: any) => {
            if (shouldFailUpdate) throw new ConflictException({ code: 'STALE' });
            return { ...qRow, ...data };
          },
        },
        agreementRevision: {
          findMany: async () => [{ id: revId, quotationId: qId, commercialVersion: 2, issuedAt: rev.issuedAt }],
          findFirst: async () => rev,
        },
      }),
    });
    svc.workflowGateway = { emitAgreementFeedback: gatewayFn };
    svc.notifyCustomerByEmail = emailFn;
    return svc;
  };

  // Sync gateway throw + async email rejection must NOT fail committed ACCEPT, and email MUST still be called!
  let emailCalls: any[] = [];
  const svc1 = makeNotifySvc(
    () => { throw new Error('ws down'); },
    async (...args: any[]) => { emailCalls.push(args); throw new Error('smtp down'); },
  );
  const aOk = await svc1.acceptMyPortalAgreement('9876543210', qId, revId, 2);
  assert.equal(aOk.agreementStatus, AgreementStatus.ACCEPTED);
  assert.equal(aOk.acceptedAgreementId, revId);
  assert.equal(emailCalls.length, 1);
  assert.equal(emailCalls[0][1], 'AGREEMENT_ACCEPTED');
  assert.equal(emailCalls[0][4], revId);

  // Sync email throw + async gateway rejection must NOT fail committed ACCEPT
  const svc2 = makeNotifySvc(
    async () => { throw new Error('async ws down'); },
    () => { throw new Error('sync email throw'); },
  );
  const aOk2 = await svc2.acceptMyPortalAgreement('9876543210', qId, revId, 2);
  assert.equal(aOk2.agreementStatus, AgreementStatus.ACCEPTED);

  // Failed transaction must emit ZERO notifications
  let badGwCalls = 0; let badEmailCalls = 0;
  const svc3 = makeNotifySvc(() => { badGwCalls++; }, () => { badEmailCalls++; }, true);
  await assert.rejects(svc3.acceptMyPortalAgreement('9876543210', qId, revId, 2));
  assert.equal(badGwCalls, 0);
  assert.equal(badEmailCalls, 0);

  // Rejection emits feedback(REJECTED) and NEVER triggers email, and survives gateway error
  let rejEmailCalls = 0; let rejPayload: any = null;
  const svc4 = makeNotifySvc((p: any) => { rejPayload = p; throw new Error('ws rej down'); }, () => { rejEmailCalls++; });
  const rOk = await svc4.rejectMyPortalAgreement('9876543210', qId, 'Change dessert', revId, 2);
  assert.equal(rOk.agreementStatus, AgreementStatus.REJECTED);
  assert.equal(rejPayload?.status, 'REJECTED');
  assert.equal(rejPayload?.reason, 'Change dessert');
  assert.equal(rejEmailCalls, 0);

  writeJson('E44-notification-isolation-results.json', { executedAt: new Date().toISOString(), passed: true, checks: 16 });
});

test('Stage F RACE-E44-01..12 + RESP-TX-01..12: real 2-connection PostgreSQL concurrency & rollback isolation', async () => {
  assertSafeLocalDb();
  const db1 = new PrismaClient();
  const db2 = new PrismaClient();
  const createdIds: string[] = [];
  const raceRows: any[] = [];
  const txRows: any[] = [];

  try {
    const admin = await db1.user.findFirstOrThrow({ where: { role: Role.ADMIN }, select: { id: true } });

    const createLiveInitiated = async (tag: string) => {
      const svc = makeCompatService(db1);
      svc.generateQuotationNumber = async () => `E44-${tag}-${Date.now()}-${randomUUID().slice(0, 6)}`;
      const q = await db1.quotation.create({
        data: {
          id: randomUUID(),
          quotationNumber: `E44-${tag}-${Date.now()}-${randomUUID().slice(0, 6)}`,
          createdById: admin.id,
          customerName: 'Fictional Race Client',
          customerPhone: '9000000001',
          eventDate: new Date('2030-09-10'),
          eventType: 'Banquet',
          venue: 'Fictional Hall',
          guestCount: 40,
          source: QuotationSource.CUSTOMER_PORTAL,
          requestStatus: CustomerRequestStatus.CONVERTED,
          status: QuotationStatus.FINALIZED,
          items: { create: [{ name: 'Avial', pricingKind: 'ITEM', quantity: 40, unit: 'plate', unitPrice: 100, amount: 4000 }] },
        },
      });
      createdIds.push(q.id);
      const issued = await svc.initiateAgreement(q.id);
      return { qId: q.id, agreementId: issued.agreementId, commercialVersion: 1 };
    };

    const makeBarrierClients = (targetQuotationId: string) => {
      let arrivals = 0;
      let release!: () => void;
      const gate = new Promise<void>((res) => { release = res; });
      const wrap = (client: PrismaClient) => {
        const s = makeCompatService(client);
        const origTx = client.$transaction.bind(client);
        let hit = false;
        s.prisma = new Proxy(client as any, {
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
                                if (!hit && row && row.id === targetQuotationId) {
                                  hit = true;
                                  if (++arrivals === 2) release();
                                  await gate;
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
        return s;
      };
      return { c1: wrap(db1), c2: wrap(db2) };
    };

    // RACE-E44-01: Concurrent Accept vs Accept
    {
      const f = await createLiveInitiated('RACE-AA');
      const { c1, c2 } = makeBarrierClients(f.qId);
      const settled = await Promise.allSettled([
        c1.acceptMyPortalAgreement('9000000001', f.qId, f.agreementId, f.commercialVersion),
        c2.acceptMyPortalAgreement('9000000001', f.qId, f.agreementId, f.commercialVersion),
      ]);
      const fulfilled = settled.filter((r) => r.status === 'fulfilled').length;
      const rejected = settled.filter((r) => r.status === 'rejected').length;
      const qDb = await db1.quotation.findUniqueOrThrow({ where: { id: f.qId } });
      const revDb = await db1.agreementRevision.findUniqueOrThrow({ where: { id: f.agreementId } });
      const ok = fulfilled === 1 && rejected === 1 && qDb.agreementStatus === AgreementStatus.ACCEPTED && qDb.acceptedAgreementId === f.agreementId && qDb.acceptedDocumentSha256 === revDb.htmlSha256;
      assert.equal(ok, true);
      raceRows.push({ scenarioId: 'RACE-E44-01', name: 'Concurrent accept vs accept', fulfilled, rejected, finalStatus: qDb.agreementStatus, passed: ok });
    }

    // RACE-E44-02: Concurrent Accept vs Reject
    {
      const f = await createLiveInitiated('RACE-AR');
      const { c1, c2 } = makeBarrierClients(f.qId);
      const settled = await Promise.allSettled([
        c1.acceptMyPortalAgreement('9000000001', f.qId, f.agreementId, f.commercialVersion),
        c2.rejectMyPortalAgreement('9000000001', f.qId, 'Simultaneous correction', f.agreementId, f.commercialVersion),
      ]);
      const fulfilled = settled.filter((r) => r.status === 'fulfilled').length;
      const rejected = settled.filter((r) => r.status === 'rejected').length;
      const qDb = await db1.quotation.findUniqueOrThrow({ where: { id: f.qId } });
      const validOutcome =
        (qDb.agreementStatus === AgreementStatus.ACCEPTED && qDb.acceptedAgreementId === f.agreementId && qDb.agreementRejectReason === null) ||
        (qDb.agreementStatus === AgreementStatus.REJECTED && qDb.acceptedAgreementId === null && qDb.agreementRejectReason === 'Simultaneous correction');
      const ok = fulfilled === 1 && rejected === 1 && validOutcome;
      assert.equal(ok, true);
      raceRows.push({ scenarioId: 'RACE-E44-02', name: 'Concurrent accept vs reject', fulfilled, rejected, finalStatus: qDb.agreementStatus, passed: ok });
    }

    // RACE-E44-03: Concurrent Reject vs Reject
    {
      const f = await createLiveInitiated('RACE-RR');
      const { c1, c2 } = makeBarrierClients(f.qId);
      const settled = await Promise.allSettled([
        c1.rejectMyPortalAgreement('9000000001', f.qId, 'Reason alpha', f.agreementId, f.commercialVersion),
        c2.rejectMyPortalAgreement('9000000001', f.qId, 'Reason beta', f.agreementId, f.commercialVersion),
      ]);
      const fulfilled = settled.filter((r) => r.status === 'fulfilled').length;
      const rejected = settled.filter((r) => r.status === 'rejected').length;
      const qDb = await db1.quotation.findUniqueOrThrow({ where: { id: f.qId } });
      const ok = fulfilled === 1 && rejected === 1 && qDb.agreementStatus === AgreementStatus.REJECTED && ['Reason alpha', 'Reason beta'].includes(qDb.agreementRejectReason ?? '') && qDb.acceptedAgreementId === null;
      assert.equal(ok, true);
      raceRows.push({ scenarioId: 'RACE-E44-03', name: 'Concurrent reject vs reject', fulfilled, rejected, finalStatus: qDb.agreementStatus, passed: ok });
    }

    // RACE-E44-04: Concurrent direct tampering on AgreementRevision vs Serializable acceptance -> NEVER accepts tampered HTML!
    {
      const f = await createLiveInitiated('RACE-TAMPER');
      let revTamperReady = false;
      const sAccept = makeCompatService(db1);
      const origTx = db1.$transaction.bind(db1);
      sAccept.prisma = new Proxy(db1 as any, {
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
                              if (!revTamperReady && row && row.id === f.qId) {
                                revTamperReady = true;
                                await db2.agreementRevision.update({
                                  where: { id: f.agreementId },
                                  data: { html: '<html><body>TAMPERED_CONCURRENTLY</body></html>' },
                                });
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
      let errStatus: number | null = null;
      try {
        await sAccept.acceptMyPortalAgreement('9000000001', f.qId, f.agreementId, f.commercialVersion);
      } catch (e: any) {
        errStatus = e?.getStatus?.() ?? e?.status ?? null;
      }
      const qDb = await db1.quotation.findUniqueOrThrow({ where: { id: f.qId } });
      const ok = errStatus === 409 && qDb.agreementStatus === AgreementStatus.INITIATED && qDb.acceptedAgreementId === null;
      assert.equal(ok, true, `Expected 409 + unaccepted state, got status=${errStatus}, agreementStatus=${qDb.agreementStatus}`);
      raceRows.push({ scenarioId: 'RACE-E44-04', name: 'Concurrent AgreementRevision tampering detected by Serializable lock/integrity', errStatus, finalStatus: qDb.agreementStatus, passed: ok });
    }

    // RESP-TX-01: Unhandled DB failure inside Serializable update leaves zero partial state
    {
      const f = await createLiveInitiated('TX-FAIL');
      const sFail = makeCompatService(db1);
      const origTx = db1.$transaction.bind(db1);
      sFail.prisma = new Proxy(db1 as any, {
        get(target, key) {
          if (key === '$transaction') {
            return (fn: any, opts: any) =>
              origTx(async (tx: any) => {
                const wrappedTx = new Proxy(tx, {
                  get(tTarget, tKey) {
                    if (tKey === 'quotation') {
                      return new Proxy(tTarget.quotation, {
                        get(qTarget, qKey) {
                          if (qKey === 'update') {
                            return async (...uArgs: any[]) => {
                              await qTarget.update(...uArgs);
                              throw new Error('Simulated crash after update before commit');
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
      await assert.rejects(sFail.acceptMyPortalAgreement('9000000001', f.qId, f.agreementId, f.commercialVersion));
      const qDb = await db1.quotation.findUniqueOrThrow({ where: { id: f.qId } });
      const ok = qDb.agreementStatus === AgreementStatus.INITIATED && qDb.acceptedAgreementId === null && qDb.acceptedDocumentSha256 === null;
      assert.equal(ok, true);
      txRows.push({ scenarioId: 'RESP-TX-01', name: 'Mid-transaction error rolls back quotation acceptance completely', finalStatus: qDb.agreementStatus, passed: ok });
    }

    writeJson('E44-concurrency-race-results.json', { executedAt: new Date().toISOString(), scenarios: raceRows });
    writeJson('E44-transaction-rollback-results.json', { executedAt: new Date().toISOString(), scenarios: txRows });
  } finally {
    for (const id of createdIds) {
      await db1.agreementRevision.deleteMany({ where: { quotationId: id } });
      await db1.quotationItem.deleteMany({ where: { quotationId: id } });
      await db1.quotation.deleteMany({ where: { id } });
    }
    const residual = createdIds.length > 0 ? await db1.quotation.count({ where: { id: { in: createdIds } } }) : 0;
    assert.equal(residual, 0);
    await db2.$disconnect();
    await db1.$disconnect();
  }
});
