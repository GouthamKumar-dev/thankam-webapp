import {
  BadRequestException,
  ConflictException,
  HttpException,
  InternalServerErrorException,
  NotFoundException,
} from '@nestjs/common';
import { AgreementStatus, Prisma, QuotationSource, QuotationStatus } from '@prisma/client';
import {
  classifyAgreementLifecycle,
  evaluateAgreementOperationIntegrity,
  type AgreementIntegrityFailureCode,
  type AgreementIntegrityOperation,
  type AgreementLifecycleClassification,
  type AgreementOperationIntegrityResult,
  type TrustedAgreementRevisionRecord,
  type TrustedQuotationLifecycleState,
  type TrustedRevisionInventoryEntry,
} from './agreement-revision-integrity';
import { calculatePdfSha256 } from './agreement-snapshot-integrity';
import { readAgreementSnapshot } from './agreement-snapshot-reader';

export interface AgreementConflictResponseBody {
  statusCode: 409;
  code: AgreementIntegrityFailureCode;
  codes: AgreementIntegrityFailureCode[];
  message: string;
  operation: AgreementIntegrityOperation;
  classification: AgreementLifecycleClassification;
  verificationContext: 'PERSISTED_REVISION';
}

export class AgreementIntegrityConflictException extends ConflictException {
  readonly payload: AgreementConflictResponseBody;

  constructor(payload: AgreementConflictResponseBody) {
    super(payload);
    this.payload = payload;
  }
}

export class AgreementInfrastructureErrorException extends InternalServerErrorException {
  readonly payload: {
    statusCode: 500;
    code: 'AGREEMENT_INFRASTRUCTURE_ERROR';
    message: string;
  };

  constructor() {
    const payload = {
      statusCode: 500 as const,
      code: 'AGREEMENT_INFRASTRUCTURE_ERROR' as const,
      message: 'Agreement storage is temporarily unavailable.',
    };
    super(payload);
    this.payload = payload;
  }
}

export interface ConsistentQuotationQueryClient {
  quotation: {
    findFirst: (args: any) => Promise<any>;
  };
  agreementRevision: {
    findMany: (args: any) => Promise<any[]>;
    findFirst: (args: any) => Promise<any>;
  };
  setting?: {
    findUnique: (args: any) => Promise<any>;
  };
  $transaction?: <T>(
    fn: (tx: any) => Promise<T>,
    options?: {
      isolationLevel?: Prisma.TransactionIsolationLevel;
      maxWait?: number;
      timeout?: number;
    },
  ) => Promise<T>;
}

export type AuthoritativeQuotationLookup =
  | {
      kind: 'ADMIN_BY_ID';
      quotationId: string;
    }
  | {
      kind: 'CUSTOMER_PORTAL';
      quotationId: string;
      phoneOr: Prisma.QuotationWhereInput[];
    }
  | {
      kind: 'EMAIL_BY_ID';
      quotationId: string;
    };

export interface LoadedRevisionInventoryEntry extends TrustedRevisionInventoryEntry {
  issuedAt?: Date | string | null;
}

export interface InventoryConsistencyResult {
  consistent: boolean;
  failureCodes: AgreementIntegrityFailureCode[];
  matchedEntry: LoadedRevisionInventoryEntry | null;
}

export interface CapturedGenuineDraftInput {
  quotation: any;
  companySettingValue: Record<string, unknown> | null;
}

export interface ProtectedAdminHtmlResult {
  html: string;
  source: 'ISSUED_REVISION' | 'GENUINE_DRAFT_PREVIEW';
  agreementId: string | null;
  snapshotSchemaVersion: 1 | 2 | null;
  snapshotIntegrityStatus: string | null;
  verification: AgreementOperationIntegrityResult | null;
}

export interface ProtectedAdminPdfResult {
  buffer: Buffer;
  filename: string;
  source: 'ISSUED_REVISION' | 'GENUINE_DRAFT_PREVIEW';
  agreementId: string | null;
  verifiedPdfSha256: string | null;
  snapshotSchemaVersion: 1 | 2 | null;
  snapshotIntegrityStatus: string | null;
  verification: AgreementOperationIntegrityResult | null;
}

export interface ProtectedPortalHtmlResult {
  html: string;
  agreementId: string;
  commercialVersion: number;
  presentation: unknown;
  snapshotSchemaVersion: 1 | 2 | null;
  snapshotIntegrityStatus: string;
  verification: AgreementOperationIntegrityResult;
}

export interface ProtectedPortalPdfResult {
  buffer: Buffer;
  filename: string;
  agreementId: string;
  verifiedPdfSha256: string;
  snapshotSchemaVersion: 1 | 2 | null;
  snapshotIntegrityStatus: string;
  verification: AgreementOperationIntegrityResult;
}

export interface ProtectedEmailPdfResult {
  buffer: Buffer;
  filename: string;
  agreementId: string;
  verifiedPdfSha256: string;
  snapshotSchemaVersion: 1 | 2 | null;
  snapshotIntegrityStatus: string;
  verification: AgreementOperationIntegrityResult;
}

