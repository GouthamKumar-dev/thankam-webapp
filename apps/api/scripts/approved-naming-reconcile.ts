import 'reflect-metadata';
import { config } from 'dotenv';
import { Prisma, PrismaClient } from '@prisma/client';
import { createHash } from 'crypto';
import * as fs from 'fs';
import * as path from 'path';
import { approvedNaming } from '../prisma/approved-naming';
import { ItemsService } from '../src/modules/items/items.service';
import { normalizeItemSearch } from '../src/modules/items/item-name-normalization';

config({ path: '.env', quiet: true });
const root = path.resolve('../..');
const output = path.join(root, 'artifacts/phase-3b2');
const baselinePath = path.join(root, 'artifacts/phase-3a/food-catalog-current.json');
const reviewPath = path.join(root, 'artifacts/phase-3b1/food-naming-review.csv');
const digest = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const csv = (rows: any[], fields: string[]) => '\uFEFF' + [fields, ...rows.map(row => fields.map(key => row[key] == null ? '' : typeof row[key] === 'object' ? JSON.stringify(row[key]) : String(row[key])))].map(row => row.map(value => `"${String(value).replace(/"/g, '""')}"`).join(',')).join('\r\n') + '\r\n';
const writeJson = (name: string, data: unknown) => fs.writeFileSync(path.join(output, name), JSON.stringify(data, null, 2) + '\n', 'utf8');
const writeCsv = (name: string, rows: any[], fields: string[]) => fs.writeFileSync(path.join(output, name), csv(rows, fields), 'utf8');
function parseCsv(data: string) {
  const rows: string[][] = []; let row: string[] = [], value = '', quoted = false;
  for (let i = 0; i < data.length; i++) { const c = data[i]; if (quoted) { if (c === '"' && data[i + 1] === '"') { value += '"'; i++; } else if (c === '"') quoted = false; else value += c; } else if (c === '"') quoted = true; else if (c === ',') { row.push(value); value = ''; } else if (c === '\n') { row.push(value.replace(/\r$/, '')); rows.push(row); row = []; value = ''; } else value += c; }
  if (quoted) throw new Error('Invalid quoted CSV'); if (row.length || value) rows.push([...row, value]);
  const headers = rows.shift()!.map((field, index) => index === 0 ? field.replace(/^\uFEFF/, '') : field);
  return rows.filter(r => r.length > 1).map(r => Object.fromEntries(headers.map((header, i) => [header, r[i] ?? ''])));
}
const reviews = parseCsv(fs.readFileSync(reviewPath, 'utf8'));
const phase3a = JSON.parse(fs.readFileSync(baselinePath, 'utf8')) as any[];

async function verifyTarget(db: PrismaClient) {
  const url = new URL(process.env.DATABASE_URL!);
  if (!['localhost', '127.0.0.1', '::1'].includes(url.hostname) || url.pathname !== '/thankam_events' || (url.port && url.port !== '5432')) throw new Error('Not the authorized local database URL');
  const rows = await db.$queryRaw<Array<{ database: string; schema: string; port: number }>>`SELECT current_database() AS database, current_schema() AS schema, inet_server_port() AS port`;
  if (rows[0]?.database !== 'thankam_events' || rows[0]?.schema !== 'public' || rows[0]?.port !== 5432) throw new Error('Connected database identity is not the authorized local database');
  return rows[0];
}

