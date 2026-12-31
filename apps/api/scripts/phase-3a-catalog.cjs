/* Read-only catalog inventory. Does not import or execute the seed module. */
const { PrismaClient, Prisma } = require('@prisma/client');
const { config } = require('dotenv');
const ts = require('typescript');
const fs = require('fs');
const path = require('path');

config({ path: '.env', quiet: true });
const database = new URL(process.env.DATABASE_URL);
if (!['localhost', '127.0.0.1', '::1'].includes(database.hostname) || database.pathname !== '/thankam_events') throw new Error('Expected the verified local development database');
const output = path.resolve('../../artifacts/phase-3a');
const seedPath = path.resolve('prisma/seed.ts');
const sourceText = fs.readFileSync(seedPath, 'utf8');
const source = ts.createSourceFile(seedPath, sourceText, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
const prop = (object, key) => object.properties.find(p => ts.isPropertyAssignment(p) && (p.name.text === key))?.initializer;
const literal = node => node && (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) ? node.text : null;
const values = (object, key) => { const n = prop(object, key); return n && ts.isArrayLiteralExpression(n) ? n.elements : []; };
let seedArray;
function findSeed(node) { if (ts.isVariableDeclaration(node) && node.name.getText(source) === 'categorySeeds') seedArray = node.initializer; ts.forEachChild(node, findSeed); }
findSeed(source);
if (!seedArray || !ts.isArrayLiteralExpression(seedArray)) throw new Error('Could not statically locate categorySeeds');
const seedItems = [];
function seedWalk(category, parents) {
  if (!ts.isObjectLiteralExpression(category)) throw new Error('Non-literal category seed');
  const name = literal(prop(category, 'name')); if (!name) throw new Error('Missing category name');
  const parts = [...parents, name];
  for (const item of values(category, 'items')) {
    if (!ts.isObjectLiteralExpression(item)) throw new Error('Non-literal seed item');
    seedItems.push({ name: literal(prop(item, 'name')), categoryPath: parts.join(' > '), unit: literal(prop(item, 'unit')), description: literal(prop(item, 'description')), imageUrl: literal(prop(item, 'imageUrl')), sourceFile: 'apps/api/prisma/seed.ts', sourceLine: source.getLineAndCharacterOfPosition(item.getStart(source)).line + 1, isActiveOnSeed: true });
  }
  for (const child of values(category, 'children')) seedWalk(child, parts);
}
for (const node of seedArray.elements) if (literal(prop(node, 'name')) === 'Food') seedWalk(node, []);
if (!seedItems.length) throw new Error('Food seed inventory is empty');

const csv = (rows, columns) => '\uFEFF' + [columns, ...rows.map(row => columns.map(key => row[key] ?? ''))].map(row => row.map(value => `"${String(typeof value === 'object' ? JSON.stringify(value) : value).replace(/"/g, '""')}"`).join(',')).join('\r\n') + '\r\n';
const writeCsv = (name, rows, columns) => fs.writeFileSync(path.join(output, name), csv(rows, columns), 'utf8');
const writeJson = (name, data) => fs.writeFileSync(path.join(output, name), JSON.stringify(data, null, 2) + '\n', 'utf8');
const normalized = name => name.normalize('NFKC').toLocaleLowerCase('en').replace(/[^\p{L}\p{N}]+/gu, ' ').trim().replace(/\s+/g, ' ');
const aliases = name => normalized(name).replace(/\bvegetable\b/g, 'veg').replace(/\bparotta\b/g, 'porotta').replace(/\bmandhi\b/g, 'mandi').replace(/\bpazham\s+pori\b/g, 'pazhampori').replace(/\bmutta\s+mala\b/g, 'muttamala').replace(/\bbanana\s+fry\b/g, 'pazhampori');
const candidateKey = name => aliases(name).replace(/\b([a-z]{5,})s\b/g, '$1');

async function main() {
  const db = new PrismaClient();
  try {
    const result = await db.$transaction(async tx => {
      await tx.$executeRaw`SET TRANSACTION READ ONLY`;
      const categories = await tx.category.findMany({ select: { id: true, name: true, parentId: true, description: true, imageUrl: true, sortOrder: true } });
      const byId = new Map(categories.map(category => [category.id, category]));
      const roots = categories.filter(category => category.parentId === null && category.name.trim().toLowerCase() === 'food');
      if (!roots.length) throw new Error('No Food root found');
      const rootIds = new Set(roots.map(root => root.id));
      function pathFor(category) { const parts = []; const seen = new Set(); let current = category; while (current) { if (seen.has(current.id)) throw new Error('Category cycle'); seen.add(current.id); parts.unshift(current); current = current.parentId ? byId.get(current.parentId) : null; } return parts; }
      const foodCategories = categories.filter(category => rootIds.has(pathFor(category)[0]?.id));
      const foodIds = foodCategories.map(category => category.id);
      const items = await tx.item.findMany({ where: { categoryId: { in: foodIds } }, select: { id: true, name: true, description: true, categoryId: true, unit: true, isActive: true, imageUrl: true, _count: { select: { menuItems: true, quotationItems: true } } } });
      const itemIds = items.map(item => item.id);
      const snapshotMentions = itemIds.length ? await tx.$queryRaw`SELECT i.id, COUNT(DISTINCT a.id)::int AS count FROM "Item" i JOIN "AgreementRevision" a ON a.snapshot::text LIKE ('%' || i.id || '%') WHERE i.id IN (${Prisma.join(itemIds)}) GROUP BY i.id` : [];
      const snapshotCounts = new Map(snapshotMentions.map(row => [row.id, row.count]));
      const references = await tx.quotationItem.findMany({ where: { itemId: { in: itemIds } }, select: { itemId: true, quotation: { select: { isDeleted: true, source: true, agreementStatus: true } } } });
      const refMap = new Map();
      for (const ref of references) { const x = refMap.get(ref.itemId) || { deletedQuotationReferences: 0, customerRequestReferences: 0, acceptedAgreementQuotationReferences: 0 }; if (ref.quotation.isDeleted) x.deletedQuotationReferences++; if (ref.quotation.source === 'CUSTOMER_PORTAL') x.customerRequestReferences++; if (ref.quotation.agreementStatus === 'ACCEPTED') x.acceptedAgreementQuotationReferences++; refMap.set(ref.itemId, x); }
      const inventory = items.map(item => { const category = byId.get(item.categoryId), parents = pathFor(category); return { id: item.id, name: item.name, description: item.description, categoryId: category.id, categoryName: category.name, categoryPath: parents.map(p => p.name).join(' > '), parentCategoryId: category.parentId, parentCategoryName: byId.get(category.parentId)?.name ?? null, unit: item.unit, isActive: item.isActive, imageUrl: item.imageUrl, savedMenuReferences: item._count.menuItems, quotationItemReferences: item._count.quotationItems, agreementSnapshotIdMentions: snapshotCounts.get(item.id) || 0, ...(refMap.get(item.id) || { deletedQuotationReferences: 0, customerRequestReferences: 0, acceptedAgreementQuotationReferences: 0 }) }; }).sort((a,b) => a.categoryPath.localeCompare(b.categoryPath) || a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
      function tree(category) { const direct = inventory.filter(item => item.categoryId === category.id); const children = foodCategories.filter(child => child.parentId === category.id).sort((a,b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name)).map(tree); return { id: category.id, name: category.name, parentId: category.parentId, path: pathFor(category).map(p => p.name).join(' > '), description: category.description, imageUrl: category.imageUrl, sortOrder: category.sortOrder, directItemCount: direct.length, descendantItemCount: direct.length + children.reduce((n,c) => n + c.descendantItemCount, 0), activeItemCount: direct.filter(i => i.isActive).length + children.reduce((n,c) => n + c.activeItemCount, 0), inactiveItemCount: direct.filter(i => !i.isActive).length + children.reduce((n,c) => n + c.inactiveItemCount, 0), children }; }
      return { categories: foodCategories, inventory, trees: roots.map(tree) };
    }, { timeout: 30000 });
    fs.mkdirSync(output, { recursive: true });
    const { inventory, trees } = result;
    const fields = ['id','name','description','categoryId','categoryName','categoryPath','parentCategoryId','parentCategoryName','unit','isActive','imageUrl','savedMenuReferences','quotationItemReferences','agreementSnapshotIdMentions','deletedQuotationReferences','customerRequestReferences','acceptedAgreementQuotationReferences'];
    writeJson('food-catalog-current.json', inventory); writeCsv('food-catalog-current.csv', inventory, fields); writeJson('food-category-tree.json', trees); writeJson('food-catalog-seed.json', seedItems);
    const sadya = inventory.filter(item => item.categoryPath.split(' > ').slice(1).some(n => /^sadh?ya$/i.test(n)));
    const general = inventory.filter(item => item.categoryPath.split(' > ')[1]?.toLowerCase() === 'general');
    writeCsv('sadya-inventory.csv', sadya, fields); writeCsv('general-inventory.csv', general, fields);
    const grouped = new Map(); for (const item of inventory) { const key = candidateKey(item.name); if (!grouped.has(key)) grouped.set(key, []); grouped.get(key).push(item); }
    const duplicates = []; let number = 0;
    for (const [key, items] of grouped) if (items.length > 1) { number++; const raw = new Set(items.map(i => i.name)); const strict = new Set(items.map(i => normalized(i.name))); const classification = raw.size === 1 ? 'Exact duplicate' : strict.size === 1 ? 'Likely spelling or naming variation' : 'Ambiguous — requires business review'; const paths = new Set(items.map(i => i.categoryPath)); for (const item of items) duplicates.push({ groupId: `D${String(number).padStart(3,'0')}`, candidateKey: key, classification, itemId: item.id, name: item.name, categoryPath: item.categoryPath, description: item.description, savedMenuReferences: item.savedMenuReferences, quotationItemReferences: item.quotationItemReferences, deletedQuotationReferences: item.deletedQuotationReferences, suggestedCanonicalName: raw.size === 1 ? item.name : '', proposedAction: 'REVIEW_REQUIRED', reasoning: paths.size > 1 ? 'Similar names across category paths; verify recipe and intended visibility.' : 'Similar names; verify preparation and intended identity.', confidence: raw.size === 1 ? 'HIGH name match; recipe unverified' : 'LOW' }); }
    writeCsv('food-duplicate-candidates.csv', duplicates, ['groupId','candidateKey','classification','itemId','name','categoryPath','description','savedMenuReferences','quotationItemReferences','deletedQuotationReferences','suggestedCanonicalName','proposedAction','reasoning','confidence']);
    const duplicateIds = new Set(duplicates.map(item => item.itemId));
    const mapping = inventory.map(item => { const peers = grouped.get(candidateKey(item.name)) || []; const peerNames = [...new Set(peers.map(peer => peer.name).filter(name => name !== item.name))]; const exact = peers.filter(peer => peer.name === item.name).length > 1; const primary = ({ 'Mandhi': 'Mandi & Arabic Rice', 'Dum Biriyani': 'Biriyani', 'Breads': 'Indian Breads', 'Hot Beverages': 'Tea & Coffee', 'Soup': 'Soups', 'Noodles': 'Indo-Chinese', 'Mocktails': 'Mojitos & Mocktails', 'Sweets & Fruits': 'Traditional Sweets / Fruits — review' })[item.categoryName] || item.categoryPath; return { itemId: item.id, originalName: item.name, originalCategory: item.categoryPath, proposedCanonicalName: item.name, proposedPrimaryCategory: primary, proposedSecondaryCategories: '', proposedSearchAliases: peerNames.join(' | '), proposedDietaryClassification: 'UNKNOWN', proposedAction: exact ? 'MERGE_CANDIDATE' : 'REVIEW_REQUIRED', confidence: 'UNREVIEWED', reviewStatus: 'BUSINESS_REVIEW_REQUIRED', reviewerNotes: duplicateIds.has(item.id) ? 'Similar names/aliases are candidates only, not confirmed equivalents.' : '' }; });
    writeCsv('food-catalog-proposed-mapping.csv', mapping, ['itemId','originalName','originalCategory','proposedCanonicalName','proposedPrimaryCategory','proposedSecondaryCategories','proposedSearchAliases','proposedDietaryClassification','proposedAction','confidence','reviewStatus','reviewerNotes']);
    const live = inventory.filter(item => /counter|thattukada|\blive\b|tandoor|chaat/i.test(item.categoryPath + ' ' + item.name)).map(item => ({ itemId: item.id, name: item.name, categoryPath: item.categoryPath, description: item.description, suggestedType: /counter|\blive\b/i.test(item.name) ? 'POSSIBLE_SERVICE_OR_PACKAGE' : 'POSSIBLE_FOOD_DISH', potentialService: /thattukada/i.test(item.categoryPath) ? 'Live Thattukada Counter' : /chaat/i.test(item.categoryPath) ? 'Live Chaat Counter' : /tandoor/i.test(item.categoryPath) ? 'Live Tandoor Counter' : 'REVIEW_REQUIRED', notes: 'Candidate only; preparation and inclusions need business review.', reviewStatus: 'BUSINESS_REVIEW_REQUIRED' }));
    writeCsv('live-counter-candidates.csv', live, ['itemId','name','categoryPath','description','suggestedType','potentialService','notes','reviewStatus']);
    const seedByKey = new Map(seedItems.map(item => [`${item.categoryPath}\0${item.name}`, item])); const dbByKey = new Map(inventory.map(item => [`${item.categoryPath}\0${item.name}`, item]));
    const comparison = [...seedItems.map(item => { const found = dbByKey.get(`${item.categoryPath}\0${item.name}`); return { status: found ? 'BOTH_EXACT_PATH_NAME' : inventory.some(dbItem => normalized(dbItem.name) === normalized(item.name)) ? 'SEED_NAME_AT_OTHER_PATH_OR_CASE' : 'SEED_ONLY_EXACT_NAME', name: item.name, categoryPath: item.categoryPath, itemId: found?.id ?? '', seedActive: true, databaseActive: found?.isActive ?? '', sourceLine: item.sourceLine }; }), ...inventory.filter(item => !seedByKey.has(`${item.categoryPath}\0${item.name}`)).map(item => ({ status: seedItems.some(seed => normalized(seed.name) === normalized(item.name)) ? 'DATABASE_NAME_AT_OTHER_PATH_OR_CASE' : 'DATABASE_ONLY_EXACT_NAME', name: item.name, categoryPath: item.categoryPath, itemId: item.id, seedActive: '', databaseActive: item.isActive, sourceLine: '' }))];
    writeCsv('seed-database-comparison.csv', comparison, ['status','name','categoryPath','itemId','seedActive','databaseActive','sourceLine']);
    const ideas = [['Beef Mandi','Mandi & Arabic Rice','Beef Mandhi'],['Mutton Mandi','Mandi & Arabic Rice','Mutton Mandhi'],['Schezwan Noodles','Indo-Chinese','Schezwan Noodles'],['Momos','Momos','Dumplings'],['Mojito','Mojitos & Mocktails',''],['Broasted Chicken','Broasted & Fried Chicken','Broaster Chicken'],['French Fries','Fast Food & Sides','Fries'],['Burger','Burgers & Sandwiches',''],['Pizza','Pizza','']];
    const proposals = ideas.map(([name, category, alternative]) => { const overlaps = inventory.filter(i => candidateKey(i.name).includes(candidateKey(name)) || candidateKey(name).includes(candidateKey(i.name))); return { name, proposedCategory: category, alternativeNames: alternative, reason: overlaps.length ? 'Existing candidate found; review naming or variant before adding.' : 'Business-requested food type without a direct name match; verify offering.', recommendationType: overlaps.length ? 'VERIFY_EXISTING_OR_VARIANT' : 'POTENTIAL_GAP', potentialOverlap: overlaps.map(i => `${i.name} [${i.id}]`).slice(0,15).join(' | ') || 'No direct name match detected', businessApprovalStatus: 'BUSINESS_REVIEW_REQUIRED' }; });
    writeCsv('proposed-new-dishes.csv', proposals, ['name','proposedCategory','alternativeNames','reason','recommendationType','potentialOverlap','businessApprovalStatus']);
    const proposedCounters = ['Live Appam Counter','Live Dosa Counter','Live Juice Counter','Live Tea Counter','Live Thattukada Counter'].map(name => ({ name, proposedType: 'LIVE_PREPARATION_SERVICE', inclusions: name === 'Live Appam Counter' ? 'Appam preparation only; curry requires separate selection.' : 'Requires explicit business definition.', approvalStatus: 'BUSINESS_REVIEW_REQUIRED' }));
    writeCsv('proposed-live-counters.csv', proposedCounters, ['name','proposedType','inclusions','approvalStatus']);
    const exactNames = new Map(); for (const item of inventory) exactNames.set(item.name, (exactNames.get(item.name) || 0) + 1);
    const exactGroups = [...exactNames.values()].filter(count => count > 1).length;
    const normalizedGroups = new Map(); for (const item of inventory) { const key = normalized(item.name); normalizedGroups.set(key, (normalizedGroups.get(key) || 0) + 1); }
    const summary = { generatedAt: new Date().toISOString(), database: 'localhost:5432/thankam_events', readOnly: true, itemCount: inventory.length, seedCount: seedItems.length, categoryCount: result.categories.length, activeCount: inventory.filter(i => i.isActive).length, inactiveCount: inventory.filter(i => !i.isActive).length, sadyaCount: sadya.length, generalCount: general.length, unexpectedCount: inventory.filter(i => !sadya.includes(i) && !general.includes(i)).length, exactDuplicateGroups: exactGroups, normalizedDuplicateGroups: [...normalizedGroups.values()].filter(n=>n>1).length, expandedCandidateGroups: number, referencedItems: inventory.filter(i => i.savedMenuReferences || i.quotationItemReferences).length, menuReferencedItems: inventory.filter(i => i.savedMenuReferences).length, quotationReferencedItems: inventory.filter(i => i.quotationItemReferences).length, unreferencedItems: inventory.filter(i => !i.savedMenuReferences && !i.quotationItemReferences).length, seedOnlyExactPath: seedItems.filter(i=>!dbByKey.has(`${i.categoryPath}\0${i.name}`)).length, dbOnlyExactPath: inventory.filter(i=>!seedByKey.has(`${i.categoryPath}\0${i.name}`)).length, duplicateCandidateRows: duplicates.length, liveCandidateRows: live.length };
    if (new Set(mapping.map(item => item.itemId)).size !== inventory.length || new Set(inventory.map(item=>item.id)).size !== inventory.length || duplicates.some(item => !inventory.some(row=>row.id===item.itemId))) throw new Error('Inventory reconciliation failed');
    const flatTree = []; const flatten = node => { const { children, ...row } = node; flatTree.push(row); children.forEach(flatten); }; trees.forEach(flatten);
    writeCsv('category-tree-flat.csv', flatTree, ['id','name','parentId','path','description','imageUrl','sortOrder','directItemCount','descendantItemCount','activeItemCount','inactiveItemCount']);
    writeCsv('seed-inventory.csv', seedItems, ['name','categoryPath','unit','description','imageUrl','sourceFile','sourceLine','isActiveOnSeed']);
    writeCsv('proposed-classification.csv', mapping, ['itemId','originalName','originalCategory','proposedCanonicalName','proposedPrimaryCategory','proposedSecondaryCategories','proposedSearchAliases','proposedDietaryClassification','proposedAction','confidence','reviewStatus','reviewerNotes']);
    writeCsv('cross-category-visibility.csv', duplicates.filter(item => new Set((grouped.get(item.candidateKey) || []).map(peer => peer.categoryPath)).size > 1), ['groupId','candidateKey','itemId','name','categoryPath','proposedAction','reasoning','confidence']);
    writeCsv('reference-analysis.csv', inventory, ['id','name','categoryPath','savedMenuReferences','quotationItemReferences','agreementSnapshotIdMentions','deletedQuotationReferences','customerRequestReferences','acceptedAgreementQuotationReferences']);
    writeCsv('business-review-required.csv', mapping, ['itemId','originalName','originalCategory','proposedCanonicalName','proposedPrimaryCategory','proposedSearchAliases','proposedDietaryClassification','proposedAction','reviewStatus','reviewerNotes']);
    writeCsv('summary.csv', Object.entries(summary).map(([metric,value]) => ({ metric,value })), ['metric','value']);
    writeJson('food-analysis-summary.json', summary);
    console.log(JSON.stringify(summary));
  } finally { await db.$disconnect(); }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
