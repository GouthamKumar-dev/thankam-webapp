import {
  BadRequestException,
  ConflictException,
  HttpException,
  NotFoundException,
} from '@nestjs/common';
import {
  AgreementStatus,
  Prisma,
  QuotationSource,
  QuotationStatus,
} from '@prisma/client';
import {
  classifyAgreementLifecycle,
  evaluateAgreementOperationIntegrity,
  type AgreementOperationIntegrityResult,
  type TrustedAgreementRevisionRecord,
} from './agreement-revision-integrity';
import {
  AgreementInfrastructureErrorException,
  QUOTATION_LIFECYCLE_SELECT,
  REVISION_INVENTORY_SELECT,
  REVISION_RECORD_SELECT,
  buildAuthoritativeQuotationWhere,
  buildIntegrityConflictException,
  mapIntegrityFailureToHttpConflict,
  rethrowControlledInfrastructureError,
  toInventoryEntries,
  toLifecycleQuotation,
  toRevisionRecord,
  validateInventoryRecordConsistency,
} from './agreement-revision-retrieval';
import type { DocumentCompatibilityValidator } from './agreement-protected-initiation';

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_SAFE_INT32 = 2147483647;

export interface ConsistentQuotationResponseWriteClient {
  quotation: {
    findFirst: (args: any) => Promise<any>;
    update: (args: any) => Promise<any>;
  };
  agreementRevision: {
    findMany: (args: any) => Promise<any[]>;
    findFirst: (args: any) => Promise<any>;
  };
  $queryRaw?: (query: TemplateStringsArray, ...values: unknown[]) => Promise<unknown>;
  $transaction?: <T>(
    fn: (tx: any) => Promise<T>,
    options?: {
      isolationLevel?: Prisma.TransactionIsolationLevel;
      maxWait?: number;
      timeout?: number;
    },
  ) => Promise<T>;
}

export interface ProtectedAcceptanceRequestInput {
  quotationId: string;
  customerPhone: string;
  agreementId: unknown;
  commercialVersion: unknown;
}

export interface ProtectedRejectionRequestInput extends ProtectedAcceptanceRequestInput {
  reason: unknown;
}

export interface OwnedValidatedResponseInput {
  readonly action: 'ACCEPT' | 'REJECT';
  readonly quotationId: string;
  readonly customerPhone: string;
  readonly phoneOr: Prisma.QuotationWhereInput[];
  readonly agreementId: string;
  readonly commercialVersion: number;
  readonly trimmedReason: string | null;
}

export interface ProtectedResponseCommitResult {
  readonly id: string;
  readonly quotationNumber: string;
  readonly customerPhone: string;
  readonly agreementStatus: AgreementStatus;
  readonly activeAgreementId: string;
  readonly acceptedAgreementId: string | null;
  readonly commercialVersion: number;
  readonly acceptedCommercialVersion: number | null;
  readonly acceptedByPhone: string | null;
  readonly acceptedDocumentSha256: string | null;
  readonly agreementAcceptedAt: Date | null;
  readonly agreementRejectReason: string | null;
  readonly verifiedHtmlSha256: string;
  readonly verifiedPdfSha256: string;
  readonly snapshotSchemaVersion: 1 | 2 | null;
  readonly snapshotIntegrityStatus: string;
  readonly verification: AgreementOperationIntegrityResult;
}

const RESPONSE_QUOTATION_SELECT = {
  ...QUOTATION_LIFECYCLE_SELECT,
  customerPhone: true,
  updatedAt: true,
  reviewVersion: true,
  requestStatus: true,
  presentationSchemaVersion: true,
  items: {
    select: {
      pricingKind: true,
      pricingGroupId: true,
      groupPricingMode: true,
    },
  },
} as const;

export function normalizePortalPhone(phone: unknown): string {
  if (typeof phone !== 'string') {
    throw new NotFoundException('Quotation not found');
  }
  const digits = phone.replace(/\D/g, '');
  const normalized = digits.length > 10 ? digits.slice(-10) : digits;
  if (!/^\d{10}$/.test(normalized)) {
    throw new NotFoundException('Quotation not found');
  }
  return normalized;
}

export function buildCustomerPhoneWhere(normalizedPhone: string): Prisma.QuotationWhereInput[] {
  return [{ customerPhone: normalizedPhone }, { customerPhone: { endsWith: normalizedPhone } }];
}

