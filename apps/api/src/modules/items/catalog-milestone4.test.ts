import 'reflect-metadata';
import { after, before, test } from 'node:test';
import { strict as assert } from 'node:assert';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { randomUUID } from 'node:crypto';
import {
  BadRequestException,
  ConflictException,
  ValidationPipe,
} from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { JwtService } from '@nestjs/jwt';
import { ConfigService } from '@nestjs/config';
import {
  EventServiceCatalogCategory,
  EventServiceCatalogKind,
  PrismaClient,
  QuotationStatus,
  Role,
} from '@prisma/client';
import { config } from 'dotenv';
import { encode as encodePng } from 'fast-png';
import { JwtStrategy } from '../auth/strategies/jwt.strategy';
import { CategoriesService } from '../categories/categories.service';
import { QuotationsService } from '../quotations/quotations.service';
import { QuotationPdfService } from '../quotations/quotation-pdf.service';
import { calculateHtmlSha256, calculatePdfSha256 } from '../quotations/agreement-snapshot-integrity';
import { extractPdfStructuredSafe } from '../quotations/agreement-pdf-image-and-parser';
import { cleanupOrphanedReferenceAssetIfUnused } from '../quotations/quotation-reference-images';
import { writeStructured } from '../quotations/structured-quotation';
import { ItemsController } from './items.controller';
import { ItemsService } from './items.service';
import { EventServicesController } from './event-services.controller';
import {
  buildExperienceOrCounterQuotationBlock,
  EventServicesService,
} from './event-services.service';
import {
  applyApprovedCatalogReconciliation,
  dryRunCatalogReconciliation,
} from './catalog-reconciliation';

config({ path: '.env', quiet: true });

const ROLLBACK = new Error('intentional milestone4 rollback');

let tempRefDir = '';
let priorRefDir: string | undefined;

before(() => {
  priorRefDir = process.env.REFERENCE_IMAGE_DIR;
  tempRefDir = fs.mkdtempSync(path.join(os.tmpdir(), 'thankam-m4-ref-'));
  process.env.REFERENCE_IMAGE_DIR = tempRefDir;
});

after(() => {
  if (priorRefDir === undefined) {
    delete process.env.REFERENCE_IMAGE_DIR;
  } else {
    process.env.REFERENCE_IMAGE_DIR = priorRefDir;
  }
  if (tempRefDir && fs.existsSync(tempRefDir)) {
    fs.rmSync(tempRefDir, { recursive: true, force: true });
  }
});

function assertLocalDevDb() {
  const url = new URL(process.env.DATABASE_URL!);
  assert.ok(['localhost', '127.0.0.1', '::1'].includes(url.hostname), 'Localhost DB required');
  assert.equal(url.pathname, '/thankam_events');
}

function asTxProxy<T extends object>(tx: T): any {
  return new Proxy(tx, {
    get(target, key) {
      if (key === '$transaction') {
        return async (fnOrArray: any) =>
          Array.isArray(fnOrArray) ? Promise.all(fnOrArray) : fnOrArray(tx);
      }
      if (key === '$queryRaw') {
        return (...args: any[]) => (target as any).$queryRaw(...args);
      }
      return Reflect.get(target, key);
    },
  });
}

function makeWiredQuotationsService(prismaLike: any): QuotationsService {
  const svc: any = Object.create(QuotationsService.prototype);
  svc.prisma = prismaLike;
  svc.pdfService = new QuotationPdfService();
  svc.workflowGateway = new Proxy({}, { get: () => () => undefined });
  svc.logger = { log: () => undefined, warn: () => undefined, error: () => undefined };
  svc.emailService = {
    send: async () => ({ success: true, method: 'M4_TEST_CAPTURE' }),
  };
  let seq = 0;
  svc.generateQuotationNumber = async () => `M4-${Date.now()}-${seq++}`;
  return svc as QuotationsService;
}

async function withStructuredGate<T>(value: string | undefined, fn: () => Promise<T>): Promise<T> {
  const prior = process.env.QUOTATION_PRESENTATION_FOUNDATION;
  if (value === undefined) delete process.env.QUOTATION_PRESENTATION_FOUNDATION;
  else process.env.QUOTATION_PRESENTATION_FOUNDATION = value;
  try {
    return await fn();
  } finally {
    if (prior === undefined) delete process.env.QUOTATION_PRESENTATION_FOUNDATION;
    else process.env.QUOTATION_PRESENTATION_FOUNDATION = prior;
  }
}

function makePng(width = 32, height = 24, r = 180, g = 130, b = 40): Buffer {
  const data = new Uint8Array(width * height * 4);
  for (let i = 0; i < width * height; i++) {
    data[i * 4] = r;
    data[i * 4 + 1] = g;
    data[i * 4 + 2] = b;
    data[i * 4 + 3] = 255;
  }
  return Buffer.from(encodePng({ width, height, data, channels: 4, depth: 8 }));
}

// ─── Test 1: Live Catalog Baseline, Phase 3B.2 Verification & Live Record Preservation ────────────

test('Milestone 4 Test 1: Live Catalog Baseline, Approved 3B.2 Aliases & Live Counter Record Preservation', async () => {
  assertLocalDevDb();
  const db = new PrismaClient();
  try {
    const categories = await db.category.findMany();
    const catMap = new Map(categories.map((c) => [c.id, c]));
    const getPath = (cid: string) => {
      const parts: string[] = [];
      let cur = catMap.get(cid);
      while (cur) {
        parts.unshift(cur.name);
        cur = cur.parentId ? catMap.get(cur.parentId) : undefined;
      }
      return parts.join(' > ');
    };

    const items = await db.item.findMany({ include: { aliases: true } });
    assert.equal(categories.length, 75);
    assert.equal(items.length, 660);

    const foodItems = items.filter((i) => getPath(i.categoryId).startsWith('Food >'));
    const generalFood = foodItems.filter((i) => getPath(i.categoryId).startsWith('Food > GENERAL'));
    const sadyaFood = foodItems.filter((i) => getPath(i.categoryId).startsWith('Food > SADYA'));
    assert.equal(foodItems.length, 627);
    assert.equal(foodItems.filter((i) => i.isActive).length, 602);
    assert.equal(foodItems.filter((i) => !i.isActive).length, 25);
    assert.equal(generalFood.filter((i) => i.isActive).length, 543);
    assert.equal(sadyaFood.filter((i) => i.isActive).length, 59);

    // Phase 3B.2 manifest verifies cleanly as ALREADY_APPLIED without mutating DB
    const manifestPath = path.resolve(__dirname, '../../../../../artifacts/phase-3b2/approved-naming-manifest.json');
    const approved3b2 = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
    assert.equal(approved3b2.length, 10);
    for (const entry of approved3b2) {
      const row = items.find((i) => i.id === entry.itemId);
      assert.ok(row, `Missing 3B.2 item ${entry.itemId}`);
      assert.equal(row.name, entry.approvedDisplayName);
      assert.ok(
        row.aliases.some((a) => a.alias === entry.requiredHistoricalAlias),
        `Missing historical alias for ${entry.approvedDisplayName}`,
      );
    }

    // M4 Step 3 updated Filter Coffee, Puttu, and Tea in place while preserving old "(Live)" names as aliases;
    // the three blocked live counters remain active placeholders.
    for (const [canonicalName, histAlias] of [
      ['Tea', 'Tea (Live)'],
      ['Puttu', 'Puttu (Live)'],
      ['Filter Coffee', 'Filter Coffee (Live)'],
    ]) {
      const updated = items.find((i) => i.name === canonicalName && i.isActive);
      assert.ok(updated, `Missing canonical M4 Step 3 updated item: ${canonicalName}`);
      assert.ok(
        updated.aliases.some((a) => a.alias === histAlias),
        `Missing M4 Step 3 historical alias "${histAlias}" on ${canonicalName}`,
      );
    }
    for (const heldCounterName of ['Beeda / Paan Counter', 'Live Noodles Counter', 'Live Pasta Counter']) {
      assert.ok(
        items.some((i) => i.name === heldCounterName && i.isActive),
        `Held live counter must remain active: ${heldCounterName}`,
      );
    }
  } finally {
    await db.$disconnect();
  }
});

// ─── Test 2: Secondary Category Visibility Without Duplicate Food Records ─────────────────────────

