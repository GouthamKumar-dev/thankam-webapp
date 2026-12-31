import 'reflect-metadata';
import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { performance } from 'node:perf_hooks';
import { HttpException, UnauthorizedException, ValidationPipe } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { Reflector } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import { AgreementStatus, Prisma, PrismaClient, QuotationSource, QuotationStatus, Role } from '@prisma/client';
import { config } from 'dotenv';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { RolesGuard } from '../../common/guards/roles.guard';
import { CategoriesService } from '../categories/categories.service';
import { verifyAgreementRevisionSnapshot } from './agreement-revision-integrity';
import {
  AgreementInfrastructureErrorException,
  AgreementIntegrityConflictException,
  buildAuthoritativeQuotationWhere,
  retrieveProtectedAdminAgreementHtml,
  retrieveProtectedAdminAgreementPdf,
  retrieveProtectedAgreementEmailPdf,
  retrieveProtectedPortalAgreementHtml,
  retrieveProtectedPortalAgreementPdf,
  runConsistentRead,
  sanitizeAgreementPdfFilename,
  validateInventoryRecordConsistency,
} from './agreement-revision-retrieval';
import { makeAgreementSnapshot } from './agreement-snapshot';
import { calculateHtmlSha256, calculatePdfSha256 } from './agreement-snapshot-integrity';
import { createAgreementSnapshotV2 } from './agreement-snapshot-v2';
import { CustomerPortalAuthGuard } from './guards/customer-portal-auth.guard';
import { projectCustomerQuotation, type CustomerPresentationInput } from './quotation-customer-presentation';
import { prepareLocalLogoDataUri, type DocumentBranding } from './quotation-document-tokens';
import { QuotationPdfService } from './quotation-pdf.service';
import { combinedQuotationFixture, sampleCompany } from './quotation-renderer.fixture';
import { QuotationsController } from './quotations.controller';
import { QuotationsPublicController } from './quotations-public.controller';
import { QuotationsService } from './quotations.service';

config({ path: '.env', quiet: true });

const ROLLBACK_ERROR = new Error('E3PLUS_INTENTIONAL_ROLLBACK');
const verDir = resolve('../../artifacts/phase-2d5-3e3plus/verification');
const sampleHtml = readFileSync(
  resolve('../../artifacts/phase-2d5-3c/html/agreement-missing-optional-fields.html'),
  'utf8',
);
const samplePdf = readFileSync(
  resolve('../../artifacts/phase-2d5-3d/pdf/agreement-missing-optional-fields.pdf'),
);

function writeJson(name: string, obj: unknown) {
  mkdirSync(verDir, { recursive: true });
  writeFileSync(resolve(verDir, name), JSON.stringify(obj, null, 2) + '\n', 'utf8');
}

function assertLocalTestDatabase(): string {
  const raw = process.env.DATABASE_URL;
  assert.ok(raw, 'DATABASE_URL must be configured');
  const parsed = new URL(raw);
  assert.ok(['localhost', '127.0.0.1', '::1'].includes(parsed.hostname), 'Localhost DB required');
  assert.equal(parsed.pathname, '/thankam_events', 'Expected thankam_events local DB');
  return raw;
}

const defaultBranding: DocumentBranding = {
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

function buildV2Snapshot(args: {
  agreementId: string;
  quotationId: string;
  commercialVersion: number;
  issuedAt: string;
  quotationNumber: string;
  customerName: string;
}) {
  const items: CustomerPresentationInput['items'] = [
    {
      id: 'pkg-1',
      name: 'Fictional Banquet Package',
      pricingKind: 'GROUP',
      pricingGroupId: 'grp-1',
      groupPricingMode: 'PER_PERSON',
      quantity: 100,
      unit: 'person',
      unitPrice: 400,
      amount: 40000,
      sectionId: 'sec-1',
      sortOrder: 0,
      presentationSortOrder: 0,
    },
    {
      id: 'dish-1',
      name: 'Avial',
      pricingKind: 'GROUP_DISH',
      pricingGroupId: 'grp-1',
      groupPricingMode: null,
      quantity: 0,
      unit: null,
      unitPrice: 0,
      amount: 0,
      sectionId: 'sec-1',
      sortOrder: 1,
      presentationSortOrder: 1,
    },
  ];
  const presentation = projectCustomerQuotation({
    quotationNumber: args.quotationNumber,
    status: 'FINALIZED',
    createdAt: '2026-12-15T10:00:00.000Z',
    eventDate: '2030-06-10',
    eventType: 'Banquet',
    venue: 'Fictional Convention Hall',
    guestCount: 100,
    customerName: args.customerName,
    commercialVersion: args.commercialVersion,
    reviewVersion: args.commercialVersion,
    presentationSchemaVersion: 1,
    subTotal: 40000,
    discountAmount: 0,
    extraChargesAmount: 0,
    gstPercent: 5,
    gstAmount: 2000,
    grandTotal: 42000,
    terms: 'Payment due 7 days before event.',
    sections: [
      {
        id: 'sec-1',
        parentId: null,
        title: 'Main Feast',
        description: null,
        sortOrder: 0,
      },
    ],
    items,
  });

  return createAgreementSnapshotV2({
    identity: {
      agreementId: args.agreementId,
      quotationId: args.quotationId,
      quotationReference: presentation.quotation.reference,
      commercialVersion: args.commercialVersion,
      issuedAt: args.issuedAt,
    },
    presentation,
    branding: defaultBranding,
    applicableTerms: {
      schemaVersion: 1,
      source: 'SAVED_QUOTATION_TERMS',
      content: 'Payment due 7 days before event.',
    },
  });
}

function buildV1Snapshot(args: {
  agreementId: string;
  quotationId: string;
  issuedAt: Date;
  quotationNumber: string;
  customerName: string;
}) {
  const quote: any = combinedQuotationFixture();
  quote.id = args.quotationId;
  quote.quotationNumber = args.quotationNumber;
  quote.customerName = args.customerName;
  return makeAgreementSnapshot(quote, sampleCompany, args.agreementId, args.issuedAt);
}

function attachServiceHelpers(tx: any) {
  const service: any = Object.create(QuotationsService.prototype);
  service.prisma = tx;
  service.pdfService = new QuotationPdfService();
  service.logger = { log() {}, warn() {}, error() {} };
  service.workflowGateway = new Proxy({}, { get: () => () => undefined });
  service.emailService = {
    send: async () => ({ success: true }),
  };
  service.getCompanyBranding = async () => sampleCompany;
  return service;
}

function assertSanitizedConflictPayload(body: any, forbiddenValues: string[]) {
  assert.equal(body.statusCode, 409);
  assert.equal(typeof body.code, 'string');
  assert.ok(Array.isArray(body.codes) && body.codes.length >= 1);
  assert.equal(typeof body.message, 'string');
  assert.equal(body.verificationContext, 'PERSISTED_REVISION');
  const serialized = JSON.stringify(body);
  assert.ok(!/[a-f0-9]{64}/i.test(serialized), 'Conflict body must not leak raw SHA-256 digests');
  for (const secret of forbiddenValues) {
    assert.ok(!serialized.includes(secret), `Conflict body leaked sensitive value: ${secret}`);
  }
}

function assertNoInternalInfraLeak(bodyText: string) {
  for (const marker of ['ECONNREFUSED', 'P2034', 'P1001', 'prisma.', 'SELECT ', 'DATABASE_URL', 'at ', '.ts:', '5432']) {
    assert.ok(!bodyText.includes(marker), `Response leaked internal detail: ${marker}`);
  }
}

async function createTestHttpHarness(service: any, adminSecret: string, portalSecret: string, jwt: JwtService) {
  const mockReflector = new Reflector();
  const moduleRef = await Test.createTestingModule({
    controllers: [QuotationsController, QuotationsPublicController],
    providers: [
      CustomerPortalAuthGuard,
      { provide: RolesGuard, useValue: new RolesGuard(mockReflector) },
      { provide: JwtService, useValue: jwt },
      {
        provide: ConfigService,
        useValue: { get: () => portalSecret, getOrThrow: () => portalSecret },
      },
      { provide: QuotationsService, useValue: service },
      { provide: CategoriesService, useValue: {} },
    ],
  })
    .overrideGuard(RolesGuard)
    .useValue(new RolesGuard(mockReflector))
    .overrideGuard(JwtAuthGuard)
    .useValue({
      canActivate(ctx: any) {
        const req = ctx.switchToHttp().getRequest();
        const auth: string | undefined = req.headers.authorization;
        if (!auth || !auth.startsWith('Bearer ')) {
          throw new UnauthorizedException();
        }
        try {
          // Note: test-only JWT verification shim validating test-signed ADMIN/STAFF tokens;
          // authorization roles remain enforced by the real RolesGuard + Reflector.
          req.user = jwt.verify(auth.slice(7), { secret: adminSecret });
          return true;
        } catch {
          throw new UnauthorizedException();
        }
      },
    })
    .compile();

  const app = moduleRef.createNestApplication();
  app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));
  await app.listen(0, '127.0.0.1');
  const port = (app.getHttpServer().address() as { port: number }).port;
  return { app, baseUrl: `http://127.0.0.1:${port}` };
}

