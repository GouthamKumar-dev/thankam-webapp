import 'reflect-metadata';
import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { JwtService } from '@nestjs/jwt';
import { ConfigService } from '@nestjs/config';
import { JwtStrategy } from '../auth/strategies/jwt.strategy';
import { ItemsController } from './items.controller';
import { ItemsService } from './items.service';

test('alias write endpoint enforces the real JWT and administrator role guards', async () => {
  const secret = 'fictional-auth-test-secret'; const jwt = new JwtService();
  const service = { addAlias: async (id: string, alias: string) => ({ itemId: id, alias }) };
  const module = await Test.createTestingModule({ controllers: [ItemsController], providers: [JwtStrategy, { provide: ConfigService, useValue: { getOrThrow: () => secret } }, { provide: ItemsService, useValue: service }] }).compile();
  const app = module.createNestApplication(); app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true })); await app.listen(0, '127.0.0.1');
  try {
    const port = (app.getHttpServer().address() as { port: number }).port;
    const target = `http://127.0.0.1:${port}/items/test/aliases`;
    const token = (role: string) => jwt.signAsync({ sub: 'fixture', role }, { secret });
    const call = (auth?: string) => fetch(target, { method: 'POST', headers: { 'content-type': 'application/json', ...(auth ? { authorization: `Bearer ${auth}` } : {}) }, body: JSON.stringify({ alias: 'Fixture alias' }) });
    assert.equal((await call()).status, 401);
    assert.equal((await call(await token('STAFF'))).status, 403);
    assert.equal((await call(await token('ADMIN'))).status, 201);
  } finally { await app.close(); }
});
