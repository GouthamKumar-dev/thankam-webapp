import 'reflect-metadata';
import { after, before, test } from 'node:test';
import { strict as assert } from 'node:assert';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { randomUUID } from 'node:crypto';
import { BadRequestException, ConflictException, NotFoundException, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { JwtService } from '@nestjs/jwt';
import { ConfigService } from '@nestjs/config';
import { AgreementStatus, PrismaClient, QuotationStatus, Role } from '@prisma/client';
import { config } from 'dotenv';
import { decode as decodePng, encode as encodePng } from 'fast-png';
import * as jpeg from 'jpeg-js';
import { JwtStrategy } from '../auth/strategies/jwt.strategy';
import { CategoriesService } from '../categories/categories.service';
import { UploadService } from '../upload/upload.service';
import { QuotationsController } from './quotations.controller';
import { QuotationsPublicController } from './quotations-public.controller';
import { QuotationsService } from './quotations.service';
import { QuotationPdfService } from './quotation-pdf.service';
import { calculateHtmlSha256, calculatePdfSha256 } from './agreement-snapshot-integrity';
import {
  evaluatePaymentTerms,
  hasApplicablePaymentTerms,
  resolveApplicableAgreementTerms,
} from './agreement-snapshot-v2';
import { extractPdfStructuredSafe } from './agreement-pdf-image-and-parser';
import { projectCustomerQuotation } from './quotation-customer-presentation';
import { formatInrString } from './quotation-document-tokens';
import {
  cleanupOrphanedReferenceAssetIfUnused,
  finalizeDeferredReferenceAssetCleanup,
  resolvePrivateStoragePath,
  sanitizeAndValidateReferenceImage,
  upsertReferenceImageAssetRecord,
} from './quotation-reference-images';
import {
  captureAuthoritativeInitiationState,
  extractRequiredAssetsFromSnapshotV2,
  persistProtectedInitiationInTransaction,
  prepareAndVerifyCandidateAgreement,
} from './agreement-protected-initiation';
import {
  applyEventQuotationTemplate,
  attachUploadedImageToTemplate,
  createEventQuotationTemplate,
  deleteOrArchiveEventTemplate,
  duplicateEventQuotationTemplate,
  getEventQuotationTemplateById,
  listEventQuotationTemplates,
  readTemplateReferenceImageContent,
  removeTemplateReferenceImage,
  saveQuotationAsEventTemplate,
  updateEventQuotationTemplate,
} from './event-quotation-templates';
import { renderStructuredQuotationHtml } from './quotation-structured-html-renderer';
import { renderStructuredQuotationPdf } from './quotation-structured-pdf-renderer';

config({ path: '.env', quiet: true });

const ROLLBACK = new Error('intentional milestone3 rollback');

let tempRefImageDir = '';
let priorRefImageDir: string | undefined;

before(() => {
  priorRefImageDir = process.env.REFERENCE_IMAGE_DIR;
  tempRefImageDir = fs.mkdtempSync(path.join(os.tmpdir(), 'thankam-m3-ref-imgs-'));
  process.env.REFERENCE_IMAGE_DIR = tempRefImageDir;
});

after(() => {
  if (priorRefImageDir === undefined) {
    delete process.env.REFERENCE_IMAGE_DIR;
  } else {
    process.env.REFERENCE_IMAGE_DIR = priorRefImageDir;
  }
  if (tempRefImageDir && fs.existsSync(tempRefImageDir)) {
    fs.rmSync(tempRefImageDir, { recursive: true, force: true });
  }
});

function assertLocalDevDb() {
  const url = new URL(process.env.DATABASE_URL!);
  assert.ok(['localhost', '127.0.0.1', '::1'].includes(url.hostname), 'Localhost DB required');
  assert.equal(url.pathname, '/thankam_events');
}

function asTxProxy<T extends object>(tx: T): any {
  return new Proxy(tx, {
    get(target, key) {
      if (key === '$transaction') {
        return async (fn: any) => fn(tx);
      }
      return (target as any)[key];
    },
  });
}

function makeWiredService(txOrDb: any, emailCapture: any[] = []): QuotationsService {
  const svc: any = Object.create(QuotationsService.prototype);
  svc.prisma = txOrDb;
  svc.pdfService = new QuotationPdfService();
  svc.workflowGateway = new Proxy({}, { get: () => () => undefined });
  svc.logger = { log: () => undefined, warn: () => undefined, error: () => undefined };
  svc.emailService = {
    send: async (payload: any) => {
      emailCapture.push(payload);
      return { success: true, method: 'M3_TEST_CAPTURE' };
    },
  };
  let seq = 0;
  svc.generateQuotationNumber = async () => `M3-${Date.now()}-${seq++}`;
  return svc as QuotationsService;
}

function withStructuredGate<T>(value: string | undefined, fn: () => Promise<T>): Promise<T> {
  const prior = process.env.QUOTATION_PRESENTATION_FOUNDATION;
  if (value === undefined) delete process.env.QUOTATION_PRESENTATION_FOUNDATION;
  else process.env.QUOTATION_PRESENTATION_FOUNDATION = value;
  return fn().finally(() => {
    if (prior === undefined) delete process.env.QUOTATION_PRESENTATION_FOUNDATION;
    else process.env.QUOTATION_PRESENTATION_FOUNDATION = prior;
  });
}

function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i];
    for (let k = 0; k < 8; k++) {
      c = (c >>> 1) ^ (c & 1 ? 0xedb88320 : 0);
    }
  }
  return (c ^ 0xffffffff) >>> 0;
}

function makePngWithMetadataChunk(width = 32, height = 24, r = 212, g = 175, b = 55): Buffer {
  const data = new Uint8Array(width * height * 4);
  for (let i = 0; i < width * height; i++) {
    data[i * 4] = r;
    data[i * 4 + 1] = g;
    data[i * 4 + 2] = b;
    data[i * 4 + 3] = 255;
  }
  const clean = Buffer.from(encodePng({ width, height, data, channels: 4, depth: 8 }));
  // Inject tEXt GPS/Author metadata chunk right before IEND (last 12 bytes).
  const key = Buffer.from('Comment\0GPS=10.5276N,76.2144E_PrivateCamera');
  const len = Buffer.alloc(4);
  len.writeUInt32BE(key.length, 0);
  const type = Buffer.from('tEXt');
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([type, key])), 0);
  return Buffer.concat([clean.subarray(0, clean.length - 12), len, type, key, crc, clean.subarray(clean.length - 12)]);
}

function makeValidBaselineJpeg(withExifAndComment = false): Buffer {
  const soi = Buffer.from([0xff, 0xd8]);
  const app0 = Buffer.from([
    0xff, 0xe0, 0x00, 0x10,
    0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0x01, 0x00,
    0x00, 0x01, 0x00, 0x01, 0x00, 0x00,
  ]);
  const exifPayload = Buffer.from('Exif\0\0GPS_LAT=9.9312_SECRET_DEVICE');
  const app1Len = Buffer.alloc(2);
  app1Len.writeUInt16BE(exifPayload.length + 2, 0);
  const app1 = Buffer.concat([Buffer.from([0xff, 0xe1]), app1Len, exifPayload]);
  const comPayload = Buffer.from('Internal photographer note');
  const comLen = Buffer.alloc(2);
  comLen.writeUInt16BE(comPayload.length + 2, 0);
  const com = Buffer.concat([Buffer.from([0xff, 0xfe]), comLen, comPayload]);
  const dqt = Buffer.from([0xff, 0xdb, 0x00, 0x43, 0x00, ...Array(64).fill(16)]);
  const sof0 = Buffer.from([0xff, 0xc0, 0x00, 0x0b, 0x08, 0x00, 0x10, 0x00, 0x10, 0x01, 0x01, 0x11, 0x00]);
  const dhtDc = Buffer.from([
    0xff, 0xc4, 0x00, 0x1f, 0x00,
    0, 1, 5, 1, 1, 1, 1, 1, 1, 0, 0, 0, 0, 0, 0, 0,
    0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11,
  ]);
  const dhtAc = Buffer.from([
    0xff, 0xc4, 0x00, 0x19, 0x10,
    0, 2, 1, 3, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0,
    0x00, 0x01, 0x02, 0x03, 0x11, 0x04,
  ]);
  const sos = Buffer.from([0xff, 0xda, 0x00, 0x08, 0x01, 0x01, 0x00, 0x00, 0x3f, 0x00]);
  const entropy = Buffer.from([0x00, 0x00]);
  const eoi = Buffer.from([0xff, 0xd9]);

  return withExifAndComment
    ? Buffer.concat([soi, app0, app1, com, dqt, sof0, dhtDc, dhtAc, sos, entropy, eoi])
    : Buffer.concat([soi, app0, dqt, sof0, dhtDc, dhtAc, sos, entropy, eoi]);
}

function makeFakeMulterFile(buffer: Buffer, mimetype: string, originalname: string): Express.Multer.File {
  return {
    fieldname: 'files',
    originalname,
    encoding: '7bit',
    mimetype,
    size: buffer.length,
    buffer,
    stream: null as any,
    destination: '',
    filename: '',
    path: '',
  };
}

function pdfRunsText(pdf: Buffer): string {
  const parsed = extractPdfStructuredSafe(pdf);
  assert.equal(parsed.readable, true);
  assert.equal(parsed.securityClean, true);
  return parsed.runs.map((r) => r.text).join('\n');
}

// ─── Test 1: Workflow C — Strict Payment Policy Validation, Non-Fallback & Agreement Parity ──────────