function isPlainInputRecord(value: unknown): value is Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

/**
 * Normalizes and validates caller response inputs synchronously before any database I/O,
 * neutralizing getter-backed or prototype-polluted inputs and enforcing strict UUID + positive integer rules.
 */
export function establishOwnedValidatedResponseInput(
  action: 'ACCEPT' | 'REJECT',
  raw: ProtectedAcceptanceRequestInput | ProtectedRejectionRequestInput,
): OwnedValidatedResponseInput {
  if (!isPlainInputRecord(raw)) {
    throw new BadRequestException('Invalid agreement response payload');
  }

  const normalizedPhone = normalizePortalPhone(raw.customerPhone);
  const quotationId = typeof raw.quotationId === 'string' ? raw.quotationId : '';
  if (!quotationId.trim()) {
    throw new NotFoundException('Quotation not found');
  }

  const agreementId = raw.agreementId;
  if (
    typeof agreementId !== 'string' ||
    agreementId.length !== 36 ||
    !UUID_REGEX.test(agreementId)
  ) {
    throw new BadRequestException('Valid agreementId UUID is required');
  }

  const commercialVersion = raw.commercialVersion;
  if (
    typeof commercialVersion !== 'number' ||
    !Number.isFinite(commercialVersion) ||
    !Number.isInteger(commercialVersion) ||
    commercialVersion < 1 ||
    commercialVersion > MAX_SAFE_INT32
  ) {
    throw new BadRequestException('Valid positive integer commercialVersion is required');
  }

  let trimmedReason: string | null = null;
  if (action === 'REJECT') {
    const rawReason = (raw as ProtectedRejectionRequestInput).reason;
    if (typeof rawReason !== 'string') {
      throw new BadRequestException('Rejection reason is required');
    }
    const clean = rawReason.trim();
    if (clean.length < 3) {
      throw new BadRequestException('Rejection reason must be at least 3 characters');
    }
    trimmedReason = clean;
  }

  return Object.freeze({
    action,
    quotationId,
    customerPhone: normalizedPhone,
    phoneOr: buildCustomerPhoneWhere(normalizedPhone),
    agreementId,
    commercialVersion,
    trimmedReason,
  });
}

/**
 * E44-F05: Deeply clones stored JSON snapshot values onto fresh locally owned
 * containers while preserving exact JavaScript primitive types and key presence
 * (without silent JSON.stringify/JSON.parse coercion or Date/undefined normalization).
 */
function cloneOwnedSnapshotJson(value: unknown, seen = new WeakSet<object>()): unknown {
  if (value === null || typeof value !== 'object') {
    return value;
  }
  if (seen.has(value)) {
    throw new BadRequestException('Cyclic snapshot structure is invalid');
  }
  if (Array.isArray(value)) {
    seen.add(value);
    const arrCopy = value.map((entry) => cloneOwnedSnapshotJson(entry, seen));
    seen.delete(value);
    return arrCopy;
  }
  const proto = Object.getPrototypeOf(value);
  if (proto !== Object.prototype && proto !== null) {
    return value;
  }
  seen.add(value);
  const out: Record<string, unknown> = {};
  for (const key of Object.keys(value)) {
    const desc = Object.getOwnPropertyDescriptor(value, key);
    if (!desc) continue;
    Object.defineProperty(out, key, {
      value: cloneOwnedSnapshotJson(desc.value, seen),
      enumerable: true,
      writable: true,
      configurable: true,
    });
  }
  seen.delete(value);
  return out;
}

function cloneOwnedRevisionBytes(
  revRow: any,
): TrustedAgreementRevisionRecord | null {
  const base = toRevisionRecord(revRow);
  if (!base) return null;
  const clonedPdf =
    base.pdf instanceof Uint8Array
      ? Buffer.from(
          Uint8Array.from(
            new Uint8Array(base.pdf.buffer, base.pdf.byteOffset, base.pdf.byteLength),
          ),
        )
      : base.pdf;
  return {
    id: String(base.id),
    quotationId: String(base.quotationId),
    commercialVersion: Number(base.commercialVersion),
    issuedAt:
      base.issuedAt instanceof Date
        ? new Date(base.issuedAt.getTime())
        : base.issuedAt,
    snapshot: cloneOwnedSnapshotJson(base.snapshot),
    html: typeof base.html === 'string' ? String(base.html) : base.html,
    htmlSha256:
      typeof base.htmlSha256 === 'string' ? String(base.htmlSha256) : base.htmlSha256,
    pdf: clonedPdf,
    pdfSha256:
      typeof base.pdfSha256 === 'string' ? String(base.pdfSha256) : base.pdfSha256,
  };
}

