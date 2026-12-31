import 'reflect-metadata';
import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { QuotationsController } from './quotations.controller';

test('builder update forwards reviewed timestamp separately from commercial fields', async () => {
  let captured: any[] = [];
  const controller = new QuotationsController({ update: (...args: any[]) => { captured = args; return Promise.resolve({}); } } as any);
  await controller.update('quote', { venue: 'New venue', expectedUpdatedAt: '2030-01-01T00:00:00.000Z' });
  assert.equal(captured[0], 'quote'); assert.deepEqual(captured[1], { venue: 'New venue' });
  assert.equal(captured[2].toISOString(), '2030-01-01T00:00:00.000Z');
});