test('Milestone 3 Workflow C: Ambiguous Payment Deferral Rejection, Non-Percentage Custom Support, and V1/V2 Parity', async () => {
  const validCompanyDefault = {
    defaultTerms: '50% advance on confirmation, 40% on the event date morning, 10% upon event completion.',
  };

  // All four specific release-blocker false-positive strings MUST fail even when company default exists
  const ambiguousPhrases = [
    'Payment terms to be decided later.',
    'Installments will be discussed later.',
    'Event milestones must be coordinated.',
    'Payment schedule pending confirmation.',
  ];
  for (const phrase of ambiguousPhrases) {
    assert.equal(hasApplicablePaymentTerms(phrase), false, `Must reject broad false positive: ${phrase}`);
    assert.equal(evaluatePaymentTerms(phrase).status, 'AMBIGUOUS_OR_INCOMPLETE');
    assert.throws(
      () =>
        resolveApplicableAgreementTerms(
          { terms: phrase, paymentPolicyMode: null },
          validCompanyDefault,
          { failClosedOnMissing: true },
        ),
      BadRequestException,
      `Must NOT fall back silently to company default for: ${phrase}`,
    );
    assert.throws(
      () =>
        resolveApplicableAgreementTerms(
          { terms: phrase, paymentPolicyMode: 'COMPANY_DEFAULT' },
          validCompanyDefault,
          { failClosedOnMissing: true },
        ),
      BadRequestException,
    );
  }

  // Concrete custom non-percentage arrangement MUST succeed
  const customNonPercent =
    'Rs. 50,000 advance upon booking confirmation; remaining balance payable 2 days prior to the event.';
  assert.equal(hasApplicablePaymentTerms(customNonPercent), true);
  const resolvedNonPercent = resolveApplicableAgreementTerms(
    { terms: customNonPercent, paymentPolicyMode: 'CUSTOM' },
    validCompanyDefault,
    { failClosedOnMissing: true },
  );
  assert.equal(resolvedNonPercent.source, 'SAVED_QUOTATION_TERMS');
  assert.equal(resolvedNonPercent.content, customNonPercent);

  // Incomplete CUSTOM policy (empty or general-only conditions) MUST NOT fall back silently to company default
  assert.throws(
    () =>
      resolveApplicableAgreementTerms(
        { terms: 'Venue electrical power backup by host.', paymentPolicyMode: 'CUSTOM' },
        validCompanyDefault,
        { failClosedOnMissing: true },
      ),
    BadRequestException,
  );

  // Explicit COMPANY_DEFAULT combines valid company default + preserves general contractual conditions
  const resolvedCombined = resolveApplicableAgreementTerms(
    { terms: 'Venue access required 4 hours before event start.', paymentPolicyMode: 'COMPANY_DEFAULT' },
    validCompanyDefault,
    { failClosedOnMissing: true },
  );
  assert.equal(resolvedCombined.source, 'EXPLICIT_APPROVED_TERMS');
  assert.ok(resolvedCombined.content.includes('50% advance on confirmation'));
  assert.ok(resolvedCombined.content.includes('Venue access required 4 hours before event start.'));

  // Ambiguous company default rejected when COMPANY_DEFAULT selected
  assert.throws(
    () =>
      resolveApplicableAgreementTerms(
        { terms: '', paymentPolicyMode: 'COMPANY_DEFAULT' },
        { defaultTerms: 'Payment schedule pending confirmation.' },
        { failClosedOnMissing: true },
      ),
    BadRequestException,
  );

  // Runtime DB test: Legacy V1 and Structured V2 block missing/ambiguous payment terms AND preserve issued wording after settings edit
  assertLocalDevDb();
  const db = new PrismaClient();
  try {
    await assert.rejects(
      db.$transaction(async (tx) => {
        const admin = await tx.user.findFirstOrThrow({ where: { role: Role.ADMIN }, select: { id: true } });
        const svc = makeWiredService(asTxProxy(tx));
        const companyRow = await tx.setting.findUnique({ where: { key: 'company' } });

        // Temporarily override company settings inside rollback transaction to blank so default cannot rescue
        if (companyRow) {
          await tx.setting.update({
            where: { key: 'company' },
            data: { value: { ...(companyRow.value as any), defaultTerms: 'Venue gates close at 11 PM.' } },
          });
        }

        // Legacy V1 with ambiguous payment text MUST fail initiation
        const v1Legacy = await svc.create(
          {
            customerName: 'V1 Blocked Client',
            customerPhone: '9895111001',
            customerEmail: 'v1@example.invalid',
            eventDate: '2031-03-10',
            eventType: 'Engagement',
            venue: 'Lotus Hall',
            guestCount: 100,
            gstPercent: 5,
            terms: 'Installments will be discussed later.',
            items: [{ name: 'Buffet Dinner', pricingKind: 'ITEM', quantity: 100, unit: 'plates', unitPrice: 400 }],
          } as any,
          admin.id,
        );
        await tx.quotation.update({
          where: { id: v1Legacy.id },
          data: { status: QuotationStatus.FINALIZED, source: 'CUSTOMER_PORTAL', requestStatus: 'CONVERTED' },
        });
        await assert.rejects(svc.initiateAgreement(v1Legacy.id), BadRequestException);

        // Structured V2 with valid company default restored + custom non-percentage payment override
        if (companyRow) {
          await tx.setting.update({
            where: { key: 'company' },
            data: { value: companyRow.value as any },
          });
        }

        await withStructuredGate('true', async () => {
          const customTerms =
            'Rs. 25,000 booking advance upon confirmation; remaining balance payable on event date morning.';
          const v2Quote = await svc.create(
            {
              presentationSchemaVersion: 1,
              customerName: 'V2 NonPercent Payment Client',
              customerPhone: '9895111002',
              customerEmail: 'v2@example.invalid',
              eventDate: '2031-04-12',
              eventType: 'Wedding',
              venue: 'Grand Pavilion',
              guestCount: 150,
              gstPercent: 5,
              paymentPolicyMode: 'CUSTOM',
              terms: customTerms,
              presentationSections: [{ clientId: 'sec1', parentId: null, title: 'Services', sortOrder: 0 }],
              items: [
                {
                  clientId: 'it1',
                  name: 'Stage Mandapam',
                  pricingKind: 'SERVICE',
                  quantity: 1,
                  unit: 'setup',
                  unitPrice: 75000,
                  sectionId: 'sec1',
                  presentationSortOrder: 0,
                },
              ],
            } as any,
            admin.id,
          );

          // Policy evaluator endpoint parity check
          const badEval = await svc.evaluateQuotationPaymentPolicy({
            paymentPolicyMode: 'CUSTOM',
            terms: 'Event milestones must be coordinated.',
          });
          assert.equal(badEval.valid, false);
          assert.ok(badEval.blockingReason);

          await tx.quotation.update({
            where: { id: v2Quote.id },
            data: { status: QuotationStatus.FINALIZED, source: 'CUSTOMER_PORTAL', requestStatus: 'CONVERTED' },
          });

          const initRes = await svc.initiateAgreement(v2Quote.id);
          const rev = await tx.agreementRevision.findUniqueOrThrow({ where: { id: initRes.agreementId } });
          const origHtmlSha = rev.htmlSha256;
          const origPdfSha = rev.pdfSha256;

          assert.ok(rev.html.includes('Rs. 25,000 booking advance upon confirmation'));
          const pdfTxt = pdfRunsText(Buffer.from(rev.pdf));
          assert.ok(pdfTxt.includes('Rs. 25,000 booking advance upon confirmation'));

          // Mutate company settings afterward -> historical agreement MUST remain completely untouched
          if (companyRow) {
            await tx.setting.update({
              where: { key: 'company' },
              data: { value: { ...(companyRow.value as any), defaultTerms: '100% payable upfront.' } },
            });
          }
          const histHtml = await svc.getAgreementHtml(v2Quote.id);
          const histPdf = await svc.generatePdfStream(v2Quote.id, 'AGREEMENT');
          assert.equal(calculateHtmlSha256(histHtml.html), origHtmlSha);
          assert.equal(calculatePdfSha256(histPdf.buffer), origPdfSha);
        });

        throw ROLLBACK;
      }),
      (err) => err === ROLLBACK,
    );
  } finally {
    await db.$disconnect();
  }
});

// ─── Test 2: Reference Image Security, Validation, Stripping, RBAC, Locking & Version Bumps ─────