function mapResponsePersistenceError(err: unknown): never {
  if (err instanceof HttpException) {
    throw err;
  }
  if (err instanceof Prisma.PrismaClientKnownRequestError) {
    const rawPgCode = String((err.meta as any)?.code ?? '');
    if (err.code === 'P2025' || err.code === 'P2034' || (err.code === 'P2010' && rawPgCode === '40001')) {
      throw new ConflictException({
        statusCode: 409,
        code: 'STALE_AGREEMENT',
        message: 'This agreement has changed. Please review the latest agreement before responding.',
      });
    }
  }
  if (err instanceof Error && /could not serialize access/i.test(err.message)) {
    throw new ConflictException({
      statusCode: 409,
      code: 'STALE_AGREEMENT',
      message: 'This agreement has changed. Please review the latest agreement before responding.',
    });
  }
  return rethrowControlledInfrastructureError(err);
}

/**
 * Verifies authoritative customer ownership, compatibility, complete revision inventory,
 * lifecycle consistency, exact viewed UUID & commercialVersion binding, applicable V1/V2
 * snapshot integrity, and both original HTML + PDF artifacts inside a consistent DB client.
 */
async function executeProtectedResponseInsideTransaction(args: {
  tx: ConsistentQuotationResponseWriteClient;
  owned: OwnedValidatedResponseInput;
  assertDocumentCompatible: DocumentCompatibilityValidator;
}): Promise<ProtectedResponseCommitResult> {
  const { tx, owned, assertDocumentCompatible } = args;
  const operation = owned.action === 'ACCEPT' ? 'ACCEPT_AGREEMENT' : 'REJECT_AGREEMENT';
  const customerWhere = buildAuthoritativeQuotationWhere({
    kind: 'CUSTOMER_PORTAL',
    quotationId: owned.quotationId,
    phoneOr: owned.phoneOr,
  });

  // Step 1: Verify customer ownership before locking or exposing integrity diagnostics.
  const initialCheck = await tx.quotation.findFirst({
    where: customerWhere,
    select: { id: true, source: true, isDeleted: true },
  });
  if (
    !initialCheck ||
    initialCheck.isDeleted === true ||
    initialCheck.source !== QuotationSource.CUSTOMER_PORTAL
  ) {
    throw new NotFoundException('Quotation not found');
  }

  // E44-F01: Fail closed if row-locking capability is unavailable instead of silently skipping FOR UPDATE.
  if (typeof tx.$queryRaw !== 'function') {
    throw new AgreementInfrastructureErrorException();
  }

  // Step 2: Lock Quotation row first (fixed lock order: Quotation -> AgreementRevision).
  await tx.$queryRaw`SELECT "id" FROM "Quotation" WHERE "id" = ${owned.quotationId} AND "isDeleted" = false FOR UPDATE`;

  const rawQuotation = await tx.quotation.findFirst({
    where: customerWhere,
    select: RESPONSE_QUOTATION_SELECT,
  });
  if (
    !rawQuotation ||
    rawQuotation.isDeleted === true ||
    rawQuotation.source !== QuotationSource.CUSTOMER_PORTAL
  ) {
    throw new NotFoundException('Quotation not found');
  }

  assertDocumentCompatible(rawQuotation);

  // Step 3: Load complete AgreementRevision inventory inside the same transaction.
  const revisionRows = await tx.agreementRevision.findMany({
    where: { quotationId: rawQuotation.id },
    orderBy: [{ issuedAt: 'asc' }, { id: 'asc' }],
    select: REVISION_INVENTORY_SELECT,
  });
  const inventory = {
    totalRevisions: revisionRows.length,
    revisions: toInventoryEntries(revisionRows),
    isComplete: true as const,
  };
  const quotationState = toLifecycleQuotation(rawQuotation);
  const lifecycle = classifyAgreementLifecycle(quotationState, inventory);

  if (lifecycle.classification === 'GENUINE_DRAFT_PREVIEW') {
    // E44-F04: Authorized valid-DTO responses against uninitiated drafts fail closed with sanitized HTTP 409.
    const failRes = evaluateAgreementOperationIntegrity({
      operation,
      quotation: quotationState,
      revisionInventory: inventory,
      revision: null,
      submittedContext: {
        agreementId: owned.agreementId,
        commercialVersion: owned.commercialVersion,
      },
    });
    throw mapIntegrityFailureToHttpConflict(
      failRes,
      'This quotation does not have an active initiated agreement yet.',
    );
  }

  if (lifecycle.classification === 'INCONSISTENT_AGREEMENT_STATE') {
    const failRes = evaluateAgreementOperationIntegrity({
      operation,
      quotation: quotationState,
      revisionInventory: inventory,
      revision: null,
      submittedContext: {
        agreementId: owned.agreementId,
        commercialVersion: owned.commercialVersion,
      },
    });
    throw mapIntegrityFailureToHttpConflict(failRes);
  }

  if (rawQuotation.status !== QuotationStatus.FINALIZED) {
    throw buildIntegrityConflictException({
      operation,
      classification: 'INCONSISTENT_AGREEMENT_STATE',
      failureCodes: ['AGREEMENT_STATE_INCONSISTENT'],
    });
  }

  if (lifecycle.classification !== 'ISSUED_REVISION_PRESENT' || !lifecycle.selectedRevisionId) {
    const failRes = evaluateAgreementOperationIntegrity({
      operation,
      quotation: quotationState,
      revisionInventory: inventory,
      revision: null,
      submittedContext: {
        agreementId: owned.agreementId,
        commercialVersion: owned.commercialVersion,
      },
    });
    throw mapIntegrityFailureToHttpConflict(failRes);
  }

  // Step 4: Lock target AgreementRevision row (fixed order) before reading payload.
  await tx.$queryRaw`SELECT "id" FROM "AgreementRevision" WHERE "id" = ${lifecycle.selectedRevisionId} AND "quotationId" = ${rawQuotation.id} FOR UPDATE`;

  const revRow = await tx.agreementRevision.findFirst({
    where: {
      id: lifecycle.selectedRevisionId,
      quotationId: rawQuotation.id,
    },
    select: REVISION_RECORD_SELECT,
  });
  const revision = cloneOwnedRevisionBytes(revRow);

  const invCheck = validateInventoryRecordConsistency(
    inventory,
    lifecycle.selectedRevisionId,
    revision,
  );
  if (!invCheck.consistent || !revision) {
    throw buildIntegrityConflictException({
      operation,
      classification: revision ? 'INCONSISTENT_AGREEMENT_STATE' : 'MISSING_HISTORICAL_ORIGINAL',
      failureCodes: invCheck.failureCodes,
    });
  }

  // Step 5: Evaluate full operation integrity (identity, submittedContext, V1/V2 snapshot, both HTML+PDF).
  const integrity = evaluateAgreementOperationIntegrity({
    operation,
    quotation: quotationState,
    revisionInventory: inventory,
    revision,
    submittedContext: {
      agreementId: owned.agreementId,
      commercialVersion: owned.commercialVersion,
    },
  });

  if (
    !integrity.eligibility.permitted ||
    !integrity.snapshot.eligible ||
    !integrity.artifacts.html.verified ||
    !integrity.artifacts.html.actualSha256 ||
    !integrity.artifacts.pdf.verified ||
    !integrity.artifacts.pdf.actualSha256
  ) {
    throw mapIntegrityFailureToHttpConflict(integrity);
  }

  const verifiedHtmlSha256 = integrity.artifacts.html.actualSha256;
  const verifiedPdfSha256 = integrity.artifacts.pdf.actualSha256;
  const actionAt = new Date();

  // E44-F02: Complete authoritative lifecycle mutation predicates on Quotation.
  const wherePredicate = {
    id: rawQuotation.id,
    updatedAt: rawQuotation.updatedAt,
    commercialVersion: revision.commercialVersion,
    reviewVersion: rawQuotation.reviewVersion,
    requestStatus: rawQuotation.requestStatus ?? null,
    activeAgreementId: revision.id,
    status: QuotationStatus.FINALIZED,
    agreementStatus: AgreementStatus.INITIATED,
    source: QuotationSource.CUSTOMER_PORTAL,
    presentationSchemaVersion: rawQuotation.presentationSchemaVersion ?? null,
    isDeleted: false,
    AND: [
      { acceptedAgreementId: null },
      { acceptedCommercialVersion: null },
      { acceptedByPhone: null },
      { acceptedDocumentSha256: null },
      { agreementAcceptedAt: null },
    ],
  };

  const updated =
    owned.action === 'ACCEPT'
      ? await tx.quotation.update({
          where: wherePredicate,
          data: {
            agreementStatus: AgreementStatus.ACCEPTED,
            agreementRejectReason: null,
            agreementAcceptedAt: actionAt,
            agreementUpdatedAt: actionAt,
            acceptedAgreementId: revision.id,
            acceptedCommercialVersion: revision.commercialVersion,
            acceptedByPhone: owned.customerPhone,
            acceptedDocumentSha256: verifiedHtmlSha256,
          },
          select: {
            id: true,
            quotationNumber: true,
            customerPhone: true,
            agreementStatus: true,
            activeAgreementId: true,
            acceptedAgreementId: true,
            commercialVersion: true,
            acceptedCommercialVersion: true,
            acceptedByPhone: true,
            acceptedDocumentSha256: true,
            agreementAcceptedAt: true,
            agreementRejectReason: true,
          },
        })
      : await tx.quotation.update({
          where: wherePredicate,
          data: {
            agreementStatus: AgreementStatus.REJECTED,
            agreementRejectReason: owned.trimmedReason,
            agreementAcceptedAt: null,
            agreementUpdatedAt: actionAt,
          },
          select: {
            id: true,
            quotationNumber: true,
            customerPhone: true,
            agreementStatus: true,
            activeAgreementId: true,
            acceptedAgreementId: true,
            commercialVersion: true,
            acceptedCommercialVersion: true,
            acceptedByPhone: true,
            acceptedDocumentSha256: true,
            agreementAcceptedAt: true,
            agreementRejectReason: true,
          },
        });

  return {
    id: updated.id,
    quotationNumber: updated.quotationNumber,
    customerPhone: updated.customerPhone,
    agreementStatus: updated.agreementStatus,
    activeAgreementId: updated.activeAgreementId ?? revision.id,
    acceptedAgreementId: updated.acceptedAgreementId ?? null,
    commercialVersion: updated.commercialVersion ?? revision.commercialVersion,
    acceptedCommercialVersion: updated.acceptedCommercialVersion ?? null,
    acceptedByPhone: updated.acceptedByPhone ?? null,
    acceptedDocumentSha256: updated.acceptedDocumentSha256 ?? null,
    agreementAcceptedAt: updated.agreementAcceptedAt ?? null,
    agreementRejectReason: updated.agreementRejectReason ?? null,
    verifiedHtmlSha256,
    verifiedPdfSha256,
    snapshotSchemaVersion: integrity.snapshot.schemaVersion,
    snapshotIntegrityStatus: integrity.snapshot.status,
    verification: integrity,
  };
}

