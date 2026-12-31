#!/usr/bin/env node
/**
 * Guarded Staging-Only Synthetic Provisioning Tool (Section 4)
 *
 * Strictly enforces:
 *  - Mode 1 (`--mode=export-sanitized-catalog`): Exports ONLY non-PII approved catalog structures
 *    (75 Categories, 660 Items = 602 active Food + 25 inactive duplicate Food + 33 active non-Food,
 *    22 ItemAliases, 15 ItemCategoryVisibility links, 0 EventServiceCatalogItem). Never reads
 *    User, Quotation, AgreementRevision, ReferenceImageAsset, Media, or secrets.
 *  - Mode 2 (`--mode=provision-staging --confirm-synthetic-staging`): Provisions an isolated
 *    staging database (`thankam_events_staging` / `thankam_staging_user` in `NODE_ENV=staging`)
 *    from a verified catalog bundle, creating synthetic ADMIN + STAFF users, fictional quotations,
 *    and approved demo company settings/terms. Never calls `prisma/seed.ts` or `fix-units.ts`.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const EXPECTED_CATALOG_COUNTS = Object.freeze({
  categories: 75,
  items: 660,
  activeFoodItems: 602,
  inactiveFoodItems: 25,
  activeNonFoodItems: 33,
  aliases: 22,
  visibilityLinks: 15,
  eventServiceCatalogItems: 0,
});

function loadDeps(repoRoot) {
  const req = createRequire(import.meta.url);
  const tryLoad = (sub) => {
    for (const base of [path.join(repoRoot, 'node_modules'), path.join(repoRoot, 'apps', 'api', 'node_modules')]) {
      const target = path.join(base, sub);
      if (fs.existsSync(target)) return req(target);
    }
    return req(sub);
  };
  return {
    PrismaClient: tryLoad('@prisma/client').PrismaClient,
    bcrypt: tryLoad('bcrypt'),
  };
}

const ALLOWED_CATALOG_MEDIA_ORIGIN = 'https://cdn.eypas.com/';

function sanitizeCatalogMediaUrl(rawUrl) {
  if (rawUrl === null || rawUrl === undefined) return { url: null, stripped: false };
  if (typeof rawUrl !== 'string') return { url: null, stripped: true };
  const trimmed = rawUrl.trim();
  if (!trimmed) return { url: null, stripped: false };
  // Only allow public shared catalog CDN HTTPS URLs with no credentials or query strings.
  if (trimmed.startsWith(ALLOWED_CATALOG_MEDIA_ORIGIN)) {
    try {
      const parsed = new URL(trimmed);
      if (
        parsed.protocol === 'https:' &&
        parsed.hostname === 'cdn.eypas.com' &&
        !parsed.username &&
        !parsed.password &&
        !parsed.search &&
        !parsed.hash
      ) {
        return { url: trimmed, stripped: false };
      }
    } catch {
      // fall through to strip
    }
  }
  return { url: null, stripped: true };
}

export function assertSanitizedCatalogBundleInvariants(bundle) {
  if (!bundle || typeof bundle !== 'object' || bundle.bundleType !== 'THANKAM_SANITIZED_CATALOG_V1') {
    throw new Error('Invalid sanitized catalog bundle header.');
  }
  const categories = Array.isArray(bundle.categories) ? bundle.categories : [];
  const items = Array.isArray(bundle.items) ? bundle.items : [];
  const aliases = Array.isArray(bundle.aliases) ? bundle.aliases : [];
  const visibilityLinks = Array.isArray(bundle.visibilityLinks) ? bundle.visibilityLinks : [];

  const catById = new Map(categories.map((c) => [c.id, c]));
  const isFoodCategory = (catId) => {
    let cur = catById.get(catId);
    const seen = new Set();
    while (cur && !seen.has(cur.id)) {
      if (String(cur.name).trim().toLowerCase() === 'food' && !cur.parentId) return true;
      if (String(cur.name).trim().toLowerCase() === 'food') return true;
      seen.add(cur.id);
      cur = cur.parentId ? catById.get(cur.parentId) : null;
    }
    return false;
  };
  const activeFood = items.filter((i) => i.isActive === true && isFoodCategory(i.categoryId)).length;
  const inactiveFood = items.filter((i) => i.isActive === false && isFoodCategory(i.categoryId)).length;
  const activeNonFood = items.filter((i) => i.isActive === true && !isFoodCategory(i.categoryId)).length;

  const actual = {
    categories: categories.length,
    items: items.length,
    activeFoodItems: activeFood,
    inactiveFoodItems: inactiveFood,
    activeNonFoodItems: activeNonFood,
    aliases: aliases.length,
    visibilityLinks: visibilityLinks.length,
    eventServiceCatalogItems: Number(bundle.eventServiceCatalogItemCount ?? 0),
  };

  for (const [k, exp] of Object.entries(EXPECTED_CATALOG_COUNTS)) {
    if (actual[k] !== exp) {
      throw new Error(`Catalog invariant mismatch for "${k}": expected ${exp}, got ${actual[k]}.`);
    }
  }
  for (const c of categories) {
    if (c.imageUrl !== null && c.imageUrl !== undefined && sanitizeCatalogMediaUrl(c.imageUrl).stripped) {
      throw new Error(`Unsanitized Category imageUrl in bundle for "${c.id}".`);
    }
  }
  for (const i of items) {
    if (i.imageUrl !== null && i.imageUrl !== undefined && sanitizeCatalogMediaUrl(i.imageUrl).stripped) {
      throw new Error(`Unsanitized Item imageUrl in bundle for "${i.id}".`);
    }
  }
  return actual;
}

export async function exportSanitizedCatalogBundle({ repoRoot, databaseUrl, outFile }) {
  const { PrismaClient } = loadDeps(repoRoot);
  const prisma = new PrismaClient({ datasources: { db: { url: databaseUrl } } });
  try {
    const bundle = await prisma.$transaction(async (tx) => {
      await tx.$executeRawUnsafe('SET TRANSACTION READ ONLY');
      const categories = await tx.category.findMany({
        orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }],
        select: { id: true, name: true, description: true, imageUrl: true, parentId: true, sortOrder: true, createdAt: true },
      });
      const items = await tx.item.findMany({
        orderBy: [{ id: 'asc' }],
        select: { id: true, name: true, description: true, categoryId: true, unit: true, imageUrl: true, isActive: true, createdAt: true },
      });
      const aliases = await tx.itemAlias.findMany({
        orderBy: [{ id: 'asc' }],
        select: { id: true, itemId: true, alias: true, normalizedAlias: true, createdAt: true },
      });
      const visibilityLinks = await tx.itemCategoryVisibility.findMany({
        orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }],
        select: { id: true, itemId: true, categoryId: true, sortOrder: true, createdAt: true },
      });
      const serviceCount = await tx.eventServiceCatalogItem.count();

      let sanitizedRemovedImageUrls = 0;
      const cleanCategories = categories.map((c) => {
        const cleaned = sanitizeCatalogMediaUrl(c.imageUrl);
        if (cleaned.stripped) sanitizedRemovedImageUrls++;
        return { ...c, imageUrl: cleaned.url };
      });
      const cleanItems = items.map((i) => {
        const cleaned = sanitizeCatalogMediaUrl(i.imageUrl);
        if (cleaned.stripped) sanitizedRemovedImageUrls++;
        return { ...i, imageUrl: cleaned.url };
      });

      const payload = {
        bundleType: 'THANKAM_SANITIZED_CATALOG_V1',
        exportedAtUtc: new Date().toISOString(),
        containsPiiOrBusinessRecords: false,
        sanitizedRemovedImageUrls,
        eventServiceCatalogItemCount: serviceCount,
        categories: cleanCategories,
        items: cleanItems,
        aliases,
        visibilityLinks,
      };
      assertSanitizedCatalogBundleInvariants(payload);
      return payload;
    });

    const json = JSON.stringify(bundle, null, 2);
    const sha256 = crypto.createHash('sha256').update(json).digest('hex');
    if (outFile) {
      fs.mkdirSync(path.dirname(path.resolve(outFile)), { recursive: true });
      fs.writeFileSync(outFile, json, 'utf8');
      fs.writeFileSync(`${outFile}.sha256`, `${sha256}  ${path.basename(outFile)}\n`, 'utf8');
    }
    return { ok: true, outFile: outFile ?? null, sha256, counts: assertSanitizedCatalogBundleInvariants(bundle) };
  } finally {
    await prisma.$disconnect().catch(() => {});
  }
}

export async function provisionSyntheticStagingDatabase({
  repoRoot,
  databaseUrl,
  catalogBundlePath,
  adminPassword,
  staffPassword,
  confirmSyntheticStaging,
  allowCustomDbIdentityForTest = false,
  expectedDbName = 'thankam_events_staging',
  expectedDbRole = 'thankam_staging_user',
}) {
  if (confirmSyntheticStaging !== true) {
    throw new Error('Refusing provisioning without --confirm-synthetic-staging flag.');
  }
  if (process.env.NODE_ENV !== 'staging') {
    throw new Error(`Refusing staging provisioning when NODE_ENV="${process.env.NODE_ENV}" !== "staging".`);
  }
  if (!adminPassword || adminPassword.length < 12 || !staffPassword || staffPassword.length < 12) {
    throw new Error('Dedicated synthetic staging ADMIN and STAFF passwords (>= 12 chars) are required via environment variables.');
  }

  const bundle = JSON.parse(fs.readFileSync(catalogBundlePath, 'utf8'));
  const bundleShaPath = `${catalogBundlePath}.sha256`;
  if (fs.existsSync(bundleShaPath)) {
    const expectedSha = fs.readFileSync(bundleShaPath, 'utf8').trim().split(/\s+/)[0]?.toLowerCase();
    const actualSha = crypto.createHash('sha256').update(fs.readFileSync(catalogBundlePath)).digest('hex');
    if (!expectedSha || expectedSha !== actualSha) {
      throw new Error('Catalog bundle failed SHA-256 verification.');
    }
  }
  const counts = assertSanitizedCatalogBundleInvariants(bundle);

  const { PrismaClient, bcrypt } = loadDeps(repoRoot);
  const prisma = new PrismaClient({ datasources: { db: { url: databaseUrl } } });
  try {
    const adminHash = await bcrypt.hash(adminPassword, 12);
    const staffHash = await bcrypt.hash(staffPassword, 12);

    const summary = await prisma.$transaction(async (tx) => {
      const [idRow] = await tx.$queryRawUnsafe(`SELECT current_database() AS db, current_user AS role_name`);
      if (!allowCustomDbIdentityForTest) {
        if (idRow.db !== expectedDbName || idRow.role_name !== expectedDbRole) {
          throw new Error(`Staging identity mismatch: expected ${expectedDbName}/${expectedDbRole}, got ${idRow.db}/${idRow.role_name}`);
        }
      }

      const [existingCat, existingItem, existingQuot, existingRev] = await Promise.all([
        tx.category.count(),
        tx.item.count(),
        tx.quotation.count(),
        tx.agreementRevision.count(),
      ]);
      if (existingCat > 0 || existingItem > 0 || existingQuot > 0 || existingRev > 0) {
        throw new Error('Refusing synthetic provisioning into non-empty staging database.');
      }

      // Insert categories preserving parent hierarchy (roots before children)
      const remainingCats = [...bundle.categories];
      const insertedCatIds = new Set();
      while (remainingCats.length > 0) {
        const batch = remainingCats.filter((c) => !c.parentId || insertedCatIds.has(c.parentId));
        if (batch.length === 0) throw new Error('Cyclic or broken Category parent hierarchy in bundle.');
        for (const c of batch) {
          await tx.category.create({
            data: {
              id: c.id,
              name: c.name,
              description: c.description ?? null,
              imageUrl: c.imageUrl ?? null,
              parentId: c.parentId ?? null,
              sortOrder: c.sortOrder,
            },
          });
          insertedCatIds.add(c.id);
        }
        const batchIds = new Set(batch.map((b) => b.id));
        for (let i = remainingCats.length - 1; i >= 0; i--) {
          if (batchIds.has(remainingCats[i].id)) remainingCats.splice(i, 1);
        }
      }

      await tx.item.createMany({
        data: bundle.items.map((i) => ({
          id: i.id,
          name: i.name,
          description: i.description ?? null,
          categoryId: i.categoryId,
          unit: i.unit ?? null,
          imageUrl: i.imageUrl ?? null,
          isActive: i.isActive,
        })),
      });

      await tx.itemAlias.createMany({
        data: bundle.aliases.map((a) => ({
          id: a.id,
          itemId: a.itemId,
          alias: a.alias,
          normalizedAlias: a.normalizedAlias,
        })),
      });

      await tx.itemCategoryVisibility.createMany({
        data: bundle.visibilityLinks.map((v) => ({
          id: v.id,
          itemId: v.itemId,
          categoryId: v.categoryId,
          sortOrder: v.sortOrder,
        })),
      });

      const adminUser = await tx.user.create({
        data: {
          name: 'Staging Operations Admin',
          email: 'staging-admin@staging.thankamevents.in',
          passwordHash: adminHash,
          role: 'ADMIN',
          isActive: true,
        },
      });
      await tx.user.create({
        data: {
          name: 'Staging Coordinator',
          email: 'staging-staff@staging.thankamevents.in',
          passwordHash: staffHash,
          role: 'STAFF',
          isActive: true,
        },
      });

      await tx.setting.create({
        data: {
          key: 'company',
          value: {
            name: 'Thankam Events Staging',
            legalName: 'Thankam Events Management (Staging Sandbox)',
            tagline: 'Synthetic Staging Environment',
            website: 'https://staging.thankamevents.in',
            contact: '+91 90000 00001',
            email: 'no-reply@staging.thankamevents.in',
            address: 'Synthetic Verification Address, Kochi, Kerala',
            defaultTerms: '50% advance on confirmation, 40% on the event date morning, 10% upon event completion.',
          },
        },
      });

      const sampleDish = bundle.items.find((i) => i.isActive === true) || bundle.items[0];
      await tx.quotation.create({
        data: {
          quotationNumber: 'Q-STG-2026-0001',
          customerName: 'Synthetic Staging Customer One',
          customerPhone: '9000000001',
          customerEmail: 'synthetic-customer-1@example.test',
          customerAddress: 'Synthetic Venue 1, Kochi',
          eventDate: new Date('2030-06-15T00:00:00.000Z'),
          eventType: 'Synthetic Wedding Showcase',
          venue: 'Demo Auditorium',
          guestCount: 250,
          subTotal: '125000.00',
          discountAmount: '0.00',
          extraChargesAmount: '0.00',
          gstPercent: '5.00',
          gstAmount: '6250.00',
          grandTotal: '131250.00',
          paymentPolicyMode: 'COMPANY_DEFAULT',
          terms: 'Staging synthetic verification quotation only.',
          status: 'FINALIZED',
          source: 'CUSTOMER_PORTAL',
          requestStatus: 'QUOTED',
          createdById: adminUser.id,
          items: {
            create: [
              {
                itemId: sampleDish.id,
                name: sampleDish.name,
                quantity: 250,
                unit: sampleDish.unit || 'plate',
                unitPrice: 500,
                amount: 125000,
                sortOrder: 0,
              },
            ],
          },
        },
      });

      return {
        db: idRow.db,
        role: idRow.role_name,
        ...counts,
        syntheticUsers: 2,
        syntheticQuotations: 1,
      };
    });

    return { ok: true, summary };
  } finally {
    await prisma.$disconnect().catch(() => {});
  }
}

function parseCliArgs(argv) {
  const out = {};
  for (const arg of argv) {
    if (arg === '--confirm-synthetic-staging') out.confirmSyntheticStaging = true;
    else if (arg.startsWith('--mode=')) out.mode = arg.slice('--mode='.length);
    else if (arg.startsWith('--catalog-bundle=')) out.catalogBundle = arg.slice('--catalog-bundle='.length);
    else if (arg.startsWith('--out=')) out.out = arg.slice('--out='.length);
  }
  return out;
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const scriptDir = path.dirname(fileURLToPath(import.meta.url));
  const repoRoot = path.resolve(scriptDir, '..', '..');
  const cli = parseCliArgs(process.argv.slice(2));

  if (cli.mode === 'export-sanitized-catalog') {
    exportSanitizedCatalogBundle({
      repoRoot,
      databaseUrl: process.env.DATABASE_URL,
      outFile: cli.out,
    })
      .then((res) => console.log(JSON.stringify(res, null, 2)))
      .catch((err) => {
        console.error(err.message);
        process.exit(2);
      });
  } else if (cli.mode === 'provision-staging') {
    provisionSyntheticStagingDatabase({
      repoRoot,
      databaseUrl: process.env.DATABASE_URL,
      catalogBundlePath: cli.catalogBundle,
      adminPassword: process.env.STAGING_SEED_ADMIN_PASSWORD,
      staffPassword: process.env.STAGING_SEED_STAFF_PASSWORD,
      confirmSyntheticStaging: cli.confirmSyntheticStaging === true,
    })
      .then((res) => console.log(JSON.stringify(res, null, 2)))
      .catch((err) => {
        console.error(err.message);
        process.exit(2);
      });
  } else {
    console.error('Usage: --mode=export-sanitized-catalog --out=<path> | --mode=provision-staging --catalog-bundle=<path> --confirm-synthetic-staging');
    process.exit(64);
  }
}
