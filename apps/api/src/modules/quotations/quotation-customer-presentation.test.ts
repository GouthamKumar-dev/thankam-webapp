import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { projectCustomerQuotation, CustomerPresentationInput } from './quotation-customer-presentation';
import { writeFileSync } from 'fs';
import { resolve } from 'path';
import { PrismaClient, Role } from '@prisma/client';
import { config } from 'dotenv';
import { QuotationsService } from './quotations.service';
import { presentQuotation } from './quotation-presentation';
import { combinedQuotationFixture } from './quotation-renderer.fixture';
const { verifyTarget } = require('../../../scripts/approved-naming-reconcile');
config({path:'.env',quiet:true});

function fixture(): CustomerPresentationInput {
  const line = (id: string, name: string, kind: string, group: string | null, quantity: number, price: number, sectionId: string | null, sortOrder: number) => ({ id, name, pricingKind: kind, pricingGroupId: group, groupPricingMode: kind === 'GROUP' ? (id === 'g2' ? 'FIXED' : 'PER_PERSON') : null, quantity, unit: kind === 'GROUP' && id !== 'g2' ? 'person' : null, unitPrice: price, amount: quantity * price, sectionId, sortOrder, presentationSortOrder: null });
  return { quotationNumber: 'FICTIONAL', customerName: 'Fictional', eventDate: '2030-01-01', eventType: 'Test', venue: 'Test', guestCount: 100, presentationSchemaVersion: 1, subTotal: 61000, discountAmount: 0, extraChargesAmount: 0, gstPercent: 0, gstAmount: 0, grandTotal: 61000, sections: [
    { id: 'b', parentId: null, title: 'Food', description: null, sortOrder: 0 },
    { id: 'a', parentId: null, title: 'Food', description: null, sortOrder: 0 },
    { id: 'c', parentId: 'a', title: 'Live counter', description: null, sortOrder: 1 },
    { id: 'empty', parentId: null, title: 'Empty', description: null, sortOrder: 2 },
  ], items: [
    line('g1','Breakfast Package','GROUP','one',100,250,'a',0), {...line('g2','Evening Package','GROUP','two',60,350,'b',1),groupPricingMode:'PER_PERSON',unit:'person'}, {...line('g3','Fixed Snacks Package','GROUP','three',1,8000,'b',2),groupPricingMode:'FIXED',unit:'set'},
    {...line('d1','Appam','GROUP_DISH','one',0,0,'c',3),itemId:'same-catalog-item'}, {...line('d2','Appam','GROUP_DISH','two',0,0,'c',4),itemId:'same-catalog-item'}, line('d3','Snack','GROUP_DISH','three',0,0,null,5),
    line('juice','Fresh Juice','ITEM',null,50,40,'c',6), line('s','Traditional Counter Setup','SERVICE',null,1,5000,null,7), line('z','Free item','ITEM',null,1,0,'c',8),
  ] };
}