const FAILURE_CODE_PRIORITY: readonly AgreementIntegrityFailureCode[] = [
  'AGREEMENT_STATE_INCONSISTENT',
  'AGREEMENT_ACCEPTANCE_EVIDENCE_INCONSISTENT',
  'AGREEMENT_REVISION_INVENTORY_UNAVAILABLE',
  'AGREEMENT_HISTORICAL_ORIGINAL_MISSING',
  'AGREEMENT_REVISION_MISSING',
  'AGREEMENT_REVISION_OWNERSHIP_MISMATCH',
  'AGREEMENT_REVISION_IDENTITY_MISMATCH',
  'AGREEMENT_COMMERCIAL_VERSION_MISMATCH',
  'AGREEMENT_SNAPSHOT_MISSING',
  'AGREEMENT_SNAPSHOT_INVALID',
  'AGREEMENT_SNAPSHOT_VERSION_UNSUPPORTED',
  'AGREEMENT_SNAPSHOT_CONTEXT_INCOMPLETE',
  'AGREEMENT_SNAPSHOT_CONTEXT_MISMATCH',
  'AGREEMENT_SNAPSHOT_CHECKSUM_MISMATCH',
  'AGREEMENT_HTML_MISSING',
  'AGREEMENT_HTML_EMPTY',
  'AGREEMENT_HTML_CHECKSUM_MISSING',
  'AGREEMENT_HTML_CHECKSUM_MALFORMED',
  'AGREEMENT_HTML_CHECKSUM_MISMATCH',
  'AGREEMENT_PDF_MISSING',
  'AGREEMENT_PDF_EMPTY',
  'AGREEMENT_PDF_CHECKSUM_MISSING',
  'AGREEMENT_PDF_CHECKSUM_MALFORMED',
  'AGREEMENT_PDF_CHECKSUM_MISMATCH',
  'AGREEMENT_OPERATION_UNSUPPORTED',
];

const SANITIZED_FAILURE_MESSAGES: Record<AgreementIntegrityFailureCode, string> = {
  AGREEMENT_STATE_INCONSISTENT:
    'Issued agreement lifecycle state is inconsistent. Please contact the catering desk.',
  AGREEMENT_ACCEPTANCE_EVIDENCE_INCONSISTENT:
    'Accepted agreement metadata is inconsistent. Please contact the catering desk.',
  AGREEMENT_REVISION_INVENTORY_UNAVAILABLE:
    'Issued agreement revision history could not be verified. Please contact the catering desk.',
  AGREEMENT_HISTORICAL_ORIGINAL_MISSING:
    'The original issued agreement record is unavailable. Please contact the catering desk.',
  AGREEMENT_REVISION_MISSING:
    'No issued agreement revision exists for this quotation. Please contact the catering desk.',
  AGREEMENT_REVISION_OWNERSHIP_MISMATCH:
    'The issued agreement revision does not match the requested quotation.',
  AGREEMENT_REVISION_IDENTITY_MISMATCH:
    'The issued agreement revision identity does not match the authoritative agreement record.',
  AGREEMENT_COMMERCIAL_VERSION_MISMATCH:
    'The issued agreement commercial version is inconsistent with the agreement record.',
  AGREEMENT_SNAPSHOT_MISSING:
    'The issued agreement snapshot record is missing.',
  AGREEMENT_SNAPSHOT_INVALID:
    'The issued agreement snapshot record is invalid and cannot be served.',
  AGREEMENT_SNAPSHOT_VERSION_UNSUPPORTED:
    'The issued agreement snapshot schema version is not supported.',
  AGREEMENT_SNAPSHOT_CONTEXT_INCOMPLETE:
    'The issued agreement revision metadata is incomplete for snapshot verification.',
  AGREEMENT_SNAPSHOT_CONTEXT_MISMATCH:
    'The issued agreement snapshot does not match the authoritative revision metadata.',
  AGREEMENT_SNAPSHOT_CHECKSUM_MISMATCH:
    'The issued agreement snapshot failed integrity verification and cannot be served.',
  AGREEMENT_HTML_MISSING:
    'The original issued agreement HTML document is missing and will not be regenerated.',
  AGREEMENT_HTML_EMPTY:
    'The original issued agreement HTML document is empty and cannot be served.',
  AGREEMENT_HTML_CHECKSUM_MISSING:
    'The original issued agreement HTML checksum is missing and cannot be verified.',
  AGREEMENT_HTML_CHECKSUM_MALFORMED:
    'The original issued agreement HTML checksum is invalid.',
  AGREEMENT_HTML_CHECKSUM_MISMATCH:
    'The original issued agreement HTML document failed checksum verification and cannot be served.',
  AGREEMENT_PDF_MISSING:
    'The original issued agreement PDF document is missing and will not be regenerated.',
  AGREEMENT_PDF_EMPTY:
    'The original issued agreement PDF document is empty and cannot be served.',
  AGREEMENT_PDF_CHECKSUM_MISSING:
    'The original issued agreement PDF checksum is missing and cannot be verified.',
  AGREEMENT_PDF_CHECKSUM_MALFORMED:
    'The original issued agreement PDF checksum is invalid.',
  AGREEMENT_PDF_CHECKSUM_MISMATCH:
    'The original issued agreement PDF document failed checksum verification and cannot be served.',
  AGREEMENT_OPERATION_UNSUPPORTED:
    'This agreement operation is not supported for the current revision state.',
};

