"""Prepare and validate a naming-only plan. Never executes catalog writes."""
import argparse
import csv
import io
import hashlib
import json
import os
from pathlib import Path
import subprocess
import unicodedata
from zipfile import ZipFile

ROOT = Path(__file__).resolve().parents[3]
API = ROOT / 'apps' / 'api'
DEFAULT_PACKAGE = ROOT / 'THANKAM-CATALOG-REVIEW-PACKAGE.zip'
DEFAULT_PLAN = ROOT / 'artifacts' / 'phase-3b1' / 'food-naming-review.csv'
FIELDS = ['itemId','existingName','categoryId','categoryPath','proposedDisplayName','proposedAliases','duplicateGroup','savedMenuReferences','quotationReferences','referencesFingerprint','potentialNameCollision','proposedAction','reviewStatus','reason']

def normalize(value):
    return ' '.join(''.join(ch if unicodedata.category(ch)[0] in ('L','N') else ' ' for ch in unicodedata.normalize('NFKC', value).lower()).split())

def read_package(package):
    with ZipFile(package) as z:
        rows = list(csv.DictReader(io.StringIO(z.read('food-reconciliation-mapping.csv').decode('utf-8-sig'), newline='')))
        aliases = json.loads(z.read('food-aliases.json').decode('utf-8-sig'))
    if not rows or len({r['itemId'] for r in rows}) != len(rows):
        raise ValueError('Review mapping is empty or has duplicate IDs')
    return rows, aliases

def current_inventory():
    js = r'''require('dotenv').config({quiet:true}); const {PrismaClient}=require('@prisma/client'); const u=new URL(process.env.DATABASE_URL); if(!['localhost','127.0.0.1','::1'].includes(u.hostname)||u.pathname!='/thankam_events')throw Error('Expected local thankam_events database'); const db=new PrismaClient(); db.$transaction(async t=>{await t.$executeRaw`SET TRANSACTION READ ONLY`; return {items:await t.item.findMany({select:{id:true,name:true,categoryId:true,aliases:{select:{normalizedAlias:true}},menuItems:{select:{id:true,menuId:true}},quotationItems:{select:{id:true,quotationId:true}},_count:{select:{menuItems:true,quotationItems:true}}}}),categories:await t.category.findMany({select:{id:true,name:true,parentId:true}})}}).then(x=>console.log(JSON.stringify(x))).finally(()=>db.$disconnect());'''
    result = subprocess.run(['node', '-e', js], cwd=API, text=True, encoding='utf-8', capture_output=True, check=True)
    data = json.loads(result.stdout)
    categories = {category['id']: category for category in data['categories']}
    for item in data['items']:
        parts, current, seen = [], categories.get(item['categoryId']), set()
        while current:
            if current['id'] in seen: raise ValueError('Category hierarchy contains a cycle')
            seen.add(current['id']); parts.insert(0, current['name']); current = categories.get(current['parentId'])
        item['categoryPath'] = ' > '.join(parts)
    return data['items']

def reference_fingerprint(item):
    values = {'menus': sorted((row['id'], row['menuId']) for row in item.get('menuItems', [])), 'quotations': sorted((row['id'], row['quotationId']) for row in item.get('quotationItems', []))}
    return hashlib.sha256(json.dumps(values, sort_keys=True, separators=(',', ':')).encode('utf-8')).hexdigest()

def make_plan(source, aliases, inventory, baseline):
    items = {item['id']: item for item in inventory}
    by_alias = {}
    for alias in aliases: by_alias.setdefault(alias['itemId'], []).append(alias['alias'])
    plan = []
    for row in source:
        item_id = row['itemId']; old = row['originalName']; proposed = row['proposedCanonicalName'] or old
        suggested = list(dict.fromkeys(filter(None, [row.get('proposedSearchAliases',''), *by_alias.get(item_id, [])])))
        if proposed == old and not suggested: continue
        item = items.get(item_id); collision = []
        if item: collision = [other['id'] for other in inventory if other['id'] != item_id and other['categoryId'] == item['categoryId'] and other['name'] == proposed]
        group = row.get('duplicateGroup','')
        classification = 'Potential category-name uniqueness conflict' if collision else 'Duplicate-dependent change' if group else 'Requires business confirmation' if row.get('proposedAction') == 'REVIEW_REQUIRED' else 'Naming convention improvement'
        plan.append(dict(itemId=item_id, existingName=old, categoryId=baseline.get(item_id, {}).get('categoryId',''), categoryPath=row['originalCategory'], proposedDisplayName=proposed, proposedAliases=' | '.join(suggested), duplicateGroup=group, savedMenuReferences=item['_count']['menuItems'] if item else '', quotationReferences=item['_count']['quotationItems'] if item else '', referencesFingerprint=reference_fingerprint(item) if item else '', potentialNameCollision=' | '.join(collision), proposedAction=classification, reviewStatus='PENDING', reason='Naming only; original action '+row.get('proposedAction','')+' is not approval. Category, dietary and service recommendations excluded.'))
    for row in plan:
        proposed_collisions = [other['itemId'] for other in plan if other['itemId'] != row['itemId'] and row['categoryId'] and other['categoryId'] == row['categoryId'] and other['proposedDisplayName'] == row['proposedDisplayName']]
        if proposed_collisions:
            row['potentialNameCollision'] = ' | '.join(filter(None, [row['potentialNameCollision'], *[f'proposed:{item_id}' for item_id in proposed_collisions]]))
            row['proposedAction'] = 'Potential category-name uniqueness conflict'
    return plan

