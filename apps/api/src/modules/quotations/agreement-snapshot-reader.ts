import { AgreementIntegrityError, assertSafeStoredJson } from './agreement-snapshot-integrity';
import {
  type AgreementRevisionContext,
  type ContextVerificationStatus,
  type FieldVerificationState,
  type RevisionContextVerificationResult,
  type VerifiedAgreementSnapshotV2,
  verifyAgreementSnapshotV2,
} from './agreement-snapshot-v2';

export interface HistoricalAgreementSnapshotV1 {
  readonly schemaVersion: 1;
  readonly agreementId: string;
  readonly issuedAt: string;
  readonly quotation: Record<string, unknown>;
  readonly company: unknown;
  readonly presentation: Record<string, unknown>;
}

export interface HistoricalAgreementSnapshotV1Result {
  readonly schemaVersion: 1;
  readonly integrityStatus: 'LEGACY_SNAPSHOT_WITHOUT_CHECKSUM';
  readonly contextVerification: RevisionContextVerificationResult;
  readonly contextVerified: boolean;
  readonly snapshot: HistoricalAgreementSnapshotV1;
}

export type ReadAgreementSnapshotResult =
  | HistoricalAgreementSnapshotV1Result
  | VerifiedAgreementSnapshotV2;

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function normalizeTimestampStrict(val: unknown): string {
  if (val instanceof Date) {
    if (!Number.isFinite(val.getTime())) {
      throw new AgreementIntegrityError('INVALID_SNAPSHOT_STRUCTURE', 'Invalid v1 issuedAt');
    }
    return val.toISOString();
  }
  if (typeof val !== 'string' || !val.trim()) {
    throw new AgreementIntegrityError('INVALID_SNAPSHOT_STRUCTURE', 'Missing or invalid v1 issuedAt');
  }
  const d = new Date(val);
  if (!Number.isFinite(d.getTime())) {
    throw new AgreementIntegrityError('INVALID_SNAPSHOT_STRUCTURE', 'Invalid v1 issuedAt calendar timestamp');
  }
  return d.toISOString();
}

function readHistoricalSnapshotV1(
  raw: Record<string, unknown>,
  expectedContext?: AgreementRevisionContext,
): HistoricalAgreementSnapshotV1Result {
  // Prevent malformed v2 envelopes from falling back to v1
  if ('payload' in raw || 'integrity' in raw) {
    throw new AgreementIntegrityError('INVALID_SNAPSHOT_STRUCTURE', 'Malformed version 2 envelope cannot fall back to version 1');
  }
  if (typeof raw.agreementId !== 'string' || !raw.agreementId.trim()) {
    throw new AgreementIntegrityError('INVALID_SNAPSHOT_STRUCTURE', 'Missing v1 agreementId');
  }
  const issuedAtIso = normalizeTimestampStrict(raw.issuedAt);
  if (!isPlainRecord(raw.quotation) || !isPlainRecord(raw.presentation)) {
    throw new AgreementIntegrityError('INVALID_SNAPSHOT_STRUCTURE', 'Missing v1 quotation or presentation');
  }

  const fields: {
    agreementId: FieldVerificationState;
    quotationId: FieldVerificationState;
    commercialVersion: FieldVerificationState;
    issuedAt: FieldVerificationState;
  } = {
    agreementId: 'NOT_SUPPLIED',
    quotationId: 'NOT_SUPPLIED',
    commercialVersion: 'NOT_SUPPLIED',
    issuedAt: 'NOT_SUPPLIED',
  };

  if (expectedContext) {
    if (expectedContext.agreementId !== undefined) {
      if (raw.agreementId !== expectedContext.agreementId) {
        throw new AgreementIntegrityError('AGREEMENT_IDENTITY_MISMATCH', 'Historical v1 agreementId mismatch');
      }
      fields.agreementId = 'MATCHED';
    }
    if (expectedContext.quotationId !== undefined) {
      if (typeof raw.quotation.id === 'string' && raw.quotation.id.trim().length > 0) {
        if (raw.quotation.id !== expectedContext.quotationId) {
          throw new AgreementIntegrityError('QUOTATION_IDENTITY_MISMATCH', 'Historical v1 quotationId mismatch');
        }
        fields.quotationId = 'MATCHED';
      } else {
        fields.quotationId = 'UNAVAILABLE_HISTORICAL';
      }
    }
    if (expectedContext.commercialVersion !== undefined) {
      if (typeof raw.quotation.commercialVersion === 'number' && Number.isInteger(raw.quotation.commercialVersion)) {
        if (raw.quotation.commercialVersion !== expectedContext.commercialVersion) {
          throw new AgreementIntegrityError('COMMERCIAL_VERSION_MISMATCH', 'Historical v1 commercialVersion mismatch');
        }
        fields.commercialVersion = 'MATCHED';
      } else {
        fields.commercialVersion = 'UNAVAILABLE_HISTORICAL';
      }
    }
    if (expectedContext.issuedAt !== undefined) {
      const expIso = normalizeTimestampStrict(expectedContext.issuedAt);
      if (issuedAtIso !== expIso) {
        throw new AgreementIntegrityError('ISSUED_AT_MISMATCH', 'Historical v1 issuedAt mismatch');
      }
      fields.issuedAt = 'MATCHED';
    }
  }

  const vals = Object.values(fields);
  const status: ContextVerificationStatus = vals.every(v => v === 'MATCHED')
    ? 'VERIFIED'
    : vals.every(v => v === 'NOT_SUPPLIED')
      ? 'NOT_CHECKED'
      : 'PARTIALLY_VERIFIED';

  return {
    schemaVersion: 1,
    integrityStatus: 'LEGACY_SNAPSHOT_WITHOUT_CHECKSUM',
    contextVerification: { status, fields },
    contextVerified: status === 'VERIFIED',
    snapshot: {
      schemaVersion: 1,
      agreementId: raw.agreementId,
      issuedAt: issuedAtIso,
      quotation: raw.quotation,
      company: raw.company ?? null,
      presentation: raw.presentation,
    },
  };
}

/**
 * Dual-version agreement snapshot reader.
 * - Validates safe JSON structure before accessing nested properties.
 * - Dispatches `schemaVersion === 1` to historical compatibility (`LEGACY_SNAPSHOT_WITHOUT_CHECKSUM`).
 * - Dispatches `schemaVersion === 2` to strict `verifyAgreementSnapshotV2()` (`SNAPSHOT_CHECKSUM_VERIFIED`).
 * - Rejects unsupported or ambiguous versions without silent upgrade or fallback.
 */
export function readAgreementSnapshot(
  snapshot: unknown,
  expectedContext?: AgreementRevisionContext,
): ReadAgreementSnapshotResult {
  assertSafeStoredJson(snapshot);
  if (!isPlainRecord(snapshot)) {
    throw new AgreementIntegrityError('INVALID_SNAPSHOT_STRUCTURE', 'Agreement snapshot must be a plain object');
  }
  const version = snapshot.schemaVersion;
  if (version === 1) {
    return readHistoricalSnapshotV1(snapshot, expectedContext);
  }
  if (version === 2) {
    return verifyAgreementSnapshotV2(snapshot, expectedContext);
  }
  throw new AgreementIntegrityError('UNSUPPORTED_SNAPSHOT_VERSION', `Unsupported agreement snapshot schemaVersion: ${String(version)}`);
}
