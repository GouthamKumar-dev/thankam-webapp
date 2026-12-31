#!/usr/bin/env node
/**
 * Gate A — Strictly Read-Only Staging Database & Migration Preflight Verification (SP-F01 / SP-F02 / SP-F07)
 *
 * Verifies:
 *  - Local repository `apps/api/prisma/migrations` matches exact 14 directories & SQL SHA-256 checksums.
 *  - Complete foreign-key definitions derived directly from the verified migration SQL chain
 *    (source table/columns in exact order, target table/columns in exact order, ON DELETE, ON UPDATE,
 *    DEFERRABLE, INITIALLY DEFERRED, validated status), explicitly verifying both same-quotation FKs.
 *  - `Quotation.customerEmail` column compatibility (`text`, `nullable=YES`, `column_default=NULL`)
 *    both after migration 14 AND when migration 14 is pending (permitting genuinely absent column
 *    only when pending, while rejecting incompatible existing definitions before deployment).
 *  - Explicit target database identity checks inside `SET TRANSACTION READ ONLY`.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const EXPECTED_MIGRATIONS = Object.freeze([
  {
    name: '20260508151411_initial_db_setup',
    sha256: 'fef816e557099d95b76bd67bd7968c75cd4df0e62cc809aeab95fac5bd1fa576',
  },
  {
    name: '20260509103000_customer_portal_otp_and_request_queue',
    sha256: '94b145ecb205341fcbda6205b6ad29d9f65dda004ea4aed1e5c7a1c043667df7',
  },
  {
    name: '20260509144443_agreement_workflow',
    sha256: '04dc0fd40cc64ea4a573415a0d41c0b624ceaa431014f3cd2d0fa1e5b32b8a55',
  },
  {
    name: '20260520183222_add_event_media',
    sha256: 'dd036ade5fd131592af99def3001aa8eddef6859dd58d221e0951f5b5848f6fa',
  },
  {
    name: '20261208000000_remove_catalog_base_price',
    sha256: '3b7d06d7db381f651baa58056778407e6ec869cf0283d435d8d8827b0937a868',
  },
  {
    name: '20261208010000_quotation_pricing_groups',
    sha256: '856da692938f8cfd84dc19ec68f002f0b44eb9f76a9ad51ebd340fce0074a60e',
  },
  {
    name: '20261210000000_add_group_pricing_mode',
    sha256: '9ef2b1cc87a87c3c1be5638f8cf6977be35fce341421a96d30692ca440830325',
  },
  {
    name: '20261211000000_commercial_integrity',
    sha256: 'f9943b1a2e38ee2d1fd6be9627572c66653a053539f53a09bf728758022bd4bd',
  },
  {
    name: '20261212000000_item_aliases',
    sha256: '0ed07d7c18fa9f01b1e837aa18f00ecc76c5c9e266e05a630cfbc0b3f9b1b236',
  },
  {
    name: '20261214000000_quotation_presentation_foundation',
    sha256: 'a93e127b9d557fbb5bae1e842cd91999cf5cdea5ff3fb3d3effad2eaa694f6cf',
  },
  {
    name: '20261215000000_quotation_service_details',
    sha256: 'd6272b9d5e12cce90aa9faef4173449c1377e1b9a401aa1e4ff61a46a8c5afc4',
  },
  {
    name: '20261226000000_milestone3_reference_images_and_templates',
    sha256: 'f7c8da7621799b2c8a49f5531c7eb0829de9f779ef70ba52cb1d33db0de52123',
  },
  {
    name: '20261226010000_milestone4_catalog_and_services',
    sha256: '957daf6ca88b54ef9b6cbba0ec9ab86566ecd581d60ad19f909f04cd50751329',
  },
  {
    name: '20261229000000_add_quotation_customer_email',
    sha256: '1c16fe9782325a06f57956be9b372a40c6887b8c6b6d5f94c4500e6e9c096eac',
  },
]);

export const SAME_QUOTATION_FK_NAMES = Object.freeze([
  'QuotationSection_same_quotation_parent_fkey',
  'QuotationItem_same_quotation_section_fkey',
]);

const PG_ACTION_MAP = Object.freeze({
  a: 'NO ACTION',
  r: 'RESTRICT',
  c: 'CASCADE',
  n: 'SET NULL',
  d: 'SET DEFAULT',
});

function parseColumnList(rawList) {
  return rawList
    .split(',')
    .map((part) => part.trim().replace(/^"|"$/g, ''))
    .filter(Boolean);
}

/**
 * Derives expected foreign-key definitions directly from the verified migration SQL chain.
 */