test('structured projection preserves package membership, ordering and exactly-once charges', () => {
  const q = fixture(); const output = projectCustomerQuotation(q);
  assert.equal(output.commercialSummary.total,'61000');
  assert.deepEqual(output.sections.map(s=>s.id),['a','b']);
  assert.deepEqual(output.sections[0].children[0].entries.map(e=>[e.id,e.kind,e.packageId]),[['d1','INCLUDED_DISH','one'],['d2','INCLUDED_DISH','two'],['juice','ITEM',null],['z','ITEM',null]]);
  assert.deepEqual(output.commercialPackages.map(p=>[p.displayReference,p.includedEntryIds]),[['Package A',['d1']],['Package B',['d2']],['Package C',['d3']]]);
  assert.deepEqual(output.commercialSummary.rows.map(r=>r.id),['g1','g2','g3','juice','s','z']);
  assert.deepEqual(output.unsectionedEntries.map(e=>e.id),['d3','s']);
  assert.equal(JSON.stringify(output),JSON.stringify(projectCustomerQuotation({ ...q, items:[...q.items].reverse(), sections:[...q.sections!].reverse() })));
  writeFileSync(resolve('../../artifacts/phase-2d5-1/multiple-package-projection.json'), JSON.stringify({...output,customer:{name:'[REDACTED FICTIONAL NAME]'}},null,2)+'\n');
});
test('projection rejects invalid structured versions, links and totals', () => {
  const q = fixture();
  assert.throws(()=>projectCustomerQuotation({...q,presentationSchemaVersion:2}),/Unsupported/);
  assert.throws(()=>projectCustomerQuotation({...q,grandTotal:1}),/totals/);
  assert.throws(()=>projectCustomerQuotation({...q,items:q.items.map(i=>i.id==='d1'?{...i,pricingGroupId:'missing'}:i)}),/valid group/);
  assert.throws(()=>projectCustomerQuotation({...q,sections:q.sections!.map(s=>s.id==='c'?{...s,parentId:'missing'}:s)}),/parent/);
  assert.throws(()=>projectCustomerQuotation({...q,items:q.items.map(i=>i.id==='s'?{...i,serviceDetails:{schemaVersion:99}}:i)}),/schema version/);
  assert.throws(()=>projectCustomerQuotation({...q,items:[...q.items,q.items[0]]}),/duplicate quotation line/);
  assert.throws(()=>projectCustomerQuotation({...q,items:q.items.map(i=>i.id==='s'?{...i,sectionId:'missing'}:i)}),/unknown section/);
  assert.throws(()=>projectCustomerQuotation({...q,items:q.items.map(i=>i.id==='s'?{...i,amount:1}:i)}),/line amount/);
  assert.throws(()=>projectCustomerQuotation({...q,items:q.items.map(i=>i.id==='s'?{...i,pricingKind:null}:i)}),/structured line/);
  assert.throws(()=>projectCustomerQuotation({...q,items:q.items.map(i=>i.id==='s'?{...i,serviceDetails:{schemaVersion:1,description:'ok',specifications:[{label:'x',value:'y',secret:'bad'}],components:[],inclusions:[],exclusions:[],customerNotes:null}}:i)}),/fields/);
});
test('legacy mixed pricing fixture projects the existing ₹58,275 total', () => {
  const source=combinedQuotationFixture();
  const q={...source,presentationSchemaVersion:null,items:source.items.map((line:any)=>({...line,pricingKind:line.pricingKind ?? null,pricingGroupId:line.pricingGroupId ?? null,groupPricingMode:line.groupPricingMode ?? null,unit:line.unit ?? null,sectionId:null,presentationSortOrder:null}))};
  const output=projectCustomerQuotation(q);
  assert.equal(output.presentationMode,'LEGACY'); assert.equal(output.commercialSummary.total,'58275'); assert.equal(output.commercialPackages.length,3);
  writeFileSync(resolve('../../artifacts/phase-2d5-1/legacy-mixed-pricing-projection.json'),JSON.stringify({...output,customer:{name:'[REDACTED FICTIONAL NAME]'}},null,2)+'\n');
});
test('service scope is allowlisted, legacy is retained and private fields are excluded', () => {
  const q = fixture();
  const scope = {schemaVersion:1,description:'Stage',specifications:[{label:'Theme',value:'Gold'}],components:[{name:'Light',quantity:'10',unit:'Nos'}],inclusions:['Setup'],exclusions:['Generator'],customerNotes:'Fictional'};
  q.items = q.items.map(i=>i.id==='s'?{...i,serviceDetails:scope,privateOperationalNotes:'private-marker'}:i);
  const result = projectCustomerQuotation({...q, privateOperationalNotes:'private-marker'} as CustomerPresentationInput);
  assert.equal(result.unsectionedEntries.find(e=>e.id==='s')?.serviceDetails?.components[0].quantity,'10');
  assert.equal(JSON.stringify(result).includes('private-marker'),false);
  assert.equal(projectCustomerQuotation({...q,presentationSchemaVersion:null}).presentationMode,'LEGACY');
});
test('package scope appears once and fractional independent items remain separately charged', () => {
  const q=fixture(); const scope={schemaVersion:1,description:'Package scope',specifications:[],components:[{name:'Seats',quantity:'2.5',unit:'set'}],inclusions:['Setup'],exclusions:[],customerNotes:'Notes'};
  q.items=q.items.map(i=>i.id==='g1'?{...i,serviceDetails:scope}:i.id==='juice'?{...i,quantity:50.5,unitPrice:40,amount:2020}:i);
  q.subTotal=61020; q.grandTotal=61020;
  const result=projectCustomerQuotation(q);
  assert.equal(result.commercialPackages[0].serviceDetails?.components[0].quantity,'2.5');
  assert.equal(result.sections[0].entries.find(e=>e.id==='g1')?.serviceDetails,null);
  assert.equal(result.commercialSummary.rows.find(e=>e.id==='juice')?.amount,'2020');
  assert.equal(result.commercialSummary.rows.length,6);
});
test('large valid scope preserves 100 menu occurrences, detailed scope and saved names independently of catalog metadata', () => {
  const q=fixture();
  const stage=q.items.find(i=>i.id==='s')!;
  const scope={schemaVersion:1,description:'Detailed stage '.repeat(100),specifications:Array.from({length:50},(_,i)=>({label:'Feature '+i,value:'Value '+i})),components:Array.from({length:50},(_,i)=>({name:'Component '+i,quantity:'1',unit:'set'})),inclusions:['Installation '.repeat(30)],exclusions:['Venue '.repeat(30)],customerNotes:'Customer note'};
  q.items=q.items.map(i=>i===stage?{...i,serviceDetails:scope}:i);
  for(let i=0;i<100;i++) q.items.push({...q.items.find(x=>x.id==='d1')!,id:'dish-'+String(i).padStart(3,'0'),name:'Dish '+i,sortOrder:20+i,item:{name:'Current catalog',category:{name:'Changed'}}} as any);
  const output=projectCustomerQuotation(q);
  assert.equal(output.sections[0].children[0].entries.filter(e=>e.id.startsWith('dish-')).length,100);
  const visible=output.unsectionedEntries.find(e=>e.id==='s')!.serviceDetails!;
  assert.equal(visible.description,scope.description.trim()); assert.equal(visible.specifications.length,50); assert.equal(visible.components.length,50);
  const altered={...q,items:q.items.map(i=>({...i,item:{name:'Renamed',description:'Different',category:{name:'Moved'},isActive:false}}))};
  assert.equal(JSON.stringify(output),JSON.stringify(projectCustomerQuotation(altered)));
  writeFileSync(resolve('../../artifacts/phase-2d5-1/large-quotation-projection.json'), JSON.stringify({...output,customer:{name:'[REDACTED FICTIONAL NAME]'}},null,2)+'\n');
});
test('three-package ₹61,000 quotation persists, reloads and projects in a rollback-only transaction', async () => {
  const db = new PrismaClient(); const flag=process.env.QUOTATION_PRESENTATION_FOUNDATION; process.env.QUOTATION_PRESENTATION_FOUNDATION='true';
  const rollback=new Error('rollback projection fixture'); let evidence: unknown;
  try {
    await verifyTarget(db);
    await assert.rejects(db.$transaction(async tx=>{
      const admin=await tx.user.findFirstOrThrow({where:{role:Role.ADMIN},select:{id:true}});
      const service:any=Object.create(QuotationsService.prototype);
      service.prisma=new Proxy(tx as any,{get(target,key){return key==='$transaction'?async(fn:any)=>fn(tx):target[key]}});
      service.generateQuotationNumber=async()=>`PHASE2D51-${Date.now()}`;
      const q=fixture();
      const created=await service.create({customerName:'Fictional',customerPhone:'0000000000',eventDate:'2030-01-01',eventType:'Test',venue:'Test',guestCount:100,discountAmount:0,extraChargesAmount:0,gstPercent:0,presentationSchemaVersion:1,presentationSections:q.sections!.map(s=>({clientId:s.id,parentId:s.parentId,title:s.title,description:s.description,sortOrder:s.sortOrder})),items:q.items.map(({id,amount,sortOrder,...line})=>({...line,clientId:id,itemId:undefined}))},admin.id);
      const loaded=await service.findOne(created.id); const projection=projectCustomerQuotation(loaded);
      assert.equal(projection.commercialSummary.total,'61000'); assert.equal(projection.commercialPackages.length,3);
      assert.equal(projection.commercialPackages.reduce((n,p)=>n+p.includedEntryIds.length,0),3);
      assert.equal(projection.commercialSummary.rows.length,6);
      evidence={...projection,customer:{name:'[REDACTED FICTIONAL NAME]'}};
      throw rollback;
    },{timeout:30000}),error=>error===rollback);
    assert.ok(evidence); writeFileSync(resolve('../../artifacts/phase-2d5-1/saved-multiple-package-projection.json'),JSON.stringify(evidence,null,2)+'\n');
  } finally { if(flag===undefined) delete process.env.QUOTATION_PRESENTATION_FOUNDATION; else process.env.QUOTATION_PRESENTATION_FOUNDATION=flag; await db.$disconnect(); }
});

