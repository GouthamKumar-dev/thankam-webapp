import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { applyIdentityMap, changedFields, emptyServiceDetails, menuConflicts, orderedReview, payloadForDraft, serializeServiceDetails, totals, unsectionAndRemove, validateDraft, type Draft, type Line } from './src/pages/admin/structured-builder-model.ts';

const line = (key: string, pricingKind: Line['pricingKind'], extra: Partial<Line> = {}): Line => ({ key, saved: false, itemId: null, name: key, pricingKind, pricingGroupId: null, groupPricingMode: null, quantity: 1, unit: 'unit', unitPrice: 1, sectionId: null, presentationSortOrder: 0, ...extra });
const makeDraft = (): Draft => ({ sections: [{ key: 'root', saved: false, parentId: null, title: 'Catering', description: '', sortOrder: 0 }, { key: 'child', saved: false, parentId: 'root', title: 'Snacks', description: '', sortOrder: 0 }], lines: [line('package', 'GROUP', { pricingGroupId: 'g', groupPricingMode: 'PER_PERSON', quantity: 100, unitPrice: 300 }), line('dish', 'GROUP_DISH', { pricingGroupId: 'g', quantity: 0, unitPrice: 0, sectionId: 'child' })], removedIds: [] });

test('serializes complete headings, patch lines, explicit unsectioning and removals', () => {
  const draft = makeDraft(); draft.sections[0].saved = true; draft.lines[0].saved = true; draft.removedIds = ['deleted-server-id'];
  const payload = payloadForDraft(draft);
  assert.deepEqual(payload.presentationSections[0], { id: 'root', parentId: null, title: 'Catering', description: null, sortOrder: 0 });
  assert.equal(payload.presentationSections[1].clientId, 'child'); assert.equal(payload.items[0].id, 'package'); assert.equal(payload.items[0].sectionId, null); assert.equal(payload.items[1].clientId, 'dish'); assert.deepEqual(payload.removeItemIds, ['deleted-server-id']);
});

test('identity mapping remaps parents and placements and prevents accidental duplicate creation', () => {
  const draft = makeDraft(); assert.throws(() => applyIdentityMap(draft, {}), /identities/);
  const mapped = applyIdentityMap(draft, { sections: { root: 'R', child: 'C' }, items: { package: 'P', dish: 'D' } });
  assert.equal(mapped.sections[1].parentId, 'R'); assert.equal(mapped.lines[1].sectionId, 'C'); assert.equal(mapped.lines[1].key, 'D'); assert.ok(mapped.lines.every(l => l.saved));
  const second = payloadForDraft(mapped); assert.equal(second.items[1].id, 'D'); assert.equal(second.items[1].clientId, undefined);
});

test('section deletion unsections its items and promotes children without changing commercial membership', () => {
  const draft = makeDraft(); draft.lines[0].sectionId = 'root'; const next = unsectionAndRemove(draft, 'root');
  assert.equal(next.sections[0].parentId, null); assert.equal(next.lines[0].sectionId, null); assert.equal(next.lines[1].pricingGroupId, 'g'); assert.equal(next.lines.length, 2);
});

test('rejects third-level headings and orphan included dishes', () => {
  const draft = makeDraft(); assert.equal(validateDraft(draft), null);
  draft.sections.push({ key: 'third', saved: false, parentId: 'child', title: 'Third', description: '', sortOrder: 0 }); assert.match(validateDraft(draft)!, /two levels/);
  draft.sections.pop(); draft.lines[1].pricingGroupId = 'missing'; assert.match(validateDraft(draft)!, /package/);
});

test('₹56,175 mixed fixture remains unchanged when presentation placement changes', () => {
  const draft = makeDraft(); draft.lines.push(line('food', 'ITEM', { quantity: 50, unitPrice: 40 }), line('stage', 'GROUP', { quantity: 1, unitPrice: 15000, pricingGroupId: 'stage', groupPricingMode: 'FIXED' }), line('stage-included', 'GROUP_DISH', { quantity: 0, unitPrice: 0, pricingGroupId: 'stage' }), line('sound', 'SERVICE', { quantity: 2, unitPrice: 2500 }), line('counter', 'SERVICE', { quantity: 1, unitPrice: 2000 }));
  assert.equal(totals(draft.lines, 1000, 500, 5).total, 56175); draft.lines[1].sectionId = null; draft.sections[1].title = 'Thattukada'; assert.equal(totals(draft.lines, 1000, 500, 5).total, 56175);
});

test('menu collision detection prevents accidental repeats but allows distinct sections and pricing groups', () => {
  const rows = [line('one', 'GROUP_DISH', { itemId: 'catalog', sectionId: 'child', pricingGroupId: 'g', quantity: 0, unitPrice: 0 })];
  assert.deepEqual(menuConflicts(rows, ['catalog', 'other'], 'child', 'GROUP_DISH', 'g'), ['catalog']);
  assert.deepEqual(menuConflicts(rows, ['catalog'], 'root', 'GROUP_DISH', 'g'), []);
  assert.deepEqual(menuConflicts(rows, ['catalog'], 'child', 'GROUP_DISH', 'another'), []);
});

test('partial updates omit unchanged optional customer fields', () => {
  assert.deepEqual(changedFields({ email: '', notes: '', venue: 'New' }, { email: '', notes: '', venue: 'Old' }), { venue: 'New' });
});

