import 'reflect-metadata';
import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { config } from 'dotenv';
import { PrismaClient, Role } from '@prisma/client';
import { randomUUID } from 'crypto';
import { mkdirSync, writeFileSync } from 'fs';
import { resolve } from 'path';
import { QuotationsService } from './quotations.service';
const { verifyTarget } = require('../../../scripts/approved-naming-reconcile');

config({ path: '.env', quiet: true });
const done = new Error('rollback fixture');
const evidence = (name: string, value: unknown) => { const dir = resolve('../../artifacts/phase-2d2'); mkdirSync(dir, { recursive: true }); writeFileSync(resolve(dir, name), JSON.stringify(value, null, 2) + '\n'); };
test('structured event quotation persists, moves, versions and duplicates atomically (rollback-only)', async () => {
  const db = new PrismaClient(); const oldFlag = process.env.QUOTATION_PRESENTATION_FOUNDATION;
  process.env.QUOTATION_PRESENTATION_FOUNDATION = 'true';
  try {
    await verifyTarget(db);
    await assert.rejects(db.$transaction(async tx => {
      const admin = await tx.user.findFirst({ where: { role: Role.ADMIN }, select: { id: true } }); assert.ok(admin);
      const service: any = Object.create(QuotationsService.prototype);
      service.prisma = new Proxy(tx as any, { get(target, key) { return key === '$transaction' ? async (fn: any) => fn(tx) : target[key]; } });
      service.workflowGateway = { emitRequestCreated() {}, emitRequestUpdated() {} }; service.notifyCustomerByEmail = async () => undefined;
      let n = 0; service.generateQuotationNumber = async () => `PHASE2D2-${Date.now()}-${n++}`;
      const headings = ['Welcome Drinks', 'Starters', 'Main Course', 'Old Kerala Style Thattukada', 'Desserts'];
      const sections = [ { clientId: 'catering', title: 'Catering', sortOrder: 0 }, ...headings.map((title, i) => ({ clientId: `h${i}`, parentId: 'catering', title, sortOrder: i })), { clientId: 'stage', title: 'Stage & Decoration', sortOrder: 1 }, { clientId: 'entrance', parentId: 'stage', title: 'Entrance Decoration', sortOrder: 0 }, { clientId: 'sound', title: 'Sound & Lighting', sortOrder: 2 } ];
      const items: any[] = [
        { clientId: 'package', name: 'Catering package', pricingKind: 'GROUP', pricingGroupId: 'cater', groupPricingMode: 'PER_PERSON', quantity: 100, unit: 'person', unitPrice: 300, sectionId: 'catering' },
        ...headings.map((_, i) => ({ clientId: `dish${i}`, name: `Fictional dish ${i}`, pricingKind: 'GROUP_DISH', pricingGroupId: 'cater', quantity: 0, unitPrice: 0, sectionId: `h${i}` })),
        { clientId: 'extra', name: 'Food item', pricingKind: 'ITEM', quantity: 50, unitPrice: 40, sectionId: 'h1' },
        { clientId: 'stage-package', name: 'Stage package', pricingKind: 'GROUP', pricingGroupId: 'stage-price', groupPricingMode: 'FIXED', quantity: 1, unit: 'package', unitPrice: 15000, sectionId: 'stage' },
        { clientId: 'stage-child', name: 'Entrance', pricingKind: 'GROUP_DISH', pricingGroupId: 'stage-price', quantity: 0, unitPrice: 0, sectionId: 'entrance' },
        { clientId: 'sound', name: 'Sound', pricingKind: 'SERVICE', quantity: 2, unitPrice: 2500, sectionId: 'sound' },
        { clientId: 'counter', name: 'Counter', pricingKind: 'SERVICE', quantity: 1, unitPrice: 2000, sectionId: 'h3' },
      ];
      const created = await service.create({ customerName: 'Fictional Test', customerPhone: '0000000000', eventDate: '2030-01-01', eventType: 'Test', venue: 'Test', guestCount: 100, gstPercent: 5, discountAmount: 1000, extraChargesAmount: 500, presentationSchemaVersion: 1, presentationSections: sections, items }, admin.id);
      assert.equal(created.grandTotal.toString(), '56175'); assert.equal(created.sections.length, 9);
      const first = await service.findOne(created.id); const originalIds = first.items.map((row: any) => row.id);
      const updatedSections = first.sections.map((s: any) => ({ id: s.id, parentId: s.parentId, title: s.title === 'Starters' ? 'Snacks' : s.title, description: s.description, sortOrder: s.sortOrder }));
      const moved = first.items.find((row: any) => row.name === 'Fictional dish 0');
      const target = first.sections.find((s: any) => s.title === 'Main Course');
      const line = { id: moved.id, itemId: moved.itemId ?? undefined, name: moved.name, pricingKind: moved.pricingKind, pricingGroupId: moved.pricingGroupId, quantity: Number(moved.quantity), unit: moved.unit, unitPrice: Number(moved.unitPrice), sectionId: target.id, presentationSortOrder: 2 };
      const updated = await service.update(first.id, { presentationSchemaVersion: 1, presentationSections: updatedSections, items: [line] }, first.updatedAt);
      assert.equal(updated.grandTotal.toString(), '56175'); assert.equal(updated.commercialVersion, first.commercialVersion + 1);
      assert.deepEqual(updated.items.map((row: any) => row.id), originalIds); assert.equal(updated.items.find((row: any) => row.id === moved.id).sectionId, target.id);
      const noop = await service.update(first.id, { presentationSchemaVersion: 1 }, updated.updatedAt); assert.equal(noop.commercialVersion, updated.commercialVersion);
      await assert.rejects(service.update(first.id, { presentationSchemaVersion: 1, presentationSections: [] }, noop.updatedAt));
      await assert.rejects(service.update(first.id, { presentationSchemaVersion: 1, items: [{ ...line, id: randomUUID() }] }, noop.updatedAt), /Unknown or foreign line/);
      await assert.rejects(service.update(first.id, { presentationSchemaVersion: 1, items: [{ ...line, sectionId: randomUUID() }] }, noop.updatedAt), /Unknown or foreign line section/);
      await assert.rejects(service.update(first.id, { items: [line] }, noop.updatedAt), /Presentation-aware/);
      const counter = noop.items.find((row: any) => row.name === 'Counter');
      const rearranged = await service.update(first.id, { presentationSchemaVersion: 1, presentationSections: noop.sections.map((s: any) => ({ id: s.id, parentId: s.title === 'Welcome Drinks' ? null : s.parentId, title: s.title, description: s.description, sortOrder: s.title === 'Catering' ? 8 : s.sortOrder })), items: [{ id: counter.id, name: counter.name, pricingKind: counter.pricingKind, quantity: Number(counter.quantity), unitPrice: Number(counter.unitPrice), sectionId: null, presentationSortOrder: 3 }] }, noop.updatedAt);
      assert.equal(rearranged.items.find((row: any) => row.id === counter.id).sectionId, null); assert.equal(rearranged.grandTotal.toString(), '56175');
      assert.deepEqual(rearranged.items.map((row: any) => row.id), originalIds); assert.equal(rearranged.commercialVersion, noop.commercialVersion + 1);
      await assert.rejects(service.update(first.id, { presentationSchemaVersion: 1 }, first.updatedAt), (error: any) => error.status === 409);
      const copy = await service.duplicate(first.id, admin.id); assert.equal(copy.grandTotal.toString(), '56175'); assert.notEqual(copy.id, first.id);
      assert.ok(copy.items.every((row: any) => !originalIds.includes(row.id))); assert.ok(copy.sections.every((row: any) => !first.sections.some((s: any) => s.id === row.id)));
      assert.equal(copy.items.find((row: any) => row.name === moved.name).sectionId, copy.sections.find((s: any) => s.title === 'Main Course').id);
      assert.notEqual(copy.items.find((row: any) => row.name === 'Catering package').pricingGroupId, 'cater');
      assert.equal((await service.findOne(first.id)).commercialVersion, rearranged.commercialVersion);
      await assert.rejects(service.update(first.id, { presentationSchemaVersion: 1, items: [{ ...line, id: copy.items[0].id }] }, rearranged.updatedAt), /Unknown or foreign line/);
      await assert.rejects(service.update(first.id, { presentationSchemaVersion: 1, items: [{ ...line, sectionId: copy.sections[0].id }] }, rearranged.updatedAt), /Unknown or foreign line section/);
      await assert.rejects(service.update(first.id, { presentationSchemaVersion: 1, presentationSections: [{ id: copy.sections[0].id, title: 'Foreign', sortOrder: 0 }] }, rearranged.updatedAt), /Unknown or foreign section/);
      await assert.rejects(service.update(first.id, { presentationSchemaVersion: 1, items: [line, line] }, rearranged.updatedAt), /duplicate line/);
      await assert.rejects(service.update(first.id, { presentationSchemaVersion: 1, presentationSections: [updatedSections[0], updatedSections[0]] }, rearranged.updatedAt), /duplicate section/);
      const fullSections = (rows: any[]) => rows.map(s => ({ id: s.id, parentId: s.parentId, title: s.title, description: s.description, sortOrder: s.sortOrder }));
      const withEmpty = await service.update(copy.id, { presentationSchemaVersion: 1, presentationSections: [...fullSections(copy.sections), { clientId: 'empty', title: 'Empty', sortOrder: 99 }] }, copy.updatedAt);
      const removedEmpty = await service.update(copy.id, { presentationSchemaVersion: 1, presentationSections: fullSections(withEmpty.sections.filter((s: any) => s.title !== 'Empty')) }, withEmpty.updatedAt);
      assert.equal(removedEmpty.sections.some((s: any) => s.title === 'Empty'), false);
      const main = removedEmpty.sections.find((s: any) => s.title === 'Main Course');
      const affected = removedEmpty.items.filter((item: any) => item.sectionId === main.id).map((item: any) => ({ id: item.id, name: item.name, quantity: Number(item.quantity), unitPrice: Number(item.unitPrice), sectionId: null }));
      assert.ok(affected.length > 0);
      const reassigned = await service.update(copy.id, { presentationSchemaVersion: 1, presentationSections: fullSections(removedEmpty.sections.filter((s: any) => s.id !== main.id)), items: affected }, removedEmpty.updatedAt);
      assert.equal(reassigned.items.length, removedEmpty.items.length); assert.ok(affected.every((item: any) => reassigned.items.find((row: any) => row.id === item.id).sectionId === null)); assert.equal(reassigned.grandTotal.toString(), '56175');
      const extra = reassigned.items.find((item: any) => item.name === 'Food item');
      const withoutExtra = await service.update(copy.id, { presentationSchemaVersion: 1, removeItemIds: [extra.id] }, reassigned.updatedAt);
      assert.equal(withoutExtra.items.some((item: any) => item.id === extra.id), false);
      const catalog = await tx.item.findFirstOrThrow({ select: { id: true } });
      const repeated = await service.update(copy.id, { presentationSchemaVersion: 1, items: [{ clientId: 'same-a', itemId: catalog.id, name: 'Same catalog A', pricingKind: 'ITEM', quantity: 1, unitPrice: 1 }, { clientId: 'same-b', itemId: catalog.id, name: 'Same catalog B', pricingKind: 'ITEM', quantity: 1, unitPrice: 1 }] }, withoutExtra.updatedAt);
      assert.equal(repeated.items.filter((item: any) => item.itemId === catalog.id).length, 2);
      assert.ok((await service.getPrintableHtml(first.id)).html.includes('56,175.00'));
      assert.ok((await service.getPdfData(first.id)).structuredPresentation);
      assert.equal((await service.generatePdfStream(first.id, 'QUOTATION')).buffer.subarray(0, 5).toString('latin1'), '%PDF-');
      delete process.env.QUOTATION_PRESENTATION_FOUNDATION;
      await assert.rejects(service.getPrintableHtml(first.id), /not yet supported/);
      await assert.rejects(service.getPdfData(first.id), /not yet supported/);
      await assert.rejects(service.setStatus(first.id, 'FINALIZED'), /not yet supported/);
      await assert.rejects(service.generatePdfStream(first.id, 'QUOTATION'), /not yet supported/);
      await assert.rejects(service.initiateAgreement(first.id), /not yet supported/);
      service.getMyPortalQuotationById = async () => service.findOne(first.id);
      await assert.rejects(service.respondMyPortalQuotation('0000000000', first.id, 'ACCEPT', undefined, rearranged.reviewVersion), /not yet supported/);
      await tx.quotation.update({ where: { id: first.id }, data: { source: 'CUSTOMER_PORTAL' } });
      await assert.rejects(service.acceptMyPortalAgreement('0000000000', first.id, randomUUID(), rearranged.commercialVersion), /not yet supported/);
      await assert.rejects(service.update(first.id, { presentationSchemaVersion: 1 }, rearranged.updatedAt), /unavailable/);
      process.env.QUOTATION_PRESENTATION_FOUNDATION = 'true';
      evidence('structured-quotation-fixture.json', { headings, pricing: '100 x 300 + 50 x 40 + 15000 + 2 x 2500 + 2000', discount: 1000, extraCharges: 500, gstPercent: 5, expectedTotal: 56175 });
      evidence('structured-quotation-response.json', { quotationId: created.id, sections: rearranged.sections, items: rearranged.items.map((r: any) => ({ id: r.id, name: r.name, sectionId: r.sectionId, pricingGroupId: r.pricingGroupId, pricingKind: r.pricingKind, amount: String(r.amount) })), grandTotal: String(rearranged.grandTotal), rolledBack: true });
      evidence('duplicate-quotation-verification.json', { originalId: created.id, duplicateId: copy.id, newItemIds: copy.items.map((r: any) => r.id), newSectionIds: copy.sections.map((r: any) => r.id), total: String(copy.grandTotal), rolledBack: true });
      evidence('commercial-version-verification.json', { initial: first.commercialVersion, firstChange: updated.commercialVersion, noOp: noop.commercialVersion, secondChange: rearranged.commercialVersion, staleRejected: true, rolledBack: true });
      throw done;
    }, { timeout: 30000 }), e => e === done);
  } finally { if (oldFlag === undefined) delete process.env.QUOTATION_PRESENTATION_FOUNDATION; else process.env.QUOTATION_PRESENTATION_FOUNDATION = oldFlag; await db.$disconnect(); }
});