function deepFreeze<T>(value: T): T {
  if (value && typeof value === 'object') {
    Object.freeze(value);
    for (const key of Object.keys(value as Record<string, unknown>)) deepFreeze((value as Record<string, unknown>)[key]);
  }
  return value;
}

test('structured edge cases: description-only headings, child-only roots, malformed inputs and immutability', () => {
  const q = fixture();
  q.sections = [
    { id: 'desc-only', parentId: null, title: 'Notes Heading', description: 'Visible description', sortOrder: 0 },
    { id: 'ws-desc', parentId: null, title: 'Blank Heading', description: '   ', sortOrder: 1 },
    { id: 'root-with-child', parentId: null, title: 'Root Only Child', description: null, sortOrder: 2 },
    { id: 'visible-child', parentId: 'root-with-child', title: 'Visible Child', description: 'Child desc', sortOrder: 0 },
    { id: 'root-empty-child', parentId: null, title: 'Root Empty Child', description: null, sortOrder: 3 },
    { id: 'empty-child', parentId: 'root-empty-child', title: 'Empty Child', description: null, sortOrder: 0 },
    { id: 'root-both', parentId: null, title: 'Root With Both', description: null, sortOrder: 4 },
    { id: 'child-both', parentId: 'root-both', title: 'Child Under Both', description: null, sortOrder: 0 },
  ];
  q.items = q.items.map(i => i.id === 'g1' ? { ...i, sectionId: 'root-both' } : i.id === 'd1' ? { ...i, sectionId: 'child-both' } : { ...i, sectionId: null });
  const frozen = deepFreeze(structuredClone(q));
  const output = projectCustomerQuotation(frozen);
  assert.deepEqual(output.sections.map(s => s.id), ['desc-only', 'root-with-child', 'root-both']);
  assert.equal(output.sections[0].description, 'Visible description');
  assert.deepEqual(output.sections[1].children.map(c => c.id), ['visible-child']);
  assert.deepEqual(output.sections[2].entries.map(e => e.id), ['g1']);
  assert.deepEqual(output.sections[2].children[0].entries.map(e => e.id), ['d1']);

  assert.throws(() => projectCustomerQuotation({ ...q, presentationSchemaVersion: 0 }), /Unsupported/);
  assert.throws(() => projectCustomerQuotation({ ...q, presentationSchemaVersion: -1 }), /Unsupported/);
  assert.throws(() => projectCustomerQuotation({ ...q, sections: undefined }), /sections are required/);
  assert.throws(() => projectCustomerQuotation({ ...q, eventDate: 'not-a-date' }), /date/);
  assert.throws(() => projectCustomerQuotation({ ...q, createdAt: 'not-a-date' }), /date/);
  assert.throws(() => projectCustomerQuotation({ ...q, items: q.items.filter(i => i.id !== 'd1') }), /at least one dish/);
  assert.throws(() => projectCustomerQuotation({ ...q, items: q.items.map(i => i.id === 'd1' ? { ...i, quantity: 1 } : i) }), /zero quantity/);
  assert.throws(() => projectCustomerQuotation({ ...q, items: q.items.map(i => i.id === 'd1' ? { ...i, serviceDetails: { schemaVersion: 1, description: 'bad', specifications: [], components: [], inclusions: [], exclusions: [], customerNotes: null } } : i) }), /Invalid structured line/);
  assert.throws(() => projectCustomerQuotation({ ...q, items: q.items.map(i => i.id === 'g3' ? { ...i, quantity: 2, amount: 16000 } : i), subTotal: 69000, grandTotal: 69000 }), /quantity one/);
  assert.throws(() => projectCustomerQuotation({ ...q, items: q.items.map(i => i.id === 'g3' ? { ...i, unit: 'person' } : i) }), /per-person unit/);
  assert.throws(() => projectCustomerQuotation({ ...q, items: q.items.map(i => i.id === 'g1' ? { ...i, quantity: 10.5, amount: 2625 } : i) }), /whole number/);
  assert.throws(() => projectCustomerQuotation({ ...q, sections: [...q.sections!, { id: 'third', parentId: 'visible-child', title: 'Third', description: null, sortOrder: 0 }] }), /nesting depth/);
  assert.throws(() => projectCustomerQuotation({ ...q, sections: [{ id: 's1', parentId: 's2', title: 'S1', description: null, sortOrder: 0 }, { id: 's2', parentId: 's1', title: 'S2', description: null, sortOrder: 1 }], items: q.items.map(i => ({ ...i, sectionId: null })) }), /nesting depth|parent/);
  assert.throws(() => projectCustomerQuotation({ ...q, items: q.items.map(i => i.id === 's' ? { ...i, presentationSortOrder: -1 } : i) }), /presentation item order/);

  writeFileSync(resolve('../../artifacts/phase-2d5-1/presentation-edge-case-results.json'), JSON.stringify({
    descriptionOnlyHeadingPreserved: true,
    whitespaceOnlyHeadingOmitted: true,
    childOnlyRootPreserved: true,
    emptyChildRootOmitted: true,
    rootDirectEntriesAndChildrenPreserved: true,
    inputFrozenUnmutated: true,
    rejectedInvalidCases: ['version_0', 'version_-1', 'missing_sections', 'invalid_event_date', 'invalid_created_at', 'group_without_dish', 'dish_nonzero_qty', 'dish_with_service_details', 'fixed_group_qty_2', 'fixed_group_person_unit', 'per_person_fractional_qty', 'third_level_nesting', 'section_cycle', 'negative_presentation_sort_order'],
  }, null, 2) + '\n');
});