export function deriveExpectedForeignKeysFromMigrations(migrationsDir) {
  const fks = [];
  for (const mig of EXPECTED_MIGRATIONS) {
    const sqlPath = path.join(migrationsDir, mig.name, 'migration.sql');
    const sql = fs.readFileSync(sqlPath, 'utf8');

    // Strip SQL line comments before scanning DDL statements
    const cleanSql = sql.replace(/--[^\r\n]*/g, '');

    // Track current CREATE TABLE context for inline CONSTRAINT clauses
    const alterRegex =
      /ALTER\s+TABLE\s+"([^"]+)"\s+ADD\s+CONSTRAINT\s+"([^"]+)"\s+FOREIGN\s+KEY\s*\(([^)]+)\)\s*REFERENCES\s+"([^"]+)"\s*\(([^)]+)\)\s+ON\s+DELETE\s+(NO ACTION|RESTRICT|CASCADE|SET NULL|SET DEFAULT)\s+ON\s+UPDATE\s+(NO ACTION|RESTRICT|CASCADE|SET NULL|SET DEFAULT)(\s+DEFERRABLE\s+INITIALLY\s+DEFERRED)?/gi;

    let match;
    const alterPositions = [];
    while ((match = alterRegex.exec(cleanSql)) !== null) {
      alterPositions.push(match[2]);
      fks.push({
        name: match[2],
        migration: mig.name,
        sourceTable: match[1],
        sourceColumns: parseColumnList(match[3]),
        targetTable: match[4],
        targetColumns: parseColumnList(match[5]),
        onDelete: match[6].toUpperCase(),
        onUpdate: match[7].toUpperCase(),
        deferrable: Boolean(match[8]),
        deferred: Boolean(match[8]),
      });
    }

    const createTableRegex = /CREATE\s+TABLE\s+"([^"]+)"\s*\(([\s\S]*?)\)\s*;/gi;
    let tableMatch;
    while ((tableMatch = createTableRegex.exec(cleanSql)) !== null) {
      const tableName = tableMatch[1];
      const body = tableMatch[2];
      const inlineFkRegex =
        /CONSTRAINT\s+"([^"]+)"\s+FOREIGN\s+KEY\s*\(([^)]+)\)\s*REFERENCES\s+"([^"]+)"\s*\(([^)]+)\)\s+ON\s+DELETE\s+(NO ACTION|RESTRICT|CASCADE|SET NULL|SET DEFAULT)\s+ON\s+UPDATE\s+(NO ACTION|RESTRICT|CASCADE|SET NULL|SET DEFAULT)(\s+DEFERRABLE\s+INITIALLY\s+DEFERRED)?/gi;
      let inlineMatch;
      while ((inlineMatch = inlineFkRegex.exec(body)) !== null) {
        if (alterPositions.includes(inlineMatch[1])) continue;
        fks.push({
          name: inlineMatch[1],
          migration: mig.name,
          sourceTable: tableName,
          sourceColumns: parseColumnList(inlineMatch[2]),
          targetTable: inlineMatch[3],
          targetColumns: parseColumnList(inlineMatch[4]),
          onDelete: inlineMatch[5].toUpperCase(),
          onUpdate: inlineMatch[6].toUpperCase(),
          deferrable: Boolean(inlineMatch[7]),
          deferred: Boolean(inlineMatch[7]),
        });
      }
    }
  }
  return fks;
}