test('real failed transaction leaves no partial quotation or sections', async () => {
  const db = new PrismaClient(); const previous = process.env.QUOTATION_PRESENTATION_FOUNDATION;
  process.env.QUOTATION_PRESENTATION_FOUNDATION = 'true';
  const number = `PHASE2D2-ROLLBACK-${randomUUID()}`;
  try {
    await verifyTarget(db); const admin = await db.user.findFirstOrThrow({ where: { role: Role.ADMIN }, select: { id: true } });
    const service: any = Object.create(QuotationsService.prototype); service.prisma = db; service.generateQuotationNumber = async () => number;
    await assert.rejects(service.create({ customerName: 'Fictional', customerPhone: '0000000000', eventDate: '2030-01-01', eventType: 'Test', venue: 'Test', guestCount: 1, presentationSchemaVersion: 1, presentationSections: [{ clientId: 'root', title: 'Root', sortOrder: 0 }], items: [{ clientId: 'line', itemId: randomUUID(), name: 'Missing catalog reference', pricingKind: 'ITEM', quantity: 1, unitPrice: 1, sectionId: 'root' }] }, admin.id));
    assert.equal(await db.quotation.count({ where: { quotationNumber: number } }), 0);
    evidence('transaction-rollback-verification.json', { lateForeignKeyFailureRejected: true, fictionalQuotationCount: 0 });
  } finally { if (previous === undefined) delete process.env.QUOTATION_PRESENTATION_FOUNDATION; else process.env.QUOTATION_PRESENTATION_FOUNDATION = previous; await db.$disconnect(); }
});