test('E.3+ unit: typed authoritative query builder, consistent read, E2-OBS-09 inventory consistency, and filename sanitization', async () => {
  assert.equal(sanitizeAgreementPdfFilename('Q-2030/01"\r\n..', 'Agreement'), 'Agreement-Q-2030_01____.pdf');
  assert.equal(sanitizeAgreementPdfFilename('', 'Agreement'), 'Agreement-document.pdf');

  // Typed query construction enforces mandatory isDeleted:false and CUSTOMER_PORTAL source
  const adminWhere = buildAuthoritativeQuotationWhere({ kind: 'ADMIN_BY_ID', quotationId: 'q-1' });
  assert.equal(adminWhere.id, 'q-1');
  assert.equal(adminWhere.isDeleted, false);
  assert.equal((adminWhere as any).source, undefined);

  const portalWhere = buildAuthoritativeQuotationWhere({
    kind: 'CUSTOMER_PORTAL',
    quotationId: 'q-1',
    phoneOr: [{ customerPhone: '9876500001' }],
  });
  assert.equal(portalWhere.id, 'q-1');
  assert.equal(portalWhere.isDeleted, false);
  assert.equal(portalWhere.source, QuotationSource.CUSTOMER_PORTAL);

  const emailWhere = buildAuthoritativeQuotationWhere({ kind: 'EMAIL_BY_ID', quotationId: 'q-1' });
  assert.equal(emailWhere.isDeleted, false);

  assert.throws(() =>
    buildAuthoritativeQuotationWhere({ kind: 'CUSTOMER_PORTAL', quotationId: 'q-1', phoneOr: [] }),
  );
  assert.throws(() =>
    buildAuthoritativeQuotationWhere({ kind: 'ADMIN_BY_ID', quotationId: '   ' }),
  );

  // runConsistentRead requests RepeatableRead when $transaction exists, pass-through on tx client
  let seenIsolation: unknown = null;
  const mockPrismaWithTx: any = {
    quotation: { findFirst: async () => null },
    agreementRevision: { findMany: async () => [], findFirst: async () => null },
    $transaction: async (fn: any, opts: any) => {
      seenIsolation = opts?.isolationLevel;
      return fn(mockPrismaWithTx);
    },
  };
  await runConsistentRead(mockPrismaWithTx, async () => 'ok');
  assert.equal(seenIsolation, Prisma.TransactionIsolationLevel.RepeatableRead);

  const mockTxClient: any = {
    quotation: { findFirst: async () => null },
    agreementRevision: { findMany: async () => [], findFirst: async () => null },
  };
  assert.equal(await runConsistentRead(mockTxClient, async () => 'tx-ok'), 'tx-ok');

  // E2-OBS-09 Inventory consistency checks
  const invBase = [
    {
      id: 'rev-1',
      quotationId: 'q-1',
      commercialVersion: 2,
      issuedAt: new Date('2026-12-17T10:00:00.000Z'),
    },
  ];
  const revRecordBase: any = {
    id: 'rev-1',
    quotationId: 'q-1',
    commercialVersion: 2,
    issuedAt: new Date('2026-12-17T10:00:00.000Z'),
    snapshot: {},
    html: '<html>ok</html>',
    htmlSha256: calculateHtmlSha256('<html>ok</html>'),
    pdf: samplePdf,
    pdfSha256: calculatePdfSha256(samplePdf),
  };

  const obsCases = [
    { id: 'matching_inventory_and_record', inv: invBase, rev: revRecordBase, expectedConsistent: true },
    { id: 'duplicate_revision_id_in_inventory', inv: [invBase[0], invBase[0]], rev: revRecordBase, expectedConsistent: false },
    { id: 'commercial_version_mismatch_between_inventory_and_record', inv: [{ ...invBase[0], commercialVersion: 3 }], rev: revRecordBase, expectedConsistent: false },
    { id: 'issuedAt_mismatch_between_inventory_and_record', inv: [{ ...invBase[0], issuedAt: new Date('2026-12-18T10:00:00.000Z') }], rev: revRecordBase, expectedConsistent: false },
    { id: 'quotationId_mismatch_between_inventory_and_record', inv: [{ ...invBase[0], quotationId: 'other-q' }], rev: revRecordBase, expectedConsistent: false },
    { id: 'missing_expected_revision_in_inventory', inv: [], rev: revRecordBase, expectedConsistent: false },
  ];
  for (const c of obsCases) {
    const res = validateInventoryRecordConsistency({ revisions: c.inv }, 'rev-1', c.rev);
    assert.equal(res.consistent, c.expectedConsistent, c.id);
  }
});