/**
 * Transaction-bound helper exclusively for rollback-only integration tests running inside
 * an already-open interactive Prisma transaction.
 */
export async function persistProtectedAcceptanceInTransaction(args: {
  tx: ConsistentQuotationResponseWriteClient;
  input: ProtectedAcceptanceRequestInput;
  assertDocumentCompatible: DocumentCompatibilityValidator;
}): Promise<ProtectedResponseCommitResult> {
  try {
    // Check ownership on tx first so unauthorized callers receive 404 before payload diagnostics.
    const normalizedPhone = normalizePortalPhone(args.input?.customerPhone);
    const quotationId = typeof args.input?.quotationId === 'string' ? args.input.quotationId : '';
    const found = quotationId.trim()
      ? await args.tx.quotation.findFirst({
          where: buildAuthoritativeQuotationWhere({
            kind: 'CUSTOMER_PORTAL',
            quotationId,
            phoneOr: buildCustomerPhoneWhere(normalizedPhone),
          }),
          select: { id: true, source: true, isDeleted: true },
        })
      : null;
    if (!found || found.isDeleted === true || found.source !== QuotationSource.CUSTOMER_PORTAL) {
      throw new NotFoundException('Quotation not found');
    }
    const owned = establishOwnedValidatedResponseInput('ACCEPT', args.input);
    return await executeProtectedResponseInsideTransaction({
      tx: args.tx,
      owned,
      assertDocumentCompatible: args.assertDocumentCompatible,
    });
  } catch (err) {
    return mapResponsePersistenceError(err);
  }
}