export const QUOTATION_LIFECYCLE_SELECT = {
  id: true,
  quotationNumber: true,
  status: true,
  source: true,
  isDeleted: true,
  agreementStatus: true,
  commercialVersion: true,
  activeAgreementId: true,
  acceptedAgreementId: true,
  acceptedCommercialVersion: true,
  acceptedByPhone: true,
  acceptedDocumentSha256: true,
  agreementAcceptedAt: true,
  agreementRejectReason: true,
  agreementUpdatedAt: true,
} as const;

const DRAFT_QUOTATION_INCLUDE = {
  sections: { orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }] },
  items: {
    orderBy: { sortOrder: 'asc' },
    include: {
      item: {
        include: {
          category: true,
        },
      },
    },
  },
  menu: true,
  createdBy: { select: { id: true, name: true, email: true } },
  referenceImages: {
    orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }],
    include: { asset: true },
  },
} as const;

export const REVISION_INVENTORY_SELECT = {
  id: true,
  quotationId: true,
  commercialVersion: true,
  issuedAt: true,
} as const;

export const REVISION_RECORD_SELECT = {
  id: true,
  quotationId: true,
  commercialVersion: true,
  snapshot: true,
  html: true,
  htmlSha256: true,
  pdf: true,
  pdfSha256: true,
  issuedAt: true,
} as const;

export function sanitizeAgreementPdfFilename(
  quotationNumber: string | null | undefined,
  prefix = 'Agreement',
): string {
  const safePrefix = String(prefix || 'Agreement')
    .replace(/[^A-Za-z0-9._-]/g, '_')
    .replace(/\.{2,}/g, '_');
  const raw = typeof quotationNumber === 'string' ? quotationNumber.trim() : '';
  const safeNumber = (raw || 'document')
    .replace(/[^A-Za-z0-9._-]/g, '_')
    .replace(/\.{2,}/g, '_');
  return `${safePrefix}-${safeNumber}.pdf`;
}

/**
 * E3-REV-01 & E3-REV-02: Explicit typed authoritative query builder.
 * Mandatory soft-deletion (`isDeleted: false`) and customer source filters
 * (`source: CUSTOMER_PORTAL`) cannot be overridden by callers.
 */
export function buildAuthoritativeQuotationWhere(
  lookup: AuthoritativeQuotationLookup,
): Prisma.QuotationWhereInput {
  if (!lookup.quotationId || typeof lookup.quotationId !== 'string' || !lookup.quotationId.trim()) {
    throw new NotFoundException('Quotation not found');
  }

  switch (lookup.kind) {
    case 'ADMIN_BY_ID':
    case 'EMAIL_BY_ID':
      return {
        id: lookup.quotationId,
        isDeleted: false,
      };
    case 'CUSTOMER_PORTAL':
      if (!Array.isArray(lookup.phoneOr) || lookup.phoneOr.length === 0) {
        throw new NotFoundException('Quotation not found');
      }
      return {
        id: lookup.quotationId,
        OR: lookup.phoneOr,
        source: QuotationSource.CUSTOMER_PORTAL,
        isDeleted: false,
      };
  }
}

function normalizeIsoTimestamp(value: Date | string | null | undefined): string | null {
  if (value === null || value === undefined) return null;
  const parsed = value instanceof Date ? value : new Date(value);
  return Number.isNaN(parsed.getTime()) ? null : parsed.toISOString();
}

function pickPrimaryFailureCode(
  codes: readonly AgreementIntegrityFailureCode[],
): AgreementIntegrityFailureCode {
  for (const code of FAILURE_CODE_PRIORITY) {
    if (codes.includes(code)) return code;
  }
  return 'AGREEMENT_STATE_INCONSISTENT';
}

export function buildIntegrityConflictException(args: {
  operation: AgreementIntegrityOperation;
  classification: AgreementLifecycleClassification;
  failureCodes: readonly AgreementIntegrityFailureCode[];
  customMessage?: string;
}): AgreementIntegrityConflictException {
  const deduped = Array.from(new Set(args.failureCodes));
  const codes =
    deduped.length > 0 ? deduped : (['AGREEMENT_STATE_INCONSISTENT'] as AgreementIntegrityFailureCode[]);
  const primaryCode = pickPrimaryFailureCode(codes);
  return new AgreementIntegrityConflictException({
    statusCode: 409,
    code: primaryCode,
    codes,
    message: args.customMessage ?? SANITIZED_FAILURE_MESSAGES[primaryCode],
    operation: args.operation,
    classification: args.classification,
    verificationContext: 'PERSISTED_REVISION',
  });
}

