import 'reflect-metadata';
import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { config } from 'dotenv';
import { PrismaClient, Role } from '@prisma/client';
import { randomUUID } from 'crypto';
import { writeFileSync } from 'fs';
import { resolve } from 'path';
import { QuotationsService } from './quotations.service';
import { QuotationsController } from './quotations.controller';
import { customerQuotation } from './customer-projection';
import { makeAgreementSnapshot } from './agreement-snapshot';
import { projectCustomerQuotation } from './quotation-customer-presentation';
const { verifyTarget } = require('../../../scripts/approved-naming-reconcile');

config({ path: '.env', quiet: true });
const rollback = new Error('rollback fictional service fixture');
const details = () => ({ schemaVersion: 1, description: 'Elegant wedding stage', specifications: [{ label: 'Dimensions', value: '24 × 12 ft' }, { label: 'Theme', value: 'Ivory & Gold' }, { label: 'Backdrop', value: 'Fabric and floral' }, { label: 'Lighting', value: 'Warm white' }], components: [{ name: 'Stage platform', quantity: '1', unit: 'Set' }, { name: 'Bridal sofa', quantity: '1', unit: 'Nos' }, { name: 'Floral arrangements', quantity: '6', unit: 'Nos' }, { name: 'LED uplights', quantity: '8', unit: 'Nos' }, { name: 'Carpet', quantity: '288', unit: 'sq. ft.' }], inclusions: ['Installation', 'Dismantling', 'Transportation'], exclusions: ['Venue rental', 'Generator backup'], customerNotes: 'Final design subject to customer approval' });
const linePatch = (line: any) => ({ id: line.id, name: line.name, quantity: Number(line.quantity), unitPrice: Number(line.unitPrice) });