test('Milestone 3 Security & Workflow A: Validation, EXIF/tEXt Stripping, Private Streaming, RBAC, Locks & Fail-Closed Upload', async () => {
  // 1. Metadata stripping & pixel integrity checks (PNG + JPEG)
  const rawPngWithExif = makePngWithMetadataChunk(32, 24);
  assert.ok(rawPngWithExif.includes(Buffer.from('GPS=10.5276N')));
  const cleanPng = sanitizeAndValidateReferenceImage(rawPngWithExif, 'image/png', 'stage.png');
  assert.equal(cleanPng.mimeType, 'image/png');
  assert.equal(cleanPng.width, 32);
  assert.equal(cleanPng.height, 24);
  assert.equal(cleanPng.bytes.includes(Buffer.from('GPS=10.5276N')), false);
  const decodedPng = decodePng(cleanPng.bytes);
  assert.equal(decodedPng.width, 32);
  assert.equal(decodedPng.height, 24);

  const rawJpegWithExif = makeValidBaselineJpeg(true);
  assert.ok(rawJpegWithExif.includes(Buffer.from('GPS_LAT=9.9312_SECRET_DEVICE')));
  assert.ok(rawJpegWithExif.includes(Buffer.from('Internal photographer note')));
  const cleanJpeg = sanitizeAndValidateReferenceImage(rawJpegWithExif, 'image/jpeg', 'mandap.jpg');
  assert.equal(cleanJpeg.mimeType, 'image/jpeg');
  assert.equal(cleanJpeg.width, 16);
  assert.equal(cleanJpeg.height, 16);
  assert.equal(cleanJpeg.bytes.includes(Buffer.from('GPS_LAT')), false);
  assert.equal(cleanJpeg.bytes.includes(Buffer.from('Internal photographer note')), false);

  // 2. Malicious / malformed / bomb / SVG / WebP / HTML rejections
  assert.throws(() => sanitizeAndValidateReferenceImage(Buffer.from('MZ\x90\x00executable'), 'image/png', 'evil.png'), BadRequestException);
  assert.throws(() => sanitizeAndValidateReferenceImage(Buffer.from('\x7fELF\x02\x01'), 'image/jpeg', 'elf.jpg'), BadRequestException);
  assert.throws(() => sanitizeAndValidateReferenceImage(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"></svg>'), 'image/svg+xml', 'x.svg'), BadRequestException);
  assert.throws(() => sanitizeAndValidateReferenceImage(Buffer.from('<html><script>alert(1)</script></html>'), 'image/png', 'x.html'), BadRequestException);
  assert.throws(() => sanitizeAndValidateReferenceImage(Buffer.from('RIFF\x00\x00\x00\x00WEBP'), 'image/webp', 'x.webp'), BadRequestException);
  assert.throws(() => sanitizeAndValidateReferenceImage(Buffer.from('0123456789abcdef'), 'image/png', 'bad.png'), BadRequestException);
  assert.throws(() => sanitizeAndValidateReferenceImage(rawJpegWithExif.subarray(0, 60), 'image/jpeg', 'trunc.jpg'), BadRequestException);

  // Decompression bomb (> 4096px SOF0)
  const bombJpeg = Buffer.from(makeValidBaselineJpeg(false));
  const sofIdx = bombJpeg.indexOf(Buffer.from([0xff, 0xc0]));
  bombJpeg.writeUInt16BE(5000, sofIdx + 5); // width=5000
  assert.throws(() => sanitizeAndValidateReferenceImage(bombJpeg, 'image/jpeg', 'bomb.jpg'), BadRequestException);

  // UploadService.isFileInUse fail-closed check on DB error + sourceMediaId reference protection
  const failClosedUploadSvc = new UploadService({
    media: { findMany: async () => { throw new Error('Simulated DB error'); } },
    item: { count: async () => 0 },
    category: { count: async () => 0 },
    websiteReview: { count: async () => 0 },
  } as any);
  assert.equal(await failClosedUploadSvc.isFileInUse('any.png'), true);

  const assetProtectedUploadSvc = new UploadService({
    media: { findMany: async () => [{ id: 'm1' }] },
    item: { count: async () => 0 },
    category: { count: async () => 0 },
    websiteReview: { count: async () => 0 },
    referenceImageAsset: { count: async () => 1 },
  } as any);
  assert.equal(await assetProtectedUploadSvc.isFileInUse('gallery-photo.png'), true);

  // When 0 references exist everywhere, returns false cleanly
  const unusedUploadSvc = new UploadService({
    media: { findMany: async () => [] },
    item: { count: async () => 0 },
    category: { count: async () => 0 },
    websiteReview: { count: async () => 0 },
    referenceImageAsset: { count: async () => 0 },
  } as any);
  assert.equal(await unusedUploadSvc.isFileInUse('unused.png'), false);

  // 3. Database & HTTP integration checks inside rollback tx
  assertLocalDevDb();
  const db = new PrismaClient();
  try {
    await assert.rejects(
      db.$transaction(async (tx) => {
        const admin = await tx.user.findFirstOrThrow({ where: { role: Role.ADMIN }, select: { id: true } });
        const svc = makeWiredService(asTxProxy(tx));
        const phone = '9895222001';

        await withStructuredGate('true', async () => {
          const quoteA = await svc.create(
            {
              presentationSchemaVersion: 1,
              customerName: 'Image Security Client A',
              customerPhone: phone,
              customerEmail: 'img-a@example.invalid',
              eventDate: '2031-05-15',
              eventType: 'Wedding',
              venue: 'Backwater Resort',
              guestCount: 200,
              gstPercent: 5,
              paymentPolicyMode: 'COMPANY_DEFAULT',
              presentationSections: [{ clientId: 'secA', parentId: null, title: 'Decor & Stage', sortOrder: 0 }],
              items: [
                {
                  clientId: 'itemA',
                  name: 'Floral Arch',
                  pricingKind: 'SERVICE',
                  quantity: 1,
                  unit: 'arch',
                  unitPrice: 35000,
                  sectionId: 'secA',
                  presentationSortOrder: 0,
                  serviceDetails: {
                    schemaVersion: 1,
                    description: 'Natural jasmine floral arch',
                    specifications: [],
                    components: [],
                    inclusions: [],
                    exclusions: [],
                    customerNotes: null,
                  },
                },
              ],
            } as any,
            admin.id,
          );

          const quoteB = await svc.create(
            {
              presentationSchemaVersion: 1,
              customerName: 'Other Client B',
              customerPhone: '9895222002',
              eventDate: '2031-05-16',
              eventType: 'Reception',
              venue: 'City Center',
              guestCount: 80,
              gstPercent: 5,
              presentationSections: [{ clientId: 'secB', parentId: null, title: 'Other Scope', sortOrder: 0 }],
              items: [{ clientId: 'itemB', name: 'LED Wall', pricingKind: 'SERVICE', quantity: 1, unit: 'set', unitPrice: 12000, sectionId: 'secB' }],
            } as any,
            admin.id,
          );

          const loadedA = await tx.quotation.findUniqueOrThrow({
            where: { id: quoteA.id },
            include: { sections: true, items: true },
          });
          const secAId = loadedA.sections[0].id;
          const itemAId = loadedA.items[0].id;
          const loadedB = await tx.quotation.findUniqueOrThrow({
            where: { id: quoteB.id },
            include: { sections: true },
          });
          const baseTotal = String(loadedA.grandTotal);
          const baseSubtotal = String(loadedA.subTotal);

          // Cross-quotation attachment attempt MUST fail
          await assert.rejects(
            svc.uploadQuotationReferenceImages(quoteA.id, admin.id, {
              targetType: 'SECTION',
              targetId: loadedB.sections[0].id,
              files: [makeFakeMulterFile(rawPngWithExif, 'image/png', 'cross.png')],
            }),
            BadRequestException,
          );

          // Caption XSS/URL rejection
          await assert.rejects(
            svc.uploadQuotationReferenceImages(quoteA.id, admin.id, {
              targetType: 'SECTION',
              targetId: secAId,
              caption: '<script>alert(1)</script>',
              files: [makeFakeMulterFile(rawPngWithExif, 'image/png', 'xss.png')],
            }),
            BadRequestException,
          );
          await assert.rejects(
            svc.uploadQuotationReferenceImages(quoteA.id, admin.id, {
              targetType: 'SECTION',
              targetId: secAId,
              caption: 'See https://evil.example/payload',
              files: [makeFakeMulterFile(rawPngWithExif, 'image/png', 'url.png')],
            }),
            BadRequestException,
          );

          // Default visibility is INTERNAL (false) and does NOT bump commercialVersion/reviewVersion
          const internalUpload = await svc.uploadQuotationReferenceImages(quoteA.id, admin.id, {
            targetType: 'SECTION',
            targetId: secAId,
            caption: 'Internal rigging blueprint',
            files: [makeFakeMulterFile(rawPngWithExif, 'image/png', 'internal-stage.png')],
          });
          assert.equal(internalUpload.length, 1);
          assert.equal(internalUpload[0].isCustomerVisible, false);

          let afterInternal = await tx.quotation.findUniqueOrThrow({ where: { id: quoteA.id } });
          assert.equal(afterInternal.commercialVersion, 1);
          assert.equal(afterInternal.reviewVersion, 1);

          // Customer-visible image upload BUMPS both commercialVersion and reviewVersion
          const visibleUpload = await svc.uploadQuotationReferenceImages(quoteA.id, admin.id, {
            targetType: 'ITEM',
            targetId: itemAId,
            caption: 'Approved floral arch reference',
            isCustomerVisible: true,
            files: [makeFakeMulterFile(rawJpegWithExif, 'image/jpeg', 'floral-arch.jpg')],
          });
          assert.equal(visibleUpload.length, 1);
          assert.equal(visibleUpload[0].isCustomerVisible, true);

          let afterVisible = await tx.quotation.findUniqueOrThrow({ where: { id: quoteA.id } });
          assert.equal(afterVisible.commercialVersion, 2);
          assert.equal(afterVisible.reviewVersion, 2);
          assert.equal(String(afterVisible.grandTotal), baseTotal);
          assert.equal(String(afterVisible.subTotal), baseSubtotal);

          // Internal caption update leaves versions at 2
          await svc.updateReferenceImage(quoteA.id, internalUpload[0].id, {
            caption: 'Updated internal rigging note',
          });
          const afterInternalEdit = await tx.quotation.findUniqueOrThrow({ where: { id: quoteA.id } });
          assert.equal(afterInternalEdit.commercialVersion, 2);
          assert.equal(afterInternalEdit.reviewVersion, 2);

          // Portal projection excludes internal images and exposes only customer-visible image
          await tx.quotation.update({
            where: { id: quoteA.id },
            data: { status: QuotationStatus.FINALIZED, source: 'CUSTOMER_PORTAL', requestStatus: 'CONVERTED' },
          });
          const portalDetail: any = await svc.getMyPortalQuotationById(phone, quoteA.id);
          const allPortalImageIds = (portalDetail.referenceImages ?? []).map((img: any) => img.id);
          assert.equal(allPortalImageIds.includes(internalUpload[0].id), false);
          assert.equal(allPortalImageIds.includes(visibleUpload[0].id), true);

          // Finalized quotation rejects image edits/deletions with 409 Conflict
          await assert.rejects(
            svc.updateReferenceImage(quoteA.id, visibleUpload[0].id, { caption: 'Tamper' }),
            ConflictException,
          );
          await assert.rejects(svc.deleteReferenceImage(quoteA.id, visibleUpload[0].id), ConflictException);

          // Real Express HTTP RBAC check for private streaming & template access
          const secret = 'm3-test-jwt-secret';
          const portalSecret = 'm3-portal-jwt-secret';
          const jwt = new JwtService();
          const mod = await Test.createTestingModule({
            controllers: [QuotationsController, QuotationsPublicController],
            providers: [
              JwtStrategy,
              { provide: JwtService, useValue: jwt },
              {
                provide: ConfigService,
                useValue: {
                  getOrThrow: (k: string) => (k === 'JWT_ACCESS_SECRET' ? secret : portalSecret),
                  get: (k: string) => (k === 'CUSTOMER_PORTAL_JWT_SECRET' ? portalSecret : undefined),
                },
              },
              { provide: QuotationsService, useValue: svc },
              { provide: CategoriesService, useValue: { findPublicTree: async () => [] } },
            ],
          }).compile();
          const app = mod.createNestApplication();
          app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));
          await app.listen(0, '127.0.0.1');
          try {
            const addr = app.getHttpServer().address();
            const baseUrl = `http://127.0.0.1:${addr.port}`;
            const adminToken = jwt.sign({ sub: admin.id, email: 'admin@thankam.test', role: Role.ADMIN }, { secret });
            const staffToken = jwt.sign({ sub: 'staff-1', email: 'staff@thankam.test', role: Role.STAFF }, { secret });
            const portalTokenA = jwt.sign({ phone, type: 'customer_portal' }, { secret: portalSecret });
            const portalTokenOther = jwt.sign({ phone: '9895222002', type: 'customer_portal' }, { secret: portalSecret });

            // Admin route unauthenticated -> 401; STAFF -> 403; ADMIN -> 200 (internal & visible)
            assert.equal((await fetch(`${baseUrl}/quotations/${quoteA.id}/reference-images/${internalUpload[0].id}/content`)).status, 401);
            assert.equal(
              (
                await fetch(`${baseUrl}/quotations/${quoteA.id}/reference-images/${internalUpload[0].id}/content`, {
                  headers: { Authorization: `Bearer ${staffToken}` },
                })
              ).status,
              403,
            );
            const adminInternalRes = await fetch(
              `${baseUrl}/quotations/${quoteA.id}/reference-images/${internalUpload[0].id}/content`,
              { headers: { Authorization: `Bearer ${adminToken}` } },
            );
            assert.equal(adminInternalRes.status, 200);
            assert.equal(adminInternalRes.headers.get('content-type'), 'image/png');
            assert.equal(adminInternalRes.headers.get('cache-control'), 'private, no-store');

            // Portal route: unauthenticated -> 401, internal image for owner -> 404, wrong customer -> 404, visible image for owner -> 200 JPEG
            assert.equal((await fetch(`${baseUrl}/portal/quotations/my/${quoteA.id}/reference-images/${visibleUpload[0].id}/content`)).status, 401);
            assert.equal(
              (
                await fetch(`${baseUrl}/portal/quotations/my/${quoteA.id}/reference-images/${internalUpload[0].id}/content`, {
                  headers: { Authorization: `Bearer ${portalTokenA}` },
                })
              ).status,
              404,
            );
            assert.equal(
              (
                await fetch(`${baseUrl}/portal/quotations/my/${quoteA.id}/reference-images/${visibleUpload[0].id}/content`, {
                  headers: { Authorization: `Bearer ${portalTokenOther}` },
                })
              ).status,
              404,
            );
            const portalVisibleRes = await fetch(
              `${baseUrl}/portal/quotations/my/${quoteA.id}/reference-images/${visibleUpload[0].id}/content`,
              { headers: { Authorization: `Bearer ${portalTokenA}` } },
            );
            assert.equal(portalVisibleRes.status, 200);
            assert.equal(portalVisibleRes.headers.get('content-type'), 'image/jpeg');
            const receivedBytes = Buffer.from(await portalVisibleRes.arrayBuffer());
            assert.equal(receivedBytes.length, cleanJpeg.byteSize);

            // Event template endpoint requires ADMIN
            assert.equal(
              (await fetch(`${baseUrl}/quotations/event-templates`, { headers: { Authorization: `Bearer ${staffToken}` } })).status,
              403,
            );
            assert.equal(
              (await fetch(`${baseUrl}/quotations/event-templates`, { headers: { Authorization: `Bearer ${adminToken}` } })).status,
              200,
            );
          } finally {
            await app.close();
          }
        });

        throw ROLLBACK;
      }),
      (err) => err === ROLLBACK,
    );
  } finally {
    await db.$disconnect();
  }
});

// ─── Test 3: Quotation HTML/PDF Images, Agreement V2 Missing-Asset 409 & Immutable Preservation ──