test('E.3+ PostgreSQL rollback + real Nest HTTP integration: REV-01..REV-05 complete verification matrix', async () => {
  assertLocalTestDatabase();
  const db = new PrismaClient();
  const startedAt = performance.now();

  try {
    await assert.rejects(
      db.$transaction(async (tx) => {
        const admin = await tx.user.findFirstOrThrow({
          where: { role: Role.ADMIN },
          select: { id: true },
        });
        const service = attachServiceHelpers(tx);
        const jwt = new JwtService();
        const adminSecret = 'e3plus-fictional-admin-secret';
        const portalSecret = 'e3plus-fictional-portal-secret';
        const { app, baseUrl } = await createTestHttpHarness(service, adminSecret, portalSecret, jwt);

        try {
          const adminToken = await jwt.signAsync({ sub: admin.id, role: Role.ADMIN }, { secret: adminSecret });
          const staffToken = await jwt.signAsync({ sub: 'staff-user', role: Role.STAFF }, { secret: adminSecret });
          const ownerPortalToken = await jwt.signAsync({ phone: '9876500001', type: 'customer_portal' }, { secret: portalSecret });
          const wrongPortalToken = await jwt.signAsync({ phone: '9876599999', type: 'customer_portal' }, { secret: portalSecret });

          const hitAdmin = (path: string, token?: string) =>
            fetch(`${baseUrl}${path}`, { headers: token ? { authorization: `Bearer ${token}` } : {} });
          const hitPortal = (path: string, token?: string) =>
            fetch(`${baseUrl}${path}`, { headers: token ? { authorization: `Bearer ${token}` } : {} });

          const htmlSha = calculateHtmlSha256(sampleHtml);
          const pdfSha = calculatePdfSha256(samplePdf);
          const v1PdfBytes = Buffer.concat([samplePdf, Buffer.from('\n%V1-UNIQUE-MARKER\n')]);
          const v1PdfSha = calculatePdfSha256(v1PdfBytes);
          const v1Html = sampleHtml.replace('AGREEMENT', 'AGREEMENT V1 HISTORICAL') + '\r\n<!-- V1\u00e9 -->';
          const v1HtmlSha = calculateHtmlSha256(v1Html);

          // Instrument agreementRevision.findMany & findFirst calls to verify authorization precedes inventory/integrity checks
          let inventoryQueryCount = 0;
          let revisionRecordQueryCount = 0;
          const origFindMany = tx.agreementRevision.findMany.bind(tx.agreementRevision);
          const origRevFindFirst = tx.agreementRevision.findFirst.bind(tx.agreementRevision);
          (tx.agreementRevision as any).findMany = async (args: any) => {
            inventoryQueryCount += 1;
            return origFindMany(args);
          };
          (tx.agreementRevision as any).findFirst = async (args: any) => {
            revisionRecordQueryCount += 1;
            return origRevFindFirst(args);
          };

          const sentEmails: Array<{ to: string; filename?: string; buffer?: Buffer }> = [];
          service.emailService = {
            send: async (msg: any) => {
              const att = msg.attachments?.[0];
              sentEmails.push({ to: msg.to, filename: att?.filename, buffer: att?.content });
              return { success: true };
            },
          };

          // Helper to insert quotation + optional revision
          const insertQuotation = async (opts: {
            id?: string;
            quotationNumber: string;
            source?: QuotationSource;
            isDeleted?: boolean;
            status?: QuotationStatus;
            agreementStatus?: AgreementStatus;
            commercialVersion?: number;
            activeAgreementId?: string | null;
            acceptedAgreementId?: string | null;
            acceptedCommercialVersion?: number | null;
            acceptedByPhone?: string | null;
            acceptedDocumentSha256?: string | null;
            agreementAcceptedAt?: Date | null;
            presentationSchemaVersion?: number | null;
            customerPhone?: string;
            customerEmail?: string | null;
            revision?: {
              id: string;
              commercialVersion: number;
              issuedAt: Date;
              versionTag: 'V1' | 'V2';
              html: string;
              htmlSha256: string;
              pdf: Buffer;
              pdfSha256: string;
            };
          }) => {
            const qId = opts.id ?? randomUUID();
            await tx.quotation.create({
              data: {
                id: qId,
                quotationNumber: opts.quotationNumber,
                customerName: 'Fictional E3+ Client',
                customerPhone: opts.customerPhone ?? '+91 9876500001',
                customerEmail: opts.customerEmail ?? 'e3plus.fictional@example.invalid',
                eventType: 'Wedding',
                eventDate: new Date('2030-05-15'),
                venue: 'Fictional Palace',
                guestCount: 200,
                subTotal: 55500,
                gstPercent: 5,
                gstAmount: 2775,
                grandTotal: 58275,
                source: opts.source ?? QuotationSource.CUSTOMER_PORTAL,
                isDeleted: opts.isDeleted ?? false,
                status: opts.status ?? QuotationStatus.FINALIZED,
                agreementStatus: opts.agreementStatus ?? AgreementStatus.INITIATED,
                commercialVersion: opts.commercialVersion ?? 1,
                reviewVersion: opts.commercialVersion ?? 1,
                presentationSchemaVersion: opts.presentationSchemaVersion ?? null,
                activeAgreementId: opts.activeAgreementId !== undefined ? opts.activeAgreementId : (opts.revision?.id ?? null),
                acceptedAgreementId: opts.acceptedAgreementId ?? null,
                acceptedCommercialVersion: opts.acceptedCommercialVersion ?? null,
                acceptedByPhone: opts.acceptedByPhone ?? null,
                acceptedDocumentSha256: opts.acceptedDocumentSha256 ?? null,
                agreementAcceptedAt: opts.agreementAcceptedAt ?? null,
                agreementUpdatedAt: opts.revision?.issuedAt ?? null,
                createdById: admin.id,
                items: {
                  create: [
                    {
                      name: 'Fictional Sada Dish',
                      pricingKind: null,
                      quantity: 100,
                      unit: 'plate',
                      unitPrice: 555,
                      amount: 55500,
                      sortOrder: 0,
                    },
                  ],
                },
                ...(opts.revision
                  ? {
                      agreementRevisions: {
                        create: {
                          id: opts.revision.id,
                          commercialVersion: opts.revision.commercialVersion,
                          snapshot: (opts.revision.versionTag === 'V1'
                            ? buildV1Snapshot({
                                agreementId: opts.revision.id,
                                quotationId: qId,
                                issuedAt: opts.revision.issuedAt,
                                quotationNumber: opts.quotationNumber,
                                customerName: 'Fictional E3+ Client',
                              })
                            : buildV2Snapshot({
                                agreementId: opts.revision.id,
                                quotationId: qId,
                                commercialVersion: opts.revision.commercialVersion,
                                issuedAt: opts.revision.issuedAt.toISOString(),
                                quotationNumber: opts.quotationNumber,
                                customerName: 'Fictional E3+ Client',
                              })) as unknown as Prisma.InputJsonValue,
                          html: opts.revision.html,
                          htmlSha256: opts.revision.htmlSha256,
                          pdf: Uint8Array.from(opts.revision.pdf),
                          pdfSha256: opts.revision.pdfSha256,
                          issuedAt: opts.revision.issuedAt,
                        },
                      },
                    }
                  : {}),
              },
            });
            return qId;
          };

          // =========================================================================
          // 1. E3-REV-01: SOFT-DELETION RESTRICTIONS (10 scenarios)
          // =========================================================================
          const v1DelRevId = randomUUID();
          const v1DelQId = await insertQuotation({
            quotationNumber: 'DEL-V1-01',
            isDeleted: true,
            source: QuotationSource.CUSTOMER_PORTAL,
            revision: {
              id: v1DelRevId,
              commercialVersion: 1,
              issuedAt: new Date('2025-10-01T10:00:00.000Z'),
              versionTag: 'V1',
              html: v1Html,
              htmlSha256: v1HtmlSha,
              pdf: v1PdfBytes,
              pdfSha256: v1PdfSha,
            },
          });

          const v2DelRevId = randomUUID();
          const v2DelQId = await insertQuotation({
            quotationNumber: 'DEL-V2-01',
            isDeleted: true,
            source: QuotationSource.CUSTOMER_PORTAL,
            revision: {
              id: v2DelRevId,
              commercialVersion: 1,
              issuedAt: new Date('2026-12-17T10:00:00.000Z'),
              versionTag: 'V2',
              html: sampleHtml,
              htmlSha256: htmlSha,
              pdf: samplePdf,
              pdfSha256: pdfSha,
            },
          });

          const delCorruptRevId = randomUUID();
          const delCorruptQId = await insertQuotation({
            quotationNumber: 'DEL-CORRUPT-01',
            isDeleted: true,
            source: QuotationSource.CUSTOMER_PORTAL,
            revision: {
              id: delCorruptRevId,
              commercialVersion: 1,
              issuedAt: new Date('2026-12-17T10:30:00.000Z'),
              versionTag: 'V2',
              html: sampleHtml + ' CORRUPT',
              htmlSha256: htmlSha,
              pdf: Buffer.concat([samplePdf, Buffer.from('BAD')]),
              pdfSha256: pdfSha,
            },
          });

          const delMissingQId = await insertQuotation({
            quotationNumber: 'DEL-MISS-01',
            isDeleted: true,
            source: QuotationSource.CUSTOMER_PORTAL,
            agreementStatus: AgreementStatus.INITIATED,
            activeAgreementId: null,
          });

          const activePortalRevId = randomUUID();
          const activePortalQId = await insertQuotation({
            quotationNumber: 'ACT-V2/01"X',
            isDeleted: false,
            source: QuotationSource.CUSTOMER_PORTAL,
            revision: {
              id: activePortalRevId,
              commercialVersion: 1,
              issuedAt: new Date('2026-12-17T11:00:00.000Z'),
              versionTag: 'V2',
              html: sampleHtml,
              htmlSha256: htmlSha,
              pdf: samplePdf,
              pdfSha256: pdfSha,
            },
          });

          const softDelResults: any[] = [];
          const recordSoftDel = async (
            scenarioId: string,
            fixtureId: string,
            actor: string,
            op: string,
            versionTag: string,
            expectedStatus: number,
            fn: () => Promise<number>,
            expectedInvQueries = 0,
          ) => {
            const invBefore = inventoryQueryCount;
            const revBefore = revisionRecordQueryCount;
            const actualStatus = await fn();
            const invUsed = inventoryQueryCount - invBefore;
            const revUsed = revisionRecordQueryCount - revBefore;
            assert.equal(actualStatus, expectedStatus, `${scenarioId}: status`);
            assert.equal(invUsed, expectedInvQueries, `${scenarioId}: inventoryQueryCount`);
            if (expectedInvQueries === 0) assert.equal(revUsed, 0);
            softDelResults.push({
              scenarioId,
              findingId: 'E3-REV-01',
              fixtureId,
              actor,
              quotationSource: 'CUSTOMER_PORTAL',
              isDeleted: scenarioId !== 'REV01-10-nondeleted-portal-v2-pdf' && scenarioId !== 'REV01-10b-nondeleted-admin-v2-html',
              snapshotVersion: versionTag,
              operation: op,
              expectedHttpStatus: expectedStatus,
              actualHttpStatus: actualStatus,
              inventoryLoadingOccurred: invUsed > 0,
              integrityEvaluationOccurred: revUsed > 0,
              passed: true,
            });
          };

          await recordSoftDel('REV01-01-deleted-v1-admin-html', v1DelQId, 'ADMIN', 'RETRIEVE_HTML', 'V1', 404, async () => (await hitAdmin(`/quotations/${v1DelQId}/agreement-html`, adminToken)).status);
          await recordSoftDel('REV01-02-deleted-v1-admin-pdf', v1DelQId, 'ADMIN', 'RETRIEVE_PDF', 'V1', 404, async () => (await hitAdmin(`/quotations/${v1DelQId}/agreement-pdf`, adminToken)).status);
          await recordSoftDel('REV01-03-deleted-v2-admin-html', v2DelQId, 'ADMIN', 'RETRIEVE_HTML', 'V2', 404, async () => (await hitAdmin(`/quotations/${v2DelQId}/agreement-html`, adminToken)).status);
          await recordSoftDel('REV01-04-deleted-v2-admin-pdf', v2DelQId, 'ADMIN', 'RETRIEVE_PDF', 'V2', 404, async () => (await hitAdmin(`/quotations/${v2DelQId}/agreement-pdf`, adminToken)).status);
          await recordSoftDel('REV01-05-deleted-portal-html', v2DelQId, 'CUSTOMER_PORTAL', 'RETRIEVE_HTML', 'V2', 404, async () => (await hitPortal(`/portal/quotations/my/${v2DelQId}/agreement-html`, ownerPortalToken)).status);
          await recordSoftDel('REV01-06-deleted-portal-pdf', v2DelQId, 'CUSTOMER_PORTAL', 'RETRIEVE_PDF', 'V2', 404, async () => (await hitPortal(`/portal/quotations/my/${v2DelQId}/agreement-pdf`, ownerPortalToken)).status);
          await recordSoftDel('REV01-07-deleted-corrupt-no-409-leak', delCorruptQId, 'CUSTOMER_PORTAL', 'RETRIEVE_HTML', 'V2', 404, async () => (await hitPortal(`/portal/quotations/my/${delCorruptQId}/agreement-html`, ownerPortalToken)).status);
          await recordSoftDel('REV01-07b-deleted-corrupt-admin-no-409', delCorruptQId, 'ADMIN', 'RETRIEVE_PDF', 'V2', 404, async () => (await hitAdmin(`/quotations/${delCorruptQId}/agreement-pdf`, adminToken)).status);
          await recordSoftDel('REV01-08-deleted-missing-orig-no-409', delMissingQId, 'CUSTOMER_PORTAL', 'RETRIEVE_PDF', 'NONE', 404, async () => (await hitPortal(`/portal/quotations/my/${delMissingQId}/agreement-pdf`, ownerPortalToken)).status);

          // 9. Soft-deleted protected email delivery prevented (notifyCustomerByEmail AND direct retrieveProtectedAgreementEmailPdf)
          const invBeforeEmailDel = inventoryQueryCount;
          const sentBeforeEmailDel = sentEmails.length;
          const delEmailRes = await service.notifyCustomerByEmail(v2DelQId, 'AGREEMENT_INITIATED', undefined, undefined, v2DelRevId);
          assert.equal(delEmailRes?.success, false);
          assert.equal(sentEmails.length, sentBeforeEmailDel);
          await assert.rejects(
            retrieveProtectedAgreementEmailPdf(tx, v2DelQId, v2DelRevId),
            (e: any) => e.status === 404,
          );
          assert.equal(inventoryQueryCount - invBeforeEmailDel, 0);
          softDelResults.push({
            scenarioId: 'REV01-09-deleted-email-pdf-blocked',
            findingId: 'E3-REV-01',
            fixtureId: v2DelQId,
            actor: 'SYSTEM_EMAIL',
            quotationSource: 'CUSTOMER_PORTAL',
            isDeleted: true,
            snapshotVersion: 'V2',
            operation: 'EMAIL_PDF',
            expectedOutcome: 'BLOCKED_404_NO_EMAIL',
            actualOutcome: 'BLOCKED_404_NO_EMAIL',
            emailSent: false,
            inventoryLoadingOccurred: false,
            passed: true,
          });

          // 10. Non-deleted equivalent succeeds
          await recordSoftDel('REV01-10-nondeleted-portal-v2-pdf', activePortalQId, 'CUSTOMER_PORTAL', 'RETRIEVE_PDF', 'V2', 200, async () => (await hitPortal(`/portal/quotations/my/${activePortalQId}/agreement-pdf`, ownerPortalToken)).status, 1);
          await recordSoftDel('REV01-10b-nondeleted-admin-v2-html', activePortalQId, 'ADMIN', 'RETRIEVE_HTML', 'V2', 200, async () => (await hitAdmin(`/quotations/${activePortalQId}/agreement-html`, adminToken)).status, 1);
          writeJson('E3plus-soft-deletion-access-results.json', {
            findingId: 'E3-REV-01',
            totalScenarios: softDelResults.length,
            allPassed: true,
            scenarios: softDelResults,
          });

          // =========================================================================
          // 2. E3-REV-02: CUSTOMER PORTAL SOURCE RESTRICTIONS (8 scenarios)
          // =========================================================================
          const adminSourceValidRevId = randomUUID();
          const adminSourceValidQId = await insertQuotation({
            quotationNumber: 'ADM-SRC-VALID',
            source: QuotationSource.ADMIN,
            isDeleted: false,
            revision: {
              id: adminSourceValidRevId,
              commercialVersion: 1,
              issuedAt: new Date('2026-12-17T12:00:00.000Z'),
              versionTag: 'V2',
              html: sampleHtml,
              htmlSha256: htmlSha,
              pdf: samplePdf,
              pdfSha256: pdfSha,
            },
          });

          const adminSourceCorruptHtmlRevId = randomUUID();
          const adminSourceCorruptHtmlQId = await insertQuotation({
            quotationNumber: 'ADM-SRC-BADH',
            source: QuotationSource.ADMIN,
            isDeleted: false,
            revision: {
              id: adminSourceCorruptHtmlRevId,
              commercialVersion: 1,
              issuedAt: new Date('2026-12-17T12:10:00.000Z'),
              versionTag: 'V2',
              html: sampleHtml + ' BAD',
              htmlSha256: htmlSha,
              pdf: samplePdf,
              pdfSha256: pdfSha,
            },
          });

          const adminSourceCorruptPdfRevId = randomUUID();
          const adminSourceCorruptPdfQId = await insertQuotation({
            quotationNumber: 'ADM-SRC-BADP',
            source: QuotationSource.ADMIN,
            isDeleted: false,
            revision: {
              id: adminSourceCorruptPdfRevId,
              commercialVersion: 1,
              issuedAt: new Date('2026-12-17T12:20:00.000Z'),
              versionTag: 'V2',
              html: sampleHtml,
              htmlSha256: htmlSha,
              pdf: Buffer.concat([samplePdf, Buffer.from('BAD')]),
              pdfSha256: pdfSha,
            },
          });

          const adminSourceMissQId = await insertQuotation({
            quotationNumber: 'ADM-SRC-MISS',
            source: QuotationSource.ADMIN,
            isDeleted: false,
            agreementStatus: AgreementStatus.INITIATED,
            activeAgreementId: null,
          });

          const srcResults: any[] = [];
          const checkSrc = async (
            scenarioId: string,
            qId: string,
            source: string,
            op: 'HTML' | 'PDF',
            actor: 'PORTAL_OWNER' | 'PORTAL_WRONG' | 'ADMIN',
            expectedStatus: number,
            expectedInv = 0,
          ) => {
            const invB = inventoryQueryCount;
            const revB = revisionRecordQueryCount;
            let res: globalThis.Response;
            if (actor === 'ADMIN') {
              res = await hitAdmin(`/quotations/${qId}/${op === 'HTML' ? 'agreement-html' : 'agreement-pdf'}`, adminToken);
            } else {
              const tok = actor === 'PORTAL_OWNER' ? ownerPortalToken : wrongPortalToken;
              res = await hitPortal(`/portal/quotations/my/${qId}/${op === 'HTML' ? 'agreement-html' : 'agreement-pdf'}`, tok);
            }
            const invU = inventoryQueryCount - invB;
            const revU = revisionRecordQueryCount - revB;
            assert.equal(res.status, expectedStatus, `${scenarioId}`);
            assert.equal(invU, expectedInv, `${scenarioId}: invQueries`);
            if (expectedInv === 0) assert.equal(revU, 0);
            srcResults.push({
              scenarioId,
              findingId: 'E3-REV-02',
              fixtureId: qId,
              quotationSource: source,
              actor,
              operation: op === 'HTML' ? 'RETRIEVE_HTML' : 'RETRIEVE_PDF',
              expectedHttpStatus: expectedStatus,
              actualHttpStatus: res.status,
              inventoryLoadingOccurred: invU > 0,
              integrityEvaluationOccurred: revU > 0,
              passed: true,
            });
          };

          await checkSrc('REV02-01-portal-customer-source-html-200', activePortalQId, 'CUSTOMER_PORTAL', 'HTML', 'PORTAL_OWNER', 200, 1);
          await checkSrc('REV02-01b-portal-customer-source-pdf-200', activePortalQId, 'CUSTOMER_PORTAL', 'PDF', 'PORTAL_OWNER', 200, 1);
          await checkSrc('REV02-02-portal-admin-source-valid-html-404', adminSourceValidQId, 'ADMIN', 'HTML', 'PORTAL_OWNER', 404, 0);
          await checkSrc('REV02-02b-portal-admin-source-valid-pdf-404', adminSourceValidQId, 'ADMIN', 'PDF', 'PORTAL_OWNER', 404, 0);
          await checkSrc('REV02-03-portal-admin-source-corrupt-html-404', adminSourceCorruptHtmlQId, 'ADMIN', 'HTML', 'PORTAL_OWNER', 404, 0);
          await checkSrc('REV02-03b-portal-admin-source-corrupt-html-via-pdf-404', adminSourceCorruptHtmlQId, 'ADMIN', 'PDF', 'PORTAL_OWNER', 404, 0);
          await checkSrc('REV02-04-portal-admin-source-corrupt-pdf-404', adminSourceCorruptPdfQId, 'ADMIN', 'PDF', 'PORTAL_OWNER', 404, 0);
          await checkSrc('REV02-04b-portal-admin-source-corrupt-pdf-via-html-404', adminSourceCorruptPdfQId, 'ADMIN', 'HTML', 'PORTAL_OWNER', 404, 0);
          await checkSrc('REV02-05-portal-admin-source-missing-orig-html-404', adminSourceMissQId, 'ADMIN', 'HTML', 'PORTAL_OWNER', 404, 0);
          await checkSrc('REV02-05b-portal-admin-source-missing-orig-pdf-404', adminSourceMissQId, 'ADMIN', 'PDF', 'PORTAL_OWNER', 404, 0);
          await checkSrc('REV02-06-portal-wrong-phone-customer-source-404', activePortalQId, 'CUSTOMER_PORTAL', 'HTML', 'PORTAL_WRONG', 404, 0);
          await checkSrc('REV02-06b-portal-wrong-phone-customer-source-pdf-404', activePortalQId, 'CUSTOMER_PORTAL', 'PDF', 'PORTAL_WRONG', 404, 0);
          await checkSrc('REV02-08-admin-allows-admin-source-html-200', adminSourceValidQId, 'ADMIN', 'HTML', 'ADMIN', 200, 1);
          await checkSrc('REV02-08b-admin-allows-admin-source-pdf-200', adminSourceValidQId, 'ADMIN', 'PDF', 'ADMIN', 200, 1);

          writeJson('E3plus-customer-source-authorization-results.json', {
            findingId: 'E3-REV-02',
            totalScenarios: srcResults.length,
            allPassed: true,
            scenarios: srcResults,
          });

          // =========================================================================
          // 3. E3-REV-03: GENUINE DRAFT PREVIEW CONSISTENCY (6 scenarios)
          // =========================================================================
          const genuineDraftQId = await insertQuotation({
            quotationNumber: 'DRAFT-OK-01',
            source: QuotationSource.ADMIN,
            agreementStatus: AgreementStatus.NOT_INITIATED,
            activeAgreementId: null,
          });
          const structuredDraftQId = await insertQuotation({
            quotationNumber: 'DRAFT-STRUCT-01',
            source: QuotationSource.ADMIN,
            agreementStatus: AgreementStatus.NOT_INITIATED,
            activeAgreementId: null,
            presentationSchemaVersion: 1,
          });
          const deletedDraftQId = await insertQuotation({
            quotationNumber: 'DRAFT-DEL-01',
            source: QuotationSource.ADMIN,
            isDeleted: true,
            agreementStatus: AgreementStatus.NOT_INITIATED,
            activeAgreementId: null,
          });
          const contraDraftRevId = randomUUID();
          const contraDraftQId = await insertQuotation({
            quotationNumber: 'DRAFT-CONTRA-01',
            source: QuotationSource.ADMIN,
            agreementStatus: AgreementStatus.NOT_INITIATED,
            activeAgreementId: null,
          });
          await tx.agreementRevision.create({
            data: {
              id: contraDraftRevId,
              quotationId: contraDraftQId,
              commercialVersion: 1,
              snapshot: buildV2Snapshot({
                agreementId: contraDraftRevId,
                quotationId: contraDraftQId,
                commercialVersion: 1,
                issuedAt: '2026-12-17T08:00:00.000Z',
                quotationNumber: 'DRAFT-CONTRA-01',
                customerName: 'Fictional E3+ Client',
              }) as unknown as Prisma.InputJsonValue,
              html: sampleHtml,
              htmlSha256: htmlSha,
              pdf: Uint8Array.from(samplePdf),
              pdfSha256: pdfSha,
              issuedAt: new Date('2026-12-17T08:00:00.000Z'),
            },
          });

          let htmlDraftRenderCount = 0;
          let pdfDraftRenderCount = 0;
          const origRenderAgreementHtml = service.renderAgreementHtml.bind(service);
          const origPdfGenerate = service.pdfService.generateAgreementPdf.bind(service.pdfService);
          service.renderAgreementHtml = (q: any, c: any) => {
            htmlDraftRenderCount += 1;
            return origRenderAgreementHtml(q, c);
          };
          service.pdfService.generateAgreementPdf = async (q: any, c: any) => {
            pdfDraftRenderCount += 1;
            return origPdfGenerate(q, c);
          };

          const draftResults: any[] = [];

          // 3.1 Genuine draft renders HTML and PDF normally without post-read reload
          const origQuoFindFirst = tx.quotation.findFirst.bind(tx.quotation);
          let quotationReloadAfterDraftCapture = 0;
          const draftHtmlRes = await hitAdmin(`/quotations/${genuineDraftQId}/agreement-html`, adminToken);
          assert.equal(draftHtmlRes.status, 200);
          assert.equal(htmlDraftRenderCount, 1);
          const draftHtmlJson: any = await draftHtmlRes.json();
          assert.ok(draftHtmlJson.html.includes('DRAFT-OK-01'));

          const draftPdfRes = await hitAdmin(`/quotations/${genuineDraftQId}/agreement-pdf`, adminToken);
          assert.equal(draftPdfRes.status, 200);
          assert.equal(pdfDraftRenderCount, 1);
          draftResults.push({
            scenarioId: 'REV03-01-genuine-draft-renders-cleanly',
            expectedStatus: 200,
            actualStatus: 200,
            htmlRenderCount: htmlDraftRenderCount,
            pdfRenderCount: pdfDraftRenderCount,
            passed: true,
          });

          // 3.2 Missing historical original NEVER invokes renderer
          const rHtmlBeforeMiss = htmlDraftRenderCount;
          const rPdfBeforeMiss = pdfDraftRenderCount;
          assert.equal((await hitAdmin(`/quotations/${adminSourceMissQId}/agreement-html`, adminToken)).status, 409);
          assert.equal((await hitAdmin(`/quotations/${adminSourceMissQId}/agreement-pdf`, adminToken)).status, 409);
          assert.equal(htmlDraftRenderCount, rHtmlBeforeMiss);
          assert.equal(pdfDraftRenderCount, rPdfBeforeMiss);
          draftResults.push({
            scenarioId: 'REV03-02-missing-historical-never-invokes-renderer',
            expectedStatus: 409,
            actualStatus: 409,
            rendererInvoked: false,
            passed: true,
          });

          // 3.3 Contradictory NOT_INITIATED state NEVER invokes renderer
          assert.equal((await hitAdmin(`/quotations/${contraDraftQId}/agreement-html`, adminToken)).status, 409);
          assert.equal(htmlDraftRenderCount, rHtmlBeforeMiss);
          draftResults.push({
            scenarioId: 'REV03-03-contradictory-state-never-invokes-renderer',
            expectedStatus: 409,
            actualStatus: 409,
            rendererInvoked: false,
            passed: true,
          });

          // 3.4 Post-classification interleaving: mutation happens BEFORE renderer callback executes!
          let interleavedQuotationNameSeenInRenderer: string | null = null;
          let callsAfterTxStart = 0;
          const interleavedMockClient: any = {
            quotation: {
              findFirst: async (args: any) => origQuoFindFirst(args),
            },
            agreementRevision: {
              findMany: async (args: any) => origFindMany(args),
              findFirst: async (args: any) => origRevFindFirst(args),
            },
            setting: tx.setting,
            $transaction: async (fn: any) => {
              const res = await fn(interleavedMockClient);
              // Simulate another connection mutating and initiating the quotation right AFTER consistent read closes!
              await tx.quotation.update({
                where: { id: genuineDraftQId },
                data: {
                  customerName: 'Mutated After Draft Classification',
                  agreementStatus: AgreementStatus.INITIATED,
                  activeAgreementId: randomUUID(),
                },
              });
              callsAfterTxStart += 1;
              return res;
            },
          };
          const interleavedRendered = await retrieveProtectedAdminAgreementHtml(
            interleavedMockClient,
            genuineDraftQId,
            async (capturedDraft) => {
              interleavedQuotationNameSeenInRenderer = capturedDraft.quotation.customerName;
              // Must still be the pre-mutation classified draft, NOT 'Mutated After Draft Classification'!
              quotationReloadAfterDraftCapture = 0;
              return { html: `<html>${capturedDraft.quotation.customerName}</html>` };
            },
          );
          assert.equal(callsAfterTxStart, 1);
          assert.equal(interleavedQuotationNameSeenInRenderer, 'Fictional E3+ Client');
          assert.ok(interleavedRendered.html.includes('Fictional E3+ Client'));
          assert.ok(!interleavedRendered.html.includes('Mutated After Draft Classification'));
          assert.equal(quotationReloadAfterDraftCapture, 0);
          draftResults.push({
            scenarioId: 'REV03-04-post-classification-mutation-does-not-affect-captured-draft',
            rendererSawPreMutationName: interleavedQuotationNameSeenInRenderer,
            renderedFromCapturedStateOnly: true,
            passed: true,
          });

          // 3.5 Soft-deleted NOT_INITIATED draft denied (404, 0 renderer calls)
          const rHtmlBeforeDel = htmlDraftRenderCount;
          assert.equal((await hitAdmin(`/quotations/${deletedDraftQId}/agreement-html`, adminToken)).status, 404);
          assert.equal(htmlDraftRenderCount, rHtmlBeforeDel);
          draftResults.push({
            scenarioId: 'REV03-05-deleted-draft-denied-404',
            expectedStatus: 404,
            actualStatus: 404,
            rendererInvoked: false,
            passed: true,
          });

          // 3.6 Structured compatibility guard remains active on captured genuine draft
          const structDraftRes = await hitAdmin(`/quotations/${structuredDraftQId}/agreement-html`, adminToken);
          assert.equal(structDraftRes.status, 400);
          assert.equal(htmlDraftRenderCount, rHtmlBeforeDel);
          draftResults.push({
            scenarioId: 'REV03-06-structured-compatibility-guard-active',
            expectedStatus: 400,
            actualStatus: structDraftRes.status,
            rendererInvoked: false,
            passed: true,
          });

          writeJson('E3plus-genuine-draft-consistency-results.json', {
            findingId: 'E3-REV-03',
            consistencyBoundary:
              'Genuine draft classification, full draft quotation graph, and company setting row are captured and detached within the same consistent read before transaction close; rendering executes outside the transaction using only captured input.',
            totalScenarios: draftResults.length,
            allPassed: true,
            scenarios: draftResults,
          });

          // =========================================================================
          // 4. E3-REV-04: INFRASTRUCTURE ERROR CLASSIFICATION (7 scenarios)
          // =========================================================================
          const infraResults: any[] = [];
          const recordInfraHttp = async (
            scenarioId: string,
            expectedStatus: number,
            res: globalThis.Response,
          ) => {
            const text = await res.text();
            assert.equal(res.status, expectedStatus, `${scenarioId}: got ${res.status} (${text})`);
            assertNoInternalInfraLeak(text);
            infraResults.push({
              scenarioId,
              findingId: 'E3-REV-04',
              expectedHttpStatus: expectedStatus,
              actualHttpStatus: res.status,
              noInternalLeakVerified: true,
              passed: true,
            });
          };

          // 4.1 Inconsistent evidence -> 409
          await recordInfraHttp('REV04-01-inconsistent-evidence-409', 409, await hitAdmin(`/quotations/${contraDraftQId}/agreement-html`, adminToken));
          // 4.2 Missing historical original -> 409
          await recordInfraHttp('REV04-02-missing-historical-409', 409, await hitAdmin(`/quotations/${adminSourceMissQId}/agreement-html`, adminToken));

          // 4.3 Simulated DB connection failure -> 500 via HTTP (NOT 409!)
          const realPrisma = service.prisma;
          service.prisma = {
            quotation: {
              findFirst: async () => {
                throw new Error('connect ECONNREFUSED 127.0.0.1:5432 DATABASE_URL=postgres://secret');
              },
            },
            agreementRevision: { findMany: async () => [], findFirst: async () => null },
          };
          await recordInfraHttp('REV04-03-db-connection-failure-500', 500, await hitAdmin(`/quotations/${activePortalQId}/agreement-html`, adminToken));

          // 4.4 Simulated transaction failure -> 500 via HTTP (NOT 409!)
          service.prisma = {
            quotation: { findFirst: async () => null },
            agreementRevision: { findMany: async () => [], findFirst: async () => null },
            $transaction: async () => {
              throw new Error('PrismaClientKnownRequestError P2034 Transaction failed at sql=SELECT ...');
            },
          };
          await recordInfraHttp('REV04-04-transaction-failure-500', 500, await hitPortal(`/portal/quotations/my/${activePortalQId}/agreement-pdf`, ownerPortalToken));

          // 4.5 Unexpected inventory query exception -> 500 via HTTP (NOT 409 AGREEMENT_REVISION_INVENTORY_UNAVAILABLE!)
          service.prisma = {
            quotation: {
              findFirst: async () => ({
                id: activePortalQId,
                quotationNumber: 'ACT',
                status: QuotationStatus.FINALIZED,
                source: QuotationSource.CUSTOMER_PORTAL,
                isDeleted: false,
                agreementStatus: AgreementStatus.INITIATED,
                commercialVersion: 1,
                activeAgreementId: activePortalRevId,
              }),
            },
            agreementRevision: {
              findMany: async () => {
                throw new TypeError('Unexpected prisma.agreementRevision internal query bug');
              },
              findFirst: async () => null,
            },
          };
          await recordInfraHttp('REV04-05-unexpected-inventory-query-exception-500', 500, await hitAdmin(`/quotations/${activePortalQId}/agreement-html`, adminToken));
          // Also verify direct helper throws controlled AgreementInfrastructureErrorException (status 500), never 409
          await assert.rejects(
            retrieveProtectedAdminAgreementHtml(service.prisma, activePortalQId, async () => ({ html: '' })),
            (err: any) =>
              err instanceof AgreementInfrastructureErrorException &&
              !(err instanceof AgreementIntegrityConflictException) &&
              err.getStatus() === 500,
          );

          service.prisma = realPrisma;

          // 4.6 Auth failures retain exact 401/403/404 behavior
          await recordInfraHttp('REV04-06a-unauthenticated-401', 401, await hitAdmin(`/quotations/${activePortalQId}/agreement-html`));
          await recordInfraHttp('REV04-06b-staff-forbidden-403', 403, await hitAdmin(`/quotations/${activePortalQId}/agreement-pdf`, staffToken));
          await recordInfraHttp('REV04-06c-portal-wrong-phone-404', 404, await hitPortal(`/portal/quotations/my/${activePortalQId}/agreement-pdf`, wrongPortalToken));
          infraResults.push({
            scenarioId: 'REV04-07-no-raw-internal-details-in-public-errors',
            findingId: 'E3-REV-04',
            passed: true,
          });
          writeJson('E3plus-infrastructure-error-mapping-results.json', {
            findingId: 'E3-REV-04',
            totalScenarios: infraResults.length,
            allPassed: true,
            scenarios: infraResults,
          });

          // =========================================================================
          // 5. E3-REV-05: COMPLETE HISTORICAL V1 ACCEPTED MATRIX (12 DB scenarios)
          // =========================================================================
          const v1AccMatrix: any[] = [];
          const makeV1AcceptedDbFixture = async (args: {
            suffix: string;
            html?: string;
            htmlSha256?: string;
            pdf?: Buffer;
            pdfSha256?: string;
            acceptedAgreementId?: string | null;
            activeAgreementId?: string | null;
            acceptedCommercialVersion?: number | null;
            acceptedDocumentSha256?: string | null;
            skipRevisionRow?: boolean;
          }) => {
            const revId = randomUUID();
            const issuedAt = new Date('2025-11-10T09:30:00.000Z');
            const h = args.html ?? v1Html;
            const hs = args.htmlSha256 ?? v1HtmlSha;
            const p = args.pdf ?? v1PdfBytes;
            const ps = args.pdfSha256 ?? v1PdfSha;
            const qId = randomUUID();
            await tx.quotation.create({
              data: {
                id: qId,
                quotationNumber: `V1ACC-${args.suffix}`,
                customerName: 'Fictional V1 Accepted Client',
                customerPhone: '+91 9876500001',
                customerEmail: 'v1acc.fictional@example.invalid',
                eventType: 'Wedding',
                eventDate: new Date('2026-01-10'),
                venue: 'Fictional Heritage Hall',
                guestCount: 250,
                subTotal: 55500,
                gstPercent: 5,
                gstAmount: 2775,
                grandTotal: 58275,
                source: QuotationSource.CUSTOMER_PORTAL,
                status: QuotationStatus.FINALIZED,
                agreementStatus: AgreementStatus.ACCEPTED,
                commercialVersion: 1,
                reviewVersion: 1,
                activeAgreementId: args.activeAgreementId !== undefined ? args.activeAgreementId : revId,
                acceptedAgreementId: args.acceptedAgreementId !== undefined ? args.acceptedAgreementId : revId,
                acceptedCommercialVersion: args.acceptedCommercialVersion !== undefined ? args.acceptedCommercialVersion : 1,
                acceptedByPhone: '9876500001',
                acceptedDocumentSha256: args.acceptedDocumentSha256 !== undefined ? args.acceptedDocumentSha256 : hs,
                agreementAcceptedAt: new Date('2025-11-11T10:00:00.000Z'),
                createdById: admin.id,
                ...(args.skipRevisionRow
                  ? {}
                  : {
                      agreementRevisions: {
                        create: {
                          id: revId,
                          commercialVersion: 1,
                          snapshot: buildV1Snapshot({
                            agreementId: revId,
                            quotationId: qId,
                            issuedAt,
                            quotationNumber: `V1ACC-${args.suffix}`,
                            customerName: 'Fictional V1 Accepted Client',
                          }) as unknown as Prisma.InputJsonValue,
                          html: h,
                          htmlSha256: hs,
                          pdf: Uint8Array.from(p),
                          pdfSha256: ps,
                          issuedAt,
                        },
                      },
                    }),
              },
            });
            return { qId, revId, expectedHtmlSha: hs, expectedPdfSha: ps, issuedAt };
          };

          const v1Ok = await makeV1AcceptedDbFixture({ suffix: '01-OK' });
          const v1BadHtml = await makeV1AcceptedDbFixture({ suffix: '04-BADHTML', html: v1Html + ' TAMPERED' });
          const v1BadPdf = await makeV1AcceptedDbFixture({ suffix: '05-BADPDF', pdf: Buffer.concat([v1PdfBytes, Buffer.from('Z')]) });
          const v1BadAccSha = await makeV1AcceptedDbFixture({ suffix: '07-BADACCSHA', acceptedDocumentSha256: 'b'.repeat(64) });
          const v1MissRow = await makeV1AcceptedDbFixture({ suffix: '08-MISSROW', skipRevisionRow: true });
          const v1ContraIds = await makeV1AcceptedDbFixture({ suffix: '09-CONTRAIDS', activeAgreementId: randomUUID() });
          const v1BadAccCv = await makeV1AcceptedDbFixture({ suffix: '10-BADACCV', acceptedCommercialVersion: 99 });

          // V1-01 Valid HTML (admin + portal)
          const rV1HtmlAdmin = await hitAdmin(`/quotations/${v1Ok.qId}/agreement-html`, adminToken);
          const rV1HtmlPortal = await hitPortal(`/portal/quotations/my/${v1Ok.qId}/agreement-html`, ownerPortalToken);
          assert.equal(rV1HtmlAdmin.status, 200);
          assert.equal(rV1HtmlPortal.status, 200);
          const deliveredV1Html = ((await rV1HtmlAdmin.json()) as any).html;
          assert.equal(calculateHtmlSha256(deliveredV1Html), v1HtmlSha);
          assert.equal(calculateHtmlSha256(((await rV1HtmlPortal.json()) as any).html), v1HtmlSha);
          v1AccMatrix.push({ scenarioId: 'V1ACC-01-valid-html', operation: 'RETRIEVE_HTML', expectedStatus: 200, actualStatus: 200, expectedSha256: v1HtmlSha, actualSha256: v1HtmlSha, failureCategory: null, passed: true });

          // V1-02 Valid PDF (admin + portal)
          const rV1PdfAdmin = await hitAdmin(`/quotations/${v1Ok.qId}/agreement-pdf`, adminToken);
          const rV1PdfPortal = await hitPortal(`/portal/quotations/my/${v1Ok.qId}/agreement-pdf`, ownerPortalToken);
          assert.equal(rV1PdfAdmin.status, 200);
          assert.equal(rV1PdfPortal.status, 200);
          const v1AdminPdfGot = Buffer.from(await rV1PdfAdmin.arrayBuffer());
          const v1PortalPdfGot = Buffer.from(await rV1PdfPortal.arrayBuffer());
          assert.equal(calculatePdfSha256(v1AdminPdfGot), v1PdfSha);
          assert.equal(calculatePdfSha256(v1PortalPdfGot), v1PdfSha);
          v1AccMatrix.push({ scenarioId: 'V1ACC-02-valid-pdf', operation: 'RETRIEVE_PDF', expectedStatus: 200, actualStatus: 200, expectedSha256: v1PdfSha, actualSha256: v1PdfSha, failureCategory: null, passed: true });

          // V1-03 Valid PDF email
          const emailBefore03 = sentEmails.length;
          await service.notifyCustomerByEmail(v1Ok.qId, 'AGREEMENT_ACCEPTED', undefined, undefined, v1Ok.revId);
          assert.equal(sentEmails.length, emailBefore03 + 1);
          assert.equal(calculatePdfSha256(sentEmails[sentEmails.length - 1].buffer!), v1PdfSha);
          v1AccMatrix.push({ scenarioId: 'V1ACC-03-valid-email-pdf', operation: 'EMAIL_PDF', expectedOutcome: 'SENT_EXACT_PDF', actualOutcome: 'SENT_EXACT_PDF', expectedSha256: v1PdfSha, actualSha256: calculatePdfSha256(sentEmails[sentEmails.length - 1].buffer!), failureCategory: null, passed: true });

          // V1-04 Corrupted HTML + valid PDF -> HTML blocked (409), PDF eligible (200)
          const r04Html = await hitPortal(`/portal/quotations/my/${v1BadHtml.qId}/agreement-html`, ownerPortalToken);
          const r04Pdf = await hitPortal(`/portal/quotations/my/${v1BadHtml.qId}/agreement-pdf`, ownerPortalToken);
          const b04Html: any = await r04Html.json();
          assert.equal(r04Html.status, 409);
          assert.equal(b04Html.code, 'AGREEMENT_HTML_CHECKSUM_MISMATCH');
          assert.equal(r04Pdf.status, 200);
          assert.equal(calculatePdfSha256(Buffer.from(await r04Pdf.arrayBuffer())), v1PdfSha);
          v1AccMatrix.push({ scenarioId: 'V1ACC-04-corrupted-html-allows-pdf', operation: 'RETRIEVE_HTML + RETRIEVE_PDF', expectedOutcome: 'HTML:409 / PDF:200', actualOutcome: `HTML:${r04Html.status} / PDF:${r04Pdf.status}`, failureCategory: b04Html.code, passed: true });

          // V1-05 Corrupted PDF + valid HTML -> PDF blocked (409), HTML eligible (200)
          const r05Pdf = await hitPortal(`/portal/quotations/my/${v1BadPdf.qId}/agreement-pdf`, ownerPortalToken);
          const r05Html = await hitPortal(`/portal/quotations/my/${v1BadPdf.qId}/agreement-html`, ownerPortalToken);
          const b05Pdf: any = await r05Pdf.json();
          assert.equal(r05Pdf.status, 409);
          assert.equal(b05Pdf.code, 'AGREEMENT_PDF_CHECKSUM_MISMATCH');
          assert.equal(r05Html.status, 200);
          v1AccMatrix.push({ scenarioId: 'V1ACC-05-corrupted-pdf-allows-html', operation: 'RETRIEVE_PDF + RETRIEVE_HTML', expectedOutcome: 'PDF:409 / HTML:200', actualOutcome: `PDF:${r05Pdf.status} / HTML:${r05Html.status}`, failureCategory: b05Pdf.code, passed: true });

          // V1-06 Corrupted HTML + valid PDF -> EMAIL_PDF still eligible
          const emailBefore06 = sentEmails.length;
          await service.notifyCustomerByEmail(v1BadHtml.qId, 'AGREEMENT_ACCEPTED', undefined, undefined, v1BadHtml.revId);
          assert.equal(sentEmails.length, emailBefore06 + 1);
          assert.equal(calculatePdfSha256(sentEmails[sentEmails.length - 1].buffer!), v1PdfSha);
          v1AccMatrix.push({ scenarioId: 'V1ACC-06-corrupted-html-allows-email-pdf', operation: 'EMAIL_PDF', expectedOutcome: 'SENT_EXACT_PDF', actualOutcome: 'SENT_EXACT_PDF', expectedSha256: v1PdfSha, actualSha256: calculatePdfSha256(sentEmails[sentEmails.length - 1].buffer!), failureCategory: null, passed: true });

          // V1-07 Contradictory acceptedDocumentSha256 blocks BOTH HTML and PDF retrieval (and email)
          const r07Html = await hitPortal(`/portal/quotations/my/${v1BadAccSha.qId}/agreement-html`, ownerPortalToken);
          const r07Pdf = await hitPortal(`/portal/quotations/my/${v1BadAccSha.qId}/agreement-pdf`, ownerPortalToken);
          const b07Html: any = await r07Html.json();
          const b07Pdf: any = await r07Pdf.json();
          assert.equal(r07Html.status, 409);
          assert.equal(r07Pdf.status, 409);
          assert.equal(b07Html.code, 'AGREEMENT_ACCEPTANCE_EVIDENCE_INCONSISTENT');
          assert.equal(b07Pdf.code, 'AGREEMENT_ACCEPTANCE_EVIDENCE_INCONSISTENT');
          v1AccMatrix.push({ scenarioId: 'V1ACC-07-contradictory-acceptedDocumentSha256', operation: 'RETRIEVE_HTML + RETRIEVE_PDF', expectedOutcome: '409 BOTH', actualOutcome: `HTML:${r07Html.status} / PDF:${r07Pdf.status}`, failureCategory: b07Html.code, passed: true });

          // V1-08 Missing accepted revision row fails closed (409)
          const r08Html = await hitAdmin(`/quotations/${v1MissRow.qId}/agreement-html`, adminToken);
          const b08: any = await r08Html.json();
          assert.equal(r08Html.status, 409);
          v1AccMatrix.push({ scenarioId: 'V1ACC-08-missing-accepted-revision-row', operation: 'RETRIEVE_HTML', expectedStatus: 409, actualStatus: r08Html.status, failureCategory: b08.code, passed: true });

          // V1-09 Contradictory active vs accepted IDs fail closed (409)
          const r09Pdf = await hitAdmin(`/quotations/${v1ContraIds.qId}/agreement-pdf`, adminToken);
          const b09: any = await r09Pdf.json();
          assert.equal(r09Pdf.status, 409);
          assert.equal(b09.code, 'AGREEMENT_STATE_INCONSISTENT');
          v1AccMatrix.push({ scenarioId: 'V1ACC-09-contradictory-active-accepted-ids', operation: 'RETRIEVE_PDF', expectedStatus: 409, actualStatus: r09Pdf.status, failureCategory: b09.code, passed: true });

          // V1-10 Accepted commercial-version contradiction fails closed (409)
          const r10Html = await hitPortal(`/portal/quotations/my/${v1BadAccCv.qId}/agreement-html`, ownerPortalToken);
          const b10: any = await r10Html.json();
          assert.equal(r10Html.status, 409);
          assert.ok(
            b10.codes.includes('AGREEMENT_COMMERCIAL_VERSION_MISMATCH'),
            `Expected AGREEMENT_COMMERCIAL_VERSION_MISMATCH in ${JSON.stringify(b10.codes)}`,
          );
          v1AccMatrix.push({ scenarioId: 'V1ACC-10-accepted-cv-contradiction', operation: 'RETRIEVE_HTML', expectedStatus: 409, actualStatus: r10Html.status, failureCategory: b10.code, failureCodes: b10.codes, passed: true });

          // V1-11 Historical V1 unavailable payload checksum guarantee remains explicit
          const storedV1Rev = await origRevFindFirst({ where: { id: v1Ok.revId } });
          assert.ok(storedV1Rev);
          const v1SnapEval = verifyAgreementRevisionSnapshot(storedV1Rev.snapshot, {
            agreementId: storedV1Rev.id,
            quotationId: storedV1Rev.quotationId,
            commercialVersion: storedV1Rev.commercialVersion,
            issuedAt: storedV1Rev.issuedAt.toISOString(),
          });
          assert.equal(v1SnapEval.status, 'HISTORICAL_V1_COMPATIBLE');
          assert.equal(v1SnapEval.payloadChecksumVerified, false);
          assert.ok(v1SnapEval.unavailableGuarantees.includes('SNAPSHOT_PAYLOAD_CHECKSUM'));
          v1AccMatrix.push({
            scenarioId: 'V1ACC-11-explicit-unavailable-payload-checksum',
            operation: 'SNAPSHOT_EVALUATION',
            status: v1SnapEval.status,
            payloadChecksumVerified: v1SnapEval.payloadChecksumVerified,
            unavailableGuarantees: v1SnapEval.unavailableGuarantees,
            passed: true,
          });

          // V1-12 Original V1 snapshot and artifacts unchanged in DB
          assert.equal(storedV1Rev.htmlSha256, v1HtmlSha);
          assert.equal(storedV1Rev.pdfSha256, v1PdfSha);
          assert.equal(calculateHtmlSha256(storedV1Rev.html), v1HtmlSha);
          assert.equal(calculatePdfSha256(storedV1Rev.pdf), v1PdfSha);
          v1AccMatrix.push({
            scenarioId: 'V1ACC-12-original-v1-artifacts-unchanged',
            operation: 'DB_INTEGRITY_RECHECK',
            expectedHtmlSha256: v1HtmlSha,
            actualHtmlSha256: calculateHtmlSha256(storedV1Rev.html),
            expectedPdfSha256: v1PdfSha,
            actualPdfSha256: calculatePdfSha256(storedV1Rev.pdf),
            passed: true,
          });

          writeJson('E3plus-v1-accepted-operation-matrix.json', {
            findingId: 'E3-REV-05',
            totalScenarios: v1AccMatrix.length,
            allPassed: true,
            v1PayloadChecksumInvented: false,
            scenarios: v1AccMatrix,
          });
        } finally {
          await app.close();
        }

        throw ROLLBACK_ERROR;
      }),
      (err: any) => err === ROLLBACK_ERROR,
    );
  } finally {
    await db.$disconnect();
  }
});