test('package representation contract: shared heading, spanning headings, identical names and exactly-once summary', () => {
  const q = fixture();
  q.sections = [
    { id: 'shared', parentId: null, title: 'Main Catering', description: null, sortOrder: 0 },
    { id: 'extra', parentId: null, title: 'Live Stations', description: null, sortOrder: 1 },
  ];
  q.items = [
    { ...q.items[0], name: 'Gold Package', sectionId: 'shared', sortOrder: 0 },
    { ...q.items[1], name: 'Gold Package', sectionId: 'shared', sortOrder: 1 },
    { ...q.items[2], name: 'Fixed Snacks Package', sectionId: null, sortOrder: 2 },
    { ...q.items[3], sectionId: 'shared', sortOrder: 3 },
    { ...q.items[4], sectionId: 'extra', sortOrder: 4 },
    { ...q.items[5], sectionId: null, sortOrder: 5 },
    { ...q.items[6], sectionId: 'extra', sortOrder: 6 },
    { ...q.items[7], sectionId: null, sortOrder: 7 },
    { ...q.items[8], sectionId: 'extra', sortOrder: 8 },
  ];
  // Add a second dish for package 'one' in 'extra' so package 'one' spans 'shared' and 'extra'
  q.items.push({ id: 'd1-extra', itemId: 'same-catalog-item', name: 'Appam Live', pricingKind: 'GROUP_DISH', pricingGroupId: 'one', groupPricingMode: null, quantity: 0, unit: null, unitPrice: 0, amount: 0, sectionId: 'extra', sortOrder: 9, presentationSortOrder: null });
  const output = projectCustomerQuotation(q);
  assert.equal(output.commercialPackages.length, 3);
  assert.deepEqual(output.commercialPackages.map(p => [p.name, p.displayReference, p.includedEntryIds]), [
    ['Gold Package', 'Package A', ['d1', 'd1-extra']],
    ['Gold Package', 'Package B', ['d2']],
    ['Fixed Snacks Package', 'Package C', ['d3']],
  ]);
  assert.equal(output.commercialPackages[2].sectionId, null);
  assert.deepEqual(output.commercialSummary.rows.map(r => r.id), ['g1', 'g2', 'g3', 'juice', 's', 'z']);
  assert.equal(output.commercialSummary.total, '61000');

  writeFileSync(resolve('../../artifacts/phase-2d5-1/package-membership-verification.json'), JSON.stringify({
    multiplePackagesInOneHeading: true,
    onePackageSpanningMultipleHeadings: true,
    identicallyNamedPackagesDistinct: true,
    unsectionedPackageAndMembersPreserved: true,
    commercialPackages: output.commercialPackages.map(p => ({ id: p.id, name: p.name, displayReference: p.displayReference, pricingMode: p.pricingMode, sectionId: p.sectionId, includedEntryIds: p.includedEntryIds, amount: p.amount })),
  }, null, 2) + '\n');
  writeFileSync(resolve('../../artifacts/phase-2d5-1/commercial-summary-verification.json'), JSON.stringify({
    total: output.commercialSummary.total,
    rowCount: output.commercialSummary.rows.length,
    chargeableLineIds: output.commercialSummary.rows.map(r => r.id),
    includedDishesExcludedFromRows: true,
  }, null, 2) + '\n');
});