test('Milestone 3 Workflow A & D: Quotation HTML/PDF Images, Agreement V2 Initiation Asset Check, and Immutable Agreement Preservation', async () => {
  assertLocalDevDb();
  const db = new PrismaClient();

  try {
    await assert.rejects(
      db.$transaction(async (tx) => {
        const admin = await tx.user.findFirstOrThrow({ where: { role: Role.ADMIN }, select: { id: true } });
        const svc = makeWiredService(asTxProxy(tx));
        const phone = '9895444001';

        await withStructuredGate('true', async () => {
          const quote = await svc.create(
            {
              presentationSchemaVersion: 1,
              customerName: 'Document Parity Wedding Client',
              customerPhone: phone,
              customerEmail: 'doc-parity@example.invalid',
              eventDate: '2031-07-20',
              eventType: 'Wedding',
              venue: 'Bolgatty Palace',
              guestCount: 250,
              gstPercent: 5,
              paymentPolicyMode: 'COMPANY_DEFAULT',
              presentationSections: [
                { clientId: 'sMain', parentId: null, title: 'Catering & Decor', sortOrder: 0 },
              ],
              items: [
                {
                  clientId: 'iDecor',
                  name: 'Kalyana Mandapam Stage',
                  pricingKind: 'SERVICE',
                  quantity: 1,
                  unit: 'setup',
                  unitPrice: 85000,
                  sectionId: 'sMain',
                  presentationSortOrder: 0,
                  serviceDetails: {
                    schemaVersion: 1,
                    description: 'Traditional wooden pillar stage with floral garlands',
                    specifications: [],
                    components: [],
                    inclusions: [],
                    exclusions: [],
                    customerNotes: null,
                  },
                },
              ],
            } as any,
            admin.id,
          );

          const fullQuote = await tx.quotation.findUniqueOrThrow({
            where: { id: quote.id },
            include: { sections: true, items: true },
          });

          const [internalImg] = await svc.uploadQuotationReferenceImages(quote.id, admin.id, {
            targetType: 'SECTION',
            targetId: fullQuote.sections[0].id,
            caption: 'PRIVATE BACKSTAGE LAYOUT',
            isCustomerVisible: false,
            files: [makeFakeMulterFile(makePngWithMetadataChunk(32, 24), 'image/png', 'private.png')],
          });

          const [visibleImg1] = await svc.uploadQuotationReferenceImages(quote.id, admin.id, {
            targetType: 'SECTION',
            targetId: fullQuote.sections[0].id,
            caption: 'Customer Approved Lawn Canopy',
            isCustomerVisible: true,
            files: [makeFakeMulterFile(makePngWithMetadataChunk(48, 32, 27, 54, 93), 'image/png', 'canopy.png')],
          });

          const [visibleImg2] = await svc.uploadQuotationReferenceImages(quote.id, admin.id, {
            targetType: 'ITEM',
            targetId: fullQuote.items[0].id,
            caption: 'Mandapam Floral Finish',
            isCustomerVisible: true,
            files: [makeFakeMulterFile(makeValidBaselineJpeg(false), 'image/jpeg', 'mandap.jpg')],
          });

          assert.ok(internalImg.id && visibleImg1.id && visibleImg2.id);

          // Render Quotation HTML & PDF -> internal caption absent, customer-visible captions & PNG/JPEG present
          const quoteHtml = (await svc.getPrintableHtml(quote.id)).html;
          assert.ok(quoteHtml.includes('Customer Approved Lawn Canopy'));
          assert.ok(quoteHtml.includes('Mandapam Floral Finish'));
          assert.equal(quoteHtml.includes('PRIVATE BACKSTAGE LAYOUT'), false);

          const quotePdf = await svc.generatePdfStream(quote.id, 'QUOTATION');
          const quotePdfParsed = extractPdfStructuredSafe(quotePdf.buffer);
          assert.equal(quotePdfParsed.readable, true);
          assert.equal(quotePdfParsed.securityClean, true);
          const quotePdfText = quotePdfParsed.runs.map((r) => r.text).join('\n');
          assert.ok(quotePdfText.includes('Customer Approved Lawn Canopy'));
          assert.ok(quotePdfText.includes('Mandapam Floral Finish'));
          assert.equal(quotePdfText.includes('PRIVATE BACKSTAGE LAYOUT'), false);
          assert.ok(quotePdfParsed.imagePlacements.length >= 2, 'Quotation PDF must embed both visible PNG and JPEG reference images');

          // Finalize quotation
          await tx.quotation.update({
            where: { id: quote.id },
            data: { status: QuotationStatus.FINALIZED, source: 'CUSTOMER_PORTAL', requestStatus: 'CONVERTED' },
          });

          // Simulate missing disk file before agreement initiation -> MUST block fail-closed with 409 ConflictException!
          const asset2 = await tx.referenceImageAsset.findUniqueOrThrow({ where: { id: visibleImg2.assetId } });
          const diskPath2 = path.resolve(tempRefImageDir, asset2.storageKey);
          const backupBytes = fs.readFileSync(diskPath2);
          fs.unlinkSync(diskPath2);
          await assert.rejects(svc.initiateAgreement(quote.id), ConflictException);

          // Restore disk file and initiate V2 agreement
          fs.writeFileSync(diskPath2, backupBytes);
          const initiated = await svc.initiateAgreement(quote.id);
          const rev = await tx.agreementRevision.findUniqueOrThrow({ where: { id: initiated.agreementId } });
          const origHtmlSha = rev.htmlSha256;
          const origPdfSha = rev.pdfSha256;

          const revAssets = await tx.agreementRevisionAsset.findMany({ where: { agreementRevisionId: rev.id } });
          assert.equal(revAssets.length, 2, 'Only customer-visible assets must be pinned via AgreementRevisionAsset');

          assert.ok(rev.html.includes('Customer Approved Lawn Canopy'));
          assert.ok(rev.html.includes('Mandapam Floral Finish'));
          assert.equal(rev.html.includes('PRIVATE BACKSTAGE LAYOUT'), false);

          const agrPdfParsed = extractPdfStructuredSafe(Buffer.from(rev.pdf));
          const agrPdfText = agrPdfParsed.runs.map((r) => r.text).join('\n');
          assert.ok(agrPdfText.includes('Customer Approved Lawn Canopy'));
          assert.ok(agrPdfText.includes('Mandapam Floral Finish'));
          assert.equal(agrPdfText.includes('PRIVATE BACKSTAGE LAYOUT'), false);

          // Customer accepts V2 agreement
          const latestQ = await tx.quotation.findUniqueOrThrow({ where: { id: quote.id } });
          await svc.acceptMyPortalAgreement(phone, quote.id, rev.id, latestQ.commercialVersion);

          // Save accepted quotation as template, then delete template + duplicate quotation and remove draft copy images
          const tpl = await svc.saveQuotationAsTemplate(quote.id, { name: 'Wedding Canopy Template' }, admin.id);
          const dup = await svc.duplicate(quote.id, admin.id);
          const dupFull = await tx.quotation.findUniqueOrThrow({
            where: { id: dup.id },
            include: { referenceImages: true },
          });
          assert.equal(dupFull.referenceImages.length, 3, 'Duplicate quotation preserves copied reference images');
          for (const dImg of dupFull.referenceImages) {
            await svc.deleteReferenceImage(dup.id, dImg.id);
          }
          await svc.deleteEventTemplate(tpl.id);

          // Pinned assets referenced by AgreementRevisionAsset MUST remain intact on disk and DB!
          const stillPinned1 = await tx.referenceImageAsset.findUnique({ where: { id: visibleImg1.assetId } });
          const stillPinned2 = await tx.referenceImageAsset.findUnique({ where: { id: visibleImg2.assetId } });
          assert.ok(stillPinned1 && stillPinned2, 'Pinned assets must NOT be deleted when draft copies/templates are removed');
          assert.equal(fs.existsSync(diskPath2), true, 'Pinned physical asset file must remain on disk');

          const histHtml = await svc.getMyPortalAgreementHtml(phone, quote.id);
          const histPdf = await svc.generatePortalPdfStream(phone, quote.id, 'AGREEMENT');
          assert.equal(calculateHtmlSha256(histHtml.html), origHtmlSha);
          assert.equal(calculatePdfSha256(histPdf.buffer), origPdfSha);
        });

        throw ROLLBACK;
      }),
      (err) => err === ROLLBACK,
    );
  } finally {
    await db.$disconnect();
  }
});

// ─── Test 4: Workflow B & D — Reusable Event Quotation Templates, PII Scrub, Scaling & Feature Gate ─

test('Milestone 3 Workflow B & D: Event Quotation Templates, Zero PII/Notes Leak, Remapped Independent Copies, Missing Item Warnings & Feature Gate', async () => {
  assertLocalDevDb();
  const db = new PrismaClient();

  try {
    await assert.rejects(
      db.$transaction(async (tx) => {
        const admin = await tx.user.findFirstOrThrow({ where: { role: Role.ADMIN }, select: { id: true } });
        const svc = makeWiredService(asTxProxy(tx));

        // Feature gate OFF rejects template creation
        await withStructuredGate(undefined, async () => {
          await assert.rejects(
            svc.listEventTemplates({}),
            BadRequestException,
          );
          await assert.rejects(
            svc.createEventTemplate({ name: 'Blocked Gate', items: [{ name: 'Stage', pricingKind: 'SERVICE', quantity: 1, unitPrice: 1000 }] }, admin.id),
            BadRequestException,
          );
        });

        await withStructuredGate('true', async () => {
          // Pick two real active catalog items (so we can verify unavailability warning safely in rollback tx)
          const activeItems = await tx.item.findMany({ where: { isActive: true }, take: 2, orderBy: { id: 'asc' } });
          assert.ok(activeItems.length >= 2);
          const permItem = activeItems[0];
          const unavailableCandidate = activeItems[1];

          const secretPiiName = 'SECRET_PII_CUSTOMER_AISHWARYA';
          const secretPiiPhone = '9998887776';
          const secretPiiEmail = 'aishwarya.secret@example.invalid';
          const secretVenue = 'SECRET_VENUE_KUMBAKONAM_MANOR';
          const secretPrivateNote = 'PRIVATE_STAFF_COST_MARGIN_ONLY_3500';
          const secretGroupId = randomUUID();

          const srcQuote = await svc.create(
            {
              presentationSchemaVersion: 1,
              customerName: secretPiiName,
              customerPhone: secretPiiPhone,
              customerEmail: secretPiiEmail,
              customerAddress: 'Private Street 42, Kochi',
              eventDate: '2032-11-28',
              eventType: 'Wedding',
              venue: secretVenue,
              guestCount: 200,
              discountAmount: 2000,
              extraChargesAmount: 1500,
              gstPercent: 5,
              notes: 'Client wants vegetarian dining floor separate.',
              privateOperationalNotes: secretPrivateNote,
              paymentPolicyMode: 'COMPANY_DEFAULT',
              presentationSections: [
                { clientId: 's_cat', parentId: null, title: 'Wedding Sadya', sortOrder: 0 },
                { clientId: 's_sub', parentId: 's_cat', title: 'Main Curries', sortOrder: 1 },
                { clientId: 's_dec', parentId: null, title: 'Stage & Decor', sortOrder: 2 },
              ],
              items: [
                {
                  clientId: 'g1',
                  name: 'Royal Sadya Package',
                  pricingKind: 'GROUP',
                  pricingGroupId: secretGroupId,
                  groupPricingMode: 'PER_PERSON',
                  quantity: 200,
                  unit: 'plates',
                  unitPrice: 650,
                  sectionId: 's_cat',
                  presentationSortOrder: 0,
                },
                {
                  clientId: 'd1',
                  itemId: permItem.id,
                  name: permItem.name,
                  pricingKind: 'GROUP_DISH',
                  pricingGroupId: secretGroupId,
                  quantity: 0,
                  unit: 'plates',
                  unitPrice: 0,
                  sectionId: 's_sub',
                  presentationSortOrder: 0,
                },
                {
                  clientId: 'sv1',
                  itemId: unavailableCandidate.id,
                  name: unavailableCandidate.name,
                  pricingKind: 'SERVICE',
                  quantity: 1,
                  unit: 'setup',
                  unitPrice: 25000,
                  sectionId: 's_dec',
                  presentationSortOrder: 0,
                  serviceDetails: {
                    schemaVersion: 1,
                    description: 'Floral welcome entrance arch',
                    specifications: [{ label: 'Width', value: '18 ft' }],
                    components: [{ name: 'Jasmine Garlands', quantity: '20', unit: 'strands', description: 'Fresh morning harvest', notes: 'Delivered at 6 AM' }],
                    inclusions: ['Installation', 'Dismantling'],
                    exclusions: ['Generator backup'],
                    customerNotes: 'Requires 2 hours pre-event access',
                  },
                  privateOperationalNotes: secretPrivateNote,
                },
              ],
            } as any,
            admin.id,
          );

          const fullSrc = await tx.quotation.findUniqueOrThrow({
            where: { id: srcQuote.id },
            include: { sections: true },
          });
          await svc.uploadQuotationReferenceImages(srcQuote.id, admin.id, {
            targetType: 'SECTION',
            targetId: fullSrc.sections.find((s) => s.title === 'Stage & Decor')!.id,
            caption: 'Template Arch Inspiration',
            isCustomerVisible: true,
            files: [makeFakeMulterFile(makePngWithMetadataChunk(32, 24), 'image/png', 'tpl-arch.png')],
          });

          // Save structured quotation as reusable template
          const savedTpl = await svc.saveQuotationAsTemplate(
            srcQuote.id,
            { name: 'Royal Wedding Template', description: 'Reusable 200+ guest sadya & decor blueprint' },
            admin.id,
          );
          const tplJson = JSON.stringify(savedTpl);
          assert.equal(tplJson.includes(secretPiiName), false, 'Template must not store customer name');
          assert.equal(tplJson.includes(secretPiiPhone), false, 'Template must not store customer phone');
          assert.equal(tplJson.includes(secretPiiEmail), false, 'Template must not store customer email');
          assert.equal(tplJson.includes(secretVenue), false, 'Template must not store venue');
          assert.equal(tplJson.includes('2032-11-28'), false, 'Template must not store event date');
          assert.equal(tplJson.includes(secretPrivateNote), false, 'Template must not copy private operational notes');
          assert.equal(savedTpl.sections.length, 3);
          assert.equal(savedTpl.items.length, 3);
          assert.equal(savedTpl.images.length, 1);

          // List & Search
          const listFound = await svc.listEventTemplates({ search: 'Royal Wedding' });
          assert.ok(listFound.some((t: any) => t.id === savedTpl.id));

          // Edit & Duplicate template
          const dupTpl = await svc.duplicateEventTemplate(savedTpl.id, admin.id, 'Royal Wedding Template Copy');
          assert.notEqual(dupTpl.id, savedTpl.id);
          await svc.updateEventTemplate(dupTpl.id, { isArchived: true });
          await assert.rejects(
            svc.applyEventTemplate(
              dupTpl.id,
              {
                customerName: 'Archived Blocked',
                customerPhone: '9895000111',
                eventDate: '2033-01-10',
                venue: 'Palace',
              },
              admin.id,
            ),
            BadRequestException,
          );

          // Mark one linked catalog item inactive -> applying template surfaces explicit catalogWarnings without silent substitution
          await tx.item.update({ where: { id: unavailableCandidate.id }, data: { isActive: false } });

          const applied1: any = await svc.applyEventTemplate(
            savedTpl.id,
            {
              customerName: 'Neha Nair',
              customerPhone: '9895666001',
              eventDate: '2033-02-15',
              venue: 'Crowne Plaza',
              guestCount: 300,
              scalePerPersonToGuestCount: true,
            },
            admin.id,
          );
          const applied2: any = await svc.applyEventTemplate(
            savedTpl.id,
            {
              customerName: 'Arjun Menon',
              customerPhone: '9895666002',
              eventDate: '2033-03-20',
              venue: 'Le Meridien',
              guestCount: 150,
              scalePerPersonToGuestCount: false,
            },
            admin.id,
          );

          assert.ok(Array.isArray(applied1.catalogWarnings));
          assert.equal(applied1.catalogWarnings.length, 1);
          assert.ok(applied1.catalogWarnings[0].itemName.includes(unavailableCandidate.name));
          assert.equal(applied1.quotation.status, QuotationStatus.DRAFT);
          assert.equal(applied1.quotation.customerName, 'Neha Nair');
          assert.notEqual(applied1.quotation.id, applied2.quotation.id);

          // Check independent remapped section/item/group IDs & PER_PERSON guest scaling
          const q1 = await tx.quotation.findUniqueOrThrow({
            where: { id: applied1.quotation.id },
            include: { sections: true, items: true, referenceImages: true },
          });
          const q2 = await tx.quotation.findUniqueOrThrow({
            where: { id: applied2.quotation.id },
            include: { sections: true, items: true, referenceImages: true },
          });
          const q1Grp = q1.items.find((i) => i.pricingKind === 'GROUP')!;
          const q2Grp = q2.items.find((i) => i.pricingKind === 'GROUP')!;
          assert.notEqual(q1Grp.pricingGroupId, q2Grp.pricingGroupId);
          assert.notEqual(q1Grp.pricingGroupId, secretGroupId);
          assert.equal(Number(q1Grp.quantity), 300);
          assert.equal(Number(q2Grp.quantity), 200);
          assert.equal(q1.referenceImages.length, 1);
          assert.equal(q2.referenceImages.length, 1);

          // Deleting template later MUST leave applied quotations intact
          await svc.deleteEventTemplate(savedTpl.id);
          await svc.deleteEventTemplate(dupTpl.id);
          const q1AfterTplDelete = await tx.quotation.findUniqueOrThrow({
            where: { id: applied1.quotation.id },
            include: { referenceImages: true },
          });
          assert.equal(q1AfterTplDelete.referenceImages.length, 1);
        });

        throw ROLLBACK;
      }),
      (err) => err === ROLLBACK,
    );
  } finally {
    await db.$disconnect();
  }
});

