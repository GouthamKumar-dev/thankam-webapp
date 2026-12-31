import 'reflect-metadata';
import * as fs from 'fs';
import * as path from 'path';
import { config } from 'dotenv';
import { PrismaClient } from '@prisma/client';
import {
  applyApprovedCatalogReconciliation,
  dryRunCatalogReconciliation,
  type CatalogReconciliationManifest,
} from '../src/modules/items/catalog-reconciliation';

config({ path: path.resolve(__dirname, '../.env'), quiet: true });

async function main() {
  const args = process.argv.slice(2);
  const applyMode = args.includes('--apply');
  const confirmApproved = args.includes('--confirm-approved');
  const manifestIdx = args.indexOf('--manifest');
  if (manifestIdx === -1 || !args[manifestIdx + 1]) {
    console.error(
      'Usage: npx ts-node scripts/catalog-reconciliation.ts [--dry-run | --apply --confirm-approved] --manifest <path.json>',
    );
    process.exit(1);
  }
  if (applyMode && !confirmApproved) {
    console.error(
      'Refusing execution: --apply requires explicit --confirm-approved alongside approvedBy and approvalReference in the manifest. A dry run never authorizes execution.',
    );
    process.exit(1);
  }
  const manifestPath = path.resolve(process.cwd(), args[manifestIdx + 1]);
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8')) as CatalogReconciliationManifest;

  const db = new PrismaClient();
  try {
    const result = applyMode
      ? await applyApprovedCatalogReconciliation(db, manifest, { requireApprovalMetadata: true })
      : await dryRunCatalogReconciliation(db, manifest);
    console.log(JSON.stringify(result, null, 2));
    process.exit(result.blockedCount > 0 ? 2 : 0);
  } finally {
    await db.$disconnect();
  }
}

main().catch((err) => {
  console.error(err?.message || err);
  process.exit(1);
});