async function snapshot(db: any) {
  const [items, categories, aliases, menuItems, quotationItems, quotations, agreements] = await Promise.all([
    db.item.findMany({ orderBy: { id: 'asc' } }), db.category.findMany({ orderBy: { id: 'asc' } }), db.itemAlias.findMany({ orderBy: { id: 'asc' } }), db.menuItem.findMany({ orderBy: { id: 'asc' } }), db.quotationItem.findMany({ orderBy: { id: 'asc' } }), db.quotation.findMany({ orderBy: { id: 'asc' } }), db.agreementRevision.findMany({ orderBy: { id: 'asc' } }),
  ]);
  return { items, categories, aliases, menuItems, quotationItems, quotations, agreements };
}
function categoryPath(categoryId: string, categories: any[]) {
  const map = new Map(categories.map(c => [c.id, c])); const names: string[] = []; const seen = new Set<string>(); let current = map.get(categoryId);
  while (current) { if (seen.has(current.id)) throw new Error('Category cycle'); seen.add(current.id); names.unshift(current.name); current = map.get(current.parentId); }
  return names.join(' > ');
}
function refs(itemId: string, snap: Awaited<ReturnType<typeof snapshot>>) {
  const menus = snap.menuItems.filter((row: any) => row.itemId === itemId).map((row: any) => [row.id, row.menuId]).sort((a: string[], b: string[]) => a[0].localeCompare(b[0]));
  const quotations = snap.quotationItems.filter((row: any) => row.itemId === itemId).map((row: any) => [row.id, row.quotationId]).sort((a: string[], b: string[]) => a[0].localeCompare(b[0]));
  return { menus, quotations, fingerprint: digest({ menus, quotations }) };
}
function buildManifest(snap: Awaited<ReturnType<typeof snapshot>>) {
  return approvedNaming.map(approved => {
    const baseline = phase3a.find(row => row.id === approved.id); const reviewed = reviews.find(row => row.itemId === approved.id);
    if (!baseline || !reviewed || reviewed.existingName !== approved.oldName || reviewed.proposedDisplayName !== approved.newName || reviewed.duplicateGroup) throw new Error(`Reviewed allowlist mismatch: ${approved.id}`);
    const references = refs(approved.id, snap);
    if (references.fingerprint !== reviewed.referencesFingerprint) throw new Error(`Reference drift: ${approved.id}`);
    return { itemId: approved.id, expectedCurrentName: approved.oldName, approvedDisplayName: approved.newName, requiredHistoricalAlias: approved.oldName, expectedCategoryId: baseline.categoryId, expectedCategoryPath: approved.categoryPath, expectedActiveStatus: baseline.isActive, expectedReferences: references, approvalStatus: 'APPROVED', reconciliationAction: 'RENAME_AND_PRESERVE_HISTORICAL_ALIAS' };
  });
}
function preflight(manifest: any[], snap: Awaited<ReturnType<typeof snapshot>>) {
  if (!Array.isArray(manifest) || manifest.length !== 10 || new Set(manifest.map(row => row.itemId)).size !== 10) throw new Error('Manifest must contain exactly ten distinct approved IDs');
  const targetNames = new Set<string>();
  return manifest.map(row => {
    const approved = approvedNaming.find(value => value.id === row.itemId); const baseline = phase3a.find(value => value.id === row.itemId); const reviewed = reviews.find(value => value.itemId === row.itemId);
    if (!approved || !baseline || !reviewed || row.expectedCurrentName !== approved.oldName || row.approvedDisplayName !== approved.newName || row.requiredHistoricalAlias !== approved.oldName || row.expectedCategoryId !== baseline.categoryId || row.expectedCategoryPath !== approved.categoryPath || row.expectedActiveStatus !== baseline.isActive || row.approvalStatus !== 'APPROVED' || row.reconciliationAction !== 'RENAME_AND_PRESERVE_HISTORICAL_ALIAS' || row.expectedReferences?.fingerprint !== reviewed.referencesFingerprint || digest({ menus: row.expectedReferences?.menus, quotations: row.expectedReferences?.quotations }) !== reviewed.referencesFingerprint || reviewed.duplicateGroup) throw new Error(`Unapproved or modified manifest entry: ${row.itemId}`);
    const item = snap.items.find((value: any) => value.id === row.itemId); const problems: string[] = [];
    const currentRefs = refs(row.itemId, snap);
    if (!item) problems.push('MISSING_ITEM');
    else {
      if (item.categoryId !== row.expectedCategoryId || categoryPath(item.categoryId, snap.categories) !== row.expectedCategoryPath) problems.push('CATEGORY_DRIFT');
      if (item.isActive !== row.expectedActiveStatus) problems.push('ACTIVE_STATUS_DRIFT');
      if (item.description !== baseline.description || item.unit !== baseline.unit || item.imageUrl !== baseline.imageUrl) problems.push('ITEM_METADATA_DRIFT');
      if (currentRefs.fingerprint !== reviewed.referencesFingerprint || currentRefs.fingerprint !== row.expectedReferences.fingerprint) problems.push('REFERENCE_DRIFT');
      if (item.name !== approved.oldName && item.name !== approved.newName) problems.push('STALE_SOURCE_NAME');
      const siblings = snap.items.filter((other: any) => other.categoryId === item.categoryId && other.id !== item.id && normalizeItemSearch(other.name) === normalizeItemSearch(approved.newName));
      if (siblings.length) problems.push('NORMALIZED_NAME_COLLISION');
    }
    const key = `${row.expectedCategoryId}\0${normalizeItemSearch(row.approvedDisplayName)}`; if (targetNames.has(key)) problems.push('TARGET_COLLISION'); targetNames.add(key);
    const aliasNorm = normalizeItemSearch(approved.oldName);
    if (!aliasNorm || aliasNorm === normalizeItemSearch(approved.newName)) problems.push('INVALID_HISTORICAL_ALIAS');
    const aliases = snap.aliases.filter((alias: any) => alias.itemId === row.itemId && alias.normalizedAlias === aliasNorm);
    if (aliases.some((alias: any) => alias.alias !== approved.oldName)) problems.push('HISTORICAL_ALIAS_CONFLICT');
    if (item?.name === approved.newName && !aliases.some((alias: any) => alias.alias === approved.oldName)) problems.push('PARTIAL_RECONCILIATION');
    return { itemId: row.itemId, previousName: approved.oldName, targetName: approved.newName, categoryId: item?.categoryId ?? '', currentName: item?.name ?? '', status: problems.length ? 'BLOCKED' : item.name === approved.newName ? 'ALREADY_APPLIED' : 'READY', problems, menuReferences: currentRefs.menus.length, quotationReferences: currentRefs.quotations.length };
  });
}
function baselineReport(snap: Awaited<ReturnType<typeof snapshot>>) {
  const names = ['items', 'categories', 'aliases', 'menuItems', 'quotationItems', 'quotations', 'agreements'] as const;
  return { counts: Object.fromEntries(names.map(name => [name, snap[name].length])), fingerprints: Object.fromEntries(names.map(name => [name, digest(snap[name])])), approvedItems: snap.items.filter((item: any) => approvedNaming.some(row => row.id === item.id)) };
}
function verifyDifference(before: Awaited<ReturnType<typeof snapshot>>, after: Awaited<ReturnType<typeof snapshot>>) {
  const approvedIds = new Set<string>(approvedNaming.map(row => row.id));
  const withoutAllowed = (items: any[]) => items.map(item => { if (!approvedIds.has(item.id)) return item; const { name, updatedAt, ...rest } = item; return rest; });
  const stable = ['categories', 'menuItems', 'quotationItems', 'quotations', 'agreements'] as const;
  const checks: Record<string, boolean> = { itemCount: before.items.length === after.items.length, itemFields: digest(withoutAllowed(before.items)) === digest(withoutAllowed(after.items)) };
  for (const name of stable) checks[name] = digest(before[name]) === digest(after[name]);
  const beforeAliasIds = new Set(before.aliases.map((alias: any) => alias.id));
  checks.existingAliases = before.aliases.every((alias: any) => after.aliases.some((value: any) => digest(value) === digest(alias)));
  checks.newAliasesAuthorized = after.aliases.filter((alias: any) => !beforeAliasIds.has(alias.id)).every((alias: any) => approvedNaming.some(row => row.id === alias.itemId && row.oldName === alias.alias && normalizeItemSearch(row.oldName) === alias.normalizedAlias));
  return checks;
}
async function main() {
  const argv = process.argv.slice(2); const operation = argv.includes('--prepare') ? 'prepare' : argv.includes('--apply') ? 'apply' : 'dry-run';
  if (argv.filter(value => ['--prepare', '--apply', '--dry-run'].includes(value)).length > 1) throw new Error('Choose one operation');
  const flag = argv.indexOf('--manifest'); const manifestPath = flag >= 0 ? path.resolve(argv[flag + 1]) : path.join(output, 'approved-naming-manifest.json');
  if (operation === 'apply' && flag < 0) throw new Error('Apply requires explicit --manifest');
  const db = new PrismaClient();
  try {
    const target = await verifyTarget(db); fs.mkdirSync(output, { recursive: true });
    const before = await db.$transaction(async tx => { await tx.$executeRaw`SET TRANSACTION READ ONLY`; return snapshot(tx); }, { isolationLevel: 'Serializable', timeout: 30000 });
    if (operation === 'prepare') {
      if (fs.existsSync(manifestPath)) throw new Error('Manifest already exists; preserve the original review');
      const manifest = buildManifest(before); fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + '\n');
      writeCsv('approved-naming-manifest.csv', manifest, ['itemId','expectedCurrentName','approvedDisplayName','requiredHistoricalAlias','expectedCategoryId','expectedCategoryPath','expectedActiveStatus','expectedReferences','approvalStatus','reconciliationAction']);
      const deferred = reviews.filter(row => !approvedNaming.some(approved => approved.id === row.itemId));
      writeCsv('deferred-naming-proposals.csv', deferred, Object.keys(reviews[0]));
      writeJson('pre-operation-baseline.json', { target, ...baselineReport(before) });
      writeJson('naming-rollback-manifest.json', { status: 'PREPARED_NOT_APPLIED', seedChanges: 'prisma/seed.ts, prisma/approved-naming.ts, prisma/approved-seed.ts', items: manifest.map(row => ({ itemId: row.itemId, originalName: row.expectedCurrentName, appliedName: row.approvedDisplayName, preExistingAliases: before.aliases.filter((alias: any) => alias.itemId === row.itemId), createdAliasId: null })) });
      console.log(`Prepared ${manifest.length} authorized rows; no database changes.`); return;
    }
    const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8')); const validation = preflight(manifest, before);
    if (operation === 'dry-run') { writeJson('naming-dry-run-report.json', { target, results: validation }); writeCsv('naming-dry-run-report.csv', validation, ['itemId','previousName','currentName','targetName','categoryId','status','problems','menuReferences','quotationReferences']); console.log(JSON.stringify(validation.map(({ itemId, status, problems }) => ({ itemId, status, problems })))); if (validation.some(row => row.status === 'BLOCKED')) process.exitCode = 2; return; }
    if (validation.some(row => row.status === 'BLOCKED')) throw new Error('Preflight blocked; no changes applied');
    if (validation.every(row => row.status === 'ALREADY_APPLIED')) { console.log('All ten ALREADY_APPLIED; no write transaction performed.'); return; }
    const result = await db.$transaction(async tx => {
      await tx.$queryRaw`SELECT id FROM "Item" WHERE id IN (${Prisma.join(manifest.map((row: any) => row.itemId))}) FOR UPDATE`;
      const lockedBefore = await snapshot(tx); const lockedValidation = preflight(manifest, lockedBefore);
      if (lockedValidation.some(row => row.status === 'BLOCKED')) throw new Error('Transaction revalidation blocked');
      const facade: any = { item: tx.item, itemAlias: tx.itemAlias, $transaction: (work: any) => work(tx) };
      const service = new ItemsService(facade);
      for (const row of lockedValidation.filter(value => value.status === 'READY')) await service.update(row.itemId, { name: row.targetName });
      const after = await snapshot(tx); const finalValidation = preflight(manifest, after); const checks = verifyDifference(lockedBefore, after);
      if (finalValidation.some(row => row.status !== 'ALREADY_APPLIED') || Object.values(checks).some(value => !value)) throw new Error('Post-write verification failed; rolling back');
      const rollback = { status: 'PENDING_COMMIT', seedChanges: 'prisma/seed.ts, prisma/approved-naming.ts, prisma/approved-seed.ts', items: manifest.map((row: any) => { const preAliases = lockedBefore.aliases.filter((a: any) => a.itemId === row.itemId); const postItem = after.items.find((i: any) => i.id === row.itemId); const alias = after.aliases.find((a: any) => a.itemId === row.itemId && a.normalizedAlias === normalizeItemSearch(row.expectedCurrentName)); return { itemId: row.itemId, originalName: row.expectedCurrentName, appliedName: row.approvedDisplayName, preExistingAliases: preAliases, createdAliasId: preAliases.some((a: any) => a.id === alias.id) ? null : alias.id, expectedPostState: postItem }; }) };
      writeJson('naming-rollback-manifest.json', rollback);
      return { before: baselineReport(lockedBefore), after: baselineReport(after), checks, finalValidation, rollback };
    }, { isolationLevel: 'Serializable', timeout: 60000 });
    result.rollback.status = 'COMMITTED'; writeJson('naming-rollback-manifest.json', result.rollback);
    writeJson('inventory-verification.json', { before: result.before, after: result.after, checks: result.checks });
    const rows = result.finalValidation.map(row => { const entry = manifest.find((m: any) => m.itemId === row.itemId); const beforeItem: any = result.before.approvedItems.find((i: any) => i.id === row.itemId); const afterItem: any = result.after.approvedItems.find((i: any) => i.id === row.itemId); const alias = result.rollback.items.find((i: any) => i.itemId === row.itemId); return { itemId: row.itemId, previousName: beforeItem.name, currentName: afterItem.name, historicalAlias: entry.requiredHistoricalAlias, aliasId: alias.createdAliasId ?? alias.preExistingAliases.find((a: any) => a.normalizedAlias === normalizeItemSearch(entry.requiredHistoricalAlias))?.id, previousCategoryId: beforeItem.categoryId, currentCategoryId: afterItem.categoryId, previousReferenceCounts: { menus: entry.expectedReferences.menus.length, quotations: entry.expectedReferences.quotations.length }, currentReferenceCounts: { menus: row.menuReferences, quotations: row.quotationReferences }, executionStatus: beforeItem.name === row.targetName ? 'ALREADY_APPLIED' : 'APPLIED', verificationStatus: row.status }; });
    writeJson('naming-reconciliation-result.json', { target, results: rows, checks: result.checks }); writeCsv('naming-reconciliation-result.csv', rows, ['itemId','previousName','currentName','historicalAlias','aliasId','previousCategoryId','currentCategoryId','previousReferenceCounts','currentReferenceCounts','executionStatus','verificationStatus']);
    console.log(`Committed ${rows.filter(row => row.executionStatus === 'APPLIED').length} approved renames.`);
  } finally { await db.$disconnect(); }
}
export { preflight, verifyDifference, snapshot, baselineReport, verifyTarget };
if (require.main === module) main().catch(error => { console.error(error); process.exitCode = 1; });