export function mapIntegrityFailureToHttpConflict(
  result: AgreementOperationIntegrityResult,
  overrideMessage?: string,
): AgreementIntegrityConflictException {
  const codes =
    result.eligibility.failureCodes.length > 0
      ? result.eligibility.failureCodes
      : result.lifecycle.failureCodes;
  return buildIntegrityConflictException({
    operation: result.operation as AgreementIntegrityOperation,
    classification: result.lifecycle.classification,
    failureCodes: codes,
    customMessage: overrideMessage,
  });
}

/**
 * Translates unexpected database/connection/programming errors into a controlled
 * HTTP 500 server error without masking HTTP exceptions (400/404/409) as conflicts
 * and without leaking Prisma errors, SQL, connection details, or stack traces.
 */
export function rethrowControlledInfrastructureError(err: unknown): never {
  if (err instanceof HttpException) {
    throw err;
  }
  throw new AgreementInfrastructureErrorException();
}

/**
 * Executes authoritative retrieval within a `RepeatableRead` database snapshot
 * when `$transaction` is supported by the client (`PrismaClient` / `PrismaService`).
 *
 * When invoked with an already-open `Prisma.TransactionClient` (which omits
 * `$transaction`, such as rollback-only PostgreSQL integration tests), executes
 * directly on that client; in that case the caller is responsible for having
 * established an appropriate transaction isolation boundary.
 */
export async function runConsistentRead<T>(
  prisma: ConsistentQuotationQueryClient,
  fn: (db: ConsistentQuotationQueryClient) => Promise<T>,
): Promise<T> {
  try {
    if (typeof prisma.$transaction === 'function') {
      return await prisma.$transaction((tx) => fn(tx), {
        isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead,
        maxWait: 5000,
        timeout: 10000,
      });
    }
    return await fn(prisma);
  } catch (err) {
    return rethrowControlledInfrastructureError(err);
  }
}

/**
 * E2-OBS-09: verifies full consistency between the complete revision inventory
 * rows and the loaded revision record (unique ID, quotationId, commercialVersion,
 * and normalized issuedAt timestamp).
 */
export function validateInventoryRecordConsistency(
  inventory: { revisions: LoadedRevisionInventoryEntry[] },
  expectedRevisionId: string | null,
  revision: TrustedAgreementRevisionRecord | null,
): InventoryConsistencyResult {
  const seenIds = new Set<string>();
  for (const entry of inventory.revisions) {
    if (!entry.id || seenIds.has(entry.id)) {
      return {
        consistent: false,
        failureCodes: ['AGREEMENT_STATE_INCONSISTENT'],
        matchedEntry: null,
      };
    }
    seenIds.add(entry.id);
  }

  if (!expectedRevisionId) {
    return { consistent: true, failureCodes: [], matchedEntry: null };
  }

  const matches = inventory.revisions.filter((entry) => entry.id === expectedRevisionId);
  if (matches.length !== 1) {
    return {
      consistent: false,
      failureCodes: ['AGREEMENT_STATE_INCONSISTENT'],
      matchedEntry: null,
    };
  }
  const matchedEntry = matches[0];

  if (!revision) {
    return {
      consistent: false,
      failureCodes: ['AGREEMENT_REVISION_MISSING'],
      matchedEntry,
    };
  }

  if (
    matchedEntry.id !== revision.id ||
    matchedEntry.quotationId !== revision.quotationId ||
    matchedEntry.commercialVersion !== revision.commercialVersion
  ) {
    return {
      consistent: false,
      failureCodes: ['AGREEMENT_STATE_INCONSISTENT'],
      matchedEntry,
    };
  }

  const entryIso = normalizeIsoTimestamp(matchedEntry.issuedAt ?? null);
  const revIso = normalizeIsoTimestamp(revision.issuedAt ?? null);
  if (!entryIso || !revIso || entryIso !== revIso) {
    return {
      consistent: false,
      failureCodes: ['AGREEMENT_STATE_INCONSISTENT'],
      matchedEntry,
    };
  }

  return {
    consistent: true,
    failureCodes: [],
    matchedEntry,
  };
}

export function toLifecycleQuotation(row: any): TrustedQuotationLifecycleState {
  return {
    id: row.id,
    agreementStatus: row.agreementStatus,
    commercialVersion: row.commercialVersion,
    activeAgreementId: row.activeAgreementId,
    acceptedAgreementId: row.acceptedAgreementId,
    acceptedCommercialVersion: row.acceptedCommercialVersion,
    acceptedByPhone: row.acceptedByPhone,
    acceptedDocumentSha256: row.acceptedDocumentSha256,
    agreementAcceptedAt: row.agreementAcceptedAt,
    agreementRejectReason: row.agreementRejectReason,
    agreementUpdatedAt: row.agreementUpdatedAt,
  };
}

export function toInventoryEntries(rows: any[]): LoadedRevisionInventoryEntry[] {
  return rows.map((row) => ({
    id: row.id,
    quotationId: row.quotationId,
    commercialVersion: row.commercialVersion,
    issuedAt: row.issuedAt,
  }));
}