export async function persistProtectedRejectionInTransaction(args: {
  tx: ConsistentQuotationResponseWriteClient;
  input: ProtectedRejectionRequestInput;
  assertDocumentCompatible: DocumentCompatibilityValidator;
}): Promise<ProtectedResponseCommitResult> {
  try {
    const normalizedPhone = normalizePortalPhone(args.input?.customerPhone);
    const quotationId = typeof args.input?.quotationId === 'string' ? args.input.quotationId : '';
    const found = quotationId.trim()
      ? await args.tx.quotation.findFirst({
          where: buildAuthoritativeQuotationWhere({
            kind: 'CUSTOMER_PORTAL',
            quotationId,
            phoneOr: buildCustomerPhoneWhere(normalizedPhone),
          }),
          select: { id: true, source: true, isDeleted: true },
        })
      : null;
    if (!found || found.isDeleted === true || found.source !== QuotationSource.CUSTOMER_PORTAL) {
      throw new NotFoundException('Quotation not found');
    }
    const owned = establishOwnedValidatedResponseInput('REJECT', args.input);
    return await executeProtectedResponseInsideTransaction({
      tx: args.tx,
      owned,
      assertDocumentCompatible: args.assertDocumentCompatible,
    });
  } catch (err) {
    return mapResponsePersistenceError(err);
  }
}