def validate(plan, source, inventory):
    items = {item['id']: item for item in inventory}; issues = []
    source_by_id = {row['itemId']: row for row in source}
    expected_ids = {row['itemId'] for row in source}
    missing = expected_ids - items.keys()
    if missing: issues.append(f'Inventory drift: {len(missing)} mapped IDs are missing')
    food_ids = {item['id'] for item in inventory if item['categoryPath'].split(' > ')[0].lower() == 'food'}
    added = food_ids - expected_ids
    if added: issues.append(f'Inventory drift: {len(added)} unexpected Food IDs')
    for row in source:
        item = items.get(row['itemId'])
        if item and (item['name'] != row['originalName'] or item['categoryPath'] != row['originalCategory']): issues.append({'itemId': row['itemId'], 'findings': ['SOURCE_INVENTORY_DRIFT']})
    for row in plan:
        item = items.get(row['itemId']); problems = []
        original = source_by_id.get(row['itemId'])
        if not original: problems.append('ITEM_NOT_IN_REVIEW_PACKAGE')
        elif row['existingName'] != original['originalName'] or row['categoryPath'] != original['originalCategory']: problems.append('REVIEW_SOURCE_MISMATCH')
        if not item: problems.append('MISSING_ITEM')
        else:
            if item['name'] == row['proposedDisplayName'] and row['existingName'] != row['proposedDisplayName']: problems.append('ALREADY_APPLIED_REVIEW')
            elif item['name'] != row['existingName']: problems.append('STALE_SOURCE_NAME')
            if item['categoryPath'] != row['categoryPath']: problems.append('CATEGORY_CHANGED')
            if not row.get('categoryId') or item['categoryId'] != row['categoryId']: problems.append('CATEGORY_ID_CHANGED_OR_UNVERIFIED')
            if str(item['_count']['menuItems']) != str(row['savedMenuReferences']) or str(item['_count']['quotationItems']) != str(row['quotationReferences']): problems.append('REFERENCE_COUNTS_CHANGED')
            if not row.get('referencesFingerprint') or reference_fingerprint(item) != row['referencesFingerprint']: problems.append('REFERENCE_IDENTITY_CHANGED_OR_UNVERIFIED')
            if any(other['id'] != item['id'] and other['categoryId'] == item['categoryId'] and other['name'] == row['proposedDisplayName'] for other in inventory): problems.append('NAME_COLLISION')
        if not normalize(row['proposedDisplayName']) or len(row['proposedDisplayName'].strip()) > 160: problems.append('INVALID_NAME')
        if any(other is not row and other['itemId'] != row['itemId'] and row.get('categoryId') and other.get('categoryId') == row['categoryId'] and other['proposedDisplayName'] == row['proposedDisplayName'] for other in plan): problems.append('PROPOSED_NAME_COLLISION')
        alias_tokens = row['proposedAliases'].split('|') if row['proposedAliases'] else []
        if any(not alias.strip() or not normalize(alias) or len(alias.strip()) > 160 for alias in alias_tokens): problems.append('INVALID_ALIAS')
        if len({normalize(alias) for alias in alias_tokens}) != len(alias_tokens): problems.append('DUPLICATE_ALIASES')
        if any(normalize(alias) == normalize(row['proposedDisplayName']) for alias in alias_tokens): problems.append('REDUNDANT_DISPLAY_ALIAS')
        if row['duplicateGroup'] or (original and original.get('duplicateGroup')): problems.append('DUPLICATE_DEPENDENT_BLOCKED')
        if row['reviewStatus'] != 'APPROVED': problems.append('PENDING_BUSINESS_REVIEW')
        issues.append({'itemId': row['itemId'], 'existingName': row['existingName'], 'proposedDisplayName': row['proposedDisplayName'], 'findings': problems})
    return issues

def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--package', type=Path, default=DEFAULT_PACKAGE)
    parser.add_argument('--plan', type=Path, default=DEFAULT_PLAN)
    parser.add_argument('--prepare', action='store_true', help='write proposed review CSV; no database changes')
    parser.add_argument('--replace', action='store_true', help='explicitly replace an existing local review CSV')
    args = parser.parse_args()
    source, aliases = read_package(args.package); inventory = current_inventory()
    if args.prepare:
        if args.plan.exists() and not args.replace: raise FileExistsError('Review CSV already exists; omit --prepare to dry-run or explicitly use --replace')
        baseline = {item['id']: item for item in json.loads((ROOT / 'artifacts' / 'phase-3a' / 'food-catalog-current.json').read_text(encoding='utf-8'))}
        plan = make_plan(source, aliases, inventory, baseline)
        args.plan.parent.mkdir(parents=True, exist_ok=True)
        with args.plan.open('w', encoding='utf-8-sig', newline='') as f:
            writer = csv.DictWriter(f, fieldnames=FIELDS); writer.writeheader(); writer.writerows(plan)
    else:
        with args.plan.open(encoding='utf-8-sig', newline='') as f: plan = list(csv.DictReader(f))
    findings = validate(plan, source, inventory)
    print(json.dumps({'readOnly': True, 'sourceRows': len(source), 'currentItems': len(inventory), 'planRows': len(plan), 'issues': findings}, ensure_ascii=False, indent=2))

if __name__ == '__main__': main()