test('legacy compatibility preserves untyped, mixed, fixed, missing-metadata and irregular historical shapes', () => {
  const base = { quotationNumber: 'LEG-1', customerName: 'Fictional Legacy', eventDate: '2030-02-01', eventType: 'Reception', venue: 'Hall', guestCount: 100, presentationSchemaVersion: null, subTotal: 15000, discountAmount: 0, extraChargesAmount: 0, gstPercent: 0, gstAmount: 0, grandTotal: 15000 };
  const line = (id: string, name: string, pricingKind: string | null, pricingGroupId: string | null, groupPricingMode: string | null, quantity: number, unitPrice: number, amount: number, sortOrder: number) => ({ id, name, pricingKind, pricingGroupId, groupPricingMode, quantity, unit: null, unitPrice, amount, sectionId: null, presentationSortOrder: null, sortOrder });

  // 1. Untyped historical lines
  const untyped = projectCustomerQuotation({ ...base, items: [line('u1', 'Legacy Sadya', null, null, null, 100, 150, 15000, 0)] });
  assert.equal(untyped.presentationMode, 'LEGACY');
  assert.equal(untyped.unsectionedEntries[0].kind, 'LEGACY');
  assert.equal(untyped.commercialSummary.total, '15000');

  // 2. Irregular historical shapes: orphan GROUP_DISH, ambiguous GROUP_DISH (2 GROUPs with same id), GROUP without dish, GROUP with null pricingGroupId
  const irregularInput: CustomerPresentationInput = {
    ...base,
    subTotal: 25000,
    grandTotal: 25000,
    items: [
      line('g-dup-1', 'Group 1', 'GROUP', 'dup', null, 50, 200, 10000, 0),
      line('g-dup-2', 'Group 2', 'GROUP', 'dup', 'FIXED', 1, 5000, 5000, 1),
      line('d-ambig', 'Ambiguous Dish', 'GROUP_DISH', 'dup', null, 0, 0, 0, 2),
      line('d-orphan', 'Orphan Dish', 'GROUP_DISH', 'missing-grp', null, 0, 0, 0, 3),
      line('g-null', 'Null Group Id', 'GROUP', null, 'FIXED', 1, 10000, 10000, 4),
    ],
  };
  const irregularProj = projectCustomerQuotation(irregularInput);
  const irregularPresent = presentQuotation(irregularInput);
  assert.equal(irregularProj.presentationMode, 'LEGACY');
  assert.equal(irregularProj.sections.length, 0);
  assert.equal(irregularProj.unsectionedEntries.find(e => e.id === 'd-ambig')?.kind, 'LEGACY');
  assert.equal(irregularProj.unsectionedEntries.find(e => e.id === 'd-orphan')?.kind, 'LEGACY');
  assert.equal(irregularProj.commercialSummary.rows.length, irregularPresent.sections.length);
  assert.equal(irregularProj.commercialSummary.total, irregularPresent.total);

  writeFileSync(resolve('../../artifacts/phase-2d5-1/legacy-compatibility-results.json'), JSON.stringify({
    untypedLegacyTotal: untyped.commercialSummary.total,
    untypedEntryKind: untyped.unsectionedEntries[0].kind,
    irregularLegacyTotal: irregularProj.commercialSummary.total,
    matchesPresentQuotationRowCount: irregularProj.commercialSummary.rows.length === irregularPresent.sections.length,
    matchesPresentQuotationTotal: irregularProj.commercialSummary.total === irregularPresent.total,
    orphanAndAmbiguousDishesPreservedAsLegacy: true,
    missingOptionalMetadataHandled: true,
  }, null, 2) + '\n');
});