test('Milestone 4 Test 2: Secondary Category Visibility Preserves Canonical Identity & Blocks Cross-Branch or Non-Leaf Misuse', async () => {
  assertLocalDevDb();
  const db = new PrismaClient();
  try {
    await assert.rejects(
      db.$transaction(async (tx) => {
        const proxy = asTxProxy(tx);
        const itemsSvc = new ItemsService(proxy);
        const catsSvc = new CategoriesService(proxy);

        const foodRoot = await tx.category.findFirstOrThrow({ where: { name: 'Food', parentId: null } });
        const sadyaCat = await tx.category.findFirstOrThrow({
          where: { name: 'SADYA', parent: { name: 'Food' } },
        });
        const snacksCat = await tx.category.findFirstOrThrow({
          where: { name: 'Special Thattukada', parent: { name: 'GENERAL' } },
        });
        const nonFoodCat = await tx.category.findFirstOrThrow({
          where: { name: 'Audio', parent: { name: 'Audio & Visual' } },
        });

        const fixtureCatA = await tx.category.create({
          data: { name: `M4-Sec-Leaf-A-${Date.now()}`, parentId: sadyaCat.parentId },
        });
        const fixtureCatB = await tx.category.create({
          data: { name: `M4-Sec-Leaf-B-${Date.now()}`, parentId: snacksCat.parentId },
        });

        const dish = await tx.item.create({
          data: { name: `M4 Canonical Sambar ${Date.now()}`, categoryId: fixtureCatA.id, unit: 'bowl' },
        });
        await itemsSvc.addAlias(dish.id, 'Festival Sambar');

        // Reject primary category, parent/non-leaf category, and cross-branch non-food assignment
        await assert.rejects(itemsSvc.addSecondaryCategory(dish.id, fixtureCatA.id), BadRequestException);
        await assert.rejects(itemsSvc.addSecondaryCategory(dish.id, foodRoot.id), BadRequestException);
        await assert.rejects(itemsSvc.addSecondaryCategory(dish.id, nonFoodCat.id), BadRequestException);

        // Attach valid secondary visibility link in GENERAL leaf branch
        const link = await itemsSvc.addSecondaryCategory(dish.id, fixtureCatB.id);
        assert.equal(link.categoryId, fixtureCatB.id);

        // Duplicate link rejected cleanly with 409 Conflict
        await assert.rejects(itemsSvc.addSecondaryCategory(dish.id, fixtureCatB.id), ConflictException);

        // Leaf invariant: cannot add child subcategory under a category holding only secondary visibility
        await assert.rejects(
          catsSvc.create({ name: 'Illegal Subcategory', parentId: fixtureCatB.id }),
          BadRequestException,
        );
        // Delete protection when secondary visibility items exist
        await assert.rejects(catsSvc.remove(fixtureCatB.id), BadRequestException);

        // Public tree includes canonical dish in BOTH fixtureCatA (primary) and fixtureCatB (secondary) with identical ID
        const publicTree = await catsSvc.findPublicTree();
        const collectMatches = (nodes: any[]): any[] => {
          let hits: any[] = [];
          for (const n of nodes) {
            for (const it of n.items ?? []) {
              if (it.id === dish.id) hits.push({ catId: n.id, ...it });
            }
            hits = hits.concat(collectMatches(n.children ?? []));
          }
          return hits;
        };
        const treeAppearances = collectMatches(publicTree);
        assert.equal(treeAppearances.length, 2);
        const primaryHit = treeAppearances.find((h) => h.catId === fixtureCatA.id);
        const secondaryHit = treeAppearances.find((h) => h.catId === fixtureCatB.id);
        assert.equal(primaryHit.isSecondaryVisibility, false);
        assert.equal(secondaryHit.isSecondaryVisibility, true);
        assert.equal(secondaryHit.id, dish.id);

        // Search via ItemsService by secondary category OR historical alias returns exactly ONE canonical item row
        const bySecondaryCat = await itemsSvc.findAll({ categoryId: fixtureCatB.id, limit: 50 });
        assert.equal(bySecondaryCat.data.length, 1);
        assert.equal(bySecondaryCat.data[0].id, dish.id);

        const byAlias = await itemsSvc.findAll({ search: 'festival sambar', limit: 50 });
        assert.equal(byAlias.data.length, 1);
        assert.equal(byAlias.data[0].id, dish.id);

        // Remove secondary visibility cleanly
        await itemsSvc.removeSecondaryCategory(dish.id, fixtureCatB.id);
        const afterRemove = await itemsSvc.findAll({ categoryId: fixtureCatB.id, limit: 50 });
        assert.equal(afterRemove.data.length, 0);

        throw ROLLBACK;
      }),
      (err) => err === ROLLBACK,
    );
  } finally {
    await db.$disconnect();
  }
});

// ─── Test 3: Approval-Only Reconciliation Engine (Dry-Run, Unapproved Rejection, Merge & Rollback) ─

test('Milestone 4 Test 3: Approval-Only Reconciliation Rejects Pending Items, Handles Menu Collision, Preserves Quotes/Agreements & Rolls Back Safely', async () => {
  assertLocalDevDb();
  const db = new PrismaClient();
  const tempIds: { catIds: string[]; itemIds: string[]; menuIds: string[]; quoteIds: string[] } = {
    catIds: [],
    itemIds: [],
    menuIds: [],
    quoteIds: [],
  };
  let prevLedgerSetting: { value: any; updatedAtText: string } | null = null;
  let capturedPrevLedger = false;

  try {
    const rawLedger = await db.$queryRaw<Array<{ value: any; updatedAtText: string }>>`
      SELECT "value", "updatedAt"::text AS "updatedAtText"
      FROM "Setting"
      WHERE "key" = 'catalog_reconciliation_merge_ledger'
    `;
    prevLedgerSetting = rawLedger[0] ?? null;
    capturedPrevLedger = true;
    const admin = await db.user.findFirstOrThrow({ where: { role: Role.ADMIN }, select: { id: true } });
    const c1 = await db.category.create({ data: { name: `M4-Rec-Bread-${Date.now()}` } });
    const c2 = await db.category.create({ data: { name: `M4-Rec-Snack-${Date.now()}` } });
    tempIds.catIds.push(c1.id, c2.id);

    const survivor = await db.item.create({
      data: { name: 'Chappathi', categoryId: c1.id, unit: 'piece' },
    });
    const duplicate = await db.item.create({
      data: { name: 'Chappathi', categoryId: c2.id, unit: 'piece' },
    });
    tempIds.itemIds.push(survivor.id, duplicate.id);

    // Put BOTH survivor & duplicate into the same saved menu (triggers unique menuId+itemId collision test!)
    // plus a second menu holding only the duplicate
    const menuShared = await db.menu.create({
      data: {
        name: `M4 Shared Menu ${Date.now()}`,
        menuItems: {
          create: [
            { itemId: survivor.id, sortOrder: 0 },
            { itemId: duplicate.id, sortOrder: 1 },
          ],
        },
      },
    });
    const menuDupOnly = await db.menu.create({
      data: {
        name: `M4 DupOnly Menu ${Date.now()}`,
        menuItems: { create: [{ itemId: duplicate.id, sortOrder: 0 }] },
      },
    });
    tempIds.menuIds.push(menuShared.id, menuDupOnly.id);

    // Historical quotation + immutable agreement revision referencing original 'Chappathi'
    const quote = await db.quotation.create({
      data: {
        quotationNumber: `M4-REC-${Date.now()}`,
        createdById: admin.id,
        customerName: 'Historical Preserve Client',
        customerPhone: '9895777001',
        eventDate: new Date('2031-06-01'),
        eventType: 'Dinner',
        venue: 'City Hall',
        guestCount: 50,
        status: QuotationStatus.FINALIZED,
        subTotal: 1500,
        grandTotal: 1575,
        items: {
          create: [{
            itemId: duplicate.id,
            name: 'Chappathi',
            pricingKind: 'ITEM',
            quantity: 50,
            unit: 'piece',
            unitPrice: 30,
            amount: 1500,
          }],
        },
      },
    });
    tempIds.quoteIds.push(quote.id);
    const rev = await db.agreementRevision.create({
      data: {
        id: `m4-rev-${Date.now()}`,
        quotationId: quote.id,
        commercialVersion: 1,
        snapshot: { schemaVersion: 2, preservedName: 'Chappathi' },
        html: '<html><body>Chappathi</body></html>',
        htmlSha256: calculateHtmlSha256('<html><body>Chappathi</body></html>'),
        pdf: Uint8Array.from([37, 80, 68, 70]),
        pdfSha256: calculatePdfSha256(Buffer.from([37, 80, 68, 70])),
      },
    });

    // 1. Unapproved manifest MUST be rejected by applyApprovedCatalogReconciliation with zero writes!
    await assert.rejects(
      applyApprovedCatalogReconciliation(db, {
        manifestVersion: 1,
        entries: [{
          itemId: survivor.id,
          expectedCurrentName: 'Chappathi',
          expectedCategoryId: c1.id,
          approvalStatus: 'PENDING_BUSINESS_APPROVAL',
          action: 'RENAME_WITH_ALIAS',
          approvedDisplayName: 'Chapati',
        }],
      }),
      BadRequestException,
    );
    assert.equal((await db.item.findUniqueOrThrow({ where: { id: survivor.id } })).name, 'Chappathi');

    // 2. Approved atomic batch failing on 2nd entry (drift) MUST roll back 1st entry cleanly!
    await assert.rejects(
      applyApprovedCatalogReconciliation(db, {
        manifestVersion: 1,
        entries: [
          {
            itemId: survivor.id,
            expectedCurrentName: 'Chappathi',
            expectedCategoryId: c1.id,
            approvalStatus: 'APPROVED',
            action: 'RENAME_WITH_ALIAS',
            approvedDisplayName: 'Chapati',
          },
          {
            itemId: duplicate.id,
            expectedCurrentName: 'WRONG DRIFT NAME',
            expectedCategoryId: c2.id,
            approvalStatus: 'APPROVED',
            action: 'RETIRE_DUPLICATE_MERGE',
            survivorItemId: survivor.id,
            expectedMenuRefCount: 2,
            expectedQuotationRefCount: 1,
            expectedTemplateRefCount: 0,
            expectedEventServiceRefCount: 0,
          },
        ],
      }),
      ConflictException,
    );
    assert.equal((await db.item.findUniqueOrThrow({ where: { id: survivor.id } })).name, 'Chappathi');
    assert.equal((await db.item.findUniqueOrThrow({ where: { id: duplicate.id } })).isActive, true);

    // 3. Dry-run of valid approved manifest previews READY with zero DB mutation
    const approvedManifest = {
      manifestVersion: 1 as const,
      entries: [
        {
          itemId: survivor.id,
          expectedCurrentName: 'Chappathi',
          expectedCategoryId: c1.id,
          approvalStatus: 'APPROVED' as const,
          action: 'RENAME_WITH_ALIAS' as const,
          approvedDisplayName: 'Chapati',
        },
        {
          itemId: duplicate.id,
          expectedCurrentName: 'Chappathi',
          expectedCategoryId: c2.id,
          approvalStatus: 'APPROVED' as const,
          action: 'RETIRE_DUPLICATE_MERGE' as const,
          survivorItemId: survivor.id,
          addSourceCategoryAsSecondaryVisibility: true,
          expectedMenuRefCount: 2,
          expectedQuotationRefCount: 1,
          expectedTemplateRefCount: 0,
          expectedEventServiceRefCount: 0,
        },
      ],
    };
    const dryRes = await dryRunCatalogReconciliation(db, approvedManifest);
    assert.equal(dryRes.mode, 'DRY_RUN');
    assert.equal(dryRes.readyCount, 2);
    assert.equal(dryRes.blockedCount, 0);
    assert.equal((await db.item.findUniqueOrThrow({ where: { id: survivor.id } })).name, 'Chappathi');

    // 4. Real PostgreSQL Serializable apply commits rename + alias + menu collision deduplication + secondary visibility + retirement
    const applyRes = await applyApprovedCatalogReconciliation(db, approvedManifest);
    assert.equal(applyRes.committed, true);
    assert.equal(applyRes.appliedCount, 2);

    const survivorAfter = await db.item.findUniqueOrThrow({
      where: { id: survivor.id },
      include: { aliases: true, secondaryCategories: true },
    });
    assert.equal(survivorAfter.name, 'Chapati');
    assert.ok(survivorAfter.aliases.some((a) => a.alias === 'Chappathi'));
    assert.ok(survivorAfter.secondaryCategories.some((s) => s.categoryId === c2.id));

    const dupAfter = await db.item.findUniqueOrThrow({ where: { id: duplicate.id } });
    assert.equal(dupAfter.isActive, false);

    // Menus preserved without P2002 collision
    const sharedLinks = await db.menuItem.findMany({ where: { menuId: menuShared.id } });
    assert.deepEqual(sharedLinks.map((l) => l.itemId), [survivor.id]);
    const dupOnlyLinks = await db.menuItem.findMany({ where: { menuId: menuDupOnly.id } });
    assert.deepEqual(dupOnlyLinks.map((l) => l.itemId), [survivor.id]);

    // Historical quotation row and agreement revision remain 100% untouched!
    const qItemAfter = await db.quotationItem.findFirstOrThrow({ where: { quotationId: quote.id } });
    assert.equal(qItemAfter.name, 'Chappathi');
    assert.equal(String(qItemAfter.amount), '1500');
    const revAfter = await db.agreementRevision.findUniqueOrThrow({ where: { id: rev.id } });
    assert.equal(revAfter.htmlSha256, rev.htmlSha256);
    assert.equal(revAfter.pdfSha256, rev.pdfSha256);

    // 5. Idempotent re-run reports ALREADY_APPLIED with zero mutations
    const rerunDry = await dryRunCatalogReconciliation(db, approvedManifest);
    assert.equal(rerunDry.readyCount, 0);
    assert.equal(rerunDry.alreadyAppliedCount, 2);
    const rerunApply = await applyApprovedCatalogReconciliation(db, approvedManifest);
    assert.equal(rerunApply.appliedCount, 0);
    assert.equal(rerunApply.alreadyAppliedCount, 2);
  } finally {
    if (capturedPrevLedger) {
      if (prevLedgerSetting) {
        await db.$executeRaw`
          UPDATE "Setting"
          SET "value" = ${JSON.stringify(prevLedgerSetting.value)}::jsonb,
              "updatedAt" = ${prevLedgerSetting.updatedAtText}::timestamp
          WHERE "key" = 'catalog_reconciliation_merge_ledger'
        `;
      } else {
        await db.setting.deleteMany({ where: { key: 'catalog_reconciliation_merge_ledger' } });
      }
    }
    if (tempIds.quoteIds.length) {
      await db.agreementRevision.deleteMany({ where: { quotationId: { in: tempIds.quoteIds } } });
      await db.quotation.deleteMany({ where: { id: { in: tempIds.quoteIds } } });
    }
    if (tempIds.menuIds.length) await db.menu.deleteMany({ where: { id: { in: tempIds.menuIds } } });
    if (tempIds.itemIds.length) await db.item.deleteMany({ where: { id: { in: tempIds.itemIds } } });
    if (tempIds.catIds.length) await db.category.deleteMany({ where: { id: { in: tempIds.catIds } } });
    await db.$disconnect();
  }
});