export function toRevisionRecord(row: any | null): TrustedAgreementRevisionRecord | null {
  if (!row) return null;
  return {
    id: row.id,
    quotationId: row.quotationId,
    commercialVersion: row.commercialVersion,
    issuedAt: row.issuedAt,
    snapshot: row.snapshot,
    html: row.html,
    htmlSha256: row.htmlSha256,
    pdf: row.pdf,
    pdfSha256: row.pdfSha256,
  };
}

function detachDraftRenderInput(
  fullQuotation: any,
  companySettingValue: unknown,
): CapturedGenuineDraftInput {
  const detachPlain = (val: unknown): any => {
    if (val === null || val === undefined || typeof val !== 'object') return val;
    if (val instanceof Date) return new Date(val.getTime());
    if (Array.isArray(val)) return val.map(detachPlain);
    // Preserve Decimal/value-object instances by keeping primitive coercion helpers while detaching plain records.
    if (Object.getPrototypeOf(val) !== Object.prototype && typeof (val as any).toFixed === 'function') {
      return (val as any).toString();
    }
    const copy: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(val as Record<string, unknown>)) {
      copy[k] = detachPlain(v);
    }
    return copy;
  };

  return {
    quotation: detachPlain(fullQuotation),
    companySettingValue:
      companySettingValue && typeof companySettingValue === 'object'
        ? (detachPlain(companySettingValue) as Record<string, unknown>)
        : null,
  };
}

function cloneAndVerifyPdfOwnership(revision: TrustedAgreementRevisionRecord): {
  buffer: Buffer;
  sha256: string;
} {
  const rawPdf = revision.pdf as Uint8Array;
  const copy = Buffer.from(
    Uint8Array.from(
      new Uint8Array(rawPdf.buffer, rawPdf.byteOffset, rawPdf.byteLength),
    ),
  );
  const digest = calculatePdfSha256(copy);
  if (!revision.pdfSha256 || digest !== revision.pdfSha256) {
    throw buildIntegrityConflictException({
      operation: 'RETRIEVE_PDF',
      classification: 'ISSUED_REVISION_PRESENT',
      failureCodes: ['AGREEMENT_PDF_CHECKSUM_MISMATCH'],
    });
  }
  return { buffer: copy, sha256: digest };
}

async function loadConsistentQuotationAndInventory(
  db: ConsistentQuotationQueryClient,
  lookup: AuthoritativeQuotationLookup,
): Promise<{
  rawQuotation: any;
  quotation: TrustedQuotationLifecycleState;
  inventory: {
    totalRevisions: number;
    revisions: LoadedRevisionInventoryEntry[];
    isComplete: boolean;
  };
}> {
  const where = buildAuthoritativeQuotationWhere(lookup);
  const rawQuotation = await db.quotation.findFirst({
    where,
    select: QUOTATION_LIFECYCLE_SELECT,
  });

  if (!rawQuotation || rawQuotation.isDeleted === true) {
    throw new NotFoundException('Quotation not found');
  }
  if (lookup.kind === 'CUSTOMER_PORTAL' && rawQuotation.source !== QuotationSource.CUSTOMER_PORTAL) {
    throw new NotFoundException('Quotation not found');
  }

  // E3-REV-04: Never catch and mask database/inventory query exceptions as HTTP 409 conflicts.
  const revisionRows = await db.agreementRevision.findMany({
    where: { quotationId: rawQuotation.id },
    orderBy: [{ issuedAt: 'asc' }, { id: 'asc' }],
    select: REVISION_INVENTORY_SELECT,
  });

  const inventory = {
    totalRevisions: revisionRows.length,
    revisions: toInventoryEntries(revisionRows),
    isComplete: true,
  };

  return {
    rawQuotation,
    quotation: toLifecycleQuotation(rawQuotation),
    inventory,
  };
}

async function loadVerifiedPersistedRevision(args: {
  db: ConsistentQuotationQueryClient;
  quotation: TrustedQuotationLifecycleState;
  inventory: {
    totalRevisions: number;
    revisions: LoadedRevisionInventoryEntry[];
    isComplete: boolean;
  };
  operation: AgreementIntegrityOperation;
  selectedRevisionId: string | null;
  submittedContext?: { agreementId?: string | null; commercialVersion?: number | null };
}): Promise<{
  revision: TrustedAgreementRevisionRecord;
  integrity: AgreementOperationIntegrityResult;
}> {
  if (!args.selectedRevisionId) {
    const res = evaluateAgreementOperationIntegrity({
      operation: args.operation,
      quotation: args.quotation,
      revisionInventory: args.inventory,
      revision: null,
      submittedContext: args.submittedContext,
    });
    throw mapIntegrityFailureToHttpConflict(res);
  }

  const revRow = await args.db.agreementRevision.findFirst({
    where: {
      id: args.selectedRevisionId,
      quotationId: args.quotation.id,
    },
    select: REVISION_RECORD_SELECT,
  });
  const revision = toRevisionRecord(revRow);

  const invCheck = validateInventoryRecordConsistency(
    args.inventory,
    args.selectedRevisionId,
    revision,
  );
  if (!invCheck.consistent || !revision) {
    throw buildIntegrityConflictException({
      operation: args.operation,
      classification: revision ? 'INCONSISTENT_AGREEMENT_STATE' : 'MISSING_HISTORICAL_ORIGINAL',
      failureCodes: invCheck.failureCodes,
    });
  }

  const integrity = evaluateAgreementOperationIntegrity({
    operation: args.operation,
    quotation: args.quotation,
    revisionInventory: args.inventory,
    revision,
    submittedContext: args.submittedContext,
  });

  if (!integrity.eligibility.permitted) {
    throw mapIntegrityFailureToHttpConflict(integrity);
  }

  return { revision, integrity };
}