async function persistProtectedResponseProduction(args: {
  action: 'ACCEPT' | 'REJECT';
  prisma: ConsistentQuotationResponseWriteClient;
  input: ProtectedAcceptanceRequestInput | ProtectedRejectionRequestInput;
  assertDocumentCompatible: DocumentCompatibilityValidator;
}): Promise<ProtectedResponseCommitResult> {
  const { action, prisma, input, assertDocumentCompatible } = args;

  if (!prisma || typeof prisma.$transaction !== 'function') {
    throw new AgreementInfrastructureErrorException();
  }

  try {
    // Check ownership BEFORE exposing DTO/integrity diagnostics on direct service calls.
    const normalizedPhone = normalizePortalPhone(input?.customerPhone);
    const quotationId = typeof input?.quotationId === 'string' ? input.quotationId : '';
    if (!quotationId.trim()) {
      throw new NotFoundException('Quotation not found');
    }
    const precheck = await prisma.quotation.findFirst({
      where: buildAuthoritativeQuotationWhere({
        kind: 'CUSTOMER_PORTAL',
        quotationId,
        phoneOr: buildCustomerPhoneWhere(normalizedPhone),
      }),
      select: { id: true, source: true, isDeleted: true },
    });
    if (
      !precheck ||
      precheck.isDeleted === true ||
      precheck.source !== QuotationSource.CUSTOMER_PORTAL
    ) {
      throw new NotFoundException('Quotation not found');
    }

    const owned = establishOwnedValidatedResponseInput(action, input);

    return await prisma.$transaction(
      (tx) =>
        executeProtectedResponseInsideTransaction({
          tx,
          owned,
          assertDocumentCompatible,
        }),
      {
        isolationLevel: Prisma.TransactionIsolationLevel.Serializable,
        maxWait: 5000,
        timeout: 10000,
      },
    );
  } catch (err) {
    return mapResponsePersistenceError(err);
  }
}

/**
 * Production protected agreement acceptance entrypoint.
 * Enforces `Serializable` transaction isolation and fails closed when `$transaction` is absent.
 */
export async function persistProtectedAcceptance(args: {
  prisma: ConsistentQuotationResponseWriteClient;
  input: ProtectedAcceptanceRequestInput;
  assertDocumentCompatible: DocumentCompatibilityValidator;
}): Promise<ProtectedResponseCommitResult> {
  return persistProtectedResponseProduction({
    action: 'ACCEPT',
    prisma: args.prisma,
    input: args.input,
    assertDocumentCompatible: args.assertDocumentCompatible,
  });
}

/**
 * Production protected agreement rejection entrypoint.
 * Enforces `Serializable` transaction isolation and full V1/V2 snapshot + HTML + PDF integrity before rejecting.
 */
export async function persistProtectedRejection(args: {
  prisma: ConsistentQuotationResponseWriteClient;
  input: ProtectedRejectionRequestInput;
  assertDocumentCompatible: DocumentCompatibilityValidator;
}): Promise<ProtectedResponseCommitResult> {
  return persistProtectedResponseProduction({
    action: 'REJECT',
    prisma: args.prisma,
    input: args.input,
    assertDocumentCompatible: args.assertDocumentCompatible,
  });
}