// ─── Test 5: M3-F01 Complete Payment Obligation Reconciliation & Uninterpretable Legacy Review ─

test('Milestone 3 Targeted M3-F01: Complete Percentage/INR/Mixed Payment Reconciliation, Rejections & Historical Preservation', async () => {
  const companyDefault = {
    defaultTerms: '50% advance on confirmation, 40% on the event date morning, 10% upon event completion.',
  };

  // Valid schedules against quotationTotal = 215250
  assert.equal(evaluatePaymentTerms(companyDefault.defaultTerms, { quotationTotal: 215250 }).status, 'VALID');
  assert.equal(evaluatePaymentTerms('100% payment upon booking confirmation.', { quotationTotal: 215250 }).status, 'VALID');
  assert.equal(evaluatePaymentTerms('Full payment on confirmation.', { quotationTotal: 215250 }).status, 'VALID');
  assert.equal(
    evaluatePaymentTerms('Rs. 1,00,000 advance upon confirmation, ₹1,15,250 upon event completion.', { quotationTotal: 215250 }).status,
    'VALID',
  );
  assert.equal(
    evaluatePaymentTerms('20% advance on booking confirmation, Rs. 72,200 7 days prior, ₹1,00,000 upon event completion.', { quotationTotal: 215250 }).status,
    'VALID',
  );
  assert.equal(
    evaluatePaymentTerms('Rs. 50,000 advance upon booking confirmation; remaining balance payable 2 days prior to the event.', { quotationTotal: 215250 }).status,
    'VALID',
  );
  assert.equal(
    evaluatePaymentTerms('30% advance on confirmation, remaining balance due on event morning.', { quotationTotal: 215250 }).status,
    'VALID',
  );
  // Non-payment percentages / amounts (discounts, GST, cancellation penalties) must NOT be counted as installments
  assert.equal(
    evaluatePaymentTerms(
      '10% early-bird discount on total. 50% advance on confirmation, 40% on event date morning, 10% upon event completion.',
      { quotationTotal: 215250 },
    ).status,
    'VALID',
  );
  assert.equal(
    evaluatePaymentTerms(
      '5% GST extra. 50% advance on confirmation (after 10% early-bird discount), 40% on event date morning, 10% upon event completion.',
      { quotationTotal: 215250 },
    ).status,
    'VALID',
  );
  assert.equal(
    evaluatePaymentTerms(
      'Cancellation fee of 25% of booking amount applies within 7 days. 50% advance on confirmation, 50% on event completion.',
      { quotationTotal: 215250 },
    ).status,
    'VALID',
  );
  assert.equal(
    evaluatePaymentTerms('50% non-refundable advance on confirmation, 50% on event completion.', { quotationTotal: 215250 }).status,
    'VALID',
  );
  assert.equal(
    evaluatePaymentTerms('10% early-bird discount on confirmation.', { quotationTotal: 215250 }).status,
    'GENERAL_ONLY',
  );

  // Rejected invalid / incomplete / overpaid / negated / duplicate / ambiguous schedules (never silent fallback)
  const rejectedCases = [
    '150% advance on confirmation.',
    '50% advance on confirmation.',
    '50% advance on confirmation, 50% not payable on event completion.',
    '50% advance on confirmation & 50% not payable on event completion.',
    '50% advance on confirmation; 50% will not be paid on event completion.',
    '50% advance on confirmation; remaining balance is not due on completion.',
    'No advance required on confirmation, 100% payable on event completion.',
    '50% advance on confirmation, remaining balance waived.',
    '50% advance on confirmation, 50% payable on completion (optional).',
    '50% advance on confirmation or 50% on event completion.',
    'Approximately 50% advance on confirmation, 50% on event completion.',
    '50% advance on confirmation, 40% on event date morning, 30% upon event completion.',
    'Full payment on confirmation, full payment upon completion.',
    '100% full payment on confirmation, full payment upon completion.',
    '50% advance on confirmation, remaining balance due on event morning, remaining balance due upon completion.',
    '10% early-bird discount on booking. 50% advance on confirmation, 40% on event completion.',
    'Rs. 2,50,000 advance upon booking confirmation.',
    'Rs. 50,000 advance upon booking confirmation.',
    'Rs. 2,15,250 advance on confirmation, remaining balance on completion.',
    'Remaining balance payable upon event completion.',
    'Payment obligations unspecified, due on booking confirmation.',
    'Payment schedule unresolved.',
    '50% advance, 50% balance.',
    'Rs. -5,000 advance on confirmation.',
    '0% advance on confirmation.',
  ];
  for (const bad of rejectedCases) {
    assert.equal(hasApplicablePaymentTerms(bad, { quotationTotal: 215250 }), false, `Must reject: ${bad}`);
    assert.equal(evaluatePaymentTerms(bad, { quotationTotal: 215250 }).status, 'AMBIGUOUS_OR_INCOMPLETE', `Expected AMBIGUOUS_OR_INCOMPLETE for: ${bad}`);
    assert.throws(
      () =>
        resolveApplicableAgreementTerms(
          { terms: bad, paymentPolicyMode: null, grandTotal: 215250 },
          companyDefault,
          { failClosedOnMissing: true },
        ),
      BadRequestException,
      `Silent fallback must NOT rescue: ${bad}`,
    );
    assert.throws(
      () =>
        resolveApplicableAgreementTerms(
          { terms: bad, paymentPolicyMode: 'CUSTOM', grandTotal: 215250 },
          companyDefault,
          { failClosedOnMissing: true },
        ),
      BadRequestException,
    );
  }

  // Runtime: uninterpretable legacy terms (incomplete 50%) blocked from initiation without affecting historical agreements
  assertLocalDevDb();
  const db = new PrismaClient();
  try {
    await assert.rejects(
      db.$transaction(async (tx) => {
        const admin = await tx.user.findFirstOrThrow({ where: { role: Role.ADMIN }, select: { id: true } });
        const svc = makeWiredService(asTxProxy(tx));
        const companyRow = await tx.setting.findUnique({ where: { key: 'company' } });
        if (companyRow) {
          await tx.setting.update({
            where: { key: 'company' },
            data: { value: { ...(companyRow.value as any), defaultTerms: companyDefault.defaultTerms } },
          });
        }

        const legacyIncomplete = await svc.create(
          {
            customerName: 'Uninterpretable Legacy Quote',
            customerPhone: '9895112001',
            eventDate: '2031-09-01',
            eventType: 'Engagement',
            venue: 'Heritage Hall',
            guestCount: 100,
            gstPercent: 5,
            terms: '50% advance on confirmation.',
            items: [{ name: 'Buffet', pricingKind: 'ITEM', quantity: 100, unit: 'plates', unitPrice: 300 }],
          } as any,
          admin.id,
        );
        await tx.quotation.update({ where: { id: legacyIncomplete.id }, data: { status: QuotationStatus.FINALIZED } });
        await assert.rejects(svc.initiateAgreement(legacyIncomplete.id), BadRequestException);

        // Milestone 5: Negated payment obligation rejected through BOTH legacy V1 and structured V2 issuance/preview paths
        const negatedTerms = '50% advance on confirmation, 50% not payable on event completion.';
        const legacyNegated = await svc.create(
          {
            customerName: 'Negated Legacy Quote',
            customerPhone: '9895112002',
            eventDate: '2031-09-02',
            eventType: 'Wedding',
            venue: 'Heritage Hall',
            guestCount: 100,
            gstPercent: 5,
            paymentPolicyMode: 'CUSTOM',
            terms: negatedTerms,
            items: [{ name: 'Buffet', pricingKind: 'ITEM', quantity: 100, unit: 'plates', unitPrice: 300 }],
          } as any,
          admin.id,
        );
        await tx.quotation.update({ where: { id: legacyNegated.id }, data: { status: QuotationStatus.FINALIZED } });
        await assert.rejects(svc.initiateAgreement(legacyNegated.id), BadRequestException);
        await assert.rejects(svc.getAgreementHtml(legacyNegated.id), BadRequestException);

        await withStructuredGate('true', async () => {
          const structuredNegated = await svc.create(
            {
              customerName: 'Negated Structured Quote',
              customerPhone: '9895112003',
              eventDate: '2031-09-03',
              eventType: 'Reception',
              venue: 'Grand Ballroom',
              guestCount: 100,
              gstPercent: 5,
              paymentPolicyMode: 'CUSTOM',
              terms: negatedTerms,
              presentationSchemaVersion: 1,
              presentationSections: [{ clientId: 'sec-neg', parentId: null, title: 'Catering', sortOrder: 0 }],
              items: [{ clientId: 'item-neg', name: 'Buffet', pricingKind: 'ITEM', quantity: 100, unit: 'plates', unitPrice: 300, sectionId: 'sec-neg' }],
            } as any,
            admin.id,
          );
          await tx.quotation.update({ where: { id: structuredNegated.id }, data: { status: QuotationStatus.FINALIZED } });
          await assert.rejects(svc.initiateAgreement(structuredNegated.id), BadRequestException);
          await assert.rejects(svc.getAgreementHtml(structuredNegated.id), BadRequestException);
          await assert.rejects(svc.generatePdfStream(structuredNegated.id, 'AGREEMENT'), BadRequestException);

          // Valid non-refundable schedule succeeds cleanly
          const validNonRef = await svc.create(
            {
              customerName: 'Valid Structured Quote',
              customerPhone: '9895112004',
              eventDate: '2031-09-04',
              eventType: 'Reception',
              venue: 'Grand Ballroom',
              guestCount: 100,
              gstPercent: 5,
              paymentPolicyMode: 'CUSTOM',
              terms: '50% non-refundable advance on confirmation, 50% on event completion.',
              presentationSchemaVersion: 1,
              presentationSections: [{ clientId: 'sec-ok', parentId: null, title: 'Catering', sortOrder: 0 }],
              items: [{ clientId: 'item-ok', name: 'Buffet', pricingKind: 'ITEM', quantity: 100, unit: 'plates', unitPrice: 300, sectionId: 'sec-ok' }],
            } as any,
            admin.id,
          );
          await tx.quotation.update({ where: { id: validNonRef.id }, data: { status: QuotationStatus.FINALIZED } });
          const issuedValid = await svc.initiateAgreement(validNonRef.id);
          assert.ok(issuedValid.agreementId);
        });

        const negEvalRes = await svc.evaluateQuotationPaymentPolicy({
          paymentPolicyMode: 'CUSTOM',
          terms: negatedTerms,
          quotationTotal: 31500,
        });
        assert.equal(negEvalRes.valid, false);
        assert.ok(negEvalRes.blockingReason?.includes('negated'));

        const evalRes = await svc.evaluateQuotationPaymentPolicy({
          paymentPolicyMode: 'CUSTOM',
          terms: 'Rs. 10,000 advance on confirmation, Rs. 5,000 on event morning.',
          quotationTotal: 30000,
        });
        assert.equal(evalRes.valid, false);
        assert.ok(evalRes.blockingReason?.includes('do not cover quotation total'));

        throw ROLLBACK;
      }),
      (err) => err === ROLLBACK,
    );
  } finally {
    await db.$disconnect();
  }
});