function maskDatabaseUrl(rawUrl) {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.password) parsed.password = '***';
    if (parsed.username) parsed.username = '***';
    return parsed.toString();
  } catch {
    return '[UNPARSEABLE_DATABASE_URL]';
  }
}

export function loadPrismaClientConstructor(repoRoot) {
  const candidates = [
    path.join(repoRoot, 'node_modules', '@prisma', 'client', 'index.js'),
    path.join(repoRoot, 'apps', 'api', 'node_modules', '@prisma', 'client', 'index.js'),
  ];
  const req = createRequire(import.meta.url);
  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) {
      return req(candidate).PrismaClient;
    }
  }
  return req('@prisma/client').PrismaClient;
}

export function verifyLocalMigrationsDirectory(migrationsDir) {
  if (!fs.existsSync(migrationsDir)) {
    return {
      ok: false,
      code: 'LOCAL_MIGRATIONS_DIR_MISSING',
      message: `Migrations directory not found: ${migrationsDir}`,
      actualCount: 0,
      mismatches: [],
    };
  }

  const dirs = fs
    .readdirSync(migrationsDir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort();

  const expectedNames = EXPECTED_MIGRATIONS.map((m) => m.name);
  const missing = expectedNames.filter((name) => !dirs.includes(name));
  const extra = dirs.filter((name) => !expectedNames.includes(name));
  const hashMismatches = [];

  for (const expected of EXPECTED_MIGRATIONS) {
    const sqlPath = path.join(migrationsDir, expected.name, 'migration.sql');
    if (!fs.existsSync(sqlPath)) {
      hashMismatches.push({
        name: expected.name,
        reason: 'MISSING_SQL_FILE',
      });
      continue;
    }
    const digest = crypto
      .createHash('sha256')
      .update(fs.readFileSync(sqlPath))
      .digest('hex');
    if (digest !== expected.sha256) {
      hashMismatches.push({
        name: expected.name,
        reason: 'CHECKSUM_MISMATCH',
        expectedSha256: expected.sha256,
        actualSha256: digest,
      });
    }
  }

  let derivedFks = [];
  let fkDerivationError = null;
  if (missing.length === 0 && extra.length === 0 && hashMismatches.length === 0) {
    try {
      derivedFks = deriveExpectedForeignKeysFromMigrations(migrationsDir);
      if (derivedFks.length !== 40) {
        fkDerivationError = `Expected 40 derived foreign keys across migration chain, found ${derivedFks.length}`;
      } else {
        for (const reqFk of SAME_QUOTATION_FK_NAMES) {
          if (!derivedFks.some((f) => f.name === reqFk)) {
            fkDerivationError = `Missing derived composite same-quotation FK: ${reqFk}`;
            break;
          }
        }
      }
    } catch (err) {
      fkDerivationError = err instanceof Error ? err.message : String(err);
    }
  }

  const ok =
    missing.length === 0 &&
    extra.length === 0 &&
    hashMismatches.length === 0 &&
    fkDerivationError === null;

  return {
    ok,
    code: ok ? 'LOCAL_MIGRATIONS_VERIFIED' : fkDerivationError ? 'LOCAL_FK_DERIVATION_ERROR' : 'LOCAL_MIGRATION_DRIFT',
    actualCount: dirs.length,
    expectedCount: EXPECTED_MIGRATIONS.length,
    derivedForeignKeyCount: derivedFks.length,
    fkDerivationError,
    missing,
    extra,
    hashMismatches,
  };
}

export async function runStagingDbPreflight(options = {}) {
  const scriptDir = path.dirname(fileURLToPath(import.meta.url));
  const repoRoot = path.resolve(options.repoRoot ?? path.resolve(scriptDir, '..', '..'));
  const migrationsDir = path.resolve(
    options.migrationsDir ?? path.join(repoRoot, 'apps', 'api', 'prisma', 'migrations'),
  );
  const mode = options.mode === 'post-migrate' ? 'post-migrate' : 'pre-deploy';
  const expectedDbName = options.expectedDbName ?? null;
  const databaseUrl = options.databaseUrl ?? process.env.DATABASE_URL ?? '';

  const localCheck = verifyLocalMigrationsDirectory(migrationsDir);
  if (!localCheck.ok) {
    return {
      passed: false,
      mode,
      code: localCheck.code,
      reason: localCheck.fkDerivationError || 'Repository prisma/migrations directory does not match the approved 14-migration baseline.',
      localCheck,
      database: null,
    };
  }

  const expectedForeignKeys = deriveExpectedForeignKeysFromMigrations(migrationsDir);

  if (!databaseUrl) {
    return {
      passed: false,
      mode,
      code: 'DATABASE_URL_MISSING',
      reason: 'DATABASE_URL is required for database preflight verification.',
      localCheck,
      database: null,
    };
  }

  if (expectedDbName) {
    try {
      const urlDb = new URL(databaseUrl).pathname.replace(/^\/+/, '');
      if (urlDb !== expectedDbName) {
        return {
          passed: false,
          mode,
          code: 'DATABASE_NAME_MISMATCH',
          reason: `Target database "${urlDb}" does not match expected "${expectedDbName}".`,
          localCheck,
          database: { target: maskDatabaseUrl(databaseUrl), currentDatabase: urlDb },
        };
      }
    } catch {
      return {
        passed: false,
        mode,
        code: 'INVALID_DATABASE_URL',
        reason: 'Could not parse DATABASE_URL.',
        localCheck,
        database: null,
      };
    }
  }

  const PrismaClient = loadPrismaClientConstructor(repoRoot);
  const prisma = new PrismaClient({
    datasources: { db: { url: databaseUrl } },
  });

  try {
    const dbCheck = await prisma.$transaction(async (tx) => {
      await tx.$executeRawUnsafe('SET TRANSACTION READ ONLY');

      const [identity] = await tx.$queryRawUnsafe(
        `SELECT current_database() AS db, current_schema() AS schema_name, current_user AS db_user, version() AS pg_version`,
      );
      if (expectedDbName && identity.db !== expectedDbName) {
        return {
          ok: false,
          code: 'DATABASE_NAME_MISMATCH',
          reason: `PostgreSQL reported current_database()="${identity.db}", expected "${expectedDbName}".`,
          identity,
        };
      }

      const [migTableCheck] = await tx.$queryRawUnsafe(
        `SELECT EXISTS (
          SELECT 1 FROM information_schema.tables
          WHERE table_schema = 'public' AND table_name = '_prisma_migrations'
        ) AS has_migrations_table,
        (SELECT COUNT(*)::int FROM information_schema.tables WHERE table_schema = 'public') AS public_table_count`,
      );

      if (!migTableCheck.has_migrations_table) {
        if (mode === 'pre-deploy' && migTableCheck.public_table_count === 0) {
          return {
            ok: true,
            code: 'FRESH_EMPTY_DB_READY',
            reason: 'Target database has 0 public tables and is clean for initial `prisma migrate deploy`.',
            identity,
            appliedMigrations: 0,
            pendingApprovedMigrations: EXPECTED_MIGRATIONS.map((m) => m.name),
          };
        }
        return {
          ok: false,
          code: 'PRISMA_MIGRATIONS_TABLE_MISSING',
          reason: `Database lacks "_prisma_migrations" while containing ${migTableCheck.public_table_count} public tables (possible unmanaged or drifted schema).`,
          identity,
          publicTableCount: migTableCheck.public_table_count,
        };
      }

      const appliedRows = await tx.$queryRawUnsafe(
        `SELECT migration_name, checksum, finished_at, rolled_back_at, applied_steps_count
         FROM "_prisma_migrations"
         ORDER BY started_at ASC, migration_name ASC`,
      );

      const expectedByName = new Map(EXPECTED_MIGRATIONS.map((m, idx) => [m.name, { ...m, idx }]));
      const failedOrRolledBack = appliedRows.filter(
        (r) => !r.finished_at || r.rolled_back_at !== null || Number(r.applied_steps_count) < 1,
      );
      if (failedOrRolledBack.length > 0) {
        return {
          ok: false,
          code: 'FAILED_OR_INCOMPLETE_MIGRATIONS',
          reason: 'One or more rows in "_prisma_migrations" are incomplete, failed, or rolled back.',
          identity,
          failedMigrations: failedOrRolledBack.map((r) => r.migration_name),
        };
      }

      const unknownApplied = appliedRows.filter((r) => !expectedByName.has(r.migration_name));
      if (unknownApplied.length > 0) {
        return {
          ok: false,
          code: 'UNAPPROVED_MIGRATIONS_PRESENT',
          reason: 'Target database contains unapproved migrations outside the 14-migration baseline.',
          identity,
          unknownApplied: unknownApplied.map((r) => r.migration_name),
        };
      }

      const checksumMismatches = [];
      for (const row of appliedRows) {
        const expected = expectedByName.get(row.migration_name);
        if (row.checksum && row.checksum !== expected.sha256) {
          checksumMismatches.push({
            migrationName: row.migration_name,
            expectedChecksum: expected.sha256,
            actualChecksum: row.checksum,
          });
        }
      }
      if (checksumMismatches.length > 0) {
        return {
          ok: false,
          code: 'APPLIED_MIGRATION_CHECKSUM_MISMATCH',
          reason: 'Applied migration checksum(s) in "_prisma_migrations" do not match approved SQL hashes.',
          identity,
          checksumMismatches,
        };
      }

      const appliedNames = new Set(appliedRows.map((r) => r.migration_name));
      const pendingApproved = EXPECTED_MIGRATIONS.filter((m) => !appliedNames.has(m.name)).map((m) => m.name);

      let seenMissing = false;
      for (const expected of EXPECTED_MIGRATIONS) {
        if (!appliedNames.has(expected.name)) {
          seenMissing = true;
        } else if (seenMissing) {
          return {
            ok: false,
            code: 'NON_CONTIGUOUS_MIGRATION_HISTORY',
            reason: `Approved migration "${expected.name}" is applied after a skipped earlier migration.`,
            identity,
          };
        }
      }

      if (mode === 'post-migrate' && pendingApproved.length > 0) {
        return {
          ok: false,
          code: 'PENDING_MIGRATIONS_REMAINING',
          reason: `Post-migrate verification requires all 14 migrations applied; missing: ${pendingApproved.join(', ')}`,
          identity,
          pendingApproved,
        };
      }

      // SP-F01: Always inspect Quotation.customerEmail whenever Quotation table exists (even when migration 14 is pending)
      const [quotationTableCheck] = await tx.$queryRawUnsafe(
        `SELECT EXISTS (
          SELECT 1 FROM information_schema.tables
          WHERE table_schema = 'public' AND table_name = 'Quotation'
        ) AS has_quotation_table`,
      );
      let emailColumn = null;
      let emailCheckStatus = 'QUOTATION_TABLE_ABSENT';
      if (quotationTableCheck.has_quotation_table) {
        const colRows = await tx.$queryRawUnsafe(
          `SELECT column_name, data_type, udt_name, is_nullable, column_default
           FROM information_schema.columns
           WHERE table_schema = 'public' AND table_name = 'Quotation' AND column_name = 'customerEmail'`,
        );
        emailColumn = colRows[0] ?? null;
        const emailApplied = appliedNames.has('20261229000000_add_quotation_customer_email');
        const isCompatibleEmailDef = Boolean(
          emailColumn &&
            emailColumn.data_type === 'text' &&
            emailColumn.udt_name === 'text' &&
            emailColumn.is_nullable === 'YES' &&
            emailColumn.column_default === null,
        );

        if (emailApplied || mode === 'post-migrate') {
          if (!isCompatibleEmailDef) {
            return {
              ok: false,
              code: 'QUOTATION_CUSTOMER_EMAIL_DRIFT',
              reason: 'Expected nullable TEXT column "Quotation"."customerEmail" with no default is missing or incompatible.',
              identity,
              emailColumn,
            };
          }
          emailCheckStatus = 'VERIFIED_COMPATIBLE_PRESENT';
        } else if (!emailColumn) {
          emailCheckStatus = 'ABSENT_PENDING_MIGRATION_14';
        } else if (!isCompatibleEmailDef) {
          return {
            ok: false,
            code: 'QUOTATION_CUSTOMER_EMAIL_INCOMPATIBLE_PREEXISTING',
            reason: 'Pre-existing "Quotation"."customerEmail" column is incompatible with migration 14 before deployment (wrong type, NOT NULL, or non-null default).',
            identity,
            emailColumn,
          };
        } else {
          emailCheckStatus = 'COMPATIBLE_PREEXISTING_BEFORE_MIGRATION_14';
        }
      }

      // SP-F02: Verify full FK definitions derived from the approved migration SQL chain
      const requiredFks =
        mode === 'post-migrate'
          ? expectedForeignKeys
          : expectedForeignKeys.filter((fk) => appliedNames.has(fk.migration));

      const actualFkRows = await tx.$queryRawUnsafe(
        `SELECT
           c.conname AS name,
           src.relname AS source_table,
           tgt.relname AS target_table,
           c.confdeltype::text AS del_type,
           c.confupdtype::text AS upd_type,
           c.condeferrable AS deferrable,
           c.condeferred AS deferred,
           c.convalidated AS validated,
           (
             SELECT json_agg(att.attname ORDER BY ord.n)
             FROM unnest(c.conkey) WITH ORDINALITY AS ord(attnum, n)
             JOIN pg_attribute att ON att.attrelid = c.conrelid AND att.attnum = ord.attnum
           ) AS source_columns,
           (
             SELECT json_agg(att.attname ORDER BY ord.n)
             FROM unnest(c.confkey) WITH ORDINALITY AS ord(attnum, n)
             JOIN pg_attribute att ON att.attrelid = c.confrelid AND att.attnum = ord.attnum
           ) AS target_columns
         FROM pg_constraint c
         JOIN pg_namespace n ON n.oid = c.connamespace
         JOIN pg_class src ON src.oid = c.conrelid
         JOIN pg_class tgt ON tgt.oid = c.confrelid
         WHERE n.nspname = 'public' AND c.contype = 'f'
         ORDER BY c.conname ASC`,
      );

      const actualFkMap = new Map(actualFkRows.map((r) => [r.name, r]));
      const fkMismatches = [];

      for (const exp of requiredFks) {
        const act = actualFkMap.get(exp.name);
        if (!act) {
          fkMismatches.push({ name: exp.name, issue: 'MISSING', expected: exp });
          continue;
        }
        const actDelete = PG_ACTION_MAP[act.del_type] ?? act.del_type;
        const actUpdate = PG_ACTION_MAP[act.upd_type] ?? act.upd_type;
        const srcCols = Array.isArray(act.source_columns) ? act.source_columns : [];
        const tgtCols = Array.isArray(act.target_columns) ? act.target_columns : [];

        const matches =
          act.source_table === exp.sourceTable &&
          act.target_table === exp.targetTable &&
          JSON.stringify(srcCols) === JSON.stringify(exp.sourceColumns) &&
          JSON.stringify(tgtCols) === JSON.stringify(exp.targetColumns) &&
          actDelete === exp.onDelete &&
          actUpdate === exp.onUpdate &&
          Boolean(act.deferrable) === exp.deferrable &&
          Boolean(act.deferred) === exp.deferred &&
          act.validated === true;

        if (!matches) {
          fkMismatches.push({
            name: exp.name,
            issue: 'DEFINITION_MISMATCH',
            expected: exp,
            actual: {
              sourceTable: act.source_table,
              sourceColumns: srcCols,
              targetTable: act.target_table,
              targetColumns: tgtCols,
              onDelete: actDelete,
              onUpdate: actUpdate,
              deferrable: Boolean(act.deferrable),
              deferred: Boolean(act.deferred),
              validated: Boolean(act.validated),
            },
          });
        }
      }

      if (fkMismatches.length > 0) {
        return {
          ok: false,
          code: 'FOREIGN_KEY_DEFINITION_DRIFT',
          reason: `${fkMismatches.length} foreign-key definition mismatch(es) detected against approved migration chain.`,
          identity,
          fkMismatches,
        };
      }

      const sameQuotationFksVerified = SAME_QUOTATION_FK_NAMES.every((fkName) =>
        requiredFks.some((f) => f.name === fkName) && actualFkMap.has(fkName),
      );

      return {
        ok: true,
        code: pendingApproved.length === 0 ? 'ALL_14_MIGRATIONS_VERIFIED' : 'PENDING_APPROVED_MIGRATIONS',
        identity,
        appliedMigrations: appliedRows.length,
        pendingApprovedMigrations: pendingApproved,
        quotationCustomerEmail: emailColumn,
        quotationCustomerEmailStatus: emailCheckStatus,
        verifiedForeignKeys: requiredFks.length,
        verifiedDeferrableFks: requiredFks.filter((f) => f.deferrable && f.deferred).length,
        sameQuotationFksVerified,
      };
    });

    return {
      passed: dbCheck.ok,
      mode,
      code: dbCheck.code,
      reason: dbCheck.reason ?? null,
      localCheck,
      database: {
        target: maskDatabaseUrl(databaseUrl),
        ...dbCheck,
      },
    };
  } catch (err) {
    return {
      passed: false,
      mode,
      code: 'DB_PREFLIGHT_CONNECTION_OR_QUERY_ERROR',
      reason: err instanceof Error ? err.message : String(err),
      localCheck,
      database: { target: maskDatabaseUrl(databaseUrl) },
    };
  } finally {
    await prisma.$disconnect().catch(() => {});
  }
}

function parseCliArgs(argv) {
  const args = { mode: 'pre-deploy', expectedDbName: null, envFile: null };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith('--mode=')) args.mode = a.slice('--mode='.length);
    else if (a === '--mode' && argv[i + 1]) args.mode = argv[++i];
    else if (a.startsWith('--expected-db=')) args.expectedDbName = a.slice('--expected-db='.length);
    else if (a === '--expected-db' && argv[i + 1]) args.expectedDbName = argv[++i];
    else if (a.startsWith('--env-file=')) args.envFile = a.slice('--env-file='.length);
    else if (a === '--env-file' && argv[i + 1]) args.envFile = argv[++i];
  }
  return args;
}

function loadEnvFile(envFilePath) {
  const content = fs.readFileSync(envFilePath, 'utf8');
  for (const line of content.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eq = trimmed.indexOf('=');
    if (eq <= 0) continue;
    const key = trimmed.slice(0, eq).trim();
    let val = trimmed.slice(eq + 1).trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    }
    if (process.env[key] === undefined) {
      process.env[key] = val;
    }
  }
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const cli = parseCliArgs(process.argv.slice(2));
  if (cli.envFile) {
    loadEnvFile(path.resolve(cli.envFile));
  }
  runStagingDbPreflight({
    mode: cli.mode,
    expectedDbName: cli.expectedDbName,
  })
    .then((result) => {
      console.log(JSON.stringify(result, null, 2));
      process.exit(result.passed ? 0 : 2);
    })
    .catch((err) => {
      console.error(JSON.stringify({ passed: false, code: 'UNEXPECTED_ERROR', message: String(err) }));
      process.exit(1);
    });
}