test('complete event scope, private-only updates and duplication preserve ₹244,125 (PostgreSQL rollback)', async () => {
  const db = new PrismaClient(); const flag = process.env.QUOTATION_PRESENTATION_FOUNDATION; process.env.QUOTATION_PRESENTATION_FOUNDATION = 'true';
  let exports: Record<string, unknown> | undefined;
  try {
    await verifyTarget(db);
    await assert.rejects(db.$transaction(async tx => {
      const admin = await tx.user.findFirstOrThrow({ where: { role: Role.ADMIN }, select: { id: true } });
      const service: any = Object.create(QuotationsService.prototype); service.prisma = new Proxy(tx as any, { get(target, key) { return key === '$transaction' ? async (fn: any) => fn(tx) : target[key]; } }); let serial = 0; service.generateQuotationNumber = async () => `PHASE2D4-${Date.now()}-${serial++}`;
      const marker = 'PRIVATE_2D4_TEST_MARKER';
      const scope = details();
      const createPayload = { customerName: 'Fictional', customerPhone: '0000000000', eventDate: '2030-01-01', eventType: 'Test', venue: 'Test', guestCount: 150, discountAmount: 5000, extraChargesAmount: 2000, gstPercent: 5, presentationSchemaVersion: 1, presentationSections: [{ clientId: 'food', title: 'Catering', sortOrder: 0 }, { clientId: 'stage', title: 'Stage & Decoration', sortOrder: 1 }, { clientId: 'thattu', parentId: 'food', title: 'Old Kerala Style Thattukada', sortOrder: 0 }], items: [
        { clientId: 'meal', name: 'Catering', pricingKind: 'GROUP', pricingGroupId: 'food-group', groupPricingMode: 'PER_PERSON', quantity: 150, unit: 'person', unitPrice: 850, sectionId: 'food' },
        { clientId: 'dish', name: 'Fictional snack', pricingKind: 'GROUP_DISH', pricingGroupId: 'food-group', quantity: 0, unitPrice: 0, sectionId: 'thattu' },
        { clientId: 'stage-line', name: 'Premium Wedding Stage', pricingKind: 'SERVICE', quantity: 1, unit: 'set', unitPrice: 45000, sectionId: 'stage', serviceDetails: scope, privateOperationalNotes: marker },
        ...[['Entrance', 15000], ['Sound', 25000], ['Furniture', 18000], ['Thattukada setup', 5000]].map(([name, unitPrice], i) => ({ clientId: `service-${i}`, name, pricingKind: 'SERVICE', quantity: 1, unitPrice, sectionId: i === 3 ? 'thattu' : 'stage', ...(i === 3 ? { serviceDetails: { schemaVersion: 1, description: 'Fictional live counter', specifications: [{ label: 'Counter style', value: 'Traditional Kerala' }, { label: 'Operating duration', value: '4 hours' }], components: [{ name: 'Traditional counter setup' }, { name: 'Tea preparation equipment' }, { name: 'Serving utensils' }], inclusions: [], exclusions: [], customerNotes: null } } : {}) })),
      ] };
      const created = await service.create(createPayload, admin.id);
      assert.equal(created.grandTotal.toString(), '244125'); const saved = await service.findOne(created.id); const stage = saved.items.find((i: any) => i.name === 'Premium Wedding Stage'); assert.equal(stage.serviceDetails.components[3].quantity, '8');
      const counter = saved.items.find((i: any) => i.name === 'Thattukada setup'), dish = saved.items.find((i: any) => i.name === 'Fictional snack'); assert.equal(counter.serviceDetails.specifications[0].value, 'Traditional Kerala');
      const notes = await service.getAdminPrivateNotes(saved.id); assert.equal(notes[0].note, marker); const adminResponse: any = await new QuotationsController(service).findOne(saved.id, { sub: admin.id, role: Role.ADMIN, email: '', name: '' }); assert.equal(adminResponse.items.find((i: any) => i.id === stage.id).privateOperationalNotes, marker);
      const staffResponse: any = await new QuotationsController(service).findOne(saved.id, { sub: admin.id, role: Role.STAFF, email: '', name: '' }); assert.equal(JSON.stringify(staffResponse).includes(marker), false);
      assert.equal(JSON.stringify(customerQuotation(adminResponse)).includes(marker), false); assert.equal(JSON.stringify(makeAgreementSnapshot(adminResponse, {}, 'fictional', new Date())).includes(marker), false);
      const edited = details(); edited.specifications.reverse(); edited.specifications[3].value = '30 × 15 ft'; edited.components.reverse(); edited.components[1].quantity = '10';
      const updatePayload = { presentationSchemaVersion: 1, items: [{ ...linePatch(stage), sectionId: saved.sections.find((s: any) => s.title === 'Catering').id, serviceDetails: edited }, { ...linePatch(counter), sectionId: saved.sections.find((s: any) => s.title === 'Stage & Decoration').id }, { ...linePatch(dish), sectionId: saved.sections.find((s: any) => s.title === 'Catering').id }] };
      const updated = await service.update(saved.id, updatePayload, saved.updatedAt);
      assert.equal(updated.grandTotal.toString(), '244125'); assert.equal(updated.commercialVersion, saved.commercialVersion + 1); assert.equal(updated.reviewVersion, saved.reviewVersion + 1); assert.equal(updated.items.find((i: any) => i.id === stage.id).serviceDetails.components[1].quantity, '10');
      const beforeMoveProjection = projectCustomerQuotation(saved); const afterMoveProjection = projectCustomerQuotation(updated);
      assert.equal(beforeMoveProjection.commercialPackages[0].includedEntryIds[0], afterMoveProjection.commercialPackages[0].includedEntryIds[0]);
      assert.notEqual(beforeMoveProjection.sections.find(section => section.entries.some(line => line.id === stage.id))?.id, afterMoveProjection.sections.find(section => section.entries.some(line => line.id === stage.id))?.id);
      assert.equal(updated.items.find((i: any) => i.id === counter.id).serviceDetails.specifications[0].value, 'Traditional Kerala'); assert.equal(updated.items.find((i: any) => i.id === counter.id).pricingKind, 'SERVICE'); assert.equal(updated.items.find((i: any) => i.id === dish.id).pricingGroupId, 'food-group');
      const noop = await service.update(saved.id, { presentationSchemaVersion: 1, items: [{ ...linePatch(updated.items.find((i: any) => i.id === stage.id)), serviceDetails: edited }] }, updated.updatedAt); assert.equal(noop.commercialVersion, updated.commercialVersion);
      const privateOnly = await service.update(saved.id, { presentationSchemaVersion: 1, items: [{ ...linePatch(stage), privateOperationalNotes: `${marker}_CHANGED` }] }, noop.updatedAt); assert.equal(privateOnly.commercialVersion, noop.commercialVersion); assert.equal(privateOnly.reviewVersion, noop.reviewVersion);
      const scopeReload = await service.findOne(saved.id); assert.equal(scopeReload.items.find((i: any) => i.id === stage.id).serviceDetails.components[1].quantity, '10');
      const projected = projectCustomerQuotation(scopeReload); assert.equal(projected.commercialSummary.total, '244125');
      assert.deepEqual(projected, afterMoveProjection);
      const afterProjectionRead = await service.findOne(saved.id); assert.equal(afterProjectionRead.updatedAt.toISOString(), scopeReload.updatedAt.toISOString()); assert.equal(afterProjectionRead.commercialVersion, scopeReload.commercialVersion); assert.equal(afterProjectionRead.reviewVersion, scopeReload.reviewVersion);
      assert.equal(projected.commercialSummary.rows.filter(row => row.id === stage.id).length, 1);
      assert.equal(JSON.stringify(projected).includes(marker), false);
      assert.equal(projected.sections.find(section => section.title === 'Catering')?.entries.find(row => row.id === stage.id)?.serviceDetails?.components[1].quantity, '10');
      await assert.rejects(service.update(saved.id, { presentationSchemaVersion: 1, items: [{ ...linePatch(stage), privateOperationalNotes: 'stale' }] }, saved.updatedAt), (error: any) => error.status === 409);
      await assert.rejects(service.update(saved.id, { presentationSchemaVersion: 1, items: [{ ...linePatch(stage), pricingKind: 'GROUP_DISH', pricingGroupId: 'food-group', quantity: 0, unitPrice: 0 }] }, privateOnly.updatedAt), /Clear service details/);
      const duplicate = await service.duplicate(saved.id, admin.id); assert.equal(duplicate.grandTotal.toString(), '244125'); const copied = duplicate.items.find((i: any) => i.name === stage.name); assert.notEqual(copied.id, stage.id); assert.deepEqual(copied.serviceDetails, updated.items.find((i: any) => i.id === stage.id).serviceDetails); assert.deepEqual(await service.getAdminPrivateNotes(duplicate.id), []);
      const duplicateProjection = projectCustomerQuotation(duplicate); assert.equal(duplicateProjection.commercialSummary.total, '244125'); assert.equal(JSON.stringify(duplicateProjection).includes(marker), false);
      const duplicateScope = { ...edited, description: 'Changed duplicate' }; const copyUpdated = await service.update(duplicate.id, { presentationSchemaVersion: 1, items: [{ ...linePatch(copied), serviceDetails: duplicateScope }] }, duplicate.updatedAt); assert.equal((await service.findOne(saved.id)).items.find((i: any) => i.id === stage.id).serviceDetails.description, 'Elegant wedding stage');
      const pricedCopy = await service.update(duplicate.id, { presentationSchemaVersion: 1, items: [{ ...linePatch(copied), unitPrice: 46000 }] }, copyUpdated.updatedAt); assert.equal(pricedCopy.items.find((i: any) => i.id === copied.id).serviceDetails.description, 'Changed duplicate');
      const privateCleared = await service.update(saved.id, { presentationSchemaVersion: 1, items: [{ ...linePatch(stage), privateOperationalNotes: null }] }, privateOnly.updatedAt); assert.equal(privateCleared.commercialVersion, privateOnly.commercialVersion); assert.equal(privateCleared.reviewVersion, privateOnly.reviewVersion); assert.deepEqual(await service.getAdminPrivateNotes(saved.id), []);
      const cleared = await service.update(saved.id, { presentationSchemaVersion: 1, items: [{ ...linePatch(stage), serviceDetails: null }] }, privateCleared.updatedAt); assert.equal(cleared.items.find((i: any) => i.id === stage.id).serviceDetails, null); assert.deepEqual(await service.getAdminPrivateNotes(saved.id), []); assert.equal(cleared.grandTotal.toString(), '244125'); assert.equal(cleared.commercialVersion, privateCleared.commercialVersion + 1);
      const evidence = { fixture: 'fictional complete event', subtotal: String(created.subTotal), grandTotal: String(created.grandTotal), afterScopeChange: String(updated.grandTotal), duplicateGrandTotal: String(duplicate.grandTotal), quotationLineIdentityPreserved: updated.items.some((row: any) => row.id === stage.id), customerScopeVersionIncremented: updated.commercialVersion === saved.commercialVersion + 1, noOpVersionPreserved: noop.commercialVersion === updated.commercialVersion, privateOnlyVersionPreserved: privateOnly.commercialVersion === noop.commercialVersion && privateOnly.reviewVersion === noop.reviewVersion, customerProjectionPrivateMarkerAbsent: !JSON.stringify(customerQuotation(adminResponse)).includes(marker), agreementSnapshotPrivateMarkerAbsent: !JSON.stringify(makeAgreementSnapshot(adminResponse, {}, 'fictional', new Date())).includes(marker), duplicatePrivateNotes: 0, explicitClearVerified: true, transactionRolledBack: true };
      const reloaded = await service.findOne(saved.id);
      const initialStage = scopeReload.items.find((row: any) => row.id === stage.id);
      const afterClearStage = reloaded.items.find((row: any) => row.id === stage.id);
      const sanitizedCreate = { ...createPayload, customerName: '[REDACTED FICTIONAL NAME]', customerPhone: '[REDACTED FICTIONAL PHONE]', items: createPayload.items.map((item: any) => item.privateOperationalNotes === undefined ? item : { ...item, privateOperationalNotes: '[REDACTED PRIVATE NOTE]' }) };
      exports = {
        'service-fixture-verification.json': evidence,
        'service-details-create-payload.json': sanitizedCreate,
        'service-details-update-payload.json': { ...updatePayload, expectedUpdatedAt: saved.updatedAt.toISOString() },
        'service-details-reload-evidence.json': { fixture: 'fictional; rollback-only', stageLineId: stage.id, persistedScopeAfterUpdate: initialStage.serviceDetails, pricingKind: initialStage.pricingKind, quantity: String(initialStage.quantity), unitPrice: String(initialStage.unitPrice), amount: String(initialStage.amount), grandTotalAfterUpdate: String(updated.grandTotal), lineIdentityPreserved: initialStage.id === stage.id, scopeAfterExplicitClear: afterClearStage.serviceDetails, grandTotalAfterClear: String(reloaded.grandTotal) },
        'service-details-duplicate-evidence.json': { fixture: 'fictional; rollback-only', originalLineId: stage.id, duplicateLineId: copied.id, duplicatedServiceDetails: copied.serviceDetails, copiedVisibleDetailsMatch: true, duplicatePrivateNoteCount: 0, originalGrandTotal: String(updated.grandTotal), duplicateGrandTotal: String(duplicate.grandTotal) },
        'private-note-leakage-results.json': { fixture: 'fictional; rollback-only', markerExported: false, staffResponseMarkerAbsent: !JSON.stringify(staffResponse).includes(marker), customerProjectionMarkerAbsent: !JSON.stringify(customerQuotation(adminResponse)).includes(marker), agreementSnapshotMarkerAbsent: !JSON.stringify(makeAgreementSnapshot(adminResponse, {}, 'fictional', new Date())).includes(marker), duplicatePrivateNoteCount: 0 },
      };
      const projectionEvidence = { ...projected, customer: { name: '[REDACTED FICTIONAL NAME]' } };
      exports['../phase-2d5-1/complete-event-projection.json'] = projectionEvidence;
      throw rollback;
    }, { timeout: 30000 }), error => error === rollback);
    assert.ok(exports, 'Evidence must come from the completed rollback-only fixture');
    for (const [name, value] of Object.entries(exports)) writeFileSync(resolve('../../artifacts/phase-2d4', name), JSON.stringify(value, null, 2) + '\n');
  } finally { if (flag === undefined) delete process.env.QUOTATION_PRESENTATION_FOUNDATION; else process.env.QUOTATION_PRESENTATION_FOUNDATION = flag; await db.$disconnect(); }
});