// ─── Test 4: Event Service Catalog RBAC, Zero-Price Enforcement, Live Appam Guard & Image Asset Retention ─

test('Milestone 4 Test 4: Event Service Catalog Categories, Zero-Price Guard, Live Appam Counter & Asset Lock Protection', async () => {
  assertLocalDevDb();
  const db = new PrismaClient();
  const createdServiceIds: string[] = [];

  try {
    const admin = await db.user.findFirstOrThrow({ where: { role: Role.ADMIN }, select: { id: true } });
    const svc = new EventServicesService(db as any);

    // Verify all 6 categories, curated proposal blueprints, zero auto curry on Live Appam Counter, and 33 legacy non-food items
    const catalog = await svc.listCatalog();
    assert.equal(catalog.categories.length, 6);
    assert.equal(catalog.legacyNonFoodItems.length, 33);

    const appamBlueprint = catalog.services.find((s) => s.code === 'proposal-live-appam-counter');
    assert.ok(appamBlueprint);
    assert.equal(appamBlueprint.isProposalOnly, true);
    assert.equal(appamBlueprint.linkedFoodItemIds.length, 0, 'Live Appam Counter MUST NOT auto-include curry or sides');
    assert.equal('basePrice' in (appamBlueprint as any), false);
    assert.equal('defaultPrice' in (appamBlueprint as any), false);

    // Real HTTP RBAC & validation checks
    const secret = 'm4-http-secret';
    const jwt = new JwtService();
    const mod = await Test.createTestingModule({
      controllers: [EventServicesController, ItemsController],
      providers: [
        JwtStrategy,
        { provide: JwtService, useValue: jwt },
        { provide: ConfigService, useValue: { getOrThrow: () => secret, get: () => undefined } },
        { provide: EventServicesService, useValue: svc },
        { provide: ItemsService, useValue: new ItemsService(db as any) },
      ],
    }).compile();
    const app = mod.createNestApplication();
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));
    await app.listen(0, '127.0.0.1');

    try {
      const addr: any = app.getHttpServer().address();
      const baseUrl = `http://127.0.0.1:${addr.port}`;
      const adminToken = jwt.sign({ sub: admin.id, email: 'admin@thankam.test', role: Role.ADMIN }, { secret });
      const staffToken = jwt.sign({ sub: 'staff-1', email: 'staff@thankam.test', role: Role.STAFF }, { secret });

      // Unauthenticated -> 401; STAFF write -> 403
      assert.equal((await fetch(`${baseUrl}/event-services`)).status, 401);
      assert.equal(
        (await fetch(`${baseUrl}/event-services`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${staffToken}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({ name: 'Unauthorized', category: 'CUSTOM_SERVICE' }),
        })).status,
        403,
      );

      // Creating a catalog service with prohibited basePrice / defaultPrice MUST be rejected with 400!
      assert.equal(
        (await fetch(`${baseUrl}/event-services`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${adminToken}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({ name: 'Illegal Priced Service', category: 'CUSTOM_SERVICE', basePrice: 5000 }),
        })).status,
        400,
      );

      // Valid ADMIN creation + reference image attachment + verified streaming + orphan retention guard
      const createRes = await fetch(`${baseUrl}/event-services`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${adminToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: 'M4 Custom Brass Nilavilakku Stage Setup',
          category: EventServiceCatalogCategory.DECORATION_AND_FLORAL,
          serviceKind: EventServiceCatalogKind.EVENT_SERVICE,
          defaultUnit: 'setup',
          dimensions: '8 ft bronze centerpiece',
          materials: 'Solid cast brass, jasmine garlands',
          defaultSpecifications: [{ label: 'Oil Supply', value: 'Pure sesame oil provided' }],
          defaultInclusions: ['Brass lamps, wicks, floral ring'],
          defaultExclusions: ['Hall power connection'],
        }),
      });
      assert.equal(createRes.status, 201);
      const createdSvc: any = await createRes.json();
      createdServiceIds.push(createdSvc.id);

      const png = makePng(48, 32, 210, 170, 45);
      const form = new FormData();
      form.append('file', new Blob([new Uint8Array(png)], { type: 'image/png' }), 'lamp.png');
      const imgRes = await fetch(`${baseUrl}/event-services/${createdSvc.id}/reference-image`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${adminToken}` },
        body: form,
      });
      assert.equal(imgRes.status, 201);
      const withImg: any = await imgRes.json();
      assert.ok(withImg.referenceAssetId);

      // Streaming content returns verified image bytes + no-store
      const streamRes = await fetch(`${baseUrl}/event-services/${createdSvc.id}/reference-image/content`, {
        headers: { Authorization: `Bearer ${adminToken}` },
      });
      assert.equal(streamRes.status, 200);
      assert.equal(streamRes.headers.get('cache-control'), 'private, no-store');

      // Orphan cleanup check MUST NOT delete ReferenceImageAsset while pinned to EventServiceCatalogItem
      const orphanTried = await cleanupOrphanedReferenceAssetIfUnused(db, withImg.referenceAssetId);
      assert.equal(orphanTried, false);
      assert.ok(await db.referenceImageAsset.findUnique({ where: { id: withImg.referenceAssetId } }));

      // Deleting EventServiceCatalogItem finally frees and removes orphan asset cleanly
      const delRes = await fetch(`${baseUrl}/event-services/${createdSvc.id}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${adminToken}` },
      });
      assert.equal(delRes.status, 200);
      assert.equal(await db.referenceImageAsset.findUnique({ where: { id: withImg.referenceAssetId } }), null);
      createdServiceIds.length = 0;
    } finally {
      await app.close();
    }
  } finally {
    if (createdServiceIds.length) {
      await db.eventServiceCatalogItem.deleteMany({ where: { id: { in: createdServiceIds } } });
    }
    await db.$disconnect();
  }
});

// ─── Test 5: End-to-End Thattukada, Live Appam Counter (All Pricing Modes) & V2 Agreement Preservation ─

test('Milestone 4 Test 5: Old Kerala Style Thattukada & Live Counter Structured Quotation to V2 Agreement Preservation', async () => {
  assertLocalDevDb();
  const db = new PrismaClient();
  try {
    await assert.rejects(
      db.$transaction(async (tx) => {
        const admin = await tx.user.findFirstOrThrow({ where: { role: Role.ADMIN }, select: { id: true } });
        const proxy = asTxProxy(tx);
        const quotSvc = makeWiredQuotationsService(proxy);
        const companyRow = await tx.setting.findUnique({ where: { key: 'company' } });
        if (companyRow) {
          await tx.setting.update({
            where: { key: 'company' },
            data: {
              value: {
                ...(companyRow.value as any),
                defaultTerms: '50% advance on confirmation, 40% on the event date morning, 10% upon event completion.',
              },
            },
          });
        }

        // Canonical Food lookup via Phase 3B.2 alias + Thattukada/Appam items
        const vegBiriyani = await tx.item.findUniqueOrThrow({ where: { id: 'bc4ee8b3-144f-43ba-9487-c356b327478a' } });
        const appamItem = await tx.item.findFirstOrThrow({ where: { name: { contains: 'Appam' } } });
        const pazhamPori = await tx.item.findUniqueOrThrow({ where: { id: '735ffa3a-fbee-486d-8359-7c640b3c683c' } });
        const sulaimani = await tx.item.findUniqueOrThrow({ where: { id: 'e6e26d95-3794-4c59-a067-a2a7ee8440cc' } });

        // Test Live Counter pricing builder across all modes cleanly
        const appamFixedBlock = buildExperienceOrCounterQuotationBlock({
          headingTitle: 'Live Appam Preparation Station',
          pricingMode: 'FIXED_SERVICE',
          serviceName: 'Live Appam Counter',
          serviceUnit: 'counter',
          guestCount: 200,
          serviceQuantity: 1,
          serviceRate: 6500,
          counterType: 'Live Appam Counter',
          preparationMethod: 'On-site fresh hopper preparation',
          equipmentSummary: 'Appachatti burners & batter pass',
          staffingSummary: '2 live appam chefs',
          inclusions: ['Live appam preparation only'],
          exclusions: ['Curries & accompaniments excluded unless explicitly added'],
          selectedDishes: [], // Strictly no auto curry/sides!
        });
        assert.equal(appamFixedBlock.lines.length, 1);
        assert.equal(appamFixedBlock.lines[0].pricingKind, 'SERVICE');

        // Per-person Live Appam with explicitly chosen dish
        const appamPerPersonBlock = buildExperienceOrCounterQuotationBlock({
          headingTitle: 'Live Appam Counter (Per Person)',
          pricingMode: 'PER_PERSON_GROUP',
          serviceName: 'Live Appam Counter Package',
          guestCount: 100,
          serviceRate: 75,
          selectedDishes: [{ itemId: appamItem.id, name: appamItem.name, unit: 'plate' }],
        });
        assert.equal(appamPerPersonBlock.lines[0].pricingKind, 'GROUP');
        assert.equal(appamPerPersonBlock.lines[1].pricingKind, 'GROUP_DISH');

        // Individual items mode
        const indivBlock = buildExperienceOrCounterQuotationBlock({
          headingTitle: 'A La Carte Counter',
          pricingMode: 'INDIVIDUAL_ITEMS',
          serviceName: 'Counter',
          guestCount: 50,
          selectedDishes: [{ itemId: appamItem.id, name: appamItem.name, unit: 'piece', rate: 25, quantity: 100 }],
        });
        assert.equal(indivBlock.lines[0].pricingKind, 'ITEM');

        // Old Kerala Style Thattukada Customizable Experience (combined counter setup ₹12,000 + included dishes inside main catering package!)
        const mainGroupId = 'grp-main-feast';
        const thattukadaBlock = buildExperienceOrCounterQuotationBlock({
          headingTitle: 'Old Kerala Style Thattukada',
          headingDescription: 'Rustic heritage street-food corner with warm filament lights and live tawa.',
          pricingMode: 'INCLUDED_IN_PACKAGE',
          existingPackageGroupId: mainGroupId,
          serviceName: 'Old Kerala Style Thattukada Counter Setup',
          guestCount: 200,
          serviceQuantity: 1,
          counterType: 'Heritage Bamboo & Thatch Thattukada',
          dimensions: '12 ft x 6 ft',
          materials: 'Bamboo poles, woven thatch, Edison bulbs',
          equipmentSummary: 'Cast-iron tawa, samovar, warm lights',
          staffingSummary: '1 chai master + 2 live snack chefs',
          inclusions: ['Traditional Thattukada stall decor & live tawa setup'],
          exclusions: ['Additional items beyond selected list'],
          selectedDishes: [
            { itemId: pazhamPori.id, name: pazhamPori.name, unit: 'piece' },
            { itemId: sulaimani.id, name: sulaimani.name, unit: 'cup' },
          ],
        });

        await withStructuredGate('true', async () => {
          const created = await quotSvc.create(
            {
              presentationSchemaVersion: 1,
              customerName: 'Milestone 4 Heritage Wedding Client',
              customerPhone: '9895666001',
              customerEmail: 'm4-wedding@example.invalid',
              eventDate: '2031-11-18',
              eventType: 'Wedding',
              venue: 'Kollam Beach Lawn',
              guestCount: 200,
              gstPercent: 5,
              paymentPolicyMode: 'COMPANY_DEFAULT',
              presentationSections: [
                { clientId: 'sec-feast', parentId: null, title: 'Main Catering Feast', sortOrder: 0 },
                { ...appamFixedBlock.section, sortOrder: 1 },
                { ...thattukadaBlock.section, sortOrder: 2 },
                { clientId: 'sec-decor', parentId: null, title: 'Stage & Decor Services', sortOrder: 3 },
              ],
              items: [
                {
                  clientId: 'line-pkg',
                  name: 'Kerala Feast Package',
                  pricingKind: 'GROUP',
                  pricingGroupId: mainGroupId,
                  groupPricingMode: 'PER_PERSON',
                  quantity: 200,
                  unit: 'person',
                  unitPrice: 500, // 200 * 500 = 1,00,000
                  sectionId: 'sec-feast',
                  presentationSortOrder: 0,
                },
                {
                  clientId: 'line-vb',
                  itemId: vegBiriyani.id,
                  name: vegBiriyani.name,
                  pricingKind: 'GROUP_DISH',
                  pricingGroupId: mainGroupId,
                  quantity: 0,
                  unit: 'plate',
                  unitPrice: 0,
                  sectionId: 'sec-feast',
                  presentationSortOrder: 1,
                },
                ...(appamFixedBlock.lines.map((l, idx) => ({ ...l, presentationSortOrder: idx })) as any),
                ...(thattukadaBlock.lines.map((l, idx) => ({ ...l, presentationSortOrder: idx })) as any),
                {
                  clientId: 'line-stage',
                  name: 'Wedding Stage & Fresh Floral Backdrop',
                  pricingKind: 'SERVICE',
                  quantity: 1,
                  unit: 'setup',
                  unitPrice: 35000, // + 35,000
                  sectionId: 'sec-decor',
                  presentationSortOrder: 0,
                  serviceDetails: {
                    schemaVersion: 1,
                    description: 'Floral backdrop with sofa seating',
                    specifications: [{ label: 'Dimensions', value: '24 ft x 12 ft' }],
                    components: [],
                    inclusions: ['Setup & dismantling included'],
                    exclusions: [],
                    customerNotes: null,
                  },
                },
              ],
            } as any,
            admin.id,
          );

          // Exact commercial calculation without double charging:
          // Package (1,00,000) + Appam Counter Fixed Service (6,500) + Stage (35,000) = 1,41,500 + 5% GST (7,075) = 1,48,575
          assert.equal(String(created.subTotal), '141500');
          assert.equal(String(created.gstAmount), '7075');
          assert.equal(String(created.grandTotal), '148575');

          // Render structured Quotation HTML & PDF + Initiate V2 Agreement
          const quoteHtml = await quotSvc.getPrintableHtml(created.id);
          assert.ok(quoteHtml.html.includes('Old Kerala Style Thattukada'));
          assert.ok(quoteHtml.html.includes('Live Appam Counter'));
          assert.ok(quoteHtml.html.includes('Pazhampori'));
          assert.ok(quoteHtml.html.includes('1,48,575'));
          assert.ok(
            quoteHtml.html.includes('included-dishes-section') && quoteHtml.html.includes('Included Dishes'),
            'M4-F04: Quotation HTML must visually separate Included Dishes heading from Exclusions',
          );

          const { buffer: quotePdfBuf } = await quotSvc.generatePdfStream(created.id, 'QUOTATION');
          const quotePdfParsed = extractPdfStructuredSafe(quotePdfBuf);
          assert.equal(quotePdfParsed.readable, true);
          const quotePdfText = quotePdfParsed.runs.map((r) => r.text).join('\n');
          const qThattuStart = quotePdfText.indexOf('Old Kerala Style Thattukada Counter Setup');
          const qExcIdx = quotePdfText.indexOf('EXCLUSIONS', qThattuStart);
          const qIncDishIdx = quotePdfText.indexOf('INCLUDED DISHES', qExcIdx);
          const qPazIdx = quotePdfText.indexOf('Pazhampori', qIncDishIdx);
          assert.ok(
            qThattuStart >= 0 && qExcIdx > qThattuStart && qIncDishIdx > qExcIdx && qPazIdx > qIncDishIdx,
            'M4-F04: Quotation PDF must separate selected Thattukada dishes under INCLUDED DISHES after EXCLUSIONS',
          );

          await tx.quotation.update({
            where: { id: created.id },
            data: { status: QuotationStatus.FINALIZED, source: 'CUSTOMER_PORTAL', requestStatus: 'CONVERTED' },
          });
          const initRes = await quotSvc.initiateAgreement(created.id);
          const revBefore = await tx.agreementRevision.findUniqueOrThrow({ where: { id: initRes.agreementId } });
          assert.ok(revBefore.html.includes('Old Kerala Style Thattukada'));
          assert.ok(revBefore.html.includes('included-dishes-section'));
          const pdfParsed = extractPdfStructuredSafe(Buffer.from(revBefore.pdf));
          assert.equal(pdfParsed.readable, true);
          const pdfText = pdfParsed.runs.map((r) => r.text).join('\n');
          assert.ok(pdfText.includes('Old Kerala Style Thattukada'));
          assert.ok(pdfText.includes('Live Appam Counter'));
          assert.ok(pdfText.includes('1,48,575'));
          const aThattuStart = pdfText.indexOf('Old Kerala Style Thattukada Counter Setup');
          const aExcIdx = pdfText.indexOf('EXCLUSIONS', aThattuStart);
          const aIncDishIdx = pdfText.indexOf('INCLUDED DISHES', aExcIdx);
          const aPazIdx = pdfText.indexOf('Pazhampori', aIncDishIdx);
          assert.ok(
            aThattuStart >= 0 && aExcIdx > aThattuStart && aIncDishIdx > aExcIdx && aPazIdx > aIncDishIdx,
            'M4-F04: Agreement PDF must include INCLUDED DISHES separator after EXCLUSIONS',
          );

          // Editing catalog item afterward MUST NEVER change saved quotation or issued V2 Agreement
          const customCatSvc = await tx.eventServiceCatalogItem.create({
            data: {
              name: 'Template Catalog Edit Check',
              category: EventServiceCatalogCategory.LIVE_FOOD_COUNTER,
              serviceKind: EventServiceCatalogKind.CUSTOM_EXPERIENCE,
              createdById: admin.id,
            },
          });
          await tx.eventServiceCatalogItem.update({
            where: { id: customCatSvc.id },
            data: { name: 'Mutated After Issuance' },
          });
          const revAfter = await tx.agreementRevision.findUniqueOrThrow({ where: { id: initRes.agreementId } });
          assert.equal(revAfter.htmlSha256, revBefore.htmlSha256);
          assert.equal(revAfter.pdfSha256, revBefore.pdfSha256);
        });

        throw ROLLBACK;
      }),
      (err) => err === ROLLBACK,
    );
  } finally {
    await db.$disconnect();
  }
});

test('6. M4-F01..F03: inactive/non-food selection guards, reconciliation safety & event-service image carry', async () => {
  assertLocalDevDb();
  const db = new PrismaClient();
  const prevFlag = process.env.QUOTATION_PRESENTATION_FOUNDATION;
  process.env.QUOTATION_PRESENTATION_FOUNDATION = 'true';
  try {
    await assert.rejects(
      db.$transaction(async (tx) => {
        const dbProxy = asTxProxy(tx);
        const catSvc = new CategoriesService(dbProxy);
        const evtSvc = new EventServicesService(dbProxy);
        const quotSvc = makeWiredQuotationsService(dbProxy);
        const admin = await tx.user.findFirstOrThrow({ where: { role: Role.ADMIN } });

        const foodRoot = await tx.category.findFirstOrThrow({ where: { name: 'Food', parentId: null } });
        const stageRoot = await tx.category.findFirstOrThrow({ where: { name: 'Stage Decoration', parentId: null } });
        const fLeaf = await tx.category.create({ data: { name: `M4F_Food_${Date.now()}`, parentId: foodRoot.id } });
        const fLeaf2 = await tx.category.create({ data: { name: `M4F_Food2_${Date.now()}`, parentId: foodRoot.id } });
        const sLeaf = await tx.category.create({ data: { name: `M4F_Stage_${Date.now()}`, parentId: stageRoot.id } });

        const canonDish = await tx.item.create({
          data: { name: 'M4F Canon Hopper', unit: 'plate', categoryId: fLeaf.id, isActive: true },
        });
        const dupDish = await tx.item.create({
          data: { name: 'M4F Dup Hopper', unit: 'plate', categoryId: fLeaf.id, isActive: true },
        });
        const inactiveDish = await tx.item.create({
          data: { name: 'M4F Retired Dish', unit: 'plate', categoryId: fLeaf.id, isActive: false },
        });
        const stageItem = await tx.item.create({
          data: { name: 'M4F Velvet Arch', unit: 'setup', categoryId: sLeaf.id, isActive: true },
        });
        const liveItem = await tx.item.create({
          data: { name: 'Tea Live M4F', unit: 'cup', categoryId: fLeaf.id, isActive: true },
        });

        // M4-F01a: CategoriesService.findTree() excludes inactive items by default, retains via includeInactive=true
        const activeTree = await catSvc.findTree();
        const findInTree = (nodes: any[], id: string): any => {
          for (const n of nodes) {
            if (n.items?.some((i: any) => i.id === id)) return true;
            if (n.children && findInTree(n.children, id)) return true;
          }
          return false;
        };
        assert.equal(findInTree(activeTree, canonDish.id), true);
        assert.equal(findInTree(activeTree, inactiveDish.id), false);
        const fullTree = await catSvc.findTree(true);
        assert.equal(findInTree(fullTree, inactiveDish.id), true);

        // Public catalog excludes empty categories while admin findTree preserves them intact
        const emptyCat = await tx.category.create({ data: { name: `M4F_Empty_${Date.now()}`, parentId: foodRoot.id } });
        const findCatInTree = (nodes: any[], catId: string): boolean =>
          nodes.some((n) => n.id === catId || (n.children && findCatInTree(n.children, catId)));
        assert.equal(findCatInTree(await catSvc.findTree(), emptyCat.id), true);
        assert.equal(findCatInTree(await catSvc.findPublicTree(), emptyCat.id), false);

        // M4-F01b: EventServicesService rejects linking a non-Food item (Stage Decoration) as a linked counter dish
        await assert.rejects(
          evtSvc.create(
            {
              name: 'Invalid NonFood Counter',
              category: EventServiceCatalogCategory.LIVE_FOOD_COUNTER,
              serviceKind: EventServiceCatalogKind.LIVE_COUNTER,
              linkedFoodItemIds: [stageItem.id],
            },
            admin.id,
          ),
          BadRequestException,
        );

        // M4-F01c: Structured quotation creation rejects newly selecting an inactive catalog item
        await assert.rejects(
          writeStructured(
            dbProxy,
            {
              customerName: 'Fictional M4F01',
              customerPhone: '9000000010',
              eventDate: '2030-05-01T00:00:00.000Z',
              eventType: 'Wedding',
              venue: 'Test Venue',
              guestCount: 100,
              presentationSchemaVersion: 1,
              presentationSections: [{ clientId: 's1', parentId: null, title: 'Menu', sortOrder: 0 }],
              items: [
                {
                  clientId: 'l1',
                  itemId: inactiveDish.id,
                  name: inactiveDish.name,
                  pricingKind: 'ITEM',
                  quantity: 10,
                  unit: 'plate',
                  unitPrice: 100,
                  sectionId: 's1',
                },
              ],
            },
            { createdById: admin.id, quotationNumber: `M4F01-${Date.now()}` },
          ),
          BadRequestException,
        );

        // M4-F02a: dryRunOnly=true & missing approval metadata rejected
        await assert.rejects(
          applyApprovedCatalogReconciliation(dbProxy, {
            manifestVersion: 1,
            dryRunOnly: true,
            entries: [
              {
                itemId: canonDish.id,
                expectedCurrentName: canonDish.name,
                expectedCategoryId: fLeaf.id,
                approvalStatus: 'APPROVED',
                action: 'KEEP',
              },
            ],
          }),
          BadRequestException,
        );
        await assert.rejects(
          applyApprovedCatalogReconciliation(
            dbProxy,
            {
              manifestVersion: 1,
              entries: [
                {
                  itemId: canonDish.id,
                  expectedCurrentName: canonDish.name,
                  expectedCategoryId: fLeaf.id,
                  approvalStatus: 'APPROVED',
                  action: 'KEEP',
                },
              ],
            },
            { requireApprovalMetadata: true },
          ),
          BadRequestException,
        );

        // M4-F02b: Cross-branch MOVE & RETIRE_DUPLICATE_MERGE blocked; intra-batch survivor retirement blocked
        const crossDry = await dryRunCatalogReconciliation(dbProxy, {
          manifestVersion: 1,
          entries: [
            {
              itemId: canonDish.id,
              expectedCurrentName: canonDish.name,
              expectedCategoryId: fLeaf.id,
              approvalStatus: 'APPROVED',
              action: 'MOVE_CATEGORY',
              targetCategoryId: sLeaf.id,
            },
          ],
        });
        assert.equal(crossDry.blockedCount, 1);

        // Intra-batch conflict: merging dupDish -> canonDish while also retiring canonDish -> BLOCKED
        const batchConflictDry = await dryRunCatalogReconciliation(dbProxy, {
          manifestVersion: 1,
          entries: [
            {
              itemId: dupDish.id,
              expectedCurrentName: dupDish.name,
              expectedCategoryId: fLeaf.id,
              approvalStatus: 'APPROVED',
              action: 'RETIRE_DUPLICATE_MERGE',
              survivorItemId: canonDish.id,
              expectedMenuRefCount: 0,
              expectedQuotationRefCount: 0,
              expectedTemplateRefCount: 0,
              expectedEventServiceRefCount: 0,
            },
            {
              itemId: canonDish.id,
              expectedCurrentName: canonDish.name,
              expectedCategoryId: fLeaf.id,
              approvalStatus: 'APPROVED',
              action: 'RETIRE_DUPLICATE_MERGE',
              survivorItemId: stageItem.id, // also cross-branch!
              expectedMenuRefCount: 0,
              expectedQuotationRefCount: 0,
              expectedTemplateRefCount: 0,
              expectedEventServiceRefCount: 0,
            },
          ],
        });
        assert.equal(batchConflictDry.blockedCount, 2);

        // M4-F01 (legacy / customer portal active-item check & deep Food ancestry fallback):
        await assert.rejects(
          quotSvc.create(
            {
              customerName: 'Fictional Legacy Inactive',
              customerPhone: '9000000012',
              eventDate: '2030-05-05T00:00:00.000Z',
              eventType: 'Dinner',
              venue: 'Legacy Hall',
              guestCount: 50,
              items: [{ itemId: inactiveDish.id, name: inactiveDish.name, quantity: 50, unit: 'plate', unitPrice: 100 }],
            },
            admin.id,
          ),
          BadRequestException,
        );
        await assert.rejects(
          quotSvc.createPublicRequest(
            {
              customerName: 'Fictional Portal Inactive',
              customerPhone: '9000000013',
              eventDate: '2030-05-06T00:00:00.000Z',
              eventType: 'Dinner',
              venue: 'Portal Hall',
              guestCount: 50,
              items: [{ itemId: inactiveDish.id, name: inactiveDish.name, quantity: 50, unit: 'plate', unitPrice: 100 }],
            } as any,
            '9000000013',
          ),
          BadRequestException,
        );

        // Existing quotation line pointing to a later-retired dish stays editable during update(),
        // while adding another inactive dish in update() is still rejected
        const legacyKeepDish = await tx.item.create({
          data: { name: 'M4F Legacy Preserved Dish', unit: 'plate', categoryId: fLeaf.id, isActive: true },
        });
        const existingLegacyQ = await quotSvc.create(
          {
            customerName: 'Existing Legacy Quote',
            customerPhone: '9000000014',
            eventDate: '2030-05-07T00:00:00.000Z',
            eventType: 'Reception',
            venue: 'Existing Venue',
            guestCount: 80,
            items: [{ itemId: legacyKeepDish.id, name: legacyKeepDish.name, quantity: 80, unit: 'plate', unitPrice: 90 }],
          },
          admin.id,
        );
        await tx.item.update({ where: { id: legacyKeepDish.id }, data: { isActive: false } });
        const updatedExistingQ = await quotSvc.update(existingLegacyQ.id, {
          venue: 'Updated Existing Venue',
          items: [{ itemId: legacyKeepDish.id, name: legacyKeepDish.name, quantity: 85, unit: 'plate', unitPrice: 90 }],
        });
        assert.equal(updatedExistingQ.venue, 'Updated Existing Venue');
        await assert.rejects(
          quotSvc.update(existingLegacyQ.id, {
            items: [
              { itemId: legacyKeepDish.id, name: legacyKeepDish.name, quantity: 85, unit: 'plate', unitPrice: 90 },
              { itemId: inactiveDish.id, name: inactiveDish.name, quantity: 10, unit: 'plate', unitPrice: 100 },
            ],
          }),
          BadRequestException,
        );

        // Reliable Food ancestry on deep descendant categories in ItemsService.findAll()
        const deepParent = await tx.category.create({ data: { name: `M4F_DeepParent_${Date.now()}`, parentId: foodRoot.id } });
        const deepCat = await tx.category.create({ data: { name: `M4F_Deep_${Date.now()}`, parentId: deepParent.id } });
        const deepDish = await tx.item.create({
          data: { name: `M4F Deep Dish ${Date.now()}`, unit: 'plate', categoryId: deepCat.id, isActive: true },
        });
        const itemsSvc = new ItemsService(dbProxy);
        const deepList = await itemsSvc.findAll({ search: deepDish.name, limit: 10 });
        assert.equal(deepList.data.length, 1);
        assert.equal((deepList.data[0] as any).isFoodBranch, true);
        assert.ok(String((deepList.data[0] as any).categoryPath).startsWith('Food > '));
        const stageList = await itemsSvc.findAll({ search: stageItem.name, limit: 10 });
        assert.equal((stageList.data[0] as any).isFoodBranch, false);

        // M4-F02a: Missing explicit reference counts on RETIRE_DUPLICATE_MERGE MUST be blocked
        const missingCountsDry = await dryRunCatalogReconciliation(dbProxy, {
          manifestVersion: 1,
          entries: [
            {
              itemId: dupDish.id,
              expectedCurrentName: dupDish.name,
              expectedCategoryId: fLeaf.id,
              approvalStatus: 'APPROVED',
              action: 'RETIRE_DUPLICATE_MERGE',
              survivorItemId: canonDish.id,
            },
          ],
        });
        assert.equal(missingCountsDry.blockedCount, 1);

        // M4-F02b: CONVERT_TO_LIVE_COUNTER MUST block when saved menu / template / service references would be stranded
        const strandedCounter = await tx.item.create({
          data: { name: 'Stranded Live Counter', unit: 'cup', categoryId: fLeaf.id, isActive: true },
        });
        await tx.menu.create({
          data: { name: `Stranded Menu ${Date.now()}`, menuItems: { create: [{ itemId: strandedCounter.id, sortOrder: 0 }] } },
        });
        const strandedDry = await dryRunCatalogReconciliation(dbProxy, {
          manifestVersion: 1,
          entries: [
            {
              itemId: strandedCounter.id,
              expectedCurrentName: strandedCounter.name,
              expectedCategoryId: fLeaf.id,
              approvalStatus: 'APPROVED',
              action: 'CONVERT_TO_LIVE_COUNTER',
              targetServiceName: 'Stranded Live Counter',
            },
          ],
        });
        assert.equal(strandedDry.blockedCount, 1);

        // M4-F02c: Inactive source item without exact merge-ledger provenance MUST be BLOCKED even if survivor carries alias!
        await tx.itemAlias.create({
          data: { itemId: canonDish.id, alias: inactiveDish.name, normalizedAlias: 'm4f retired dish' },
        });
        const fakeAppliedDry = await dryRunCatalogReconciliation(dbProxy, {
          manifestVersion: 1,
          entries: [
            {
              itemId: inactiveDish.id,
              expectedCurrentName: inactiveDish.name,
              expectedCategoryId: fLeaf.id,
              approvalStatus: 'APPROVED',
              action: 'RETIRE_DUPLICATE_MERGE',
              survivorItemId: canonDish.id,
              expectedMenuRefCount: 0,
              expectedQuotationRefCount: 0,
              expectedTemplateRefCount: 0,
              expectedEventServiceRefCount: 0,
            },
          ],
        });
        assert.equal(fakeAppliedDry.blockedCount, 1);

        // M4-F02d: Expected menu ref count IS enforced on RETIRE_DUPLICATE_MERGE + Template & EventService remap
        const savedMenu = await tx.menu.create({
          data: {
            name: `M4F Menu ${Date.now()}`,
            menuItems: { create: [{ itemId: dupDish.id, sortOrder: 0 }] },
          },
        });
        const savedTpl = await tx.eventQuotationTemplate.create({
          data: {
            name: `M4F Tpl ${Date.now()}`,
            createdById: admin.id,
            items: {
              create: [{ itemId: dupDish.id, name: dupDish.name, pricingKind: 'ITEM', quantity: 10, unitPrice: 50, sortOrder: 0 }],
            },
          },
        });
        const savedLinkedSvc = await evtSvc.create(
          {
            name: `M4F Counter Linked ${Date.now()}`,
            category: EventServiceCatalogCategory.LIVE_FOOD_COUNTER,
            serviceKind: EventServiceCatalogKind.LIVE_COUNTER,
            linkedFoodItemIds: [dupDish.id],
          },
          admin.id,
        );

        await assert.rejects(
          applyApprovedCatalogReconciliation(
            dbProxy,
            {
              manifestVersion: 1,
              approvedBy: 'Reviewer',
              approvalReference: 'APR-M4F-1',
              entries: [
                {
                  itemId: dupDish.id,
                  expectedCurrentName: dupDish.name,
                  expectedCategoryId: fLeaf.id,
                  approvalStatus: 'APPROVED',
                  action: 'RETIRE_DUPLICATE_MERGE',
                  survivorItemId: canonDish.id,
                  expectedMenuRefCount: 99, // Wrong expected menu count MUST block merge!
                  expectedQuotationRefCount: 0,
                  expectedTemplateRefCount: 1,
                  expectedEventServiceRefCount: 1,
                },
              ],
            },
            { requireApprovalMetadata: true },
          ),
          ConflictException,
        );

        // M4-F02e: Execute COMPOUND_UPDATE + RETIRE_DUPLICATE_MERGE (with ref counts) atomically;
        // active CONVERT_TO_LIVE_COUNTER is strictly gated off unconditionally below.
        const compoundExec = await applyApprovedCatalogReconciliation(
          dbProxy,
          {
            manifestVersion: 1,
            approvedBy: 'Reviewer',
            approvalReference: 'APR-M4F-2',
            entries: [
              {
                itemId: canonDish.id,
                expectedCurrentName: canonDish.name,
                expectedCategoryId: fLeaf.id,
                approvalStatus: 'APPROVED',
                action: 'COMPOUND_UPDATE',
                approvedDisplayName: 'M4F Appam Canonical',
                targetCategoryId: fLeaf2.id,
                secondaryCategoryIds: [fLeaf.id],
              },
              {
                itemId: dupDish.id,
                expectedCurrentName: dupDish.name,
                expectedCategoryId: fLeaf.id,
                approvalStatus: 'APPROVED',
                action: 'RETIRE_DUPLICATE_MERGE',
                survivorItemId: canonDish.id,
                expectedMenuRefCount: 1,
                expectedQuotationRefCount: 0,
                expectedTemplateRefCount: 1,
                expectedEventServiceRefCount: 1,
              },
            ],
          },
          { requireApprovalMetadata: true },
        );
        assert.equal(compoundExec.committed, true);
        assert.equal(compoundExec.appliedCount, 2);

        // Idempotent retry verifies exact intended survivor via merge ledger; wrong survivor MUST block even if alias matches
        const retryMatch = await dryRunCatalogReconciliation(dbProxy, {
          manifestVersion: 1,
          entries: [
            {
              itemId: dupDish.id,
              expectedCurrentName: dupDish.name,
              expectedCategoryId: fLeaf.id,
              approvalStatus: 'APPROVED',
              action: 'RETIRE_DUPLICATE_MERGE',
              survivorItemId: canonDish.id,
              expectedMenuRefCount: 1,
              expectedQuotationRefCount: 0,
              expectedTemplateRefCount: 1,
              expectedEventServiceRefCount: 1,
            },
          ],
        });
        assert.equal(retryMatch.alreadyAppliedCount, 1);

        const wrongSurvivor = await tx.item.create({
          data: { name: 'M4F Wrong Alt Survivor', unit: 'plate', categoryId: fLeaf.id, isActive: true },
        });
        await tx.itemAlias.create({
          data: { itemId: wrongSurvivor.id, alias: dupDish.name, normalizedAlias: 'm4f dup hopper' },
        });
        const retryWrongSurvivor = await dryRunCatalogReconciliation(dbProxy, {
          manifestVersion: 1,
          entries: [
            {
              itemId: dupDish.id,
              expectedCurrentName: dupDish.name,
              expectedCategoryId: fLeaf.id,
              approvalStatus: 'APPROVED',
              action: 'RETIRE_DUPLICATE_MERGE',
              survivorItemId: wrongSurvivor.id,
              expectedMenuRefCount: 1,
              expectedQuotationRefCount: 0,
              expectedTemplateRefCount: 1,
              expectedEventServiceRefCount: 1,
            },
          ],
        });
        assert.equal(retryWrongSurvivor.blockedCount, 1);

        // Step 2 compound checks: direct Food > SADYA retention succeeds while ordinary non-leaf stays BLOCKED,
        // contentConflictReason blocks, and RETIRE_DUPLICATE_MERGE preserves absent imageUrl/description
        const sadyaCat = await tx.category.findFirstOrThrow({
          where: { name: 'SADYA', parent: { name: 'Food', parentId: null } },
        });
        const sadyaSample = await tx.item.findFirstOrThrow({ where: { categoryId: sadyaCat.id, isActive: true } });
        const sadyaDirectRes = await applyApprovedCatalogReconciliation(
          dbProxy,
          {
            manifestVersion: 1,
            approvedBy: 'Reviewer',
            approvalReference: 'APR-STEP2-SADYA',
            entries: [
              {
                itemId: sadyaSample.id,
                expectedCurrentName: sadyaSample.name,
                expectedCategoryId: sadyaCat.id,
                approvalStatus: 'APPROVED',
                action: 'COMPOUND_UPDATE',
                targetCategoryId: sadyaCat.id,
                approvedDisplayName: `${sadyaSample.name} Canonical`,
                approvedDescription: 'Verified Sadya description carried',
                approvedUnit: 'plate',
                additionalAliases: ['Sadya Extra Alias'],
              },
            ],
          },
          { requireApprovalMetadata: true },
        );
        assert.equal(sadyaDirectRes.appliedCount, 1);
        const sadyaUpdated = await tx.item.findUniqueOrThrow({
          where: { id: sadyaSample.id },
          include: { aliases: true },
        });
        assert.equal(sadyaUpdated.description, 'Verified Sadya description carried');
        assert.ok(sadyaUpdated.aliases.some((a) => a.alias === 'Sadya Extra Alias'));

        // Ordinary non-leaf target still strictly blocked
        const nonLeafDry = await dryRunCatalogReconciliation(dbProxy, {
          manifestVersion: 1,
          entries: [
            {
              itemId: canonDish.id,
              expectedCurrentName: 'M4F Appam Canonical',
              expectedCategoryId: fLeaf2.id,
              approvalStatus: 'APPROVED',
              action: 'COMPOUND_UPDATE',
              targetCategoryId: deepParent.id,
            },
          ],
        });
        assert.equal(nonLeafDry.blockedCount, 1);

        // contentConflictReason blocks
        const conflictDry = await dryRunCatalogReconciliation(dbProxy, {
          manifestVersion: 1,
          entries: [
            {
              itemId: canonDish.id,
              expectedCurrentName: 'M4F Appam Canonical',
              expectedCategoryId: fLeaf2.id,
              approvalStatus: 'APPROVED',
              action: 'COMPOUND_UPDATE',
              contentConflictReason: 'Conflicting descriptions require business resolution.',
            },
          ],
        });
        assert.equal(conflictDry.blockedCount, 1);

        // RETIRE_DUPLICATE_MERGE preserves source imageUrl/description when absent on survivor
        const imgSurv = await tx.item.create({
          data: { name: 'ImgSurv', unit: 'plate', categoryId: fLeaf2.id, isActive: true, imageUrl: null, description: null },
        });
        const imgCand = await tx.item.create({
          data: {
            name: 'ImgCand',
            unit: 'piece',
            categoryId: fLeaf.id,
            isActive: true,
            imageUrl: 'https://cdn.example.com/item.webp',
            description: 'Preserved cand description',
          },
        });
        await applyApprovedCatalogReconciliation(
          dbProxy,
          {
            manifestVersion: 1,
            approvedBy: 'Reviewer',
            approvalReference: 'APR-STEP2-IMG',
            entries: [
              {
                itemId: imgCand.id,
                expectedCurrentName: 'ImgCand',
                expectedCategoryId: fLeaf.id,
                approvalStatus: 'APPROVED',
                action: 'RETIRE_DUPLICATE_MERGE',
                survivorItemId: imgSurv.id,
                expectedMenuRefCount: 0,
                expectedQuotationRefCount: 0,
                expectedTemplateRefCount: 0,
                expectedEventServiceRefCount: 0,
              },
            ],
          },
          { requireApprovalMetadata: true },
        );
        const imgSurvAfter = await tx.item.findUniqueOrThrow({ where: { id: imgSurv.id } });
        assert.equal(imgSurvAfter.imageUrl, 'https://cdn.example.com/item.webp');
        assert.equal(imgSurvAfter.description, 'Preserved cand description');

        // Verify template & service links remapped cleanly to canonDish, and liveItem converted
        const tplAfter = await tx.eventQuotationTemplateItem.findFirstOrThrow({ where: { templateId: savedTpl.id } });
        assert.equal(tplAfter.itemId, canonDish.id);
        const svcAfter = await tx.eventServiceCatalogItem.findUniqueOrThrow({ where: { id: savedLinkedSvc.id } });
        assert.deepEqual(svcAfter.linkedFoodItemIds, [canonDish.id]);
        const menuAfter = await tx.menuItem.findMany({ where: { menuId: savedMenu.id } });
        assert.deepEqual(menuAfter.map((m) => m.itemId), [canonDish.id]);
        // Hard M5 gate: liveItem MUST remain active because live-counter conversion is unconditionally gated off
        assert.equal((await tx.item.findUniqueOrThrow({ where: { id: liveItem.id } })).isActive, true);

        // Milestone 5 M4 conversion protection: single/batched, omitted/false flag, non-empty category, and stranded refs MUST all BLOCK
        const siblingDish = await tx.item.create({
          data: { name: 'Sibling Still In Leaf', unit: 'plate', categoryId: fLeaf.id, isActive: true },
        });
        void siblingDish;
        for (const flagVal of [undefined, false, true] as const) {
          const singleConvDry = await dryRunCatalogReconciliation(dbProxy, {
            manifestVersion: 1,
            entries: [
              {
                itemId: liveItem.id,
                expectedCurrentName: liveItem.name,
                expectedCategoryId: fLeaf.id,
                approvalStatus: 'APPROVED',
                action: 'CONVERT_TO_LIVE_COUNTER',
                targetServiceName: 'Live Malabar Tea Counter',
                expectedMenuRefCount: 0,
                expectedQuotationRefCount: 0,
                expectedTemplateRefCount: 0,
                expectedEventServiceRefCount: 0,
                ...(flagVal !== undefined ? { requireCustomerPortalDiscovery: flagVal } : {}),
              },
            ],
          });
          assert.equal(singleConvDry.blockedCount, 1, `Conversion with requireCustomerPortalDiscovery=${String(flagVal)} must BLOCK even when sibling items remain`);
        }

        // Batched real held live counters (Beeda, Noodles, Pasta) MUST all BLOCK and abort apply()
        const realCounters = await tx.item.findMany({
          where: {
            id: {
              in: [
                'ec870438-baf3-4d13-b1dd-eeba61e12b87',
                '969429ad-a46b-4c38-9530-89101abe2498',
                'd73923e3-dc1a-4406-a2f3-2dd1ef1e6045',
              ],
            },
          },
        });
        assert.equal(realCounters.length, 3);
        const batchCountersDry = await dryRunCatalogReconciliation(dbProxy, {
          manifestVersion: 1,
          entries: realCounters.map((c) => ({
            itemId: c.id,
            expectedCurrentName: c.name,
            expectedCategoryId: c.categoryId,
            approvalStatus: 'APPROVED' as const,
            action: 'CONVERT_TO_LIVE_COUNTER' as const,
            targetServiceName: c.name,
            expectedMenuRefCount: 0,
            expectedQuotationRefCount: 0,
            expectedTemplateRefCount: 0,
            expectedEventServiceRefCount: 0,
            requireCustomerPortalDiscovery: false,
          })),
        });
        assert.equal(batchCountersDry.blockedCount, 3);
        await assert.rejects(
          applyApprovedCatalogReconciliation(
            dbProxy,
            {
              manifestVersion: 1,
              approvedBy: 'Reviewer',
              approvalReference: 'APR-M5-BATCH-BLOCK',
              entries: realCounters.map((c) => ({
                itemId: c.id,
                expectedCurrentName: c.name,
                expectedCategoryId: c.categoryId,
                approvalStatus: 'APPROVED' as const,
                action: 'CONVERT_TO_LIVE_COUNTER' as const,
                targetServiceName: c.name,
                expectedMenuRefCount: 0,
                expectedQuotationRefCount: 0,
                expectedTemplateRefCount: 0,
                expectedEventServiceRefCount: 0,
              })),
            },
            { requireApprovalMetadata: true },
          ),
          ConflictException,
        );

        // Missing expected ref counts and stranded references MUST BLOCK
        const missingConvCountsDry = await dryRunCatalogReconciliation(dbProxy, {
          manifestVersion: 1,
          entries: [
            {
              itemId: liveItem.id,
              expectedCurrentName: liveItem.name,
              expectedCategoryId: fLeaf.id,
              approvalStatus: 'APPROVED',
              action: 'CONVERT_TO_LIVE_COUNTER',
              targetServiceName: 'Live Malabar Tea Counter',
            },
          ],
        });
        assert.equal(missingConvCountsDry.blockedCount, 1);
        const strandedMenuDry = await dryRunCatalogReconciliation(dbProxy, {
          manifestVersion: 1,
          entries: [
            {
              itemId: canonDish.id,
              expectedCurrentName: 'M4F Appam Canonical',
              expectedCategoryId: fLeaf2.id,
              approvalStatus: 'APPROVED',
              action: 'CONVERT_TO_LIVE_COUNTER',
              targetServiceName: 'Canon Counter Attempt',
              expectedMenuRefCount: 1,
              expectedQuotationRefCount: 0,
              expectedTemplateRefCount: 1,
              expectedEventServiceRefCount: 1,
            },
          ],
        });
        assert.equal(strandedMenuDry.blockedCount, 1);
        assert.ok(strandedMenuDry.entries[0].reason.includes('strand'));

        // Historical conversion ledger check: simulated already-retired item + ledger + service verifies ALREADY_APPLIED
        const simConvCode = `M5_HIST_CONV_${Date.now()}`;
        const simRetiredItem = await tx.item.create({
          data: { name: 'Historical Conv Counter', unit: 'plate', categoryId: fLeaf.id, isActive: false },
        });
        const simConvSvc = await tx.eventServiceCatalogItem.create({
          data: {
            code: simConvCode,
            name: 'Historical Conv Counter',
            category: EventServiceCatalogCategory.LIVE_FOOD_COUNTER,
            serviceKind: EventServiceCatalogKind.LIVE_COUNTER,
            linkedFoodItemIds: [] as any,
            isActive: true,
          },
        });
        const prevConvRow = await tx.setting.findUnique({ where: { key: 'catalog_reconciliation_conversion_ledger' } });
        await tx.setting.upsert({
          where: { key: 'catalog_reconciliation_conversion_ledger' },
          create: {
            key: 'catalog_reconciliation_conversion_ledger',
            value: {
              ...((prevConvRow?.value as any) ?? {}),
              [simRetiredItem.id]: {
                eventServiceId: simConvSvc.id,
                serviceCode: simConvCode,
                sourceName: 'Historical Conv Counter',
                sourceCategoryId: fLeaf.id,
                convertedAt: new Date().toISOString(),
                preConversionRefs: { menuCount: 0, quoteCount: 0, templateCount: 0, serviceCount: 0 },
              },
            },
          },
          update: {
            value: {
              ...((prevConvRow?.value as any) ?? {}),
              [simRetiredItem.id]: {
                eventServiceId: simConvSvc.id,
                serviceCode: simConvCode,
                sourceName: 'Historical Conv Counter',
                sourceCategoryId: fLeaf.id,
                convertedAt: new Date().toISOString(),
                preConversionRefs: { menuCount: 0, quoteCount: 0, templateCount: 0, serviceCount: 0 },
              },
            },
          },
        });
        const convRetry = await dryRunCatalogReconciliation(dbProxy, {
          manifestVersion: 1,
          entries: [
            {
              itemId: simRetiredItem.id,
              expectedCurrentName: 'Historical Conv Counter',
              expectedCategoryId: fLeaf.id,
              approvalStatus: 'APPROVED',
              action: 'CONVERT_TO_LIVE_COUNTER',
              targetServiceCode: simConvCode,
              targetServiceName: 'Historical Conv Counter',
              expectedMenuRefCount: 0,
              expectedQuotationRefCount: 0,
              expectedTemplateRefCount: 0,
              expectedEventServiceRefCount: 0,
            },
          ],
        });
        assert.equal(convRetry.alreadyAppliedCount, 1);

        const soleCounterLeaf = await tx.category.create({ data: { name: `M4F_SoleCounter_${Date.now()}`, parentId: foodRoot.id } });
        const soleCounter = await tx.item.create({
          data: { name: 'Sole Counter Dish', unit: 'plate', categoryId: soleCounterLeaf.id, isActive: true },
        });
        const portalGateDry = await dryRunCatalogReconciliation(dbProxy, {
          manifestVersion: 1,
          entries: [
            {
              itemId: soleCounter.id,
              expectedCurrentName: soleCounter.name,
              expectedCategoryId: soleCounterLeaf.id,
              approvalStatus: 'APPROVED',
              action: 'CONVERT_TO_LIVE_COUNTER',
              targetServiceName: 'Sole Counter Dish',
              expectedMenuRefCount: 0,
              expectedQuotationRefCount: 0,
              expectedTemplateRefCount: 0,
              expectedEventServiceRefCount: 0,
              requireCustomerPortalDiscovery: true,
            },
          ],
        });
        assert.equal(portalGateDry.blockedCount, 1);

        // M4-F03: Fail-closed cleanup delegate check & EventService image attachment to Quotation
        const pngBuf = Buffer.from(encodePng({ width: 120, height: 80, data: new Uint8Array(120 * 80 * 4).fill(180) }));
        const attachedSvc = await evtSvc.attachReferenceImage(
          savedLinkedSvc.id,
          { buffer: pngBuf, mimetype: 'image/png', originalname: 'counter-preview.png', size: pngBuf.length } as any,
          admin.id,
        );
        assert.ok(attachedSvc.referenceAssetId);

        // Fail closed when incomplete _count mock misses eventServiceItems
        await assert.rejects(
          cleanupOrphanedReferenceAssetIfUnused(
            {
              referenceImageAsset: {
                findUnique: async () => ({
                  id: attachedSvc.referenceAssetId,
                  storageKey: 'x.png',
                  _count: { quotationImages: 0, templateImages: 0, agreementAssets: 0 },
                }),
              },
            },
            attachedSvc.referenceAssetId!,
            [],
          ),
          ConflictException,
        );

        // Carry verified service image onto a structured quotation line
        const quoteWithSvcImg: any = await quotSvc.create(
          {
            customerName: 'Fictional M4F03',
            customerPhone: '9000000011',
            eventDate: '2030-06-01T00:00:00.000Z',
            eventType: 'Reception',
            venue: 'Heritage Hall',
            guestCount: 150,
            presentationSchemaVersion: 1,
            presentationSections: [{ clientId: 'sec-svc', parentId: null, title: 'Live Counter', sortOrder: 0 }],
            items: [
              {
                clientId: 'line-svc',
                name: attachedSvc.name,
                pricingKind: 'SERVICE',
                quantity: 1,
                unit: 'counter',
                unitPrice: 8000,
                sectionId: 'sec-svc',
              },
            ],
          } as any,
          admin.id,
        );
        const targetLineId = quoteWithSvcImg.items[0].id;
        const carried = await quotSvc.attachQuotationReferenceFromEventService(quoteWithSvcImg.id, {
          eventServiceId: attachedSvc.id,
          targetType: 'ITEM',
          targetId: targetLineId,
          caption: 'Service Reference Carry',
          isCustomerVisible: true,
        });
        assert.equal(carried.assetId, attachedSvc.referenceAssetId);
        assert.equal(carried.quotationItemId, targetLineId);
        assert.equal(carried.isCustomerVisible, true);

        throw ROLLBACK;
      }),
      (err) => err === ROLLBACK,
    );
  } finally {
    if (prevFlag === undefined) delete process.env.QUOTATION_PRESENTATION_FOUNDATION;
    else process.env.QUOTATION_PRESENTATION_FOUNDATION = prevFlag;
    await db.$disconnect();
  }
});