test('independent database connections reject competing structured edits', async () => {
  const db = new PrismaClient(); const second = new PrismaClient(); const previous = process.env.QUOTATION_PRESENTATION_FOUNDATION;
  process.env.QUOTATION_PRESENTATION_FOUNDATION = 'true'; let quoteId: string | undefined; let raceVerified = false;
  try {
    await verifyTarget(db); await verifyTarget(second); const admin = await db.user.findFirstOrThrow({ where: { role: Role.ADMIN }, select: { id: true } });
    const make = (client: PrismaClient) => { const svc: any = Object.create(QuotationsService.prototype); svc.prisma = client; svc.generateQuotationNumber = async () => `PHASE2D2-RACE-${randomUUID()}`; return svc; };
    const first = make(db), other = make(second);
    const created = await first.create({ customerName: 'Fictional', customerPhone: '0000000000', eventDate: '2030-01-01', eventType: 'Test', venue: 'Test', guestCount: 1, presentationSchemaVersion: 1, presentationSections: [{ clientId: 'root', title: 'Root', sortOrder: 0 }, { clientId: 'child', parentId: 'root', title: 'Child', sortOrder: 0 }], items: [{ clientId: 'line', name: 'Test line', pricingKind: 'ITEM', quantity: 1, unitPrice: 1, sectionId: 'child' }] }, admin.id); quoteId = created.id;
    const source = created.sections.find((section: any) => section.title === 'Root'); const child = created.sections.find((section: any) => section.title === 'Child');
    const sections = (title: string) => [{ id: source.id, parentId: null, title, sortOrder: 0 }, { id: child.id, parentId: source.id, title: 'Child', sortOrder: 0 }];
    const results = await Promise.allSettled([first.update(quoteId, { presentationSchemaVersion: 1, presentationSections: sections('A') }, created.updatedAt), other.update(quoteId, { presentationSchemaVersion: 1, presentationSections: sections('B') }, created.updatedAt)]);
    assert.equal(results.filter(r => r.status === 'fulfilled').length, 1); const failure: any = results.find(r => r.status === 'rejected'); assert.equal(failure.reason.status, 409);
    raceVerified = true;
  } finally {
    if (quoteId) {
      await db.quotation.delete({ where: { id: quoteId } });
      assert.equal(await db.quotation.count({ where: { id: quoteId } }), 0);
      if (raceVerified) evidence('concurrency-test-results.json', { independentConnections: 2, succeeded: 1, rejectedWithConflict: 1, fictionalRecordRemoved: true });
    }
    if (previous === undefined) delete process.env.QUOTATION_PRESENTATION_FOUNDATION; else process.env.QUOTATION_PRESENTATION_FOUNDATION = previous;
    await Promise.all([db.$disconnect(), second.$disconnect()]);
  }
});

