import 'reflect-metadata';
import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { JwtService } from '@nestjs/jwt';
import { ConfigService } from '@nestjs/config';
import { JwtStrategy } from '../auth/strategies/jwt.strategy';
import { QuotationsController } from './quotations.controller';
import { QuotationsService } from './quotations.service';

test('structured update route requires JWT and administrator role, and accepts versioned payload', async () => {
  const secret = 'fictional-structured-test-secret'; const jwt = new JwtService();
  const service = {
    update: async (_id: string, body: any, expected: Date) => ({ version: body.presentationSchemaVersion, sectionCount: body.presentationSections.length, expected: expected.toISOString() }),
    findOne: async () => ({ presentationSchemaVersion: 1, sections: [{ id: 'section', parentId: null, title: 'Catering', description: null, sortOrder: 0 }], items: [{ id: 'quotation-line', name: 'Dish', sectionId: 'section', presentationSortOrder: 0, quantity: 1, unitPrice: 2, amount: 2 }], subTotal: 2, discountAmount: 0, extraChargesAmount: 0, gstPercent: 0, gstAmount: 0, grandTotal: 2 }),
  };
  const module = await Test.createTestingModule({ controllers: [QuotationsController], providers: [JwtStrategy, { provide: ConfigService, useValue: { getOrThrow: () => secret } }, { provide: QuotationsService, useValue: service }] }).compile();
  const app = module.createNestApplication(); app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true })); await app.listen(0, '127.0.0.1');
  try {
    const port = (app.getHttpServer().address() as { port: number }).port;
    const token = (role: string) => jwt.signAsync({ sub: 'fictional', role }, { secret });
    const payload = { presentationSchemaVersion: 1, presentationSections: [{ clientId: 'root', title: 'Catering', sortOrder: 0 }], expectedUpdatedAt: '2030-01-01T00:00:00.000Z' };
    const call = (auth?: string) => fetch(`http://127.0.0.1:${port}/quotations/test`, { method: 'PATCH', headers: { 'content-type': 'application/json', ...(auth ? { authorization: `Bearer ${auth}` } : {}) }, body: JSON.stringify(payload) });
    assert.equal((await call()).status, 401); assert.equal((await call(await token('STAFF'))).status, 403);
    const response = await call(await token('ADMIN')); assert.equal(response.status, 200); assert.deepEqual(await response.json(), { version: 1, sectionCount: 1, expected: payload.expectedUpdatedAt });
    const read = await fetch(`http://127.0.0.1:${port}/quotations/test`, { headers: { authorization: `Bearer ${await token('ADMIN')}` } });
    const body: any = await read.json(); assert.equal(read.status, 200); assert.deepEqual(body.quotationStructure.placements, [{ quotationItemId: 'quotation-line', sectionId: 'section', presentationSortOrder: 0 }]);
  } finally { await app.close(); }
});

test('capability is administrator-only and follows the default-off server gate', async () => {
  const secret = 'fictional-capability-test-secret', jwt = new JwtService(); const prior = process.env.QUOTATION_PRESENTATION_FOUNDATION;
  const module = await Test.createTestingModule({ controllers: [QuotationsController], providers: [JwtStrategy, { provide: ConfigService, useValue: { getOrThrow: () => secret } }, { provide: QuotationsService, useValue: {} }] }).compile();
  const app = module.createNestApplication(); await app.listen(0, '127.0.0.1');
  try {
    const port = (app.getHttpServer().address() as { port: number }).port; const url = `http://127.0.0.1:${port}/quotations/presentation-capability`;
    const token = (role: string) => jwt.signAsync({ sub: 'fictional', role }, { secret });
    const get = (auth?: string) => fetch(url, { headers: auth ? { authorization: `Bearer ${auth}` } : {} });
    delete process.env.QUOTATION_PRESENTATION_FOUNDATION;
    assert.equal((await get()).status, 401); assert.equal((await get(await token('STAFF'))).status, 403);
    const admin = await token('ADMIN'); assert.deepEqual(await (await get(admin)).json(), { structuredDrafts: false, schemaVersion: 1 });
    process.env.QUOTATION_PRESENTATION_FOUNDATION = 'true'; assert.deepEqual(await (await get(admin)).json(), { structuredDrafts: true, schemaVersion: 1 });
  } finally { if (prior === undefined) delete process.env.QUOTATION_PRESENTATION_FOUNDATION; else process.env.QUOTATION_PRESENTATION_FOUNDATION = prior; await app.close(); }
});

test('private service notes are returned to administrators but not staff through the guarded detail endpoint', async () => {
  const secret = 'fictional-private-test-secret', marker = 'HTTP_PRIVATE_2D4_MARKER', jwt = new JwtService(); const prior = process.env.QUOTATION_PRESENTATION_FOUNDATION; process.env.QUOTATION_PRESENTATION_FOUNDATION = 'true';
  const quote = { id: 'q', presentationSchemaVersion: 1, sections: [], items: [{ id: 'i', name: 'Stage', sectionId: null, presentationSortOrder: null, quantity: 1, unitPrice: 1, amount: 1 }], subTotal: 1, discountAmount: 0, extraChargesAmount: 0, gstPercent: 0, gstAmount: 0, grandTotal: 1 };
  const service = { findOne: async () => quote, getAdminPrivateNotes: async () => [{ quotationItemId: 'i', note: marker }] };
  const module = await Test.createTestingModule({ controllers: [QuotationsController], providers: [JwtStrategy, { provide: ConfigService, useValue: { getOrThrow: () => secret } }, { provide: QuotationsService, useValue: service }] }).compile();
  const app = module.createNestApplication(); await app.listen(0, '127.0.0.1');
  try {
    const port = (app.getHttpServer().address() as { port: number }).port, target = `http://127.0.0.1:${port}/quotations/q`;
    const read = async (role: string) => fetch(target, { headers: { authorization: `Bearer ${await jwt.signAsync({ sub: 'fictional', role }, { secret })}` } });
    assert.equal((await fetch(target)).status, 401);
    const staff = await read('STAFF'); assert.equal(staff.status, 200); assert.equal((await staff.text()).includes(marker), false);
    const admin = await read('ADMIN'); assert.equal(admin.status, 200); assert.equal((await admin.text()).includes(marker), true);
  } finally { if (prior === undefined) delete process.env.QUOTATION_PRESENTATION_FOUNDATION; else process.env.QUOTATION_PRESENTATION_FOUNDATION = prior; await app.close(); }
});