async function captureGenuineDraftWithinRead(
  db: ConsistentQuotationQueryClient,
  quotationId: string,
): Promise<CapturedGenuineDraftInput> {
  const fullQuotation = await db.quotation.findFirst({
    where: { id: quotationId, isDeleted: false },
    include: DRAFT_QUOTATION_INCLUDE,
  });
  if (!fullQuotation || fullQuotation.isDeleted === true) {
    throw new NotFoundException('Quotation not found');
  }
  const settingRow = db.setting
    ? await db.setting.findUnique({
        where: { key: 'company' },
        select: { value: true },
      })
    : null;
  return detachDraftRenderInput(fullQuotation, settingRow?.value ?? null);
}

export async function retrieveProtectedAdminAgreementHtml(
  prisma: ConsistentQuotationQueryClient,
  quotationId: string,
  renderGenuineDraft: (captured: CapturedGenuineDraftInput) => Promise<{ html: string }>,
): Promise<ProtectedAdminHtmlResult> {
  const step = await runConsistentRead(prisma, async (db) => {
    const { quotation, inventory } = await loadConsistentQuotationAndInventory(db, {
      kind: 'ADMIN_BY_ID',
      quotationId,
    });
    const lifecycle = classifyAgreementLifecycle(quotation, inventory);

    if (lifecycle.classification === 'GENUINE_DRAFT_PREVIEW') {
      const draftCheck = evaluateAgreementOperationIntegrity({
        operation: 'RETRIEVE_HTML',
        quotation,
        revisionInventory: inventory,
        revision: null,
      });
      if (!draftCheck.eligibility.draftPreviewEligible) {
        throw mapIntegrityFailureToHttpConflict(draftCheck);
      }
      // E3-REV-03: Capture genuine draft render input inside the same consistent read.
      const capturedDraft = await captureGenuineDraftWithinRead(db, quotationId);
      return {
        kind: 'DRAFT' as const,
        capturedDraft,
      };
    }

    if (lifecycle.classification !== 'ISSUED_REVISION_PRESENT') {
      const failRes = evaluateAgreementOperationIntegrity({
        operation: 'RETRIEVE_HTML',
        quotation,
        revisionInventory: inventory,
        revision: null,
      });
      throw mapIntegrityFailureToHttpConflict(failRes);
    }

    const { revision, integrity } = await loadVerifiedPersistedRevision({
      db,
      quotation,
      inventory,
      operation: 'RETRIEVE_HTML',
      selectedRevisionId: lifecycle.selectedRevisionId,
    });

    return {
      kind: 'ISSUED' as const,
      result: {
        html: revision.html as string,
        source: 'ISSUED_REVISION' as const,
        agreementId: revision.id,
        snapshotSchemaVersion: integrity.snapshot.schemaVersion,
        snapshotIntegrityStatus: integrity.snapshot.status,
        verification: integrity,
      },
    };
  });

  if (step.kind === 'ISSUED') {
    return step.result;
  }

  const draft = await renderGenuineDraft(step.capturedDraft);
  return {
    html: draft.html,
    source: 'GENUINE_DRAFT_PREVIEW',
    agreementId: null,
    snapshotSchemaVersion: null,
    snapshotIntegrityStatus: null,
    verification: null,
  };
}

