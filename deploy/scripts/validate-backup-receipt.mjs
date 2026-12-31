#!/usr/bin/env node
/**
 * SP-F06 — Substantive Staging Backup Receipt Validator
 *
 * Refuses missing, malformed, world-writable, stale, unverified, wrong-environment,
 * wrong-database, wrong-storage, or checksum-tampered backup receipts.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

function isWithinDirectory(candidatePath, baseDir) {
  const realBase = fs.realpathSync(baseDir);
  const realCandidate = fs.realpathSync(candidatePath);
  const rel = path.relative(realBase, realCandidate);
  return rel !== '' && !rel.startsWith('..') && !path.isAbsolute(rel);
}

export function validateBackupReceipt(options) {
  const fail = (code, reason, details = null) => ({
    valid: false,
    code,
    reason,
    details,
  });

  const {
    receiptPath,
    backupRoot,
    expectedEnv = 'staging',
    expectedDatabase = 'thankam_events_staging',
    expectedDbRole = 'thankam_staging_user',
    expectedPublicUploadsDir,
    expectedPrivateRefDir,
    expectedOpId = null,
    maxAgeHours = 12,
    nowMs = Date.now(),
    enforceFilePermissions = process.platform !== 'win32',
  } = options || {};

  if (!receiptPath || typeof receiptPath !== 'string') {
    return fail('RECEIPT_PATH_MISSING', 'Backup receipt path is required.');
  }
  if (!backupRoot || !fs.existsSync(backupRoot)) {
    return fail('BACKUP_ROOT_MISSING', `Backup root directory does not exist: ${backupRoot}`);
  }
  if (!fs.existsSync(receiptPath)) {
    return fail('RECEIPT_FILE_MISSING', `Backup receipt file not found: ${receiptPath}`);
  }

  const stat = fs.lstatSync(receiptPath);
  if (stat.isSymbolicLink() || !stat.isFile()) {
    return fail('RECEIPT_NOT_REGULAR_FILE', 'Backup receipt must be a regular non-symlink file.');
  }

  if (!isWithinDirectory(receiptPath, backupRoot)) {
    return fail('RECEIPT_OUTSIDE_BACKUP_ROOT', 'Backup receipt must reside inside trusted BACKUP_ROOT.');
  }

  if (enforceFilePermissions && (stat.mode & 0o022) !== 0) {
    return fail('RECEIPT_INSECURE_PERMISSIONS', 'Backup receipt must not be group- or world-writable.');
  }

  const receiptShaFile = `${receiptPath}.sha256`;
  if (!fs.existsSync(receiptShaFile)) {
    return fail('RECEIPT_DIGEST_FILE_MISSING', `Trusted receipt digest file missing: ${receiptShaFile}`);
  }
  const receiptBytes = fs.readFileSync(receiptPath);
  const actualReceiptSha = crypto.createHash('sha256').update(receiptBytes).digest('hex');
  const expectedReceiptShaLine = fs.readFileSync(receiptShaFile, 'utf8').trim();
  const expectedReceiptSha = expectedReceiptShaLine.split(/\s+/)[0]?.toLowerCase() || '';
  if (!/^[a-f0-9]{64}$/.test(expectedReceiptSha) || expectedReceiptSha !== actualReceiptSha) {
    return fail('RECEIPT_CHECKSUM_MISMATCH', 'Backup receipt failed SHA-256 integrity check (possible tampering).', {
      expectedReceiptSha,
      actualReceiptSha,
    });
  }

  let receipt;
  try {
    receipt = JSON.parse(receiptBytes.toString('utf8'));
  } catch {
    return fail('RECEIPT_MALFORMED_JSON', 'Backup receipt is not valid JSON.');
  }

  if (!receipt || typeof receipt !== 'object' || Array.isArray(receipt)) {
    return fail('RECEIPT_INVALID_STRUCTURE', 'Backup receipt must be a JSON object.');
  }
  if (receipt.receiptVersion !== 1) {
    return fail('RECEIPT_VERSION_UNSUPPORTED', `Unsupported receiptVersion: ${receipt.receiptVersion}`);
  }
  if (receipt.offServerVerified !== true) {
    return fail('OFF_SERVER_NOT_VERIFIED', 'Backup receipt does not confirm verified off-server replication.');
  }
  if (receipt.environment !== expectedEnv) {
    return fail('ENVIRONMENT_MISMATCH', `Receipt environment "${receipt.environment}" !== "${expectedEnv}".`);
  }
  if (receipt.databaseName !== expectedDatabase) {
    return fail('DATABASE_NAME_MISMATCH', `Receipt database "${receipt.databaseName}" !== "${expectedDatabase}".`);
  }
  if (receipt.databaseRole !== expectedDbRole) {
    return fail('DATABASE_ROLE_MISMATCH', `Receipt db role "${receipt.databaseRole}" !== "${expectedDbRole}".`);
  }

  if (expectedOpId && receipt.opId !== expectedOpId) {
    return fail('BACKUP_OP_ID_MISMATCH', `Receipt opId "${receipt.opId}" !== expected "${expectedOpId}".`);
  }
  if (typeof receipt.opId !== 'string' || !receipt.opId.trim()) {
    return fail('BACKUP_OP_ID_MISSING', 'Backup receipt missing opId.');
  }

  if (expectedPublicUploadsDir) {
    const normExpPub = path.resolve(expectedPublicUploadsDir);
    const normRecPub = path.resolve(String(receipt.publicUploadsDir || ''));
    if (normExpPub !== normRecPub) {
      return fail('PUBLIC_STORAGE_MISMATCH', `Receipt publicUploadsDir "${normRecPub}" !== "${normExpPub}".`);
    }
  }
  if (expectedPrivateRefDir) {
    const normExpPriv = path.resolve(expectedPrivateRefDir);
    const normRecPriv = path.resolve(String(receipt.privateRefDir || ''));
    if (normExpPriv !== normRecPriv) {
      return fail('PRIVATE_STORAGE_MISMATCH', `Receipt privateRefDir "${normRecPriv}" !== "${normExpPriv}".`);
    }
  }

  // Freshness check
  const tsMs = Date.parse(String(receipt.timestampUtc || ''));
  if (Number.isNaN(tsMs)) {
    return fail('RECEIPT_TIMESTAMP_INVALID', 'Backup receipt timestampUtc is invalid.');
  }
  if (tsMs > nowMs + 5 * 60 * 1000) {
    return fail('RECEIPT_TIMESTAMP_FUTURE', 'Backup receipt timestampUtc is in the future.');
  }
  const ageHours = (nowMs - tsMs) / (1000 * 60 * 60);
  if (ageHours > maxAgeHours) {
    return fail('RECEIPT_STALE', `Backup receipt is too old (${ageHours.toFixed(2)}h > ${maxAgeHours}h).`);
  }

  // Verify referenced encrypted archive on disk + SHA-256 sidecar + live digest
  const archivePath = receipt.encryptedArchive;
  const declaredArchiveSha = String(receipt.encryptedArchiveSha256 || receipt.sha256 || '').toLowerCase();
  if (typeof archivePath !== 'string' || !archivePath || !fs.existsSync(archivePath)) {
    return fail('ENCRYPTED_ARCHIVE_MISSING', `Encrypted archive referenced by receipt does not exist: ${archivePath}`);
  }
  if (!isWithinDirectory(archivePath, backupRoot)) {
    return fail('ARCHIVE_OUTSIDE_BACKUP_ROOT', 'Encrypted archive lies outside BACKUP_ROOT.');
  }
  if (!/^[a-f0-9]{64}$/.test(declaredArchiveSha)) {
    return fail('ARCHIVE_SHA_MISSING', 'Backup receipt lacks valid encryptedArchiveSha256.');
  }

  const actualArchiveSha = crypto.createHash('sha256').update(fs.readFileSync(archivePath)).digest('hex');
  if (actualArchiveSha !== declaredArchiveSha) {
    return fail('ARCHIVE_DIGEST_MISMATCH', 'Encrypted archive SHA-256 does not match receipt.', {
      declaredArchiveSha,
      actualArchiveSha,
    });
  }

  const archiveSidecar = `${archivePath}.sha256`;
  if (!fs.existsSync(archiveSidecar)) {
    return fail('ARCHIVE_SIDECAR_MISSING', `Encrypted archive digest sidecar missing: ${archiveSidecar}`);
  }
  const sidecarSha = fs.readFileSync(archiveSidecar, 'utf8').trim().split(/\s+/)[0]?.toLowerCase() || '';
  if (sidecarSha !== actualArchiveSha) {
    return fail('ARCHIVE_SIDECAR_MISMATCH', 'Encrypted archive sidecar digest does not match live archive.');
  }

  if (typeof receipt.manifestSha256 !== 'string' || !/^[a-f0-9]{64}$/.test(receipt.manifestSha256)) {
    return fail('MANIFEST_SHA_MISSING', 'Backup receipt missing valid manifestSha256.');
  }

  return {
    valid: true,
    code: 'BACKUP_RECEIPT_VERIFIED',
    receiptPath,
    opId: receipt.opId,
    timestampUtc: receipt.timestampUtc,
    ageHours: Number(ageHours.toFixed(4)),
    encryptedArchive: archivePath,
    encryptedArchiveSha256: actualArchiveSha,
    manifestSha256: receipt.manifestSha256,
    releaseId: receipt.releaseId ?? null,
  };
}

function parseArgs(argv) {
  const out = {};
  for (const arg of argv) {
    const eq = arg.indexOf('=');
    if (arg.startsWith('--') && eq > 2) {
      out[arg.slice(2, eq)] = arg.slice(eq + 1);
    }
  }
  return out;
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const a = parseArgs(process.argv.slice(2));
  const result = validateBackupReceipt({
    receiptPath: a.receipt,
    backupRoot: a['backup-root'] ?? '/var/backups/thankam-events-staging',
    expectedEnv: a.env ?? 'staging',
    expectedDatabase: a.db ?? 'thankam_events_staging',
    expectedDbRole: a['db-role'] ?? 'thankam_staging_user',
    expectedPublicUploadsDir: a['public-dir'],
    expectedPrivateRefDir: a['private-dir'],
    expectedOpId: a['op-id'] || null,
    maxAgeHours: a['max-age-hours'] ? Number(a['max-age-hours']) : 12,
  });
  console.log(JSON.stringify(result, null, 2));
  process.exit(result.valid ? 0 : 2);
}