// ─── Test 6: M3-F02 Bounded JPEG Pixel Decoding & Corrupt Scan Rejection ─────────────────────

test('Milestone 3 Targeted M3-F02: Real Bounded JPEG Decoding Rejects Corrupt Scan Entropy While Stripping EXIF', () => {
  const validWithExif = makeValidBaselineJpeg(true);
  const sanitized = sanitizeAndValidateReferenceImage(validWithExif, 'image/jpeg', 'clean.jpg');
  assert.equal(sanitized.width, 16);
  assert.equal(sanitized.height, 16);
  assert.equal(sanitized.bytes.includes(Buffer.from('Exif')), false);

  const decoded = jpeg.decode(sanitized.bytes, { useTArray: true, formatAsRGBA: true });
  assert.equal(decoded.width, 16);
  assert.equal(decoded.height, 16);
  assert.equal(decoded.data.length, 16 * 16 * 4);

  // Marker-valid JPEG whose entropy scan bytes are truncated/malformed: has SOI, APP0, DQT, SOF0, DHT, SOS, corrupt scan bytes, EOI
  const baseValid = makeValidBaselineJpeg(false);
  const sosMarkerPos = baseValid.indexOf(Buffer.from([0xff, 0xda]));
  const eoiPos = baseValid.length - 2;
  const corruptScanJpeg = Buffer.concat([
    baseValid.subarray(0, eoiPos - 2),
    Buffer.from([0x28, 0xa2, 0x8a]),
    baseValid.subarray(eoiPos),
  ]);
  assert.ok(sosMarkerPos > 0);
  assert.throws(
    () => sanitizeAndValidateReferenceImage(corruptScanJpeg, 'image/jpeg', 'corrupt-scan.jpg'),
    BadRequestException,
  );

  // Strict decoding (tolerantDecoding: false): malformed DRI restart interval referencing missing blocks
  // accepted under tolerant mode MUST fail when tolerantDecoding: false is enforced
  const driSeg = Buffer.from([0xff, 0xdd, 0x00, 0x04, 0x00, 0x03]); // restart interval = 3 MCUs on 4-MCU 16x16 image
  const sosIdx = baseValid.indexOf(Buffer.from([0xff, 0xda]));
  assert.ok(sosIdx > 0);
  const sosHdr = baseValid.subarray(sosIdx, sosIdx + 12); // FF DA 00 08 ... (10 bytes header)
  const malformedDriJpeg = Buffer.concat([
    baseValid.subarray(0, sosIdx),
    driSeg,
    baseValid.subarray(sosIdx, sosIdx + 10),
    Buffer.from([0x00, 0x00, 0xff, 0xd0, 0x00, 0xff, 0xd9]),
  ]);
  void sosHdr;
  const tolerantDecoded = jpeg.decode(malformedDriJpeg, {
    useTArray: true,
    formatAsRGBA: true,
    tolerantDecoding: true,
  } as any);
  assert.equal(tolerantDecoded.width, 16);
  assert.equal(tolerantDecoded.height, 16);
  assert.throws(
    () => sanitizeAndValidateReferenceImage(malformedDriJpeg, 'image/jpeg', 'malformed-dri.jpg'),
    BadRequestException,
  );

  // Oversized pixel-count bomb before allocation (> 4096 or > 16MP)
  const bomb = Buffer.from(baseValid);
  const sof = bomb.indexOf(Buffer.from([0xff, 0xc0]));
  bomb.writeUInt16BE(4001, sof + 5);
  bomb.writeUInt16BE(4001, sof + 7);
  assert.throws(
    () => sanitizeAndValidateReferenceImage(bomb, 'image/jpeg', 'bomb-mp.jpg'),
    BadRequestException,
  );

  // Disguised text after EOI rejected
  const trailingPolyglot = Buffer.concat([baseValid, Buffer.from('<script>alert(1)</script>')]);
  assert.throws(
    () => sanitizeAndValidateReferenceImage(trailingPolyglot, 'image/jpeg', 'polyglot.jpg'),
    BadRequestException,
  );
});

// ─── Test 7: M3-F03 Complete Feature-Gate Coverage Across All Template Entrypoints ──────────

test('Milestone 3 Targeted M3-F03: Every Template Entrypoint Fails Closed When QUOTATION_PRESENTATION_FOUNDATION Is Disabled', async () => {
  await withStructuredGate(undefined, async () => {
    const dummyPrisma: any = {};
    const validFile = makeFakeMulterFile(makePngWithMetadataChunk(32, 24), 'image/png', 't.png');
    await assert.rejects(() => listEventQuotationTemplates(dummyPrisma, {}), BadRequestException);
    await assert.rejects(() => getEventQuotationTemplateById(dummyPrisma, 'tpl-1'), BadRequestException);
    await assert.rejects(() => createEventQuotationTemplate(dummyPrisma, { name: 'X', items: [{ name: 'A', pricingKind: 'SERVICE', quantity: 1, unitPrice: 100 }] }, 'admin'), BadRequestException);
    await assert.rejects(() => saveQuotationAsEventTemplate(dummyPrisma, 'q-1', { name: 'X' }, 'admin'), BadRequestException);
    await assert.rejects(() => updateEventQuotationTemplate(dummyPrisma, 'tpl-1', { name: 'Y' }), BadRequestException);
    await assert.rejects(() => duplicateEventQuotationTemplate(dummyPrisma, 'tpl-1', 'admin'), BadRequestException);
    await assert.rejects(() => deleteOrArchiveEventTemplate(dummyPrisma, 'tpl-1'), BadRequestException);
    await assert.rejects(() => applyEventQuotationTemplate(dummyPrisma, 'tpl-1', { customerName: 'A', customerPhone: '9895000000', eventDate: '2031-01-01', venue: 'V' }, 'admin', async () => 'Q-1'), BadRequestException);
    await assert.rejects(() => attachUploadedImageToTemplate(dummyPrisma, 'tpl-1', 'admin', { targetType: 'SECTION', targetId: 's-1', validated: sanitizeAndValidateReferenceImage(validFile.buffer, 'image/png', 't.png') }), BadRequestException);
    await assert.rejects(() => removeTemplateReferenceImage(dummyPrisma, 'tpl-1', 'img-1'), BadRequestException);
    await assert.rejects(() => readTemplateReferenceImageContent(dummyPrisma, 'tpl-1', 'img-1'), BadRequestException);
  });
});

// ─── Test 8: M3-F04 Transaction-Safe Physical Image Cleanup & Concurrency Protection ────────