test('late catalog failure rolls back service details and private notes', async () => {
  const db = new PrismaClient(), flag = process.env.QUOTATION_PRESENTATION_FOUNDATION, number = `PHASE2D4-ROLLBACK-${randomUUID()}`; process.env.QUOTATION_PRESENTATION_FOUNDATION = 'true';
  try {
    await verifyTarget(db); const admin = await db.user.findFirstOrThrow({ where: { role: Role.ADMIN }, select: { id: true } });
    const service: any = Object.create(QuotationsService.prototype); service.prisma = db; service.generateQuotationNumber = async () => number;
    await assert.rejects(service.create({ customerName: 'Fictional', customerPhone: '0000000000', eventDate: '2030-01-01', eventType: 'Test', venue: 'Test', guestCount: 1, presentationSchemaVersion: 1, presentationSections: [], items: [{ clientId: 'stage', name: 'Stage', pricingKind: 'SERVICE', quantity: 1, unitPrice: 10, serviceDetails: details(), privateOperationalNotes: 'ROLLBACK_PRIVATE_2D4' }, { clientId: 'invalid', itemId: randomUUID(), name: 'Invalid catalog', pricingKind: 'ITEM', quantity: 1, unitPrice: 1 }] }, admin.id));
    assert.equal(await db.quotation.count({ where: { quotationNumber: number } }), 0); assert.equal(await db.quotationItemPrivateNote.count({ where: { note: 'ROLLBACK_PRIVATE_2D4' } }), 0);
  } finally { if (flag === undefined) delete process.env.QUOTATION_PRESENTATION_FOUNDATION; else process.env.QUOTATION_PRESENTATION_FOUNDATION = flag; await db.$disconnect(); }
});