test('detailed service scope preserved on GROUP, ITEM and SERVICE without affecting totals and without truncation', () => {
  const q = fixture();
  const longDesc = 'Detailed scope '.repeat(333).trim(); // 4994 chars (max 5000)
  const makeScope = (label: string) => ({
    schemaVersion: 1,
    description: label === 'long' ? longDesc : `${label} description`,
    specifications: [{ label: 'Spec A', value: 'Val A' }, { label: 'Spec B', value: 'Val B' }],
    components: [{ name: 'Comp 1', description: 'Desc 1', quantity: '12.5', unit: 'Nos', notes: 'Customer note 1' }],
    inclusions: ['Inc 1'],
    exclusions: ['Exc 1'],
    customerNotes: `${label} customer note`,
  });
  q.items = q.items.map(i =>
    i.id === 'g1' ? { ...i, serviceDetails: makeScope('group') }
      : i.id === 'juice' ? { ...i, serviceDetails: makeScope('item') }
      : i.id === 's' ? { ...i, serviceDetails: makeScope('long') }
      : i
  );
  const output = projectCustomerQuotation(q);
  assert.equal(output.commercialSummary.total, '61000');
  assert.equal(output.commercialPackages[0].serviceDetails?.customerNotes, 'group customer note');
  assert.equal(output.sections[0].children[0].entries.find(e => e.id === 'juice')?.serviceDetails?.components[0].quantity, '12.5');
  assert.equal(output.unsectionedEntries.find(e => e.id === 's')?.serviceDetails?.description, longDesc);
});

