import 'reflect-metadata';
import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { ConflictException, NotFoundException, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { JwtService } from '@nestjs/jwt';
import { ConfigService } from '@nestjs/config';
import { CategoriesService } from '../categories/categories.service';
import { QuotationsService } from './quotations.service';
import { QuotationsPublicController } from './quotations-public.controller';
import { CustomerPortalAuthGuard } from './guards/customer-portal-auth.guard';

test('portal HTTP response endpoint requires customer authentication and review identity', async () => {
  const jwt = new JwtService();
  const secret = 'fictional-test-secret';
  const service = {
    respondMyPortalQuotation: async (phone: string, id: string, action: string, reason: string, version: number) => {
      if (phone !== '0000000000') throw new NotFoundException();
      if (version !== 2) throw new ConflictException({ code: 'STALE_QUOTATION' });
      return { phone, id, action, version };
    },
    acceptMyPortalAgreement: async (phone: string, id: string, agreementId: string, commercialVersion: number) => {
      if (phone !== '0000000000') throw new NotFoundException();
      if (agreementId !== '11111111-1111-4111-8111-111111111111' || commercialVersion !== 2) {
        throw new ConflictException({ code: 'STALE_AGREEMENT' });
      }
      return { agreementStatus: 'ACCEPTED' };
    },
    rejectMyPortalAgreement: async (phone: string, id: string, reason: string, agreementId: string, commercialVersion: number) => {
      if (phone !== '0000000000') throw new NotFoundException();
      if (agreementId !== '11111111-1111-4111-8111-111111111111' || commercialVersion !== 2) {
        throw new ConflictException({ code: 'STALE_AGREEMENT' });
      }
      return { agreementStatus: 'REJECTED', reason };
    },
    generatePortalPdfStream: async (phone: string) => { if (phone !== '0000000000') throw new NotFoundException(); return { buffer: Buffer.from('%PDF-fictional'), filename: 'test.pdf' }; },
  };
  const module = await Test.createTestingModule({ controllers: [QuotationsPublicController], providers: [CustomerPortalAuthGuard, { provide: JwtService, useValue: jwt }, { provide: ConfigService, useValue: { get: () => secret, getOrThrow: () => secret } }, { provide: QuotationsService, useValue: service }, { provide: CategoriesService, useValue: {} }] }).compile();
  const app = module.createNestApplication();
  app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true, forbidNonWhitelisted: true }));
  await app.listen(0, '127.0.0.1');
  try {
    const port = (app.getHttpServer().address() as { port: number }).port;
    const endpoint = `http://127.0.0.1:${port}/portal/quotations/my/test/respond`;
    const token = await jwt.signAsync({ phone: '0000000000', type: 'customer_portal' }, { secret });
    const call = (body: unknown, authorization?: string) => fetch(endpoint, { method: 'POST', headers: { 'content-type': 'application/json', ...(authorization ? { authorization } : {}) }, body: JSON.stringify(body) });
    assert.equal((await call({ action: 'ACCEPT', reviewVersion: 1 })).status, 401);
    assert.equal((await call({ action: 'ACCEPT' }, `Bearer ${token}`)).status, 400);
    const accepted = await call({ action: 'ACCEPT', reviewVersion: 2 }, `Bearer ${token}`);
    assert.equal(accepted.status, 201);
    const body: any = await accepted.json(); assert.equal(body.version, 2); assert.equal(body.phone, '0000000000');
    assert.equal((await call({ action: 'ACCEPT', reviewVersion: 1 }, `Bearer ${token}`)).status, 409);
    const wrongCustomer = await jwt.signAsync({ phone: '9999999999', type: 'customer_portal' }, { secret });
    assert.equal((await call({ action: 'ACCEPT', reviewVersion: 2 }, `Bearer ${wrongCustomer}`)).status, 404);
    const issuedUuid = '11111111-1111-4111-8111-111111111111';
    const staleUuid = '22222222-2222-4222-8222-222222222222';
    const agreement = `http://127.0.0.1:${port}/portal/quotations/my/test/agreement/accept`;
    const respondAgreement = (payload: unknown) => fetch(agreement, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` }, body: JSON.stringify(payload) });
    assert.equal((await respondAgreement({})).status, 400);
    assert.equal((await respondAgreement({ agreementId: 'stale', commercialVersion: 2 })).status, 400);
    assert.equal((await respondAgreement({ agreementId: issuedUuid, commercialVersion: '2' })).status, 400);
    assert.equal((await respondAgreement({ agreementId: staleUuid, commercialVersion: 2 })).status, 409);
    assert.equal((await respondAgreement({ agreementId: issuedUuid, commercialVersion: 1 })).status, 409);
    assert.equal((await respondAgreement({ agreementId: issuedUuid, commercialVersion: 2 })).status, 201);
    const rejectAgreement = `http://127.0.0.1:${port}/portal/quotations/my/test/agreement/reject`;
    const rejectCall = (payload: unknown) => fetch(rejectAgreement, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` }, body: JSON.stringify(payload) });
    assert.equal((await rejectCall({ agreementId: issuedUuid, commercialVersion: 2, reason: '   ' })).status, 400);
    assert.equal((await rejectCall({ agreementId: issuedUuid, commercialVersion: 1, reason: 'Need adjustment' })).status, 409);
    assert.equal((await rejectCall({ agreementId: issuedUuid, commercialVersion: 2, reason: 'Need adjustment' })).status, 201);
    const pdfUrl = `http://127.0.0.1:${port}/portal/quotations/my/test/agreement-pdf`;
    assert.equal((await fetch(pdfUrl)).status, 401);
    assert.equal((await fetch(pdfUrl, { headers: { authorization: `Bearer ${wrongCustomer}` } })).status, 404);
    const pdf = await fetch(pdfUrl, { headers: { authorization: `Bearer ${token}` } });
    assert.equal(pdf.status, 200); assert.equal(pdf.headers.get('content-type'), 'application/pdf');
  } finally { await app.close(); }
});