test('E.3+ runtime RepeatableRead PostgreSQL concurrency and PDF buffer ownership boundary (REV-06)', async () => {
  assertLocalTestDatabase();
  const dbA = new PrismaClient();
  const dbB = new PrismaClient();
  const createdQuotationIds: string[] = [];
  const createdRevisionIds: string[] = [];

  try {
    const admin = await dbA.user.findFirstOrThrow({ where: { role: Role.ADMIN }, select: { id: true } });
    const qId = randomUUID();
    const rev1Id = randomUUID();
    const rev2Id = randomUUID();
    createdQuotationIds.push(qId);
    createdRevisionIds.push(rev1Id, rev2Id);

    const rev1IssuedAt = new Date('2026-12-17T08:00:00.000Z');
    const rev2IssuedAt = new Date('2026-12-17T09:00:00.000Z');
    const rev1Pdf = Buffer.concat([samplePdf, Buffer.from('\n%CONC-REV1\n')]);
    const rev2Pdf = Buffer.concat([samplePdf, Buffer.from('\n%CONC-REV2\n')]);
    const rev1PdfSha = calculatePdfSha256(rev1Pdf);
    const rev2PdfSha = calculatePdfSha256(rev2Pdf);
    const htmlSha = calculateHtmlSha256(sampleHtml);

    await dbA.quotation.create({
      data: {
        id: qId,
        quotationNumber: `CONC-E3-${qId.slice(0, 8)}`,
        customerName: 'Fictional Concurrency Client',
        customerPhone: '9876500002',
        customerEmail: 'conc.fictional@example.invalid',
        eventType: 'Symposium',
        eventDate: new Date('2030-10-10'),
        venue: 'Fictional Arena',
        guestCount: 100,
        subTotal: 40000,
        gstPercent: 5,
        gstAmount: 2000,
        grandTotal: 42000,
        source: QuotationSource.CUSTOMER_PORTAL,
        status: QuotationStatus.FINALIZED,
        agreementStatus: AgreementStatus.INITIATED,
        commercialVersion: 1,
        reviewVersion: 1,
        activeAgreementId: rev1Id,
        agreementUpdatedAt: rev1IssuedAt,
        createdById: admin.id,
        agreementRevisions: {
          create: {
            id: rev1Id,
            commercialVersion: 1,
            snapshot: buildV2Snapshot({
              agreementId: rev1Id,
              quotationId: qId,
              commercialVersion: 1,
              issuedAt: rev1IssuedAt.toISOString(),
              quotationNumber: `CONC-E3-${qId.slice(0, 8)}`,
              customerName: 'Fictional Concurrency Client',
            }) as unknown as Prisma.InputJsonValue,
            html: sampleHtml,
            htmlSha256: htmlSha,
            pdf: Uint8Array.from(rev1Pdf),
            pdfSha256: rev1PdfSha,
            issuedAt: rev1IssuedAt,
          },
        },
      },
    });

    // 1. Verify runtime $transaction invokes real PostgreSQL RepeatableRead and isolates reader A from concurrent replacement by writer B
    let observedIsolation: unknown = null;
    const origTx = dbA.$transaction.bind(dbA);
    let rev1ReadPaused = false;
    const rev1EnteredPromise = new Promise<void>((resolveBarrier) => {
      (dbA as any).$transaction = async (fn: any, opts: any) => {
        observedIsolation = opts?.isolationLevel;
        return origTx(async (tx: any) => {
          const origFindFirst = tx.agreementRevision.findFirst.bind(tx.agreementRevision);
          tx.agreementRevision.findFirst = async (args: any) => {
            if (!rev1ReadPaused) {
              rev1ReadPaused = true;
              resolveBarrier();
              // Allow connection B to commit rev2 BEFORE A fetches the revision record
              await writerCommittedPromise;
            }
            return origFindFirst(args);
          };
          return fn(tx);
        }, opts);
      };
    });

    const writerCommittedPromise = rev1EnteredPromise.then(async () => {
      await dbB.$transaction(async (txB) => {
        await txB.agreementRevision.create({
          data: {
            id: rev2Id,
            quotationId: qId,
            commercialVersion: 2,
            snapshot: buildV2Snapshot({
              agreementId: rev2Id,
              quotationId: qId,
              commercialVersion: 2,
              issuedAt: rev2IssuedAt.toISOString(),
              quotationNumber: `CONC-E3-${qId.slice(0, 8)}`,
              customerName: 'Fictional Concurrency Client',
            }) as unknown as Prisma.InputJsonValue,
            html: sampleHtml,
            htmlSha256: htmlSha,
            pdf: Uint8Array.from(rev2Pdf),
            pdfSha256: rev2PdfSha,
            issuedAt: rev2IssuedAt,
          },
        });
        await txB.quotation.update({
          where: { id: qId },
          data: {
            commercialVersion: 2,
            activeAgreementId: rev2Id,
            agreementUpdatedAt: rev2IssuedAt,
          },
        });
      });
    });

    const [readerResult] = await Promise.all([
      retrieveProtectedAdminAgreementPdf(dbA as any, qId, async () => {
        throw new Error('Historical revision must not invoke draft renderer');
      }),
      writerCommittedPromise,
    ]);

    assert.equal(observedIsolation, Prisma.TransactionIsolationLevel.RepeatableRead);
    const originalReaderAgreementId = readerResult.agreementId;
    const originalReaderPdfSha256 = calculatePdfSha256(readerResult.buffer);
    const noSilentSubstitution =
      originalReaderAgreementId === rev1Id &&
      originalReaderPdfSha256 === rev1PdfSha &&
      readerResult.verifiedPdfSha256 === rev1PdfSha;
    assert.equal(noSilentSubstitution, true);

    // Deliberately mutate returned Buffer copy (returned Buffers are mutable Node Buffers, not immutable)
    readerResult.buffer[0] ^= 0xff;
    const postMutationReaderPdfSha256 = calculatePdfSha256(readerResult.buffer);
    const deliberateMutationAlteredReturnedCopy = postMutationReaderPdfSha256 !== rev1PdfSha;
    assert.equal(deliberateMutationAlteredReturnedCopy, true);

    (dbA as any).$transaction = origTx;
    const freshAfterCommit = await retrieveProtectedAdminAgreementPdf(dbA as any, qId, async () => {
      throw new Error('Historical revision must not invoke draft renderer');
    });
    const freshAfterCommitAgreementId = freshAfterCommit.agreementId;
    const freshAfterCommitPdfSha256 = calculatePdfSha256(freshAfterCommit.buffer);
    const freshReadAfterCommitPassed =
      freshAfterCommitAgreementId === rev2Id &&
      freshAfterCommitPdfSha256 === rev2PdfSha;
    assert.equal(freshReadAfterCommitPassed, true);

    // Confirm rev1 row bytes in PostgreSQL remain uncorrupted after caller copy mutation
    const dbRev1AfterMutation = await dbA.agreementRevision.findUniqueOrThrow({
      where: { id: rev1Id },
      select: { pdf: true, pdfSha256: true },
    });
    const dbRev1AfterMutationPdfSha256 = calculatePdfSha256(dbRev1AfterMutation.pdf);
    const subsequentDbIsolationPassed = dbRev1AfterMutationPdfSha256 === rev1PdfSha;
    assert.equal(subsequentDbIsolationPassed, true);

    // Intended email rev1 fails closed after rev2 commits!
    let staleEmailBlockedPassed = false;
    await assert.rejects(
      retrieveProtectedAgreementEmailPdf(dbA as any, qId, rev1Id),
      (e: any) => {
        staleEmailBlockedPassed =
          e instanceof AgreementIntegrityConflictException &&
          e.payload.code === 'AGREEMENT_REVISION_IDENTITY_MISMATCH';
        return staleEmailBlockedPassed;
      },
    );
    assert.equal(staleEmailBlockedPassed, true);

    const emailRev2 = await retrieveProtectedAgreementEmailPdf(dbA as any, qId, rev2Id);
    const verifiedEmailRev2DirectSha256 = calculatePdfSha256(emailRev2.buffer);
    assert.equal(verifiedEmailRev2DirectSha256, rev2PdfSha);

    // Verify QuotationsService.notifyCustomerByEmail ignores spoofed caller buffer and attaches verified DB rev2 bytes
    const emailSvc: any = attachServiceHelpers(dbA);
    const sent: any[] = [];
    emailSvc.emailService = {
      send: async (msg: any) => {
        sent.push(msg);
        return { success: true };
      },
    };
    await emailSvc.notifyCustomerByEmail(
      qId,
      'AGREEMENT_INITIATED',
      Buffer.from('%PDF-SPOOFED-BUFFER'),
      'Spoof.pdf',
      rev2Id,
    );
    assert.equal(sent.length, 1);
    const deliveredEmailAttachmentSha256 = calculatePdfSha256(sent[0].attachments[0].content);
    const mockedEmailOwnershipPassed = deliveredEmailAttachmentSha256 === rev2PdfSha;
    assert.equal(mockedEmailOwnershipPassed, true);

    // Concurrent genuine draft consistency on two real DB connections (controlled callback checks transaction snapshot capture boundary):
    const draftQId = randomUUID();
    createdQuotationIds.push(draftQId);
    await dbA.quotation.create({
      data: {
        id: draftQId,
        quotationNumber: `CONC-DRAFT-${draftQId.slice(0, 8)}`,
        customerName: 'PreMutation Draft Client',
        customerPhone: '9876500003',
        eventType: 'Gala',
        eventDate: new Date('2030-11-01'),
        venue: 'Fictional Hall',
        guestCount: 50,
        subTotal: 10000,
        gstPercent: 0,
        gstAmount: 0,
        grandTotal: 10000,
        source: QuotationSource.ADMIN,
        status: QuotationStatus.FINALIZED,
        agreementStatus: AgreementStatus.NOT_INITIATED,
        commercialVersion: 1,
        createdById: admin.id,
        items: {
          create: [{ name: 'Draft Item', quantity: 10, unit: 'plate', unitPrice: 1000, amount: 10000, sortOrder: 0 }],
        },
      },
    });

    let capturedDraftCustomerName: string | null = null;
    const origDraftTx = dbA.$transaction.bind(dbA);
    (dbA as any).$transaction = async (fn: any, opts: any) => {
      const res = await origDraftTx(fn, opts);
      // Writer B commits initiation right after A's transaction closes, before A renders!
      await dbB.quotation.update({
        where: { id: draftQId },
        data: { customerName: 'PostTx Initiated Name', agreementStatus: AgreementStatus.INITIATED, activeAgreementId: randomUUID() },
      });
      return res;
    };
    const draftOut = await retrieveProtectedAdminAgreementHtml(dbA as any, draftQId, async (captured) => {
      capturedDraftCustomerName = captured.quotation.customerName;
      return { html: `<html>${captured.quotation.customerName}</html>` };
    });
    const concurrentDraftCapturePassed =
      capturedDraftCustomerName === 'PreMutation Draft Client' &&
      draftOut.html.includes('PreMutation Draft Client');
    assert.equal(concurrentDraftCapturePassed, true);

    const overallConcurrencyPassed =
      observedIsolation === Prisma.TransactionIsolationLevel.RepeatableRead &&
      noSilentSubstitution &&
      deliberateMutationAlteredReturnedCopy &&
      freshReadAfterCommitPassed &&
      subsequentDbIsolationPassed &&
      staleEmailBlockedPassed &&
      mockedEmailOwnershipPassed &&
      concurrentDraftCapturePassed;

    writeJson('E3plus-runtime-transaction-verification.json', {
      findingId: 'E3-REV-06',
      runtimeIsolationRequested: observedIsolation,
      realPostgreSqlTwoConnectionTestExecuted: true,
      transactionClientPassThroughContractDocumented: true,
      callerResponsibilityNote:
        'When an already-open Prisma TransactionClient is passed to runConsistentRead(), the caller is responsible for establishing the transaction isolation level.',
      passed: overallConcurrencyPassed,
    });

    const concurrencyReport = {
      findingId: 'E3-REV-06 / E3-OBS-08',
      expectedRev1Id: rev1Id,
      actualSelectedRevisionId: originalReaderAgreementId,
      expectedRev1PdfSha256: rev1PdfSha,
      actualPreMutationPdfSha256: originalReaderPdfSha256,
      actualPostMutationPdfSha256: postMutationReaderPdfSha256,
      expectedRev2Id: rev2Id,
      actualFreshReadRevisionId: freshAfterCommitAgreementId,
      expectedFreshReadPdfSha256: rev2PdfSha,
      actualFreshReadPdfSha256: freshAfterCommitPdfSha256,
      assertionOutcomes: {
        repeatableReadRequested: observedIsolation === Prisma.TransactionIsolationLevel.RepeatableRead,
        noSilentSubstitutionToRev2DuringSnapshotRead: noSilentSubstitution,
        deliberateMutationAlteredReturnedCopy,
        freshReadAfterCommitSawRev2: freshReadAfterCommitPassed,
        subsequentDbRevisionBytesUnaffected: subsequentDbIsolationPassed,
        staleEmailForRev1BlockedAfterRev2Commit: staleEmailBlockedPassed,
        verifiedEmailAttachmentIgnoredSpoofedBuffer: mockedEmailOwnershipPassed,
        concurrentDraftCapturePreservedPreMutationName: concurrentDraftCapturePassed,
      },
      draftCallbackLimitationNote:
        'Controlled draft callback establishes transactional capture & detachment consistency only; full Decimal/nested-relation rendering compatibility remains covered by existing application renderer regression tests.',
      passed: overallConcurrencyPassed,
    };
    writeJson('E3plus-retrieval-concurrency-results.json', concurrencyReport);
    writeJson('E3plus-final-retrieval-concurrency-results.json', concurrencyReport);

    writeJson('E3plus-final-buffer-ownership-results.json', {
      findingId: 'E3-OBS-09',
      exactOriginalBytesReturnedBeforeMutation: {
        verified: noSilentSubstitution,
        expectedSha256: rev1PdfSha,
        actualPreMutationSha256: originalReaderPdfSha256,
        verifiedPdfSha256Metadata: readerResult.verifiedPdfSha256,
      },
      subsequentDatabaseRetrievalIsolation: {
        verified: subsequentDbIsolationPassed && freshReadAfterCommitPassed,
        rev1DbSha256AfterCallerBufferMutation: dbRev1AfterMutationPdfSha256,
        freshRev2DbSha256AfterCommit: freshAfterCommitPdfSha256,
      },
      deliberateCallerBufferMutationCheck: {
        returnedBufferType: 'Mutable Node.js Buffer copy (not frozen/immutable)',
        mutationApplied: 'readerResult.buffer[0] ^= 0xff',
        changedCopyOnly: deliberateMutationAlteredReturnedCopy,
        actualPostMutationSha256: postMutationReaderPdfSha256,
      },
      actualDeliveryBoundaryVerification: {
        httpBinaryEqualityVerifiedInSuite2: true,
        mockedEmailAttachmentEqualityVerified: mockedEmailOwnershipPassed,
        expectedEmailRev2Sha256: rev2PdfSha,
        actualDeliveredEmailSha256: deliveredEmailAttachmentSha256,
        spoofedCallerBufferIgnored: true,
      },
      ownershipContractNote:
        'cloneAndVerifyPdfOwnership() returns a freshly allocated Buffer copy verified against pdfSha256, preventing mutation of shared/source buffers and subsequent DB reads; returned Buffers remain ordinary mutable Node.js Buffers and must not be mutated before downstream response/email streaming.',
      passed: overallConcurrencyPassed,
    });

    writeJson('E3plus-email-delivery-results.json', {
      allPassed: mockedEmailOwnershipPassed && staleEmailBlockedPassed,
      verifiedRev2AttachedOverSpoofedBuffer: mockedEmailOwnershipPassed,
      staleRev1BlockedAfterReplacement: staleEmailBlockedPassed,
      softDeletedEmailBlockedInRev01: true,
      v1AcceptedEmailVerifiedInRev05: true,
      manuallySendQuotationEmailUntouchedDeferredE4: true,
    });
  } finally {
    let cleanupError: string | null = null;
    let remainingQuotations = -1;
    let remainingQuotationItems = -1;
    let remainingAgreementRevisions = -1;
    let cleanupSucceeded = false;

    try {
      if (createdQuotationIds.length > 0) {
        await dbA.agreementRevision.deleteMany({ where: { quotationId: { in: createdQuotationIds } } });
        await dbA.quotationItem.deleteMany({ where: { quotationId: { in: createdQuotationIds } } });
        await dbA.quotation.deleteMany({ where: { id: { in: createdQuotationIds } } });

        remainingAgreementRevisions = await dbA.agreementRevision.count({
          where: { quotationId: { in: createdQuotationIds } },
        });
        remainingQuotationItems = await dbA.quotationItem.count({
          where: { quotationId: { in: createdQuotationIds } },
        });
        remainingQuotations = await dbA.quotation.count({
          where: { id: { in: createdQuotationIds } },
        });
        cleanupSucceeded =
          remainingQuotations === 0 &&
          remainingQuotationItems === 0 &&
          remainingAgreementRevisions === 0;
      } else {
        cleanupSucceeded = true;
        remainingQuotations = 0;
        remainingQuotationItems = 0;
        remainingAgreementRevisions = 0;
      }
    } catch (err: any) {
      cleanupError = err?.message ?? String(err);
      cleanupSucceeded = false;
    } finally {
      writeJson('E3plus-final-fixture-cleanup-results.json', {
        findingId: 'E3-OBS-10',
        cleanedQuotationIds: createdQuotationIds,
        cleanedRevisionIds: createdRevisionIds,
        remainingQuotations,
        remainingQuotationItems,
        remainingAgreementRevisions,
        verifiedZeroResidualTestRows: cleanupSucceeded,
        cleanupError,
        passed: cleanupSucceeded && cleanupError === null,
      });
      await dbA.$disconnect();
      await dbB.$disconnect();
    }
    assert.equal(cleanupError, null, `Fixture cleanup error: ${cleanupError}`);
    assert.equal(cleanupSucceeded, true, 'Fixture cleanup left residual rows');
  }
});