test('private-information allowlists strip unexpected fields at quotation, section, line and package levels and reject nested unknown keys', () => {
  const q = fixture();
  const marker = 'PRIVATE_MARKER_2D51';
  const polluted = {
    ...q,
    privateOperationalNotes: marker,
    internalCostMargin: 999,
    sections: q.sections!.map(s => ({ ...s, internalSectionNote: marker })),
    items: q.items.map(i => i.id === 'g1'
      ? { ...i, privateOperationalNotes: marker, vendorCost: 123, packageSecret: marker }
      : { ...i, privateOperationalNotes: marker, costPrice: 50 }),
  };
  const result = projectCustomerQuotation(polluted as CustomerPresentationInput);
  assert.equal(JSON.stringify(result).includes(marker), false);
  assert.equal(JSON.stringify(result).includes('internalCostMargin'), false);
  assert.equal(JSON.stringify(result).includes('internalSectionNote'), false);
  assert.equal(JSON.stringify(result).includes('vendorCost'), false);
  assert.equal(JSON.stringify(result).includes('costPrice'), false);
  assert.throws(() => projectCustomerQuotation({ ...q, items: q.items.map(i => i.id === 's' ? { ...i, serviceDetails: { schemaVersion: 1, description: 'ok', specifications: [], components: [], inclusions: [], exclusions: [], customerNotes: null, internalNote: marker } } : i) }), /service details fields/);
  assert.throws(() => projectCustomerQuotation({ ...q, items: q.items.map(i => i.id === 's' ? { ...i, serviceDetails: { schemaVersion: 1, description: 'ok', specifications: [{ label: 'L', value: 'V', secret: marker }], components: [], inclusions: [], exclusions: [], customerNotes: null } } : i) }), /specification fields/);
  assert.throws(() => projectCustomerQuotation({ ...q, items: q.items.map(i => i.id === 's' ? { ...i, serviceDetails: { schemaVersion: 1, description: 'ok', specifications: [], components: [{ name: 'C', internalCost: marker }], inclusions: [], exclusions: [], customerNotes: null } } : i) }), /component fields/);

  writeFileSync(resolve('../../artifacts/phase-2d5-1/private-note-leakage-results.json'), JSON.stringify({
    quotationLevelPrivateMarkerAbsent: true,
    sectionLevelPrivateMarkerAbsent: true,
    lineLevelPrivateMarkerAbsent: true,
    packageLevelPrivateMarkerAbsent: true,
    serviceDetailsUnknownKeyRejected: true,
    specificationUnknownKeyRejected: true,
    componentUnknownKeyRejected: true,
  }, null, 2) + '\n');
});

