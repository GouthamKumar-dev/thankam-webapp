import 'reflect-metadata';
import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { spawnSync } from 'child_process';
import { mkdirSync, writeFileSync } from 'fs';
import { resolve } from 'path';
import { config } from 'dotenv';
import { PrismaClient, Role } from '@prisma/client';
import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
import { QuotationsService } from '../src/modules/quotations/quotations.service';
import { CreateQuotationDto } from '../src/modules/quotations/dto/create-quotation.dto';
import { UpdateQuotationDto } from '../src/modules/quotations/dto/update-quotation.dto';
import { verifyTarget } from './approved-naming-reconcile';
import { projectCustomerQuotation } from '../src/modules/quotations/quotation-customer-presentation';

config({ path: '.env', quiet: true });
const rollback = new Error('intentional rollback');
const webDir = resolve('../web'); const artifactDir = resolve('../../artifacts/phase-2d3');
function bridge(draft: any, map?: any) {
  const result = spawnSync(process.execPath, ['structured-builder-test-bridge.mjs'], { cwd: webDir, input: JSON.stringify({ draft, map }), encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr); return JSON.parse(result.stdout);
}
function evidence(name: string, value: unknown) { mkdirSync(artifactDir, { recursive: true }); writeFileSync(resolve(artifactDir, name), JSON.stringify(value, null, 2) + '\n'); }

test('frontend serialization creates, reloads, moves and duplicates the ₹56,175 quotation in PostgreSQL', async () => {
  const db = new PrismaClient(); const oldFlag = process.env.QUOTATION_PRESENTATION_FOUNDATION; process.env.QUOTATION_PRESENTATION_FOUNDATION = 'true';
  let projectionEvidence: unknown;
  try {
    await verifyTarget(db);
    await assert.rejects(db.$transaction(async tx => {
      const admin = await tx.user.findFirstOrThrow({ where: { role: Role.ADMIN }, select: { id: true } });
      const service: any = Object.create(QuotationsService.prototype); service.prisma = new Proxy(tx as any, { get(target, key) { return key === '$transaction' ? async (fn: any) => fn(tx) : target[key]; } }); let n = 0; service.generateQuotationNumber = async () => `PHASE2D3-${Date.now()}-${n++}`;
      const headings = ['Welcome Drinks', 'Starters', 'Main Course', 'Old Kerala Style Thattukada', 'Desserts'];
      const sections: any[] = [{ key: 'catering', saved: false, parentId: null, title: 'Catering', description: '', sortOrder: 0 }, ...headings.map((title, i) => ({ key: `h${i}`, saved: false, parentId: 'catering', title, description: '', sortOrder: i })), { key: 'stage', saved: false, parentId: null, title: 'Stage & Decoration', description: '', sortOrder: 1 }, { key: 'stage-setup', saved: false, parentId: 'stage', title: 'Stage Setup', description: '', sortOrder: 0 }, { key: 'entrance', saved: false, parentId: 'stage', title: 'Entrance Decoration', description: '', sortOrder: 1 }, { key: 'sound', saved: false, parentId: null, title: 'Sound & Lighting', description: '', sortOrder: 2 }];
      const line = (key: string, name: string, kind: string, qty: number, rate: number, section: string, extra: any = {}) => ({ key, saved: false, itemId: null, name, pricingKind: kind, pricingGroupId: null, groupPricingMode: null, quantity: qty, unit: 'item', unitPrice: rate, sectionId: section, presentationSortOrder: 0, ...extra });
      const draft = { sections, lines: [line('package', 'Catering package', 'GROUP', 100, 300, 'catering', { pricingGroupId: 'catering-price', groupPricingMode: 'PER_PERSON', unit: 'person' }), ...headings.map((_, i) => line(`dish${i}`, `Fictional dish ${i}`, 'GROUP_DISH', 0, 0, `h${i}`, { pricingGroupId: 'catering-price' })), line('food', 'Food item', 'ITEM', 50, 40, 'h1'), line('stage-price', 'Stage package', 'GROUP', 1, 15000, 'stage-setup', { pricingGroupId: 'stage-price', groupPricingMode: 'FIXED', unit: 'group' }), line('stage-child', 'Entrance', 'GROUP_DISH', 0, 0, 'entrance', { pricingGroupId: 'stage-price' }), line('sound-line', 'Sound', 'SERVICE', 2, 2500, 'sound'), line('counter', 'Counter setup', 'SERVICE', 1, 2000, 'h3')], removedIds: [] };
      draft.lines.find((l: any) => l.key === 'stage-price').serviceDetails = { schemaVersion: 1, description: 'Fictional stage', specifications: [{ key: 'ui1', label: 'Dimensions', value: '24 × 12 ft' }], components: [{ key: 'ui2', name: 'Lights', description: null, quantity: '8', unit: 'Nos', notes: null }], inclusions: [], exclusions: [], customerNotes: null };
      draft.lines.find((l: any) => l.key === 'stage-price').privateOperationalNotes = 'FIXTURE_PRIVATE_2D4';
      draft.lines.find((l: any) => l.key === 'counter').serviceDetails = { schemaVersion: 1, description: 'Fictional counter', specifications: [{ key: 'ui3', label: 'Style', value: 'Traditional' }], components: [], inclusions: [], exclusions: [], customerNotes: null };
      const serialized = bridge(draft); const form = { customerName: 'Fictional Fixture', customerPhone: '0000000000', eventDate: '2030-01-01', eventType: 'Test', venue: 'Test venue', guestCount: 100, gstPercent: 5, discountAmount: 1000, extraChargesAmount: 500 };
      assert.deepEqual(validateSync(plainToInstance(CreateQuotationDto, { ...form, ...serialized.payload }), { whitelist: true, forbidNonWhitelisted: true }), []);
      const created = await service.create({ ...form, ...serialized.payload }, admin.id); assert.equal(created.grandTotal.toString(), '56175');
      const mapped = bridge(draft, created.presentationIdentityMap).draft; assert.ok(mapped.lines.every((line: any) => line.saved));
      mapped.lines.find((l: any) => l.name === 'Stage package').serviceDetails.components[0].quantity = '10';
      const initial = await service.findOne(created.id); assert.equal(initial.sections.length, 10); assert.equal(initial.items.length, draft.lines.length);
      mapped.sections.find((s: any) => s.title === 'Stage & Decoration').title = 'Stage & Decoration (edited)';
      const main = mapped.sections.find((s: any) => s.title === 'Main Course'); mapped.lines.find((l: any) => l.name === 'Fictional dish 0').sectionId = main.key;
      const thattukada = mapped.sections.find((s: any) => s.title === 'Old Kerala Style Thattukada'); main.sortOrder = 3; thattukada.sortOrder = 2;
      mapped.lines.find((l: any) => l.name === 'Counter setup').sectionId = null; mapped.sections[0].sortOrder = 4; mapped.lines[1].presentationSortOrder = 7;
      const updatePayload = bridge(mapped).payload; const updated = await service.update(created.id, updatePayload, initial.updatedAt);
      assert.deepEqual(validateSync(plainToInstance(UpdateQuotationDto, { ...updatePayload, expectedUpdatedAt: initial.updatedAt.toISOString() }), { whitelist: true, forbidNonWhitelisted: true }), []);
      assert.equal(updated.grandTotal.toString(), '56175'); assert.deepEqual(updated.items.map((line: any) => line.id), initial.items.map((line: any) => line.id));
      const noDuplicates = await service.update(created.id, bridge(mapped).payload, updated.updatedAt); assert.equal(noDuplicates.items.length, initial.items.length); assert.equal(noDuplicates.sections.length, initial.sections.length);
      const copy = await service.duplicate(created.id, admin.id); assert.equal(copy.grandTotal.toString(), '56175'); assert.notEqual(copy.id, created.id); assert.ok(copy.items.every((line: any) => !initial.items.some((old: any) => old.id === line.id)));
      assert.equal(copy.items.find((line: any) => line.name === 'Stage package').serviceDetails.components[0].quantity, '10'); assert.deepEqual(await service.getAdminPrivateNotes(copy.id), []);
      const asDraft = (q: any) => ({ sections: q.sections.map((s: any) => ({ key: s.id, saved: true, parentId: s.parentId, title: s.title, description: s.description || '', sortOrder: s.sortOrder })), lines: q.items.map((l: any) => ({ key: l.id, saved: true, itemId: l.itemId, name: l.name, pricingKind: l.pricingKind, pricingGroupId: l.pricingGroupId, groupPricingMode: l.groupPricingMode, quantity: Number(l.quantity), unit: l.unit || '', unitPrice: Number(l.unitPrice), sectionId: l.sectionId, presentationSortOrder: l.presentationSortOrder, sortOrder: l.sortOrder })), removedIds: [] });
      const expected = ['Welcome Drinks', 'Starters', 'Old Kerala Style Thattukada', 'Main Course', 'Desserts'];
      const headingsFor = (q: any) => { const rows = bridge(asDraft(q)).review; const root = q.sections.find((s: any) => s.title === 'Catering'); return rows.filter((row: any) => row.section?.parentId === root.id).map((row: any) => row.section.title); };
      const reloaded = await service.findOne(created.id); const reloadedCopy = await service.findOne(copy.id);
      const projection = projectCustomerQuotation(reloaded); const copyProjection = projectCustomerQuotation(reloadedCopy);
      assert.equal(projection.commercialSummary.total, '56175'); assert.equal(copyProjection.commercialSummary.total, '56175');
      assert.equal(projection.unsectionedEntries.find(entry => entry.name === 'Counter setup')?.kind, 'SERVICE');
      assert.equal(projection.commercialPackages.find(pkg => pkg.name === 'Stage package')?.serviceDetails?.components[0].quantity, '10');
      assert.equal(JSON.stringify(projection).includes('FIXTURE_PRIVATE_2D4'), false);
      projectionEvidence = {...projection,customer:{name:'[REDACTED FICTIONAL NAME]'}};
      assert.deepEqual(headingsFor(reloaded), expected); assert.deepEqual(headingsFor(reloadedCopy), expected);
      const mainItems = (q: any) => { const rows = bridge(asDraft(q)).review; return rows.find((row: any) => row.section?.title === 'Main Course').lines.map((l: any) => l.name); };
      assert.deepEqual(mainItems(reloaded), ['Fictional dish 2', 'Fictional dish 0']); assert.deepEqual(mainItems(reloadedCopy), ['Fictional dish 2', 'Fictional dish 0']);
      assert.equal(reloaded.items.find((l: any) => l.name === 'Fictional dish 0').pricingGroupId, 'catering-price');
      assert.equal(reloaded.items.find((l: any) => l.name === 'Counter setup').pricingKind, 'SERVICE');
      evidence('ordering-regression-results.json', { expectedHeadings: expected, reloadedHeadings: headingsFor(reloaded), duplicateHeadings: headingsFor(reloadedCopy), expectedMainCourseItems: ['Fictional dish 2', 'Fictional dish 0'], reloadedMainCourseItems: mainItems(reloaded), duplicateMainCourseItems: mainItems(reloadedCopy), includedGroupPreserved: true, counterIsIndependentService: true, grandTotal: String(reloaded.grandTotal), transactionRolledBack: true });
      evidence('structured-create-payload.json', { ...form, ...serialized.payload }); evidence('structured-update-payload.json', updatePayload);
      evidence('identity-reconciliation.json', { sectionsMapped: mapped.sections.length, itemsMapped: mapped.lines.length, stableLineIdsAfterUpdate: true, duplicateNewIds: true, transactionRolledBack: true });
      evidence('pricing-regression-results.json', { structuredGrandTotal: '56175', unchangedAfterMovement: true, duplicateGrandTotal: String(copy.grandTotal), transactionRolledBack: true });
      throw rollback;
    }, { timeout: 30000 }), error => error === rollback);
    assert.ok(projectionEvidence); writeFileSync(resolve('../../artifacts/phase-2d5-1/structured-quotation-projection.json'), JSON.stringify(projectionEvidence,null,2)+'\n');
  } finally { if (oldFlag === undefined) delete process.env.QUOTATION_PRESENTATION_FOUNDATION; else process.env.QUOTATION_PRESENTATION_FOUNDATION = oldFlag; await db.$disconnect(); }
});
