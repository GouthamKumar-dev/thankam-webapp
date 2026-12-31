import 'reflect-metadata';
import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import * as fs from 'fs';
import * as path from 'path';
import * as os from 'os';
import * as tls from 'tls';
import * as url from 'url';
import * as http from 'http';
import * as zlib from 'zlib';
import * as express from 'express';
import * as nodemailer from 'nodemailer';
import { BadGatewayException, BadRequestException, ConflictException, Logger, UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import { IoAdapter } from '@nestjs/platform-socket.io';
import { AgreementStatus, CustomerRequestStatus, QuotationSource, QuotationStatus, Role } from '@prisma/client';
import { io as ioClient } from 'socket.io-client';
import {
  createCorsOriginCallback,
  isAllowedCorsOrigin,
  parseAllowedCorsOrigins,
} from '../../common/utils/cors-config';
import {
  assertStorageDirectoriesIsolated,
  resolveUploadStaticRequestPath,
} from '../../common/utils/upload-path.util';
import {
  buildSmtpTransportConfig,
  EmailNotificationService,
} from '../notifications/email.service';
import { Msg91Service } from '../notifications/msg91.service';
import { SettingsService } from '../settings/settings.service';
import { QuotationsService } from './quotations.service';
import { QuotationsWorkflowGateway } from './quotations-workflow.gateway';
import { prepareLocalLogoDataUri } from './quotation-document-tokens';
import { renderStructuredQuotationHtml } from './quotation-structured-html-renderer';
import { renderStructuredQuotationPdf } from './quotation-structured-pdf-renderer';
import { renderStructuredAgreementHtml } from './agreement-structured-html-renderer';
import { renderStructuredAgreementPdf } from './agreement-structured-pdf-renderer';
import { extractPdfSemanticDetails } from './quotation-semantic-parity';
import { projectCustomerQuotation } from './quotation-customer-presentation';
import {
  createAgreementSnapshotV2,
  projectAgreementPresentation,
  resolveApplicableAgreementTerms,
  verifyAgreementSnapshotV2,
} from './agreement-snapshot-v2';

test('Release Prep Security: SMTP TLS enforces strict cert verification and blocks insecure overrides', async () => {
  const cfg465 = buildSmtpTransportConfig({
    get: (k: string) =>
      ({
        SMTP_HOST: 'smtp.example.org',
        SMTP_PORT: '465',
        SMTP_USER: 'mailer@example.org',
        SMTP_PASS: 'super-secret-pass',
      })[k],
  } as any);
  assert.ok(cfg465);
  assert.equal(cfg465.secure, true);
  assert.equal(cfg465.tls.rejectUnauthorized, true);
  assert.equal(cfg465.tls.minVersion, 'TLSv1.2');
  assert.equal(cfg465.tls.servername, 'smtp.example.org');

  const cfg587 = buildSmtpTransportConfig({
    get: (k: string) =>
      ({
        SMTP_HOST: 'smtp.example.org',
        SMTP_PORT: '587',
        SMTP_USER: 'mailer@example.org',
        SMTP_PASS: 'super-secret-pass',
      })[k],
  } as any);
  assert.ok(cfg587);
  assert.equal(cfg587.secure, false);
  assert.equal(cfg587.requireTLS, true);
  assert.equal(cfg587.tls.rejectUnauthorized, true);

  assert.throws(
    () =>
      buildSmtpTransportConfig({
        get: (k: string) =>
          ({
            SMTP_HOST: 'smtp.example.org',
            SMTP_PORT: '465',
            SMTP_USER: 'mailer@example.org',
            SMTP_PASS: 'super-secret-pass',
            SMTP_TLS_REJECT_UNAUTHORIZED: 'false',
          })[k],
      } as any),
    /prohibited/i,
  );

  // When insecure TLS override is attempted, EmailNotificationService refuses to initialize or send
  const svc = new EmailNotificationService(
    {
      get: (k: string) =>
        ({
          SMTP_HOST: 'smtp.example.org',
          SMTP_PORT: '465',
          SMTP_USER: 'mailer@example.org',
          SMTP_PASS: 'super-secret-pass',
          SMTP_TLS_REJECT_UNAUTHORIZED: 'false',
        })[k],
    } as any,
    {} as any,
  );
  const res = await svc.send({
    toEmail: 'qa-recipient@example.test',
    toName: 'QA Recipient',
    subject: 'TLS test',
    htmlContent: '<p>Test</p>',
  });
  assert.equal(res.success, false);
  assert.equal(res.method, 'NONE');
  assert.ok(res.error?.includes('prohibited'));
  assert.equal(res.error?.includes('super-secret-pass'), false);
});

test('Release Prep Security: Production & staging CORS rejects wildcards, HTTP, LAN, wrong ports, and deceptive subdomains', async () => {
  // Missing / invalid production allowlists fail closed
  for (const badEnv of [
    { NODE_ENV: 'production' },
    { NODE_ENV: 'production', FRONTEND_URLS: '*' },
    { NODE_ENV: 'production', FRONTEND_URLS: 'http://thankamevents.in' },
    { NODE_ENV: 'production', FRONTEND_URLS: 'https://localhost:5173' },
    { NODE_ENV: 'production', FRONTEND_URLS: 'https://192.168.1.50' },
    { NODE_ENV: 'production', FRONTEND_URLS: 'https://thankamevents.in/' },
    { NODE_ENV: 'staging', FRONTEND_URLS: 'not-a-url' },
  ]) {
    assert.throws(() => parseAllowedCorsOrigins(badEnv));
  }

  const prodConfig = parseAllowedCorsOrigins({
    NODE_ENV: 'production',
    FRONTEND_URLS: 'https://thankamevents.in,https://portal.thankamevents.in',
  });
  assert.equal(isAllowedCorsOrigin('https://thankamevents.in', prodConfig), true);
  assert.equal(isAllowedCorsOrigin('https://portal.thankamevents.in', prodConfig), true);
  assert.equal(isAllowedCorsOrigin(undefined, prodConfig), true);

  for (const badOrigin of [
    'http://thankamevents.in',
    'https://thankamevents.in.evil.com',
    'https://evil-thankamevents.in',
    'https://thankamevents.in:8443',
    'http://localhost:5173',
    'https://localhost:5173',
    'http://192.168.1.10:5173',
    'https://10.0.0.5',
    'null',
    '*',
  ]) {
    assert.equal(
      isAllowedCorsOrigin(badOrigin, prodConfig),
      false,
      `Must reject unauthorized production origin: ${badOrigin}`,
    );
  }

  // WebSocket gateway uses shared origin callback (not wildcard origin:true)
  const wsMeta: any = Reflect.getMetadata('websockets:gateway_options', QuotationsWorkflowGateway);
  assert.ok(wsMeta?.cors, 'WebSocket gateway must configure cors options');
  assert.notEqual(wsMeta.cors.origin, true, 'WebSocket CORS must not permit arbitrary origins');
  assert.equal(typeof wsMeta.cors.origin, 'function');

  const savedNodeEnv = process.env.NODE_ENV;
  const savedOrigins = process.env.FRONTEND_URLS;
  try {
    process.env.NODE_ENV = 'production';
    process.env.FRONTEND_URLS = 'https://thankamevents.in';
    const cb = createCorsOriginCallback();
    await new Promise<void>((resolve, reject) => {
      cb('https://thankamevents.in', (err, ok) => {
        try {
          assert.equal(err, null);
          assert.equal(ok, true);
          cb('https://thankamevents.in.evil.com', (err2, ok2) => {
            assert.equal(err2, null);
            assert.equal(ok2, false);
            resolve();
          });
        } catch (e) {
          reject(e);
        }
      });
    });
  } finally {
    if (savedNodeEnv === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = savedNodeEnv;
    if (savedOrigins === undefined) delete process.env.FRONTEND_URLS;
    else process.env.FRONTEND_URLS = savedOrigins;
  }
});

test('Release Prep Security: Production OTP development fallback is unconditionally disabled', async () => {
  const savedNodeEnv = process.env.NODE_ENV;
  const savedFallback = process.env.ALLOW_OTP_DEV_FALLBACK;
  let createdOtpRows = 0;

  try {
    process.env.NODE_ENV = 'production';
    process.env.ALLOW_OTP_DEV_FALLBACK = 'true';
    const svc = new QuotationsService(
      {
        user: { findFirst: async () => null },
        quotation: { findFirst: async () => null, count: async () => 0 },
        customerPortalOtp: {
          create: async () => {
            createdOtpRows++;
            return {};
          },
        },
      } as any,
      {} as any,
      {} as any,
      {} as any,
      {
        sendWidgetOtp: async () => ({ success: false, error: 'Provider offline' }),
      } as any,
      {} as any,
      {} as any,
    );

    await assert.rejects(
      () => svc.requestCustomerOtp('9895111001', '11'),
      BadGatewayException,
    );
    assert.equal(createdOtpRows, 0, 'Production OTP failure must fail closed without storing dev OTP');
  } finally {
    if (savedNodeEnv === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = savedNodeEnv;
    if (savedFallback === undefined) delete process.env.ALLOW_OTP_DEV_FALLBACK;
    else process.env.ALLOW_OTP_DEV_FALLBACK = savedFallback;
  }
});

test('Release Prep Branding & Storage: Deployment-safe logo resolution, storage isolation & document rendering', async () => {
  const savedEnv = {
    NODE_ENV: process.env.NODE_ENV,
    APP_URL: process.env.APP_URL,
    PUBLIC_ASSET_ORIGIN: process.env.PUBLIC_ASSET_ORIGIN,
  };

  try {
    // 1. Storage isolation refuses identical or nested directories
    const tmpBase = fs.mkdtempSync(path.join(os.tmpdir(), 'thankam-storage-iso-'));
    const pubDir = path.join(tmpBase, 'uploads');
    const privNested = path.join(pubDir, 'private-ref');
    const privSeparate = path.join(tmpBase, 'private-ref');
    assert.throws(() => assertStorageDirectoriesIsolated(pubDir, pubDir));
    assert.throws(() => assertStorageDirectoriesIsolated(pubDir, privNested));
    assert.throws(() => assertStorageDirectoriesIsolated(privNested, pubDir));
    const isolated = assertStorageDirectoriesIsolated(pubDir, privSeparate);
    assert.equal(isolated.publicUploadDir, path.resolve(pubDir));
    assert.equal(isolated.privateReferenceDir, path.resolve(privSeparate));
    fs.rmSync(tmpBase, { recursive: true, force: true });

    // 2. Company setting rejects localhost/private IP in staging/production
    process.env.NODE_ENV = 'production';
    process.env.APP_URL = 'https://thankamevents.in';
    process.env.PUBLIC_ASSET_ORIGIN = 'https://thankamevents.in';

    const settingsSvc = new SettingsService(
      { setting: { upsert: async () => ({}) } } as any,
      {} as any,
    );
    await assert.rejects(
      () =>
        settingsSvc.upsert('company', {
          name: 'Thankam Events',
          logoUrl: 'http://localhost:4000/uploads/logo.png',
        }),
      BadRequestException,
    );

    // 3. Stale localhost upload path normalizes to configured HTTPS public origin in strict mode without modifying DB
    const qSvc = new QuotationsService(
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
    );
    const normalized = (qSvc as any).normalizeCompanySetting({
      name: 'Thankam Events',
      logoUrl: 'http://localhost:4000/uploads/1779547917732-656358063.png',
      faviconUrl: 'http://localhost:4000/uploads/1779547938392-731351778.png',
      website: 'https://thankamevents.in',
    });
    assert.equal(normalized.logoUrl, 'https://thankamevents.in/uploads/1779547917732-656358063.png');
    assert.equal(normalized.faviconUrl, 'https://thankamevents.in/uploads/1779547938392-731351778.png');
    assert.equal(normalized.logoUrl.includes('localhost'), false);

    // 4. Local approved document logo embeds cleanly in structured Quotation & Agreement HTML/PDF
    const logoDataUri = prepareLocalLogoDataUri();
    assert.ok(logoDataUri?.startsWith('data:image/png;base64,'));
    const branding = {
      name: 'Thankam Events',
      legalName: 'Thankam Events Management',
      tagline: 'Celebrations Crafted',
      website: 'https://thankamevents.in',
      contact: '+91 97456 84766',
      altContact: null,
      email: 'info@thankamevents.in',
      address: 'Kollam, Kerala',
      gstNumber: null,
      logoDataUri,
    };
    const fakeQuotation: any = {
      id: '11111111-1111-4111-8111-111111111111',
      quotationNumber: 'Q-RP-2026-0001',
      customerName: 'Release Prep Fixture',
      customerPhone: '9895000001',
      customerEmail: 'rp@example.test',
      customerAddress: 'Kochi',
      eventDate: new Date('2030-12-01T00:00:00Z'),
      eventType: 'Wedding',
      venue: 'Grand Hall',
      guestCount: 200,
      subTotal: '100000.00',
      discountAmount: '0.00',
      extraChargesAmount: '0.00',
      gstPercent: '5.00',
      gstAmount: '5000.00',
      grandTotal: '105000.00',
      notes: null,
      terms: '50% advance on confirmation, 40% on event date morning, 10% upon event completion.',
      paymentPolicyMode: 'CUSTOM',
      commercialVersion: 1,
      presentationSchemaVersion: 1,
      sections: [{ id: 'sec-1', title: 'Catering', parentId: null, sortOrder: 0 }],
      items: [
        {
          id: 'item-1',
          sectionId: 'sec-1',
          presentationSortOrder: 0,
          sortOrder: 0,
          name: 'Heritage Feast',
          pricingKind: 'GROUP',
          groupPricingMode: 'PER_PERSON',
          pricingGroupId: 'grp-1',
          quantity: '200',
          unit: 'guest',
          unitPrice: '500.00',
          amount: '100000.00',
        },
        {
          id: 'item-2',
          sectionId: 'sec-1',
          presentationSortOrder: 1,
          sortOrder: 1,
          name: 'Avial',
          pricingKind: 'GROUP_DISH',
          pricingGroupId: 'grp-1',
          quantity: '0',
          unit: 'serving',
          unitPrice: '0.00',
          amount: '0.00',
        },
      ],
      referenceImages: [],
    };
    const pres = projectCustomerQuotation(fakeQuotation);
    const qHtml = renderStructuredQuotationHtml(pres, branding);
    assert.ok(qHtml.html.includes('data:image/png;base64,'));
    const qPdf = await renderStructuredQuotationPdf(pres, branding);
    assert.equal(qPdf.subarray(0, 4).toString('ascii'), '%PDF');

    const applicableTerms = resolveApplicableAgreementTerms(fakeQuotation, null, {
      failClosedOnMissing: true,
      quotationTotal: fakeQuotation.grandTotal,
    });
    const env = createAgreementSnapshotV2({
      identity: {
        agreementId: '22222222-2222-4222-8222-222222222222',
        quotationId: fakeQuotation.id,
        quotationReference: fakeQuotation.quotationNumber,
        commercialVersion: 1,
        issuedAt: '2026-12-29T12:00:00.000Z',
      },
      presentation: pres,
      branding,
      applicableTerms,
    });
    const verifiedEnv = verifyAgreementSnapshotV2(env, {
      agreementId: '22222222-2222-4222-8222-222222222222',
      quotationId: fakeQuotation.id,
      commercialVersion: 1,
      issuedAt: '2026-12-29T12:00:00.000Z',
    });
    const agPres = projectAgreementPresentation(verifiedEnv);
    const agHtml = renderStructuredAgreementHtml(agPres);
    assert.ok(agHtml.html.includes('data:image/png;base64,'));
    const agPdf = await renderStructuredAgreementPdf(agPres);
    assert.equal(agPdf.subarray(0, 4).toString('ascii'), '%PDF');
  } finally {
    if (savedEnv.NODE_ENV === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = savedEnv.NODE_ENV;
    if (savedEnv.APP_URL === undefined) delete process.env.APP_URL;
    else process.env.APP_URL = savedEnv.APP_URL;
    if (savedEnv.PUBLIC_ASSET_ORIGIN === undefined) delete process.env.PUBLIC_ASSET_ORIGIN;
    else process.env.PUBLIC_ASSET_ORIGIN = savedEnv.PUBLIC_ASSET_ORIGIN;
  }
});

test('Release Prep Runtime: Local TLS socket rejects untrusted cert and static /uploads/ isolates private assets & CORS', async () => {
  // 1. Real TLS peer failure + static /uploads/ isolation and CORS verification
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'thankam-rp-runtime-'));
  try {
    const pubDir = path.join(tmpDir, 'public-uploads');
    const privDir = path.join(tmpDir, 'private-ref');
    assertStorageDirectoriesIsolated(pubDir, privDir);
    fs.mkdirSync(pubDir, { recursive: true });
    fs.mkdirSync(privDir, { recursive: true });
    fs.writeFileSync(path.join(pubDir, 'logo.png'), Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
    fs.writeFileSync(path.join(privDir, 'secret-ref.png'), Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));

    // Real Express static serving mirroring main.ts /uploads/ policy
    const corsConfig = parseAllowedCorsOrigins({
      NODE_ENV: 'production',
      FRONTEND_URLS: 'https://thankamevents.in',
    });
    const app = express();
    app.use(
      '/uploads',
      express.static(pubDir, {
        setHeaders: (res) => {
          const reqOrigin = res.req?.headers?.origin;
          const originStr = Array.isArray(reqOrigin) ? reqOrigin[0] : reqOrigin;
          if (originStr && isAllowedCorsOrigin(originStr, corsConfig)) {
            res.setHeader('Access-Control-Allow-Origin', originStr);
            res.setHeader('Vary', 'Origin');
          }
          res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
          res.setHeader('X-Content-Type-Options', 'nosniff');
        },
      }),
    );

    const server = await new Promise<http.Server>((resolve) => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });
    try {
      const addr = server.address() as { port: number };
      const base = `http://127.0.0.1:${addr.port}`;

      const allowedRes = await fetch(`${base}/uploads/logo.png`, {
        headers: { Origin: 'https://thankamevents.in' },
      });
      assert.equal(allowedRes.status, 200);
      assert.equal(allowedRes.headers.get('access-control-allow-origin'), 'https://thankamevents.in');
      assert.equal(allowedRes.headers.get('x-content-type-options'), 'nosniff');

      const blockedRes = await fetch(`${base}/uploads/logo.png`, {
        headers: { Origin: 'https://evil-thankamevents.in' },
      });
      assert.equal(blockedRes.status, 200);
      assert.equal(blockedRes.headers.get('access-control-allow-origin'), null);

      // Private reference asset key must never be served statically from /uploads/
      const privRes = await fetch(`${base}/uploads/secret-ref.png`);
      assert.equal(privRes.status, 404);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }

    // Real nodemailer transport configuration built for TLS verifies strict rejectUnauthorized=true on closed/invalid peer
    const smtpCfg = buildSmtpTransportConfig({
      get: (k: string) =>
        ({
          SMTP_HOST: '127.0.0.1',
          SMTP_PORT: '465',
          SMTP_USER: 'mailer',
          SMTP_PASS: 'secret-token-xyz',
        })[k],
    } as any)!;
    const closedPortServer = tls.createServer({}, () => {});
    const tlsPort = await new Promise<number>((resolve) => {
      closedPortServer.listen(0, '127.0.0.1', () => {
        resolve((closedPortServer.address() as { port: number }).port);
      });
    });
    try {
      const transport = nodemailer.createTransport({ ...smtpCfg, port: tlsPort });
      await assert.rejects(() => transport.verify());
    } finally {
      await new Promise<void>((resolve) => closedPortServer.close(() => resolve()));
    }
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('RP-F02 & RP-F03: Real Socket.IO origin allowRequest, polling & websocket transports, and quotation room isolation', async () => {
  const savedNodeEnv = process.env.NODE_ENV;
  const savedOrigins = process.env.FRONTEND_URLS;
  const savedPortalSecret = process.env.CUSTOMER_PORTAL_JWT_SECRET;
  const savedAccessSecret = process.env.JWT_ACCESS_SECRET;

  const portalSecret = 'rp-test-portal-secret-0123456789abcdef';
  const adminSecret = 'rp-test-admin-secret-0123456789abcdef';
  process.env.NODE_ENV = 'staging';
  process.env.FRONTEND_URLS = 'https://staging.thankamevents.in';
  process.env.CUSTOMER_PORTAL_JWT_SECRET = portalSecret;
  process.env.JWT_ACCESS_SECRET = adminSecret;

  const quoteAId = '11111111-1111-4111-8111-11111111111a';
  const quoteDeletedId = '22222222-2222-4222-8222-22222222222d';
  const fakeDbRows = [
    { id: quoteAId, customerPhone: '9895111001', isDeleted: false, source: QuotationSource.CUSTOMER_PORTAL },
    { id: quoteDeletedId, customerPhone: '9895111001', isDeleted: true, source: QuotationSource.CUSTOMER_PORTAL },
  ];

  const fakePrisma = {
    quotation: {
      findFirst: async ({ where }: any) => {
        const match = fakeDbRows.find((r) => {
          if (r.id !== where?.id) return false;
          if (where?.isDeleted !== undefined && r.isDeleted !== where.isDeleted) return false;
          if (where?.source !== undefined && r.source !== where.source) return false;
          if (Array.isArray(where?.OR)) {
            return where.OR.some((cond: any) => {
              if (cond.customerPhone && typeof cond.customerPhone === 'string') {
                return r.customerPhone === cond.customerPhone;
              }
              if (cond.customerPhone?.endsWith) {
                return r.customerPhone.endsWith(cond.customerPhone.endsWith);
              }
              return false;
            });
          }
          return true;
        });
        return match ? { id: match.id } : null;
      },
    },
  };

  const jwtService = new JwtService({});
  const customerAToken = await jwtService.signAsync(
    { phone: '9895111001', type: 'customer_portal' },
    { secret: portalSecret, expiresIn: '1h' },
  );
  const customerBToken = await jwtService.signAsync(
    { phone: '9895222002', type: 'customer_portal' },
    { secret: portalSecret, expiresIn: '1h' },
  );
  const staffToken = await jwtService.signAsync(
    { sub: 'staff-1', role: Role.STAFF },
    { secret: adminSecret, expiresIn: '1h' },
  );
  const expiredToken = await jwtService.signAsync(
    { phone: '9895111001', type: 'customer_portal' },
    { secret: portalSecret, expiresIn: -10 },
  );

  const moduleRef = await Test.createTestingModule({
    providers: [
      QuotationsWorkflowGateway,
      { provide: JwtService, useValue: jwtService },
      {
        provide: (await import('@nestjs/config')).ConfigService,
        useValue: {
          get: (k: string) =>
            ({
              CUSTOMER_PORTAL_JWT_SECRET: portalSecret,
              JWT_ACCESS_SECRET: adminSecret,
            })[k],
        },
      },
      {
        provide: (await import('../../common/prisma/prisma.service')).PrismaService,
        useValue: fakePrisma,
      },
    ],
  }).compile();

  const app = moduleRef.createNestApplication();
  app.useWebSocketAdapter(new IoAdapter(app));
  await app.init();
  await app.listen(0, '127.0.0.1');
  const gateway = moduleRef.get(QuotationsWorkflowGateway);

  try {
    const addr = app.getHttpServer().address() as { port: number };
    const wsUrl = `http://127.0.0.1:${addr.port}/workflow`;

    const connectAttempt = (opts: {
      origin?: string;
      token?: string;
      transport: 'polling' | 'websocket';
    }) =>
      new Promise<{ connected: boolean; error?: string; client?: any }>((resolve) => {
        const client = ioClient(wsUrl, {
          transports: [opts.transport],
          forceNew: true,
          reconnection: false,
          timeout: 3000,
          auth: opts.token ? { token: opts.token } : undefined,
          extraHeaders:
            opts.origin !== undefined
              ? { origin: opts.origin }
              : undefined,
        });
        const timer = setTimeout(() => {
          client.disconnect();
          resolve({ connected: false, error: 'timeout' });
        }, 3500);
        client.on('connect', () => {
          clearTimeout(timer);
          resolve({ connected: true, client });
        });
        client.on('connect_error', (err) => {
          clearTimeout(timer);
          client.disconnect();
          resolve({ connected: false, error: err?.message || 'connect_error' });
        });
      });

    // 1. RP-F02: Reject unauthorized origins, deceptive subdomains, missing origins, and unauthenticated clients
    for (const transport of ['polling', 'websocket'] as const) {
      const badOriginRes = await connectAttempt({
        origin: 'https://staging.thankamevents.in.evil.com',
        token: customerAToken,
        transport,
      });
      assert.equal(badOriginRes.connected, false, `Must reject deceptive origin via ${transport}`);

      const missingOriginRes = await connectAttempt({
        origin: undefined,
        token: customerAToken,
        transport,
      });
      assert.equal(missingOriginRes.connected, false, `Must fail closed on missing origin in strict mode via ${transport}`);
    }

    // Expired JWT cannot establish session
    const expiredRes = await connectAttempt({
      origin: 'https://staging.thankamevents.in',
      token: expiredToken,
      transport: 'websocket',
    });
    assert.equal(expiredRes.connected, false);

    // Unauthenticated client from authorized origin gets disconnected immediately
    const unauthConnected = await new Promise<boolean>((resolve) => {
      const client = ioClient(wsUrl, {
        transports: ['websocket'],
        forceNew: true,
        reconnection: false,
        extraHeaders: { origin: 'https://staging.thankamevents.in' },
      });
      client.on('workflow:connected', () => {
        client.disconnect();
        resolve(true);
      });
      client.on('disconnect', () => resolve(false));
      client.on('connect_error', () => resolve(false));
    });
    assert.equal(unauthConnected, false);

    // 2. RP-F03: Authorized polling & websocket connections + cross-customer quotation room isolation
    const connA = await connectAttempt({
      origin: 'https://staging.thankamevents.in',
      token: customerAToken,
      transport: 'websocket',
    });
    assert.equal(connA.connected, true);

    const connB = await connectAttempt({
      origin: 'https://staging.thankamevents.in',
      token: customerBToken,
      transport: 'polling',
    });
    assert.equal(connB.connected, true);

    const connStaff = await connectAttempt({
      origin: 'https://staging.thankamevents.in',
      token: staffToken,
      transport: 'websocket',
    });
    assert.equal(connStaff.connected, true);

    const emitAck = (client: any, payload: any) =>
      new Promise<any>((resolve) => {
        client.emit('workflow:subscribeQuotation', payload, (res: any) => resolve(res));
      });

    try {
      // Customer A can subscribe to own quotation
      const subA = await emitAck(connA.client, { quotationId: quoteAId });
      assert.equal(subA.ok, true);

      // Customer B cannot subscribe to Customer A's quotation, deleted quotation, or nonexistent quotation (identical refusal)
      const subBOnA = await emitAck(connB.client, { quotationId: quoteAId });
      const subBOnDeleted = await emitAck(connB.client, { quotationId: quoteDeletedId });
      const subBOnMissing = await emitAck(connB.client, { quotationId: '33333333-3333-4333-8333-333333333333' });
      assert.equal(subBOnA.ok, false);
      assert.equal(subBOnDeleted.ok, false);
      assert.equal(subBOnMissing.ok, false);
      assert.equal(subBOnA.error, subBOnMissing.error);

      // Staff can subscribe to non-deleted quotation, blocked on deleted
      const subStaffOk = await emitAck(connStaff.client, { quotationId: quoteAId });
      const subStaffDel = await emitAck(connStaff.client, { quotationId: quoteDeletedId });
      assert.equal(subStaffOk.ok, true);
      assert.equal(subStaffDel.ok, false);

      // Emit status event for Customer A's quotation; Customer B must receive zero events
      const aEvents: any[] = [];
      const bEvents: any[] = [];
      const staffEvents: any[] = [];
      connA.client.on('workflow:quotation.status', (e: any) => aEvents.push(e));
      connB.client.on('workflow:quotation.status', (e: any) => bEvents.push(e));
      connStaff.client.on('workflow:quotation.status', (e: any) => staffEvents.push(e));

      gateway.emitQuotationStatusUpdated({
        quotationId: quoteAId,
        quotationNumber: 'Q-WS-001',
        customerPhone: '9895111001',
        status: 'FINALIZED',
      });
      await new Promise((r) => setTimeout(r, 250));
      assert.ok(aEvents.length >= 1);
      assert.ok(staffEvents.length >= 1);
      assert.equal(bEvents.length, 0, 'Customer B must never receive Customer A quotation events');
    } finally {
      connA.client?.disconnect();
      connB.client?.disconnect();
      connStaff.client?.disconnect();
    }
  } finally {
    await app.close();
    if (savedNodeEnv === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = savedNodeEnv;
    if (savedOrigins === undefined) delete process.env.FRONTEND_URLS;
    else process.env.FRONTEND_URLS = savedOrigins;
    if (savedPortalSecret === undefined) delete process.env.CUSTOMER_PORTAL_JWT_SECRET;
    else process.env.CUSTOMER_PORTAL_JWT_SECRET = savedPortalSecret;
    if (savedAccessSecret === undefined) delete process.env.JWT_ACCESS_SECRET;
    else process.env.JWT_ACCESS_SECRET = savedAccessSecret;
  }
});

test('RP-F04 & RP-F09 & RP-F10: Strict-mode staging OTP block, non-500 CORS rejection & redacted notification/workflow logs', async () => {
  const savedNodeEnv = process.env.NODE_ENV;
  const savedStrictCors = process.env.STRICT_CORS_ORIGINS;
  const savedFallback = process.env.ALLOW_OTP_DEV_FALLBACK;
  const savedOrigins = process.env.FRONTEND_URLS;

  // Capture Nest Logger stdout messages
  const capturedLogs: string[] = [];
  const origLog = Logger.prototype.log;
  const origWarn = Logger.prototype.warn;
  const origError = Logger.prototype.error;
  Logger.prototype.log = function (msg: any) {
    capturedLogs.push(String(msg));
  };
  Logger.prototype.warn = function (msg: any) {
    capturedLogs.push(String(msg));
  };
  Logger.prototype.error = function (msg: any) {
    capturedLogs.push(String(msg));
  };

  try {
    // 1. RP-F04: Staging + STRICT_CORS_ORIGINS ignore ALLOW_OTP_DEV_FALLBACK=true, and verifyCustomerOtp blocks prior fallback hashes
    const bcrypt = await import('bcrypt');
    const priorFallbackHash = await bcrypt.hash('4927', 10);

    for (const envCase of [
      { NODE_ENV: 'staging', ALLOW_OTP_DEV_FALLBACK: 'true', STRICT_CORS_ORIGINS: '' },
      { NODE_ENV: 'development', ALLOW_OTP_DEV_FALLBACK: 'true', STRICT_CORS_ORIGINS: 'true' },
    ]) {
      process.env.NODE_ENV = envCase.NODE_ENV;
      process.env.ALLOW_OTP_DEV_FALLBACK = envCase.ALLOW_OTP_DEV_FALLBACK;
      process.env.STRICT_CORS_ORIGINS = envCase.STRICT_CORS_ORIGINS;

      let createdRows = 0;
      const svc = new QuotationsService(
        {
          user: { findFirst: async () => null },
          quotation: { findFirst: async () => null, count: async () => 0 },
          customerPortalOtp: {
            create: async () => {
              createdRows++;
              return {};
            },
            findFirst: async () => ({
              id: 'otp-old-1',
              phone: '9895987654',
              codeHash: priorFallbackHash,
              expiresAt: new Date(Date.now() + 60_000),
              verifiedAt: null,
            }),
          },
        } as any,
        {} as any,
        {} as any,
        {} as any,
        {
          sendWidgetOtp: async () => ({
            success: false,
            error: 'provider authkey=AUTHKEY_SENTINEL_999 phone=9895987654 otp 4927 rejected',
          }),
        } as any,
        {} as any,
        {} as any,
      );

      await assert.rejects(() => svc.requestCustomerOtp('9895987654', '11'), BadGatewayException);
      assert.equal(createdRows, 0);
      await assert.rejects(
        () => svc.verifyCustomerOtp('9895987654', '4927', 'Existing Customer'),
        UnauthorizedException,
      );
    }

    // 2. RP-F09: Controlled CORS rejection avoids HTTP 500 on disallowed origin
    process.env.NODE_ENV = 'production';
    process.env.FRONTEND_URLS = 'https://thankamevents.in';
    const nestTestMod = await Test.createTestingModule({}).compile();
    const httpApp = nestTestMod.createNestApplication();
    httpApp.enableCors({ origin: createCorsOriginCallback(), credentials: true });
    const expressInstance = httpApp.getHttpAdapter().getInstance();
    expressInstance.get('/api/health-rp', (_req: any, res: any) => res.json({ ok: true }));
    await httpApp.init();
    await httpApp.listen(0, '127.0.0.1');
    try {
      const port = (httpApp.getHttpServer().address() as { port: number }).port;
      const blockedHttp = await fetch(`http://127.0.0.1:${port}/api/health-rp`, {
        headers: { Origin: 'https://evil-attacker.test' },
      });
      assert.notEqual(blockedHttp.status, 500);
      assert.equal(blockedHttp.headers.get('access-control-allow-origin'), null);

      const allowedHttp = await fetch(`http://127.0.0.1:${port}/api/health-rp`, {
        headers: { Origin: 'https://thankamevents.in' },
      });
      assert.equal(allowedHttp.status, 200);
      assert.equal(allowedHttp.headers.get('access-control-allow-origin'), 'https://thankamevents.in');
    } finally {
      await httpApp.close();
    }

    // 3. RP-F10: Logging redacts phones, emails, subjects, OTPs, and provider error payloads
    const msg91 = new Msg91Service({
      get: (k: string) =>
        ({
          MSG91_AUTH_KEY: 'AUTHKEY_SENTINEL_999',
          MSG91_WIDGET_ID: 'WIDGET_1',
          MSG91_FROM_EMAIL: 'no-reply@thankamevents.in',
        })[k],
    } as any);
    const origFetch = global.fetch;
    global.fetch = (async () =>
      ({
        ok: false,
        status: 401,
        text: async () =>
          JSON.stringify({
            type: 'error',
            message: 'secret-token=SMTP_PASS_SENTINEL_888 for secret-client@example.test 9895987654',
          }),
      }) as any) as any;
    try {
      await msg91.sendWidgetOtp('9895987654', '11');
      await assert.rejects(() =>
        msg91.sendEmail({
          to: { name: 'Alice', email: 'secret-client@example.test' },
          subject: 'CONFIDENTIAL_SUBJECT_SENTINEL',
          html: '<p>Confidential quote</p>',
        }),
      );
    } finally {
      global.fetch = origFetch;
    }

    const joinedLogs = capturedLogs.join('\n');
    for (const sensitive of [
      '9895987654',
      'secret-client@example.test',
      'CONFIDENTIAL_SUBJECT_SENTINEL',
      'AUTHKEY_SENTINEL_999',
      'SMTP_PASS_SENTINEL_888',
      '4927 is your',
    ]) {
      assert.equal(
        joinedLogs.includes(sensitive),
        false,
        `Sensitive value leaked into logs: ${sensitive}`,
      );
    }
    assert.ok(joinedLogs.includes('***7654') || joinedLogs.includes('se***@example.test'));
  } finally {
    Logger.prototype.log = origLog;
    Logger.prototype.warn = origWarn;
    Logger.prototype.error = origError;
    if (savedNodeEnv === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = savedNodeEnv;
    if (savedStrictCors === undefined) delete process.env.STRICT_CORS_ORIGINS;
    else process.env.STRICT_CORS_ORIGINS = savedStrictCors;
    if (savedFallback === undefined) delete process.env.ALLOW_OTP_DEV_FALLBACK;
    else process.env.ALLOW_OTP_DEV_FALLBACK = savedFallback;
    if (savedOrigins === undefined) delete process.env.FRONTEND_URLS;
    else process.env.FRONTEND_URLS = savedOrigins;
  }
});

test('RP-F05 & RP-F06: Consistent payment terms across quotation channels, unresolved draft safety & physical symlink storage isolation', async () => {
  // 1. RP-F05: Quotation HTML, PDF, and portal applicableTerms show COMPANY_DEFAULT 50/40/10 + general terms,
  // while invalid CUSTOM draft does not display unapproved obligations or silently substitute default.
  const prevFlag = process.env.QUOTATION_PRESENTATION_FOUNDATION;
  process.env.QUOTATION_PRESENTATION_FOUNDATION = 'true';
  try {
    const { QuotationPdfService } = await import('./quotation-pdf.service');
    const { SettingsService } = await import('../settings/settings.service');

    const company = {
      name: 'Thankam Events',
      legalName: 'Thankam Events Management',
      tagline: 'Celebrations Crafted',
      website: 'https://thankamevents.in',
      contact: '+91 97456 84766',
      email: 'info@thankamevents.in',
      address: 'Kollam, Kerala',
      gstNumber: null,
      logoUrl: '',
      faviconUrl: '',
      logoName: 'TE',
      defaultTerms: '50% advance on confirmation, 40% on the event date morning, 10% upon event completion.',
    };

    const companyDefaultQuote: any = {
      id: '44444444-4444-4444-8444-444444444444',
      quotationNumber: 'Q-RP-F05-DEFAULT',
      customerName: 'RP F05 Client',
      customerPhone: '9895000011',
      customerEmail: 'f05@example.test',
      eventDate: new Date('2031-04-20T00:00:00Z'),
      eventType: 'Wedding',
      venue: 'Royal Hall',
      guestCount: 200,
      subTotal: '100000.00',
      discountAmount: '0.00',
      extraChargesAmount: '0.00',
      gstPercent: '5.00',
      gstAmount: '5000.00',
      grandTotal: '105000.00',
      notes: 'Serve welcome drink at 6 PM.',
      terms: 'Venue must provide 3-phase power connection.',
      paymentPolicyMode: 'COMPANY_DEFAULT',
      commercialVersion: 1,
      reviewVersion: 1,
      presentationSchemaVersion: 1,
      sections: [{ id: 'sec-1', title: 'Catering', parentId: null, sortOrder: 0, description: null }],
      items: [
        {
          id: 'item-1',
          sectionId: 'sec-1',
          presentationSortOrder: 0,
          sortOrder: 0,
          name: 'Heritage Feast',
          pricingKind: 'GROUP',
          groupPricingMode: 'PER_PERSON',
          pricingGroupId: 'grp-1',
          quantity: '200',
          unit: 'guest',
          unitPrice: '500.00',
          amount: '100000.00',
          serviceDetails: null,
        },
        {
          id: 'item-2',
          sectionId: 'sec-1',
          presentationSortOrder: 1,
          sortOrder: 1,
          name: 'Avial',
          pricingKind: 'GROUP_DISH',
          pricingGroupId: 'grp-1',
          quantity: '0',
          unit: 'serving',
          unitPrice: '0.00',
          amount: '0.00',
          serviceDetails: null,
        },
      ],
      referenceImages: [],
    };

    const qSvc = new QuotationsService(
      {
        setting: { findUnique: async () => ({ value: company }) },
      } as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      new QuotationPdfService(),
    );

    const htmlRes = qSvc.renderPrintableHtml(companyDefaultQuote, company as any);
    assert.ok(htmlRes.html.includes('50% advance on confirmation, 40% on the event date morning, 10% upon event completion.'));
    assert.ok(htmlRes.html.includes('Venue must provide 3-phase power connection.'));
    assert.ok(htmlRes.html.includes('Applicable Payment Schedule'));

    const pdfBuf = await (qSvc as any).renderQuotationPdfBuffer(companyDefaultQuote, company);
    assert.equal(pdfBuf.subarray(0, 4).toString('ascii'), '%PDF');
    const pdfParsed = extractPdfSemanticDetails(pdfBuf);
    const pdfTextNormalized = pdfParsed.normalizedBusinessText;
    assert.ok(pdfTextNormalized.includes('50% advance on confirmation, 40% on the event date morning, 10% upon event completion.'));
    assert.ok(pdfTextNormalized.includes('Venue must provide 3-phase power connection.'));
    assert.ok(pdfTextNormalized.includes('Applicable Payment Schedule'));

    const portalTerms = await qSvc.getApplicableTermsForQuotation(companyDefaultQuote);
    assert.equal(portalTerms.source, 'EXPLICIT_APPROVED_TERMS');
    assert.ok(portalTerms.content.includes('50% advance on confirmation'));

    // Unresolved invalid custom draft must not render invalid custom payment text as approved
    const unresolvedDraft = {
      ...companyDefaultQuote,
      paymentPolicyMode: 'CUSTOM',
      terms: '50% advance only without balance schedule',
    };
    const unresolvedHtml = qSvc.renderPrintableHtml(unresolvedDraft, company as any);
    assert.equal(unresolvedHtml.html.includes('50% advance on confirmation'), false);
    assert.equal(unresolvedHtml.html.includes('50% advance only without balance schedule'), false);
    assert.ok(unresolvedHtml.html.includes('EXPLICIT_NONE'));

    // Updating company defaultTerms bumps reviewVersion on open unissued COMPANY_DEFAULT quotations
    let updateManyArgs: any = null;
    const settingsTxMock = {
      setting: { upsert: async ({ create }: any) => ({ key: 'company', value: create.value }) },
      quotation: {
        updateMany: async (args: any) => {
          updateManyArgs = args;
          return { count: 1 };
        },
      },
    };
    const settingsSvc = new SettingsService(
      {
        setting: { findUnique: async () => ({ key: 'company', value: company }) },
        quotation: { updateMany: async () => ({ count: 0 }) },
        $transaction: async (fn: any) => fn(settingsTxMock),
      } as any,
      {} as any,
    );
    await settingsSvc.upsert('company', {
      name: 'Thankam Events',
      defaultTerms: '60% advance on confirmation, 40% upon event completion.',
    });
    assert.ok(updateManyArgs);
    assert.equal(updateManyArgs.data.reviewVersion.increment, 1);

    // 2. RP-F06: Physical symlink / junction canonical path isolation & /uploads traversal prevention
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'thankam-f06-phys-'));
    try {
      const realPriv = path.join(tmpRoot, 'private-target');
      const realPub = path.join(tmpRoot, 'public-uploads');
      const linkPriv = path.join(tmpRoot, 'priv-junction');
      const innerLink = path.join(realPub, 'escape-junction');
      fs.mkdirSync(realPriv, { recursive: true });
      fs.mkdirSync(realPub, { recursive: true });
      fs.writeFileSync(path.join(realPriv, 'secret.png'), Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
      fs.writeFileSync(path.join(realPub, 'public.png'), Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));

      // Junction pointing directly to private storage
      fs.symlinkSync(realPriv, linkPriv, process.platform === 'win32' ? 'junction' : 'dir');
      fs.symlinkSync(realPriv, innerLink, process.platform === 'win32' ? 'junction' : 'dir');

      // Disjoint lexical paths whose canonical target overlaps must throw
      assert.throws(() => assertStorageDirectoriesIsolated(realPriv, linkPriv), /canonical target/i);
      assert.throws(() => assertStorageDirectoriesIsolated(linkPriv, realPriv), /canonical target/i);

      // Broken symlink fails closed
      const brokenDir = path.join(tmpRoot, 'deleted-target');
      const brokenLink = path.join(tmpRoot, 'broken-junction');
      fs.mkdirSync(brokenDir);
      fs.symlinkSync(brokenDir, brokenLink, process.platform === 'win32' ? 'junction' : 'dir');
      fs.rmSync(brokenDir, { recursive: true, force: true });
      assert.throws(() => assertStorageDirectoriesIsolated(brokenLink, realPriv));

      // Public /uploads/ path validator allows real public file, blocks junction escape into private directory
      assert.ok(resolveUploadStaticRequestPath(realPub, '/public.png'));
      assert.equal(resolveUploadStaticRequestPath(realPub, '/escape-junction/secret.png'), null);

      // Missing strict directory fails closed when verifyDirectoriesExistAndWritable is true
      assert.throws(() =>
        assertStorageDirectoriesIsolated(path.join(tmpRoot, 'missing-pub'), realPriv, {
          verifyDirectoriesExistAndWritable: true,
        }),
      );
    } finally {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    }
  } finally {
    if (prevFlag === undefined) delete process.env.QUOTATION_PRESENTATION_FOUNDATION;
    else process.env.QUOTATION_PRESENTATION_FOUNDATION = prevFlag;
  }
});

test('Preflight Gate C: Notification logging emits only fixed operational messages and allowlisted codes', async () => {
  const {
    maskOpaqueIdForLog,
    sanitizeNotificationError,
    summarizeProviderResponseForLog,
  } = await import('../../common/utils/log-redaction.util');

  const rawArbitraryErr = Object.assign(
    new Error('Arbitrary provider string containing Alice Smith https://internal.smtp/secret?k=123 and custom prose'),
    { code: 'ECONNREFUSED', statusCode: 502 },
  );
  const sanitizedWithCode = sanitizeNotificationError(rawArbitraryErr);
  assert.equal(sanitizedWithCode, 'Notification operation failed (code=ECONNREFUSED, http=502)');
  assert.equal(sanitizedWithCode.includes('Alice Smith'), false);
  assert.equal(sanitizedWithCode.includes('internal.smtp'), false);

  const sanitizedUnknown = sanitizeNotificationError(
    new Error('Arbitrary unallowlisted text without structured codes'),
  );
  assert.equal(sanitizedUnknown, 'Notification operation failed (UNCLASSIFIED_ERROR)');

  const tlsErr = sanitizeNotificationError(
    Object.assign(new Error('Raw TLS prose'), { code: 'DEPTH_ZERO_SELF_SIGNED_CERT' }),
  );
  assert.equal(tlsErr, 'Notification operation failed (code=DEPTH_ZERO_SELF_SIGNED_CERT)');

  // Arbitrary provider JSON values must be replaced with UNCLASSIFIED / UNCLASSIFIED_CODE
  const summarized = summarizeProviderResponseForLog(
    JSON.stringify({
      type: 'custom_weird_type_with_secret_prose',
      status: 'unexpected_status_blob',
      code: 'ARBITRARY_SECRET_URL_CODE',
      message: 'Should never appear',
      extra: 'Should never appear',
    }),
  );
  assert.deepEqual(JSON.parse(summarized), {
    type: 'UNCLASSIFIED',
    status: 'UNCLASSIFIED',
    code: 'UNCLASSIFIED_CODE',
  });
  assert.equal(summarized.includes('Should never appear'), false);
  assert.equal(summarized.includes('custom_weird_type'), false);

  assert.equal(maskOpaqueIdForLog('req_1234567890abcdef'), '***cdef');
  assert.equal(maskOpaqueIdForLog('short'), '[ID_REDACTED]');

  const capturedLogs: string[] = [];
  const origLog = Logger.prototype.log;
  const origWarn = Logger.prototype.warn;
  const origError = Logger.prototype.error;
  Logger.prototype.log = function (msg: unknown) {
    capturedLogs.push(String(msg));
  };
  Logger.prototype.warn = function (msg: unknown) {
    capturedLogs.push(String(msg));
  };
  Logger.prototype.error = function (msg: unknown) {
    capturedLogs.push(String(msg));
  };

  const origFetch = global.fetch;
  try {
    const msg91 = new Msg91Service({
      get: (k: string) =>
        ({
          MSG91_AUTH_KEY: 'GATE_C_AUTHKEY_999',
          MSG91_WIDGET_ID: 'WIDGET_GATE_C',
          MSG91_FROM_EMAIL: 'no-reply@thankamevents.in',
        })[k],
    } as any);

    global.fetch = (async () =>
      ({
        ok: true,
        status: 200,
        text: async () =>
          JSON.stringify({
            type: 'success',
            message: 'GATEC_REQID_99887766',
          }),
      }) as any) as any;

    const otpRes = await msg91.sendWidgetOtp('9895123456', '12');
    assert.equal(otpRes.success, true);

    global.fetch = (async () =>
      ({
        ok: false,
        status: 503,
        text: async () =>
          JSON.stringify({
            type: 'arbitrary_failure_blob',
            status: 'leaky_status_text',
            code: 'LEAKY_TEXT',
            message: 'GATEC_ARBITRARY_PROVIDER_MESSAGE',
            errors: ['GATEC_ERROR_DETAIL'],
          }),
      }) as any) as any;

    await assert.rejects(() =>
      msg91.sendEmail({
        to: { name: 'Bob', email: 'gatec-client@example.test' },
        subject: 'GATEC_SUBJECT_TEXT',
        html: '<p>Confidential</p>',
      }),
    );

    const joined = capturedLogs.join('\n');
    for (const forbidden of [
      'GATEC_REQID_99887766',
      'GATEC_ARBITRARY_PROVIDER_MESSAGE',
      'GATEC_ERROR_DETAIL',
      'GATEC_SUBJECT_TEXT',
      'GATE_C_AUTHKEY_999',
      'gatec-client@example.test',
      '9895123456',
      'arbitrary_failure_blob',
      'leaky_status_text',
      'LEAKY_TEXT',
    ]) {
      assert.equal(joined.includes(forbidden), false, `Forbidden provider/PII token leaked to logs: ${forbidden}`);
    }
    assert.ok(joined.includes('***7766'));
    assert.ok(joined.includes('HTTP 503') || joined.includes('http=503'));

    // SP-F10: Strict staging/production mode completely redacts provider identifiers (zero suffix leakage)
    // and relies strictly on internally generated correlation identifiers.
    const savedNodeEnv = process.env.NODE_ENV;
    const strictLogs: string[] = [];
    Logger.prototype.log = function (msg: unknown) {
      strictLogs.push(String(msg));
    };
    Logger.prototype.warn = function (msg: unknown) {
      strictLogs.push(String(msg));
    };
    Logger.prototype.error = function (msg: unknown) {
      strictLogs.push(String(msg));
    };
    try {
      process.env.NODE_ENV = 'staging';
      assert.equal(maskOpaqueIdForLog('PROV_SECRET_9988SENTINEL'), '[PROVIDER_ID_REDACTED]');
      assert.equal(maskOpaqueIdForLog('PROV_SECRET_9988SENTINEL', { NODE_ENV: 'production' }), '[PROVIDER_ID_REDACTED]');

      const strictMsg91 = new Msg91Service({
        get: (k: string) =>
          ({
            MSG91_AUTH_KEY: 'SPF10_AUTH_KEY_001',
            MSG91_WIDGET_ID: 'WIDGET_SPF10',
            MSG91_FROM_EMAIL: 'no-reply@staging.thankamevents.in',
          })[k],
      } as any);

      global.fetch = (async () =>
        ({
          ok: true,
          status: 200,
          text: async () =>
            JSON.stringify({
              type: 'success',
              message: 'PROV_REQ_SENTINEL_ZX7890',
            }),
        }) as any) as any;

      await strictMsg91.sendWidgetOtp('9895123456', '12');
      await strictMsg91.verifyWidgetOtp('PROV_VERIFY_SENTINEL_QW4567', '1234');

      const strictJoined = strictLogs.join('\n');
      for (const sentinel of [
        'PROV_REQ_SENTINEL_ZX7890',
        'ZX7890',
        '7890',
        'PROV_VERIFY_SENTINEL_QW4567',
        'QW4567',
        '4567',
        '9895123456',
        'SPF10_AUTH_KEY_001',
      ]) {
        assert.equal(strictJoined.includes(sentinel), false, `Strict-mode log leaked provider identifier/suffix: ${sentinel}`);
      }
      assert.ok(strictJoined.includes('[PROVIDER_ID_REDACTED]'));
      assert.match(strictJoined, /corr=corr_[0-9a-f]{12}/);
    } finally {
      if (savedNodeEnv === undefined) delete process.env.NODE_ENV;
      else process.env.NODE_ENV = savedNodeEnv;
    }
  } finally {
    global.fetch = origFetch;
    Logger.prototype.log = origLog;
    Logger.prototype.warn = origWarn;
    Logger.prototype.error = origError;
  }
});

test('Preflight Gate D: Concurrent company defaultTerms updates enforce reviewVersion & block stale agreement issuance', async () => {
  const {
    captureAuthoritativeInitiationInTransaction,
    persistProtectedInitiationInTransaction,
    prepareAndVerifyCandidateAgreement,
  } = await import('./agreement-protected-initiation');

  const initialDefaultTerms = '50% advance on confirmation, 40% on event date morning, 10% upon event completion.';
  const updatedDefaultTerms = '60% advance on confirmation, 40% upon event completion.';
  const companyRow = {
    value: {
      name: 'Thankam Events',
      legalName: 'Thankam Events Management',
      website: 'https://thankamevents.in',
      contact: '+91 97456 84766',
      email: 'info@thankamevents.in',
      defaultTerms: initialDefaultTerms,
    },
    updatedAt: new Date('2026-12-29T10:00:00.000Z'),
  };

  let reviewVersion = 1;
  let isolationRequested: string | undefined;
  const mockPrismaForSettings: any = {
    setting: {
      findUnique: async () => companyRow,
    },
    quotation: {
      updateMany: async () => ({ count: 1 }),
    },
    $transaction: async (fn: any, opts?: any) => {
      isolationRequested = opts?.isolationLevel;
      const tx = {
        setting: {
          findUnique: async () => companyRow,
          upsert: async ({ update }: any) => {
            companyRow.value = update.value;
            companyRow.updatedAt = new Date('2026-12-29T10:05:00.000Z');
            return { key: 'company', value: companyRow.value };
          },
        },
        quotation: {
          updateMany: async ({ where, data }: any) => {
            assert.deepEqual(where.agreementStatus, { notIn: ['INITIATED', 'ACCEPTED'] });
            assert.equal(where.acceptedAgreementId, null);
            assert.equal(data.reviewVersion.increment, 1);
            reviewVersion += 1;
            return { count: 1 };
          },
        },
      };
      return fn(tx);
    },
  };

  const baseQuotation: any = {
    id: '55555555-5555-4555-8555-555555555555',
    quotationNumber: 'Q-GATED-0001',
    updatedAt: new Date('2026-12-29T09:50:00.000Z'),
    commercialVersion: 1,
    reviewVersion,
    status: QuotationStatus.FINALIZED,
    agreementStatus: AgreementStatus.NOT_INITIATED,
    activeAgreementId: null,
    acceptedAgreementId: null,
    acceptedCommercialVersion: null,
    acceptedByPhone: null,
    acceptedDocumentSha256: null,
    agreementAcceptedAt: null,
    agreementRejectReason: null,
    agreementUpdatedAt: null,
    source: QuotationSource.CUSTOMER_PORTAL,
    requestStatus: CustomerRequestStatus.CONVERTED,
    presentationSchemaVersion: null,
    isDeleted: false,
    customerName: 'Gate D Client',
    customerPhone: '9895000022',
    customerEmail: 'gated@example.test',
    eventDate: new Date('2031-05-01T00:00:00.000Z'),
    eventType: 'Wedding',
    venue: 'Hall',
    guestCount: 150,
    subTotal: '100000.00',
    discountAmount: '0.00',
    extraChargesAmount: '0.00',
    gstPercent: '5.00',
    gstAmount: '5000.00',
    grandTotal: '105000.00',
    terms: 'Venue must provide backup generator.',
    paymentPolicyMode: 'COMPANY_DEFAULT',
    sections: [],
    items: [
      {
        id: 'item-gd-1',
        name: 'Feast',
        pricingKind: 'STANDARD',
        pricingGroupId: null,
        groupPricingMode: null,
        quantity: '150',
        unit: 'plate',
        unitPrice: '666.67',
        amount: '100000.00',
      },
    ],
    referenceImages: [],
  };

  const qSvcHelper = new QuotationsService({} as any, {} as any, {} as any, {} as any, {} as any, {} as any, {} as any);
  const captureTx: any = {
    quotation: { findFirst: async () => ({ ...baseQuotation, reviewVersion }) },
    agreementRevision: { findMany: async () => [] },
    setting: { findUnique: async () => companyRow },
  };
  const captured = await captureAuthoritativeInitiationInTransaction({
    tx: captureTx,
    quotationId: baseQuotation.id,
    assertDocumentCompatible: () => {},
    normalizeCompanySetting: (raw) => (qSvcHelper as any).normalizeCompanySetting(raw),
  });
  assert.equal(captured.token.hasCompanySettingCheck, true);
  assert.equal(captured.token.companyDefaultTerms, initialDefaultTerms);

  const candidate = await prepareAndVerifyCandidateAgreement({
    captured,
    renderHtml: (q, c) => qSvcHelper.renderAgreementHtml(q, c).html,
    renderPdf: async () => Buffer.from('%PDF-1.4\n%GateD\n'),
    generateAgreementId: () => '66666666-6666-4666-8666-666666666666',
  });

  // Admin concurrently updates company defaultTerms via SettingsService (Serializable tx bumps reviewVersion)
  const settingsSvc = new SettingsService(mockPrismaForSettings, {} as any);
  await settingsSvc.upsert('company', {
    ...companyRow.value,
    defaultTerms: updatedDefaultTerms,
  });
  assert.equal(isolationRequested, 'Serializable');
  assert.equal(reviewVersion, 2);

  // Attempting to persist captured candidate (reviewVersion 1, old defaultTerms) fails closed with 409 Conflict
  const persistTx: any = {
    quotation: {
      findFirst: async () => ({ ...baseQuotation, reviewVersion }),
      update: async () => {
        throw new Error('Should not update stale quotation');
      },
    },
    agreementRevision: {
      findMany: async () => [],
      create: async () => {
        throw new Error('Should not create stale AgreementRevision');
      },
    },
    setting: { findUnique: async () => companyRow },
  };
  await assert.rejects(
    () =>
      persistProtectedInitiationInTransaction({
        tx: persistTx,
        candidate,
        assertDocumentCompatible: () => {},
      }),
    (err: any) => err instanceof ConflictException && err.getStatus() === 409,
  );

  // Even if quotation.reviewVersion were unchanged, concurrent setting defaultTerms drift itself is blocked
  const persistSettingDriftTx: any = {
    quotation: {
      findFirst: async () => ({ ...baseQuotation, reviewVersion: 1 }),
      update: async () => {
        throw new Error('Should not update when company terms drifted');
      },
    },
    agreementRevision: {
      findMany: async () => [],
      create: async () => {
        throw new Error('Should not create AgreementRevision when company terms drifted');
      },
    },
    setting: { findUnique: async () => companyRow },
  };
  await assert.rejects(
    () =>
      persistProtectedInitiationInTransaction({
        tx: persistSettingDriftTx,
        candidate,
        assertDocumentCompatible: () => {},
      }),
    (err: any) => err instanceof ConflictException && err.getStatus() === 409,
  );
});

test('Preflight Gate A: Repository prisma/migrations matches all 14 approved migration directories and SHA-256 hashes', async () => {
  const preflightFile = path.resolve(__dirname, '../../../../../deploy/scripts/staging-db-preflight.mjs');
  const dynamicImport = new Function('p', 'return import(p)') as (p: string) => Promise<any>;
  const mod = await dynamicImport(url.pathToFileURL(preflightFile).href);
  const migrationsDir = path.resolve(__dirname, '../../../prisma/migrations');
  const localResult = mod.verifyLocalMigrationsDirectory(migrationsDir);
  assert.equal(localResult.ok, true, `Local migrations check failed: ${JSON.stringify(localResult)}`);
  assert.equal(localResult.actualCount, 14);
  assert.equal(localResult.expectedCount, 14);
  assert.deepEqual(localResult.hashMismatches, []);
});