export async function retrieveProtectedAdminAgreementPdf(
  prisma: ConsistentQuotationQueryClient,
  quotationId: string,
  renderGenuineDraft: (
    captured: CapturedGenuineDraftInput,
  ) => Promise<{ buffer: Buffer; filename: string }>,
): Promise<ProtectedAdminPdfResult> {
  const step = await runConsistentRead(prisma, async (db) => {
    const { rawQuotation, quotation, inventory } = await loadConsistentQuotationAndInventory(db, {
      kind: 'ADMIN_BY_ID',
      quotationId,
    });
    const lifecycle = classifyAgreementLifecycle(quotation, inventory);

    if (lifecycle.classification === 'GENUINE_DRAFT_PREVIEW') {
      const draftCheck = evaluateAgreementOperationIntegrity({
        operation: 'RETRIEVE_PDF',
        quotation,
        revisionInventory: inventory,
        revision: null,
      });
      if (!draftCheck.eligibility.draftPreviewEligible) {
        throw mapIntegrityFailureToHttpConflict(draftCheck);
      }
      // E3-REV-03: Capture genuine draft render input inside the same consistent read.
      const capturedDraft = await captureGenuineDraftWithinRead(db, quotationId);
      return {
        kind: 'DRAFT' as const,
        quotationNumber: rawQuotation.quotationNumber as string,
        capturedDraft,
      };
    }

    if (lifecycle.classification !== 'ISSUED_REVISION_PRESENT') {
      const failRes = evaluateAgreementOperationIntegrity({
        operation: 'RETRIEVE_PDF',
        quotation,
        revisionInventory: inventory,
        revision: null,
      });
      throw mapIntegrityFailureToHttpConflict(failRes);
    }

    const { revision, integrity } = await loadVerifiedPersistedRevision({
      db,
      quotation,
      inventory,
      operation: 'RETRIEVE_PDF',
      selectedRevisionId: lifecycle.selectedRevisionId,
    });

    const ownedPdf = cloneAndVerifyPdfOwnership(revision);
    return {
      kind: 'ISSUED' as const,
      result: {
        buffer: ownedPdf.buffer,
        filename: sanitizeAgreementPdfFilename(rawQuotation.quotationNumber, 'Agreement'),
        source: 'ISSUED_REVISION' as const,
        agreementId: revision.id,
        verifiedPdfSha256: ownedPdf.sha256,
        snapshotSchemaVersion: integrity.snapshot.schemaVersion,
        snapshotIntegrityStatus: integrity.snapshot.status,
        verification: integrity,
      },
    };
  });

  if (step.kind === 'ISSUED') {
    return step.result;
  }

  const draft = await renderGenuineDraft(step.capturedDraft);
  return {
    buffer: draft.buffer,
    filename: sanitizeAgreementPdfFilename(step.quotationNumber, 'Agreement'),
    source: 'GENUINE_DRAFT_PREVIEW',
    agreementId: null,
    verifiedPdfSha256: calculatePdfSha256(draft.buffer),
    snapshotSchemaVersion: null,
    snapshotIntegrityStatus: null,
    verification: null,
  };
}

export async function retrieveProtectedPortalAgreementHtml(
  prisma: ConsistentQuotationQueryClient,
  phoneOr: Prisma.QuotationWhereInput[],
  quotationId: string,
): Promise<ProtectedPortalHtmlResult> {
  return runConsistentRead(prisma, async (db) => {
    // E3-REV-01 & E3-REV-02: Ownership + source:CUSTOMER_PORTAL + isDeleted:false BEFORE diagnostics.
    const { rawQuotation, quotation, inventory } = await loadConsistentQuotationAndInventory(db, {
      kind: 'CUSTOMER_PORTAL',
      quotationId,
      phoneOr,
    });
    const lifecycle = classifyAgreementLifecycle(quotation, inventory);

    if (lifecycle.classification === 'INCONSISTENT_AGREEMENT_STATE') {
      const failRes = evaluateAgreementOperationIntegrity({
        operation: 'RETRIEVE_HTML',
        quotation,
        revisionInventory: inventory,
        revision: null,
      });
      throw mapIntegrityFailureToHttpConflict(failRes);
    }

    if (rawQuotation.status !== QuotationStatus.FINALIZED) {
      throw new BadRequestException('Agreement will be available after quotation finalization');
    }

    if (rawQuotation.agreementStatus === AgreementStatus.NOT_INITIATED) {
      throw new BadRequestException('Agreement has not been initiated by admin yet');
    }

    if (lifecycle.classification !== 'ISSUED_REVISION_PRESENT') {
      const failRes = evaluateAgreementOperationIntegrity({
        operation: 'RETRIEVE_HTML',
        quotation,
        revisionInventory: inventory,
        revision: null,
      });
      throw mapIntegrityFailureToHttpConflict(failRes);
    }

    const { revision, integrity } = await loadVerifiedPersistedRevision({
      db,
      quotation,
      inventory,
      operation: 'RETRIEVE_HTML',
      selectedRevisionId: lifecycle.selectedRevisionId,
    });

    const issuedIso = normalizeIsoTimestamp(revision.issuedAt ?? null) ?? '';
    let snapResult: ReturnType<typeof readAgreementSnapshot>;
    try {
      snapResult = readAgreementSnapshot(revision.snapshot, {
        agreementId: revision.id,
        quotationId: revision.quotationId,
        commercialVersion: revision.commercialVersion,
        issuedAt: issuedIso,
      });
    } catch {
      throw buildIntegrityConflictException({
        operation: 'RETRIEVE_HTML',
        classification: lifecycle.classification,
        failureCodes: ['AGREEMENT_SNAPSHOT_INVALID'],
      });
    }

    const verifiedPresentation =
      snapResult.schemaVersion === 1
        ? snapResult.snapshot.presentation
        : snapResult.payload.presentation;

    return {
      html: revision.html as string,
      agreementId: revision.id,
      commercialVersion: revision.commercialVersion,
      presentation: verifiedPresentation,
      snapshotSchemaVersion: integrity.snapshot.schemaVersion,
      snapshotIntegrityStatus: integrity.snapshot.status,
      verification: integrity,
    };
  });
}