test('concurrent price, section deletion and item moves reject stale competing writes', async () => {
  const db = new PrismaClient(), second = new PrismaClient(); const previous = process.env.QUOTATION_PRESENTATION_FOUNDATION;
  process.env.QUOTATION_PRESENTATION_FOUNDATION = 'true'; const ids: string[] = [];
  try {
    await verifyTarget(db); const admin = await db.user.findFirstOrThrow({ where: { role: Role.ADMIN }, select: { id: true } });
    const make = (client: PrismaClient) => { const svc: any = Object.create(QuotationsService.prototype); svc.prisma = client; svc.generateQuotationNumber = async () => `PHASE2D2-RACE-${randomUUID()}`; return svc; };
    const a = make(db), b = make(second);
    for (const scenario of ['price-versus-heading', 'section-removal-versus-assignment', 'competing-moves']) {
      const q = await a.create({ customerName: 'Fictional', customerPhone: '0000000000', eventDate: '2030-01-01', eventType: 'Test', venue: 'Test', guestCount: 1, presentationSchemaVersion: 1, presentationSections: [{ clientId: 'root', title: 'Root', sortOrder: 0 }, { clientId: 'child', title: 'Child', parentId: 'root', sortOrder: 0 }], items: [{ clientId: 'line', name: 'Line', pricingKind: 'ITEM', quantity: 1, unitPrice: 1, sectionId: 'child' }] }, admin.id); ids.push(q.id);
      const root = q.sections.find((s: any) => s.title === 'Root'), child = q.sections.find((s: any) => s.title === 'Child'), item = q.items[0];
      const sectionRows = (title: string) => [{ id: root.id, title, parentId: null, sortOrder: 0 }, { id: child.id, title: 'Child', parentId: root.id, sortOrder: 0 }];
      const row = (sectionId: string | null, price = 1) => ({ id: item.id, name: item.name, quantity: 1, unitPrice: price, sectionId });
      const left = scenario === 'price-versus-heading' ? { presentationSchemaVersion: 1, presentationSections: sectionRows('Changed') } : scenario === 'section-removal-versus-assignment' ? { presentationSchemaVersion: 1, presentationSections: [sectionRows('Root')[0]], items: [row(null)] } : { presentationSchemaVersion: 1, items: [row(root.id)] };
      const right = scenario === 'price-versus-heading' ? { presentationSchemaVersion: 1, items: [row(child.id, 2)] } : { presentationSchemaVersion: 1, items: [row(scenario === 'competing-moves' ? null : root.id)] };
      const results = await Promise.allSettled([a.update(q.id, left, q.updatedAt), b.update(q.id, right, q.updatedAt)]);
      assert.equal(results.filter(r => r.status === 'fulfilled').length, 1, scenario); const rejected: any = results.find(r => r.status === 'rejected'); assert.equal(rejected.reason.status, 409, scenario);
    }
  } finally {
    for (const id of ids) await db.quotation.delete({ where: { id } });
    if (previous === undefined) delete process.env.QUOTATION_PRESENTATION_FOUNDATION; else process.env.QUOTATION_PRESENTATION_FOUNDATION = previous;
    await Promise.all([db.$disconnect(), second.$disconnect()]);
  }
});