test('independent connections reject concurrent service-scope and pricing edits', async () => {
  const db = new PrismaClient(), other = new PrismaClient(), flag = process.env.QUOTATION_PRESENTATION_FOUNDATION; process.env.QUOTATION_PRESENTATION_FOUNDATION = 'true'; let id: string | undefined;
  try {
    await verifyTarget(db); await verifyTarget(other); const admin = await db.user.findFirstOrThrow({ where: { role: Role.ADMIN }, select: { id: true } });
    const make = (client: PrismaClient) => { const service: any = Object.create(QuotationsService.prototype); service.prisma = client; service.generateQuotationNumber = async () => `PHASE2D4-RACE-${randomUUID()}`; return service; };
    const a = make(db), b = make(other); const q = await a.create({ customerName: 'Fictional', customerPhone: '0000000000', eventDate: '2030-01-01', eventType: 'Test', venue: 'Test', guestCount: 1, presentationSchemaVersion: 1, presentationSections: [], items: [{ clientId: 'stage', name: 'Stage', pricingKind: 'SERVICE', quantity: 1, unitPrice: 45000, serviceDetails: details(), privateOperationalNotes: 'RACE_PRIVATE_2D4' }] }, admin.id); id = q.id;
    const stage = q.items[0], edited = { ...details(), description: 'Updated scope' };
    const results = await Promise.allSettled([a.update(id, { presentationSchemaVersion: 1, items: [{ ...linePatch(stage), serviceDetails: edited }] }, q.updatedAt), b.update(id, { presentationSchemaVersion: 1, items: [{ ...linePatch(stage), unitPrice: 46000 }] }, q.updatedAt)]);
    assert.equal(results.filter(result => result.status === 'fulfilled').length, 1); const failure: any = results.find(result => result.status === 'rejected'); assert.equal(failure.reason.status, 409);
  } finally {
    if (id) await db.quotation.delete({ where: { id } });
    assert.equal(await db.quotationItemPrivateNote.count({ where: { note: 'RACE_PRIVATE_2D4' } }), 0);
    if (flag === undefined) delete process.env.QUOTATION_PRESENTATION_FOUNDATION; else process.env.QUOTATION_PRESENTATION_FOUNDATION = flag; await Promise.all([db.$disconnect(), other.$disconnect()]);
  }
});