test('internal review uses edited root, child, line and unsectioned order without mutating pricing or state', () => {
  const draft: Draft = { sections: [
    { key: 'other', saved: true, parentId: null, title: 'Stage', description: '', sortOrder: 2 },
    { key: 'root', saved: true, parentId: null, title: 'Catering', description: '', sortOrder: 0 },
    ...['Welcome Drinks', 'Starters', 'Main Course', 'Old Kerala Style Thattukada', 'Desserts'].map((title, i) => ({ key: `c${i}`, saved: true, parentId: 'root', title, description: '', sortOrder: [0, 1, 3, 2, 4][i] })),
    { key: 'empty', saved: true, parentId: 'other', title: 'Empty', description: '', sortOrder: 0 },
  ], lines: [
    line('package', 'GROUP', { saved: true, pricingGroupId: 'g', groupPricingMode: 'PER_PERSON', quantity: 100, unitPrice: 300, sectionId: 'root' }),
    line('dish-b', 'GROUP_DISH', { saved: true, itemId: 'catalog-b', pricingGroupId: 'g', quantity: 0, unitPrice: 0, sectionId: 'c3', presentationSortOrder: 2 }),
    line('dish-a', 'GROUP_DISH', { saved: true, itemId: 'catalog-a', pricingGroupId: 'g', quantity: 0, unitPrice: 0, sectionId: 'c3', presentationSortOrder: 1 }),
    line('counter', 'SERVICE', { saved: true, quantity: 1, unitPrice: 2000, sectionId: 'c3', presentationSortOrder: 3 }),
    line('unsectioned-b', 'ITEM', { presentationSortOrder: null, sortOrder: 8 }),
    line('unsectioned-a', 'ITEM', { presentationSortOrder: 2 }),
  ], removedIds: [] };
  const before = structuredClone(draft), total = totals(draft.lines, 0, 0, 0).total;
  const review = orderedReview(draft);
  assert.deepEqual(review.map(row => row.section?.title ?? 'Unsectioned'), ['Catering', 'Welcome Drinks', 'Starters', 'Old Kerala Style Thattukada', 'Main Course', 'Desserts', 'Stage', 'Empty', 'Unsectioned']);
  assert.deepEqual(review.find(row => row.section?.key === 'root')!.lines.map(row => row.key), ['package']);
  assert.deepEqual(review.find(row => row.section?.key === 'c3')!.lines.map(row => row.key), ['dish-a', 'dish-b', 'counter']);
  assert.deepEqual(review.at(-1)!.lines.map(row => row.key), ['unsectioned-a', 'unsectioned-b']);
  assert.equal(review.find(row => row.section?.key === 'empty')!.lines.length, 0);
  assert.deepEqual(draft, before); assert.equal(totals(draft.lines, 0, 0, 0).total, total);
  assert.equal(review.flatMap(row => row.lines).filter(row => row.pricingKind !== 'GROUP_DISH').length, 4);
  draft.lines.find(row => row.key === 'dish-a')!.sectionId = 'c2';
  draft.lines.find(row => row.key === 'dish-b')!.sectionId = null;
  draft.sections.find(row => row.key === 'c1')!.parentId = 'other';
  draft.sections.find(row => row.key === 'c4')!.parentId = null;
  const moved = orderedReview(draft);
  assert.equal(moved.find(row => row.section?.key === 'c2')!.lines[0].pricingGroupId, 'g');
  assert.ok(moved.at(-1)!.lines.some(row => row.key === 'dish-b' && row.pricingGroupId === 'g'));
  assert.ok(moved.findIndex(row => row.section?.key === 'c4') > moved.findIndex(row => row.section?.key === 'other'));
  assert.equal(moved.find(row => row.section?.key === 'c3')!.lines.find(row => row.key === 'counter')!.pricingKind, 'SERVICE');
  assert.equal(totals(draft.lines, 0, 0, 0).total, total);
});

test('internal review uses stable identity tie breaks for equal and missing presentation order', () => {
  const d: Draft = { sections: [
    { key: 'z', saved: true, parentId: null, title: 'Z', description: '', sortOrder: 0 },
    { key: 'a', saved: true, parentId: null, title: 'A', description: '', sortOrder: 0 },
  ], lines: [line('z-line', 'ITEM', { sectionId: 'a', presentationSortOrder: null }), line('a-line', 'ITEM', { sectionId: 'a', presentationSortOrder: null })], removedIds: [] };
  const review = orderedReview(d); assert.deepEqual(review.map(row => row.section?.key ?? null), ['a', 'z', null]);
  assert.deepEqual(review[0].lines.map(row => row.key), ['a-line', 'z-line']);
});

test('service details retain scope and private notes by line identity without leaking UI keys into payload', () => {
  const draft = makeDraft(), details = emptyServiceDetails(); details.description = 'Stage'; details.specifications.push({ key: 'ui-spec', label: 'Theme', value: 'Ivory' }); details.components.push({ key: 'ui-component', name: 'Lights', description: null, quantity: '8.125', unit: 'Nos', notes: null }); details.inclusions.push({ key: 'ui-inclusion', text: 'Installation' });
  draft.lines.push(line('service', 'SERVICE', { serviceDetails: details, privateOperationalNotes: 'private test', sectionId: 'root' }));
  const before = totals(draft.lines, 0, 0, 0).total; const payload = payloadForDraft(draft); const service: any = payload.items.find(row => row.clientId === 'service');
  assert.equal(JSON.stringify(service.serviceDetails).includes('ui-spec'), false); assert.equal(service.serviceDetails.components[0].quantity, '8.125'); assert.equal(service.privateOperationalNotes, 'private test');
  draft.lines[2].sectionId = 'child'; assert.equal(totals(draft.lines, 0, 0, 0).total, before); assert.equal(draft.lines[2].serviceDetails?.specifications[0].key, 'ui-spec');
  assert.equal(serializeServiceDetails(null), null); assert.equal(serializeServiceDetails(undefined), undefined);
});