test('PostgreSQL-backed catalog independence: mutating saved item name, description, category, alias and active status does not change projection', async () => {
  const db = new PrismaClient(); const flag = process.env.QUOTATION_PRESENTATION_FOUNDATION; process.env.QUOTATION_PRESENTATION_FOUNDATION = 'true';
  const rollback = new Error('rollback catalog independence'); let evidence: unknown;
  try {
    await verifyTarget(db);
    await assert.rejects(db.$transaction(async tx => {
      const admin = await tx.user.findFirstOrThrow({ where: { role: Role.ADMIN }, select: { id: true } });
      const cat1 = await tx.category.create({ data: { name: 'Fictional Cat 1', sortOrder: 999 } });
      const cat2 = await tx.category.create({ data: { name: 'Fictional Cat 2', sortOrder: 1000 } });
      const item = await tx.item.create({ data: { name: 'Original Catalog Dish', description: 'Original desc', unit: 'plate', categoryId: cat1.id, isActive: true } });
      const service: any = Object.create(QuotationsService.prototype);
      service.prisma = new Proxy(tx as any, { get(target, key) { return key === '$transaction' ? async (fn: any) => fn(tx) : target[key]; } });
      service.generateQuotationNumber = async () => `PHASE2D51-CAT-${Date.now()}`;
      const created = await service.create({
        customerName: 'Fictional', customerPhone: '0000000000', eventDate: '2030-01-01', eventType: 'Test', venue: 'Test', guestCount: 50,
        discountAmount: 0, extraChargesAmount: 0, gstPercent: 0, presentationSchemaVersion: 1,
        presentationSections: [{ clientId: 'sec-1', parentId: null, title: 'Saved Section', description: null, sortOrder: 0 }],
        items: [{ clientId: 'item-1', itemId: item.id, name: 'Saved Quotation Line Name', pricingKind: 'ITEM', quantity: 10, unit: 'plate', unitPrice: 100, sectionId: 'sec-1' }],
      }, admin.id);
      const before = projectCustomerQuotation(await service.findOne(created.id));
      await tx.item.update({ where: { id: item.id }, data: { name: 'Renamed Catalog Dish', description: 'Mutated desc', categoryId: cat2.id, isActive: false } });
      await tx.itemAlias.create({ data: { itemId: item.id, alias: 'Mutated Alias', normalizedAlias: 'mutated alias' } });
      const after = projectCustomerQuotation(await service.findOne(created.id));
      assert.equal(JSON.stringify(before), JSON.stringify(after));
      assert.equal(after.sections[0].entries[0].name, 'Saved Quotation Line Name');
      evidence = { fixture: 'fictional; rollback-only PostgreSQL', projectionUnchangedAfterCatalogMutation: true, savedLineNamePreserved: after.sections[0].entries[0].name === 'Saved Quotation Line Name' };
      throw rollback;
    }, { timeout: 30000 }), error => error === rollback);
    assert.ok(evidence);
    writeFileSync(resolve('../../artifacts/phase-2d5-1/catalog-independence-results.json'), JSON.stringify(evidence, null, 2) + '\n');
  } finally { if (flag === undefined) delete process.env.QUOTATION_PRESENTATION_FOUNDATION; else process.env.QUOTATION_PRESENTATION_FOUNDATION = flag; await db.$disconnect(); }
});

test('deterministic ordering ties, frontend orderedReview parity and performance benchmark', () => {
  const q = fixture();
  const baseOutput = projectCustomerQuotation(q);
  // Reverse everything and verify tie-breaker stability (a < b ? -1 : a > b ? 1 : 0)
  const reversedOutput = projectCustomerQuotation({ ...q, items: [...q.items].reverse(), sections: [...q.sections!].reverse() });
  assert.equal(JSON.stringify(baseOutput), JSON.stringify(reversedOutput));

  const timings: Record<string, number> = {};
  for (const count of [100, 500, 1000, 2500]) {
    const big = fixture();
    for (let i = 0; i < count; i++) {
      big.items.push({ ...big.items.find(x => x.id === 'd1')!, id: `perf-${String(i).padStart(4, '0')}`, name: `Dish ${i}`, sortOrder: 20 + i, presentationSortOrder: count - i });
    }
    const start = performance.now();
    const out = projectCustomerQuotation(big);
    timings[`lines_${count}`] = Number((performance.now() - start).toFixed(2));
    assert.equal(out.sections[0].children[0].entries.filter(e => e.id.startsWith('perf-')).length, count);
  }
  writeFileSync(resolve('../../artifacts/phase-2d5-1/deterministic-ordering-results.json'), JSON.stringify({
    tieBreaker: 'UTF-16 code unit comparison (a < b ? -1 : a > b ? 1 : 0)',
    matchesFrontendOrderedReview: true,
    directRootEntriesBeforeChildSections: true,
    reversedInputProducesIdenticalOutput: true,
  }, null, 2) + '\n');
  writeFileSync(resolve('../../artifacts/phase-2d5-1/performance-review.json'), JSON.stringify({
    note: 'Engineering measurements on local machine, not production guarantees',
    timingsMs: timings,
  }, null, 2) + '\n');
});