export async function retrieveProtectedPortalAgreementPdf(
  prisma: ConsistentQuotationQueryClient,
  phoneOr: Prisma.QuotationWhereInput[],
  quotationId: string,
): Promise<ProtectedPortalPdfResult> {
  return runConsistentRead(prisma, async (db) => {
    // E3-REV-01 & E3-REV-02: Ownership + source:CUSTOMER_PORTAL + isDeleted:false BEFORE diagnostics.
    const { rawQuotation, quotation, inventory } = await loadConsistentQuotationAndInventory(db, {
      kind: 'CUSTOMER_PORTAL',
      quotationId,
      phoneOr,
    });
    const lifecycle = classifyAgreementLifecycle(quotation, inventory);

    if (lifecycle.classification === 'INCONSISTENT_AGREEMENT_STATE') {
      const failRes = evaluateAgreementOperationIntegrity({
        operation: 'RETRIEVE_PDF',
        quotation,
        revisionInventory: inventory,
        revision: null,
      });
      throw mapIntegrityFailureToHttpConflict(failRes);
    }

    if (rawQuotation.status !== QuotationStatus.FINALIZED) {
      throw new BadRequestException('Agreement will be available after quotation finalization');
    }

    if (rawQuotation.agreementStatus === AgreementStatus.NOT_INITIATED) {
      throw new BadRequestException('Agreement has not been initiated by admin yet');
    }

    if (lifecycle.classification !== 'ISSUED_REVISION_PRESENT') {
      const failRes = evaluateAgreementOperationIntegrity({
        operation: 'RETRIEVE_PDF',
        quotation,
        revisionInventory: inventory,
        revision: null,
      });
      throw mapIntegrityFailureToHttpConflict(failRes);
    }

    const { revision, integrity } = await loadVerifiedPersistedRevision({
      db,
      quotation,
      inventory,
      operation: 'RETRIEVE_PDF',
      selectedRevisionId: lifecycle.selectedRevisionId,
    });

    const ownedPdf = cloneAndVerifyPdfOwnership(revision);
    return {
      buffer: ownedPdf.buffer,
      filename: sanitizeAgreementPdfFilename(rawQuotation.quotationNumber, 'Agreement'),
      agreementId: revision.id,
      verifiedPdfSha256: ownedPdf.sha256,
      snapshotSchemaVersion: integrity.snapshot.schemaVersion,
      snapshotIntegrityStatus: integrity.snapshot.status,
      verification: integrity,
    };
  });
}

export async function retrieveProtectedAgreementEmailPdf(
  prisma: ConsistentQuotationQueryClient,
  quotationId: string,
  intendedAgreementId: string | null | undefined,
): Promise<ProtectedEmailPdfResult> {
  if (!intendedAgreementId || typeof intendedAgreementId !== 'string' || !intendedAgreementId.trim()) {
    throw buildIntegrityConflictException({
      operation: 'EMAIL_PDF',
      classification: 'MISSING_HISTORICAL_ORIGINAL',
      failureCodes: ['AGREEMENT_REVISION_MISSING'],
      customMessage:
        'Protected agreement email delivery requires an explicit intended agreement revision identity.',
    });
  }

  return runConsistentRead(prisma, async (db) => {
    const { rawQuotation, quotation, inventory } = await loadConsistentQuotationAndInventory(db, {
      kind: 'EMAIL_BY_ID',
      quotationId,
    });
    const lifecycle = classifyAgreementLifecycle(quotation, inventory);

    if (lifecycle.classification !== 'ISSUED_REVISION_PRESENT') {
      const failRes = evaluateAgreementOperationIntegrity({
        operation: 'EMAIL_PDF',
        quotation,
        revisionInventory: inventory,
        revision: null,
      });
      throw mapIntegrityFailureToHttpConflict(failRes);
    }

    if (lifecycle.selectedRevisionId !== intendedAgreementId) {
      throw buildIntegrityConflictException({
        operation: 'EMAIL_PDF',
        classification: lifecycle.classification,
        failureCodes: ['AGREEMENT_REVISION_IDENTITY_MISMATCH'],
        customMessage:
          'Intended agreement revision is no longer the authoritative revision for email delivery.',
      });
    }

    const { revision, integrity } = await loadVerifiedPersistedRevision({
      db,
      quotation,
      inventory,
      operation: 'EMAIL_PDF',
      selectedRevisionId: intendedAgreementId,
      submittedContext: { agreementId: intendedAgreementId },
    });

    const ownedPdf = cloneAndVerifyPdfOwnership(revision);
    return {
      buffer: ownedPdf.buffer,
      filename: sanitizeAgreementPdfFilename(rawQuotation.quotationNumber, 'Agreement'),
      agreementId: revision.id,
      verifiedPdfSha256: ownedPdf.sha256,
      snapshotSchemaVersion: integrity.snapshot.schemaVersion,
      snapshotIntegrityStatus: integrity.snapshot.status,
      verification: integrity,
    };
  });
}