test('Milestone 3 Targeted M3-F04: Deferred Physical Cleanup Across Rollback, Commit, Shared Refs, Concurrent Reuse & FS Failure', async () => {
  assertLocalDevDb();
  const db = new PrismaClient();
  const svc = makeWiredService(db);
  const cleanupQuoteIds: string[] = [];

  try {
    const admin = await db.user.findFirstOrThrow({ where: { role: Role.ADMIN }, select: { id: true } });

    await withStructuredGate('true', async () => {
      // Create a real committed quotation + section + unique PNG asset so real PostgreSQL commit & rollback behavior are verified
      const uniquePng = makePngWithMetadataChunk(36, 28, 17, 111, 222);
      const q = await svc.create(
        {
          presentationSchemaVersion: 1,
          customerName: 'M3-F04 Cleanup Test Client',
          customerPhone: '9895119001',
          eventDate: '2031-10-05',
          eventType: 'Wedding',
          venue: 'Palm Hall',
          guestCount: 50,
          gstPercent: 5,
          presentationSections: [{ clientId: 's1', parentId: null, title: 'Decor', sortOrder: 0 }],
          items: [{ clientId: 'i1', name: 'Arch', pricingKind: 'SERVICE', quantity: 1, unit: 'set', unitPrice: 5000, sectionId: 's1', presentationSortOrder: 0 }],
        } as any,
        admin.id,
      );
      cleanupQuoteIds.push(q.id);
      const qFull = await db.quotation.findUniqueOrThrow({ where: { id: q.id }, include: { sections: true } });
      const [imgRow] = await svc.uploadQuotationReferenceImages(q.id, admin.id, {
        targetType: 'SECTION',
        targetId: qFull.sections[0].id,
        caption: 'Unique Cleanup Fixture',
        isCustomerVisible: false,
        files: [makeFakeMulterFile(uniquePng, 'image/png', 'cleanup-unique.png')],
      });
      const asset = await db.referenceImageAsset.findUniqueOrThrow({ where: { id: imgRow.assetId } });
      const diskPath = resolvePrivateStoragePath(asset.storageKey);
      assert.equal(fs.existsSync(diskPath), true);

      // 1. Inside an uncommitted transaction that rolls back -> physical file MUST NOT be deleted!
      const deferredInRollback: string[] = [];
      await assert.rejects(
        db.$transaction(async (tx) => {
          await tx.quotationReferenceImage.delete({ where: { id: imgRow.id } });
          const removed = await cleanupOrphanedReferenceAssetIfUnused(tx, asset.id, deferredInRollback);
          assert.equal(removed, true);
          // Physical file MUST still exist during uncommitted transaction!
          assert.equal(fs.existsSync(diskPath), true, 'Physical file must NOT be unlinked inside uncommitted transaction');
          throw ROLLBACK;
        }),
        (err) => err === ROLLBACK,
      );
      assert.equal(fs.existsSync(diskPath), true, 'Physical file must survive rolled-back transaction');
      assert.ok(await db.referenceImageAsset.findUnique({ where: { id: asset.id } }));

      // 2. Concurrent reuse protection: even if cleanup deferred list has storageKey, while DB reference exists, finalizeDeferredReferenceAssetCleanup retains file!
      const concurrentRetain = await finalizeDeferredReferenceAssetCleanup(db, [asset.storageKey]);
      assert.equal(concurrentRetain.deletedCount, 0);
      assert.equal(concurrentRetain.retainedCount, 1);
      assert.equal(fs.existsSync(diskPath), true);

      // 3. Simulated FS failure during post-commit cleanup reports failedCount without crashing
      const deferredFsTest: string[] = [];
      // Remove real DB row in committed tx, simulate FS unlink failure first, then verify retry idempotence deletes cleanly
      await db.$transaction(async (tx) => {
        await tx.quotationReferenceImage.delete({ where: { id: imgRow.id } });
        const removed = await cleanupOrphanedReferenceAssetIfUnused(tx, asset.id, deferredFsTest);
        assert.equal(removed, true);
        assert.equal(fs.existsSync(diskPath), true, 'Still on disk before commit');
      });
      assert.deepEqual(deferredFsTest, [asset.storageKey]);

      const fsFailRes = await finalizeDeferredReferenceAssetCleanup(db, deferredFsTest, () => {
        throw new Error('Simulated EPERM unlink failure');
      });
      assert.equal(fsFailRes.failedCount, 1);
      assert.equal(fs.existsSync(diskPath), true, 'File preserved when unlink fails');

      // Retry succeeds & second retry is idempotent
      const okRes = await finalizeDeferredReferenceAssetCleanup(db, deferredFsTest);
      assert.equal(okRes.deletedCount, 1);
      assert.equal(fs.existsSync(diskPath), false, 'Physical file deleted after committed orphan cleanup');
      const retryRes = await finalizeDeferredReferenceAssetCleanup(db, deferredFsTest);
      assert.equal(retryRes.deletedCount, 0);
      assert.equal(retryRes.failedCount, 0);

      // 4. Shared template + 2-connection concurrent advisory-lock reuse test
      const db2 = new PrismaClient();
      try {
        // Re-upload image on quotation, then race an attachment/upsert in db2 against deferred cleanup on the same storageKey
        const [img2] = await svc.uploadQuotationReferenceImages(q.id, admin.id, {
          targetType: 'SECTION',
          targetId: qFull.sections[0].id,
          files: [makeFakeMulterFile(uniquePng, 'image/png', 'shared.png')],
        });
        const tpl = await svc.saveQuotationAsTemplate(q.id, { name: 'M3-F04 Shared Template' }, admin.id);

        // Simulated concurrent race: db2 acquires advisory lock on storageKey while deleting quotation image; cleanup waits & retains!
        let lockHeldResolve!: () => void;
        const lockHeld = new Promise<void>((r) => { lockHeldResolve = r; });
        const db2Work = db2.$transaction(async (tx2) => {
          const validated = sanitizeAndValidateReferenceImage(uniquePng, 'image/png', 'concurrent.png');
          await upsertReferenceImageAssetRecord(tx2, validated, admin.id, null);
          lockHeldResolve();
          await new Promise((r) => setTimeout(r, 80));
        }, { isolationLevel: 'Serializable', timeout: 15000 });
        await lockHeld;
        const raceCleanup = finalizeDeferredReferenceAssetCleanup(db, [asset.storageKey]);
        const [, raceRes] = await Promise.all([db2Work, raceCleanup]);
        assert.equal(raceRes.retainedCount, 1);
        assert.equal(raceRes.deletedCount, 0);
        assert.equal(fs.existsSync(diskPath), true, 'Physical file must survive concurrent 2-connection lock race');

        // Deleting quotation's image leaves shared template asset & physical file completely intact!
        await svc.deleteReferenceImage(q.id, img2.id);
        assert.ok(await db.referenceImageAsset.findUnique({ where: { id: img2.assetId } }));
        assert.equal(fs.existsSync(diskPath), true);

        // Deleting template finally deletes the asset & physical file cleanly!
        await svc.deleteEventTemplate(tpl.id);
        assert.equal(await db.referenceImageAsset.findUnique({ where: { id: img2.assetId } }), null);
        assert.equal(fs.existsSync(diskPath), false);

        // 5. Orphan-to-new-reference race (cleanup acquires lock first and holds it continuously through unlinkFn):
        // Upload starts concurrently while unlinkFn is executing; upload MUST block until unlink completes & commits,
        // then persist the fresh file + DB row without the old cleanup deleting the new file!
        const [imgRace] = await svc.uploadQuotationReferenceImages(q.id, admin.id, {
          targetType: 'SECTION',
          targetId: qFull.sections[0].id,
          files: [makeFakeMulterFile(uniquePng, 'image/png', 'race-seed.png')],
        });
        const raceDeferred: string[] = [];
        await db.$transaction(async (tx) => {
          await tx.quotationReferenceImage.delete({ where: { id: imgRace.id } });
          assert.equal(await cleanupOrphanedReferenceAssetIfUnused(tx, imgRace.assetId, raceDeferred), true);
        });
        assert.deepEqual(raceDeferred, [asset.storageKey]);

        let unlinkEntered!: () => void;
        const unlinkEnteredPromise = new Promise<void>((r) => { unlinkEntered = r; });
        let db2FinishedBeforeUnlink = false;

        const cleanupPromise = finalizeDeferredReferenceAssetCleanup(db, raceDeferred, (p) => {
          unlinkEntered();
          // Hold lock synchronously for a short window while unlink executes
          const deadline = Date.now() + 90;
          while (Date.now() < deadline) {
            // busy wait to guarantee concurrent upsert contends on pg_advisory_xact_lock
          }
          fs.unlinkSync(p);
        });

        await unlinkEnteredPromise;
        const concurrentUploadPromise = db2.$transaction(async (tx2) => {
          const validated = sanitizeAndValidateReferenceImage(uniquePng, 'image/png', 'reused-during-unlink.png');
          const recreated = await upsertReferenceImageAssetRecord(tx2, validated, admin.id, null);
          const createdRef = await tx2.quotationReferenceImage.create({
            data: {
              quotationId: q.id,
              sectionId: qFull.sections[0].id,
              assetId: recreated.id,
              caption: 'Survived concurrent orphan cleanup',
              sortOrder: 0,
              isCustomerVisible: false,
            },
          });
          db2FinishedBeforeUnlink = !fs.existsSync(diskPath);
          return createdRef;
        }, { isolationLevel: 'ReadCommitted', timeout: 15000 });

        const [cleanupRaceOut, concurrentRef] = await Promise.all([cleanupPromise, concurrentUploadPromise]);
        assert.equal(cleanupRaceOut.deletedCount, 1);
        assert.equal(db2FinishedBeforeUnlink, false, 'Concurrent upload MUST only persist after locked unlink finished and committed');
        assert.equal(fs.existsSync(diskPath), true, 'Newly attached asset file MUST exist after orphan-to-new-reference race');
        assert.ok(await db.quotationReferenceImage.findUnique({ where: { id: concurrentRef.id } }));

        // 6. Reverse stale-snapshot race: unreferenced on disk at t=0, concurrent upload holds lock and inserts ReferenceImageAsset,
        // cleanup starts while tx2 still uncommitted -> ReadCommitted sees fresh post-lock snapshot and retains file!
        await svc.deleteReferenceImage(q.id, concurrentRef.id);
        assert.equal(fs.existsSync(diskPath), false);

        let reverseLockHeld!: () => void;
        const reverseLockPromise = new Promise<void>((r) => { reverseLockHeld = r; });
        const reverseUpload = db2.$transaction(async (tx2) => {
          const validated = sanitizeAndValidateReferenceImage(uniquePng, 'image/png', 'stale-snapshot-guard.png');
          await upsertReferenceImageAssetRecord(tx2, validated, admin.id, null);
          reverseLockHeld();
          await new Promise((r) => setTimeout(r, 90));
        }, { isolationLevel: 'Serializable', timeout: 15000 });

        await reverseLockPromise;
        const reverseCleanup = await finalizeDeferredReferenceAssetCleanup(db, [asset.storageKey]);
        await reverseUpload;
        assert.equal(reverseCleanup.retainedCount, 1, 'Post-lock check must see committed insert via fresh ReadCommitted snapshot');
        assert.equal(reverseCleanup.deletedCount, 0);
        assert.equal(fs.existsSync(diskPath), true, 'Physical file must survive concurrent insert even with stale t=0 start');

        // Clean up the remaining unattached ReferenceImageAsset from step 6 cleanly
        const leftoverAsset = await db.referenceImageAsset.findUnique({ where: { sha256: img2.sha256 } });
        if (leftoverAsset) {
          await cleanupOrphanedReferenceAssetIfUnused(db, leftoverAsset.id);
        }
        assert.equal(fs.existsSync(diskPath), false);

        // 7. Locking failure fails safe (retains file without unlinking)
        const fakeClientNoLock: any = {
          $transaction: async (fn: any) => fn({
            referenceImageAsset: { count: async () => 0 },
            quotationReferenceImage: { count: async () => 0 },
            eventQuotationTemplateImage: { count: async () => 0 },
            agreementRevisionAsset: { count: async () => 0 },
          }),
        };
        let unlinkCalledOnLockFailure = false;
        const lockFailOut = await finalizeDeferredReferenceAssetCleanup(fakeClientNoLock, [asset.storageKey], () => {
          unlinkCalledOnLockFailure = true;
        });
        assert.equal(unlinkCalledOnLockFailure, false);
        assert.equal(lockFailOut.retainedCount, 1);
      } finally {
        await db2.$disconnect();
      }
    });
  } finally {
    if (cleanupQuoteIds.length) {
      await db.quotationReferenceImage.deleteMany({ where: { quotationId: { in: cleanupQuoteIds } } });
      await db.quotation.deleteMany({ where: { id: { in: cleanupQuoteIds } } });
    }
    await db.eventQuotationTemplate.deleteMany({ where: { name: 'M3-F04 Shared Template' } });
    await db.$disconnect();
  }
});

// ─── Test 9: M3-F05 Mandatory Agreement Asset Retention & Failure Rollback ──────────────────

test('Milestone 3 Targeted M3-F05: Mandatory Asset Retention Fails Closed on Missing Delegate, Write Mismatch, Corrupt Asset & Deduplicates Repeated Assets', async () => {
  assertLocalDevDb();
  const db = new PrismaClient();
  const defaultTerms = '50% advance on confirmation, 40% on the event date morning, 10% upon event completion.';
  const cleanupQuoteIds: string[] = [];
  const cleanupAssetIds: string[] = [];

  try {
    const admin = await db.user.findFirstOrThrow({ where: { role: Role.ADMIN }, select: { id: true } });
    const svc = makeWiredService(db);

    await withStructuredGate('true', async () => {
      const repeatedPng = makePngWithMetadataChunk(40, 24, 10, 40, 90);
      const secondPng = makePngWithMetadataChunk(40, 24, 200, 160, 50);

      const quote = await svc.create(
        {
          presentationSchemaVersion: 1,
          customerName: 'M3-F05 Retention Client',
          customerPhone: '9895118001',
          eventDate: '2031-12-01',
          eventType: 'Wedding',
          venue: 'Lake Resort',
          guestCount: 100,
          gstPercent: 5,
          paymentPolicyMode: 'COMPANY_DEFAULT',
          presentationSections: [{ clientId: 's1', parentId: null, title: 'Decor', sortOrder: 0 }],
          items: [
            { clientId: 'i1', name: 'Entrance Arch', pricingKind: 'SERVICE', quantity: 1, unit: 'set', unitPrice: 20000, sectionId: 's1', presentationSortOrder: 0 },
            { clientId: 'i2', name: 'Stage Backdrop', pricingKind: 'SERVICE', quantity: 1, unit: 'set', unitPrice: 30000, sectionId: 's1', presentationSortOrder: 1 },
          ],
        } as any,
        admin.id,
      );
      cleanupQuoteIds.push(quote.id);

      const qLoaded = await db.quotation.findUniqueOrThrow({ where: { id: quote.id }, include: { sections: true, items: true } });
      const i1 = qLoaded.items.find((i) => i.name === 'Entrance Arch')!;
      const i2 = qLoaded.items.find((i) => i.name === 'Stage Backdrop')!;

      const [r1] = await svc.uploadQuotationReferenceImages(quote.id, admin.id, {
        targetType: 'SECTION',
        targetId: qLoaded.sections[0].id,
        caption: 'Section View',
        isCustomerVisible: true,
        files: [makeFakeMulterFile(repeatedPng, 'image/png', 'rep1.png')],
      });
      await svc.uploadQuotationReferenceImages(quote.id, admin.id, {
        targetType: 'ITEM',
        targetId: i1.id,
        caption: 'Same Asset Reused',
        isCustomerVisible: true,
        files: [makeFakeMulterFile(repeatedPng, 'image/png', 'rep2.png')],
      });
      const [r3] = await svc.uploadQuotationReferenceImages(quote.id, admin.id, {
        targetType: 'ITEM',
        targetId: i2.id,
        caption: 'Second Unique Asset',
        isCustomerVisible: true,
        files: [makeFakeMulterFile(secondPng, 'image/png', 'sec2.png')],
      });
      cleanupAssetIds.push(r1.assetId, r3.assetId);

      await db.quotation.update({
        where: { id: quote.id },
        data: { status: QuotationStatus.FINALIZED, source: 'CUSTOMER_PORTAL', requestStatus: 'CONVERTED' },
      });

      const captured = await captureAuthoritativeInitiationState({
        prisma: db as any,
        quotationId: quote.id,
        assertDocumentCompatible: (q) => (svc as any).assertDocumentCompatible(q),
        normalizeCompanySetting: (raw) => ({ ...(raw as any), defaultTerms }),
      });
      const candidate = await prepareAndVerifyCandidateAgreement({
        captured,
        renderHtml: (dq, co, ctx) => {
          const env = (svc as any).buildStructuredAgreementEnvelope(dq, co, ctx!.agreementId, ctx!.issuedAt);
          const ver = (require('./agreement-snapshot-v2').verifyAgreementSnapshotV2)(env, ctx!);
          const pres = (require('./agreement-snapshot-v2').projectAgreementPresentation)(ver);
          return (require('./agreement-structured-html-renderer').renderStructuredAgreementHtml)(pres).html;
        },
        renderPdf: (dq, co, ctx) => {
          const env = (svc as any).buildStructuredAgreementEnvelope(dq, co, ctx!.agreementId, ctx!.issuedAt);
          const ver = (require('./agreement-snapshot-v2').verifyAgreementSnapshotV2)(env, ctx!);
          const pres = (require('./agreement-snapshot-v2').projectAgreementPresentation)(ver);
          return (require('./agreement-structured-pdf-renderer').renderStructuredAgreementPdf)(pres);
        },
        buildSnapshot: (dq, co, agreementId, issuedAt) =>
          (svc as any).buildStructuredAgreementEnvelope(dq, co, agreementId, issuedAt),
      });

      assert.equal(candidate.candidateRevision.retainedAssets?.length, 2);
      assert.equal(extractRequiredAssetsFromSnapshotV2(candidate.candidateRevision.snapshot).length, 2);

      // Helper to test real Serializable transaction rollback against faulty tx wrappers
      const runProtectedRollbackCheck = async (wrapTx: (tx: any) => any) => {
        await assert.rejects(
          db.$transaction(
            async (tx) =>
              persistProtectedInitiationInTransaction({
                tx: wrapTx(tx),
                candidate,
                assertDocumentCompatible: (q) => (svc as any).assertDocumentCompatible(q),
              }),
            { isolationLevel: 'Serializable', timeout: 15000 },
          ),
          ConflictException,
        );
        const qAfter = await db.quotation.findUniqueOrThrow({ where: { id: quote.id } });
        assert.equal(qAfter.agreementStatus, AgreementStatus.NOT_INITIATED, 'Quotation status must roll back cleanly');
        assert.equal(qAfter.activeAgreementId, null);
        assert.equal(await db.agreementRevision.count({ where: { quotationId: quote.id } }), 0, 'Revision must roll back cleanly');
      };

      // 1. Missing agreementRevisionAsset delegate -> fails closed & rolls back real transaction
      await runProtectedRollbackCheck((tx) => new Proxy(tx, {
        get(target, key) {
          if (key === 'agreementRevisionAsset') return undefined;
          return (target as any)[key];
        },
      }));

      // 1b. Missing referenceImageAsset.findMany delegate -> fails closed & rolls back real transaction
      await runProtectedRollbackCheck((tx) => new Proxy(tx, {
        get(target, key) {
          if (key === 'referenceImageAsset') return {};
          return (target as any)[key];
        },
      }));

      // 1c. Candidate retainedAssets contains an extra asset not in verified V2 snapshot -> rejects exact-equality mismatch (does not silently discard)
      const extraAssetCandidate: any = {
        ...candidate,
        candidateRevision: {
          ...candidate.candidateRevision,
          retainedAssets: [
            ...(candidate.candidateRevision.retainedAssets ?? []),
            { assetId: 'extra-unverified-asset', sha256: 'a'.repeat(64) },
          ],
        },
      };
      await assert.rejects(
        db.$transaction(
          async (tx) =>
            persistProtectedInitiationInTransaction({
              tx: tx as any,
              candidate: extraAssetCandidate,
              assertDocumentCompatible: (q) => (svc as any).assertDocumentCompatible(q),
            }),
          { isolationLevel: 'Serializable', timeout: 15000 },
        ),
        (err: any) => err instanceof ConflictException && (err?.getResponse?.() as any)?.code === 'AGREEMENT_ASSET_RETENTION_MISMATCH',
      );
      assert.equal(await db.agreementRevision.count({ where: { quotationId: quote.id } }), 0);

      // 1d. Zero-image V2 snapshot with extra candidate retained asset -> rejects exact-equality mismatch
      const zeroQuote = await svc.create(
        {
          presentationSchemaVersion: 1,
          customerName: 'M3-F05 Zero Image Parity Client',
          customerPhone: '9895118002',
          eventDate: '2031-12-05',
          eventType: 'Dinner',
          venue: 'Club Lawn',
          guestCount: 40,
          gstPercent: 5,
          paymentPolicyMode: 'COMPANY_DEFAULT',
          presentationSections: [{ clientId: 'sz', parentId: null, title: 'Catering', sortOrder: 0 }],
          items: [{ clientId: 'iz', name: 'Dinner Buffet', pricingKind: 'ITEM', quantity: 40, unit: 'plates', unitPrice: 500, sectionId: 'sz', presentationSortOrder: 0 }],
        } as any,
        admin.id,
      );
      cleanupQuoteIds.push(zeroQuote.id);
      await db.quotation.update({
        where: { id: zeroQuote.id },
        data: { status: QuotationStatus.FINALIZED, source: 'CUSTOMER_PORTAL', requestStatus: 'CONVERTED' },
      });
      const capturedZero = await captureAuthoritativeInitiationState({
        prisma: db as any,
        quotationId: zeroQuote.id,
        assertDocumentCompatible: (q) => (svc as any).assertDocumentCompatible(q),
        normalizeCompanySetting: (raw) => ({ ...(raw as any), defaultTerms }),
      });
      const candidateZero = await prepareAndVerifyCandidateAgreement({
        captured: capturedZero,
        renderHtml: (dq, co, ctx) => {
          const env = (svc as any).buildStructuredAgreementEnvelope(dq, co, ctx!.agreementId, ctx!.issuedAt);
          const ver = (require('./agreement-snapshot-v2').verifyAgreementSnapshotV2)(env, ctx!);
          const pres = (require('./agreement-snapshot-v2').projectAgreementPresentation)(ver);
          return (require('./agreement-structured-html-renderer').renderStructuredAgreementHtml)(pres).html;
        },
        renderPdf: (dq, co, ctx) => {
          const env = (svc as any).buildStructuredAgreementEnvelope(dq, co, ctx!.agreementId, ctx!.issuedAt);
          const ver = (require('./agreement-snapshot-v2').verifyAgreementSnapshotV2)(env, ctx!);
          const pres = (require('./agreement-snapshot-v2').projectAgreementPresentation)(ver);
          return (require('./agreement-structured-pdf-renderer').renderStructuredAgreementPdf)(pres);
        },
        buildSnapshot: (dq, co, agreementId, issuedAt) =>
          (svc as any).buildStructuredAgreementEnvelope(dq, co, agreementId, issuedAt),
      });
      assert.equal(candidateZero.candidateRevision.retainedAssets?.length, 0);
      await assert.rejects(
        db.$transaction(
          async (tx) =>
            persistProtectedInitiationInTransaction({
              tx: tx as any,
              candidate: {
                ...candidateZero,
                candidateRevision: {
                  ...candidateZero.candidateRevision,
                  retainedAssets: [{ assetId: 'stray-asset', sha256: 'b'.repeat(64) }],
                },
              } as any,
              assertDocumentCompatible: (q) => (svc as any).assertDocumentCompatible(q),
            }),
          { isolationLevel: 'Serializable', timeout: 15000 },
        ),
        (err: any) => err instanceof ConflictException && (err?.getResponse?.() as any)?.code === 'AGREEMENT_ASSET_RETENTION_MISMATCH',
      );
      // Historical/zero-image V2 issuance passes cleanly with zero retention rows
      const zeroPersisted = await db.$transaction(
        async (tx) =>
          persistProtectedInitiationInTransaction({
            tx: tx as any,
            candidate: candidateZero,
            assertDocumentCompatible: (q) => (svc as any).assertDocumentCompatible(q),
          }),
        { isolationLevel: 'Serializable', timeout: 15000 },
      );
      assert.equal(await db.agreementRevisionAsset.count({ where: { agreementRevisionId: zeroPersisted.agreementId } }), 0);

      // 2. Wrong createMany count -> fails closed & rolls back real transaction
      await runProtectedRollbackCheck((tx) => new Proxy(tx, {
        get(target, key) {
          if (key === 'agreementRevisionAsset') {
            return {
              createMany: async () => ({ count: 1 }),
              findMany: async () => [],
            };
          }
          return (target as any)[key];
        },
      }));

      // 3. Corrupt physical file on disk between prepare and commit -> fails closed & rolls back!
      const secondAssetRow = await db.referenceImageAsset.findUniqueOrThrow({ where: { id: r3.assetId } });
      const secondDiskPath = resolvePrivateStoragePath(secondAssetRow.storageKey);
      const savedBytes = fs.readFileSync(secondDiskPath);
      fs.writeFileSync(secondDiskPath, Buffer.from('corrupt-bytes'));
      try {
        await runProtectedRollbackCheck((tx) => tx);
      } finally {
        fs.writeFileSync(secondDiskPath, savedBytes);
      }

      // 4. Clean commit succeeds with exact 2 deduplicated AgreementRevisionAsset rows!
      const persisted = await db.$transaction(
        async (tx) =>
          persistProtectedInitiationInTransaction({
            tx: tx as any,
            candidate,
            assertDocumentCompatible: (q) => (svc as any).assertDocumentCompatible(q),
          }),
        { isolationLevel: 'Serializable', timeout: 15000 },
      );
      const rows = await db.agreementRevisionAsset.findMany({ where: { agreementRevisionId: persisted.agreementId } });
      assert.equal(rows.length, 2);
    });
  } finally {
    if (cleanupQuoteIds.length) {
      const revs = await db.agreementRevision.findMany({ where: { quotationId: { in: cleanupQuoteIds } }, select: { id: true } });
      const revIds = revs.map((r) => r.id);
      if (revIds.length) await db.agreementRevisionAsset.deleteMany({ where: { agreementRevisionId: { in: revIds } } });
      await db.quotation.updateMany({ where: { id: { in: cleanupQuoteIds } }, data: { activeAgreementId: null, acceptedAgreementId: null } });
      await db.agreementRevision.deleteMany({ where: { quotationId: { in: cleanupQuoteIds } } });
      await db.quotationReferenceImage.deleteMany({ where: { quotationId: { in: cleanupQuoteIds } } });
      await db.quotation.deleteMany({ where: { id: { in: cleanupQuoteIds } } });
    }
    if (cleanupAssetIds.length) {
      for (const aId of cleanupAssetIds) {
        const a = await db.referenceImageAsset.findUnique({ where: { id: aId } });
        if (a) {
          await db.referenceImageAsset.delete({ where: { id: aId } }).catch(() => undefined);
          try { fs.unlinkSync(resolvePrivateStoragePath(a.storageKey)); } catch {}
        }
      }
    }
    await db.$disconnect();
  }
});
