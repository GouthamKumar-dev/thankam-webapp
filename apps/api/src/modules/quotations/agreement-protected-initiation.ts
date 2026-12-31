import {
  BadRequestException,
  ConflictException,
  HttpException,
  NotFoundException,
} from '@nestjs/common';
import {
  AgreementStatus,
  CustomerRequestStatus,
  Prisma,
  QuotationSource,
  QuotationStatus,
} from '@prisma/client';
import { randomUUID } from 'crypto';
import {
  classifyAgreementLifecycle,
  evaluateAgreementOperationIntegrity,
  type AgreementOperationIntegrityResult,
  type TrustedAgreementRevisionRecord,
  type TrustedCandidateIssuanceContext,
  type TrustedQuotationLifecycleState,
  type TrustedRevisionInventory,
  type TrustedRevisionInventoryEntry,
} from './agreement-revision-integrity';
import {
  AgreementIntegrityConflictException,
  AgreementInfrastructureErrorException,
  mapIntegrityFailureToHttpConflict,
  validateInventoryRecordConsistency,
  type ConsistentQuotationQueryClient,
} from './agreement-revision-retrieval';
import { makeAgreementSnapshot } from './agreement-snapshot';
import {
  calculateHtmlSha256,
  calculatePdfSha256,
} from './agreement-snapshot-integrity';
import { readVerifiedReferenceAssetBytes } from './quotation-reference-images';

export interface RetainedCandidateAsset {
  readonly assetId: string;
  readonly sha256: string;
}

export function extractRequiredAssetsFromSnapshotV2(
  snapshot: unknown,
): readonly RetainedCandidateAsset[] {
  if (!snapshot || typeof snapshot !== 'object') {
    return Object.freeze([]);
  }
  const snap = snapshot as Record<string, any>;
  if (snap.schemaVersion !== 2 || !snap.payload || typeof snap.payload !== 'object') {
    return Object.freeze([]);
  }
  const presentation = snap.payload.presentation;
  if (!presentation || typeof presentation !== 'object') {
    return Object.freeze([]);
  }

  const assetMap = new Map<string, RetainedCandidateAsset>();
  const collect = (imgs: unknown) => {
    if (!Array.isArray(imgs)) return;
    for (const img of imgs) {
      if (!img || typeof img !== 'object') {
        throw new ConflictException({
          statusCode: 409,
          code: 'AGREEMENT_ASSET_RETENTION_INVALID',
          message: 'Verified V2 snapshot contains a malformed reference image entry.',
        });
      }
      const assetId = typeof (img as any).assetId === 'string' ? (img as any).assetId.trim() : '';
      const sha256 = typeof (img as any).sha256 === 'string' ? (img as any).sha256.trim() : '';
      if (!assetId || !/^[0-9a-f]{64}$/.test(sha256)) {
        throw new ConflictException({
          statusCode: 409,
          code: 'AGREEMENT_ASSET_RETENTION_INVALID',
          message: `Verified V2 snapshot reference image "${(img as any).id ?? 'unknown'}" is missing required asset identity or SHA-256 checksum.`,
        });
      }
      const prior = assetMap.get(assetId);
      if (prior) {
        if (prior.sha256 !== sha256) {
          throw new ConflictException({
            statusCode: 409,
            code: 'AGREEMENT_ASSET_RETENTION_CONFLICT',
            message: `Conflicting SHA-256 hashes detected for retained asset "${assetId}" inside V2 snapshot.`,
          });
        }
      } else {
        assetMap.set(assetId, Object.freeze({ assetId, sha256 }));
      }
    }
  };

  const walkSections = (sections: unknown) => {
    if (!Array.isArray(sections)) return;
    for (const sec of sections) {
      if (!sec || typeof sec !== 'object') continue;
      collect((sec as any).referenceImages);
      if (Array.isArray((sec as any).entries)) {
        for (const entry of (sec as any).entries) {
          if (entry && typeof entry === 'object') {
            collect(entry.referenceImages);
          }
        }
      }
      walkSections((sec as any).children);
    }
  };

  walkSections(presentation.sections);
  if (Array.isArray(presentation.unsectionedEntries)) {
    for (const entry of presentation.unsectionedEntries) {
      if (entry && typeof entry === 'object') {
        collect(entry.referenceImages);
      }
    }
  }
  if (Array.isArray(presentation.commercialPackages)) {
    for (const pkg of presentation.commercialPackages) {
      if (pkg && typeof pkg === 'object') {
        collect(pkg.referenceImages);
      }
    }
  }

  return Object.freeze(Array.from(assetMap.values()));
}

/**
 * Enforces exact set equality between assets declared inside a verified V2 agreement snapshot
 * and the candidate retention list (including zero-image cases), without discarding extra assets.
 */
function reconcileExactCandidateAssets(
  snapshot: unknown,
  candidateAssets: readonly RetainedCandidateAsset[],
): readonly RetainedCandidateAsset[] {
  const candidateMap = new Map<string, string>();
  for (const item of candidateAssets) {
    const assetId = typeof item?.assetId === 'string' ? item.assetId.trim() : '';
    const sha256 = typeof item?.sha256 === 'string' ? item.sha256.trim() : '';
    if (!assetId || !/^[0-9a-f]{64}$/.test(sha256)) {
      throw new ConflictException({
        statusCode: 409,
        code: 'AGREEMENT_ASSET_RETENTION_INVALID',
        message: 'Candidate retention payload contains an invalid asset identity or SHA-256 checksum.',
      });
    }
    const existing = candidateMap.get(assetId);
    if (existing !== undefined && existing !== sha256) {
      throw new ConflictException({
        statusCode: 409,
        code: 'AGREEMENT_ASSET_RETENTION_CONFLICT',
        message: `Conflicting SHA-256 checksums for retained asset "${assetId}".`,
      });
    }
    candidateMap.set(assetId, sha256);
  }

  const isV2 = Boolean(
    snapshot && typeof snapshot === 'object' && (snapshot as Record<string, unknown>).schemaVersion === 2,
  );
  if (isV2) {
    const snapshotAssets = extractRequiredAssetsFromSnapshotV2(snapshot);
    const snapshotMap = new Map<string, string>(snapshotAssets.map((a) => [a.assetId, a.sha256]));
    if (snapshotMap.size !== candidateMap.size) {
      throw new ConflictException({
        statusCode: 409,
        code: 'AGREEMENT_ASSET_RETENTION_MISMATCH',
        message: `Verified V2 snapshot asset count (${snapshotMap.size}) does not match candidate retention asset count (${candidateMap.size}).`,
      });
    }
    for (const [assetId, sha256] of snapshotMap.entries()) {
      if (candidateMap.get(assetId) !== sha256) {
        throw new ConflictException({
          statusCode: 409,
          code: 'AGREEMENT_ASSET_RETENTION_MISMATCH',
          message: `Required snapshot asset "${assetId}" is missing or mismatched in candidate retention payload.`,
        });
      }
    }
    return snapshotAssets;
  }

  if (candidateMap.size > 0) {
    throw new ConflictException({
      statusCode: 409,
      code: 'AGREEMENT_ASSET_RETENTION_MISMATCH',
      message: 'Non-V2 agreement snapshots cannot carry structured reference image retention assets.',
    });
  }
  return Object.freeze([]);
}

export interface AuthoritativeInitiationInventoryEntry extends TrustedRevisionInventoryEntry {
  readonly issuedAt: Date | string;
}

export interface AuthoritativeInitiationInventory extends TrustedRevisionInventory {
  readonly totalRevisions: number;
  readonly revisions: readonly AuthoritativeInitiationInventoryEntry[];
  readonly isComplete: true;
}

export interface CapturedInitiationStateToken {
  readonly quotationId: string;
  readonly quotationNumber: string;
  readonly updatedAtMs: number;
  readonly updatedAt: Date;
  readonly commercialVersion: number;
  readonly reviewVersion: number;
  readonly status: QuotationStatus;
  readonly agreementStatus: AgreementStatus;
  readonly activeAgreementId: string | null;
  readonly acceptedAgreementId: string | null;
  readonly acceptedCommercialVersion: number | null;
  readonly acceptedByPhone: string | null;
  readonly acceptedDocumentSha256: string | null;
  readonly agreementAcceptedAtIso: string | null;
  readonly agreementRejectReason: string | null;
  readonly source: QuotationSource;
  readonly requestStatus: CustomerRequestStatus | null;
  readonly presentationSchemaVersion: number | null;
  readonly hasCompanySettingCheck: boolean;
  readonly companyDefaultTerms: string | null;
  readonly companySettingUpdatedAtMs: number | null;
  readonly isDeleted: false;
  readonly revisionInventory: AuthoritativeInitiationInventory;
  readonly lifecycleQuotation: TrustedQuotationLifecycleState;
}

export interface CapturedInitiationBundle {
  readonly token: CapturedInitiationStateToken;
  readonly detachedQuotation: any;
  readonly company: any;
}

export interface AuthoritativeCandidateRevisionPayload {
  readonly id: string;
  readonly quotationId: string;
  readonly commercialVersion: number;
  readonly issuedAt: Date;
  readonly issuedAtIso: string;
  readonly snapshot: unknown;
  readonly html: string;
  readonly htmlSha256: string;
  readonly pdf: Buffer;
  readonly pdfSha256: string;
  readonly retainedAssets?: readonly RetainedCandidateAsset[];
}

export interface PreparedVerifiedCandidateAgreement {
  readonly capturedToken: CapturedInitiationStateToken;
  readonly candidateContext: TrustedCandidateIssuanceContext;
  readonly candidateRevision: AuthoritativeCandidateRevisionPayload;
  readonly integrity: AgreementOperationIntegrityResult;
}

export type DocumentCompatibilityValidator = (quotation: {
  presentationSchemaVersion?: number | null;
  items?: Array<{
    pricingKind?: string | null;
    pricingGroupId?: string | null;
    groupPricingMode?: string | null;
  }>;
}) => void;

export const INITIATION_QUOTATION_INCLUDE = {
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

export const INITIATION_REVISION_INVENTORY_SELECT = {
  id: true,
  quotationId: true,
  commercialVersion: true,
  issuedAt: true,
} as const;

function normalizeIsoTimestamp(value: Date | string | null | undefined): string | null {
  if (value === null || value === undefined) return null;
  const d = value instanceof Date ? value : new Date(value);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

export function toTrustedLifecycleState(row: any): TrustedQuotationLifecycleState {
  return {
    id: row.id,
    agreementStatus: row.agreementStatus,
    commercialVersion: row.commercialVersion,
    activeAgreementId: row.activeAgreementId ?? null,
    acceptedAgreementId: row.acceptedAgreementId ?? null,
    acceptedCommercialVersion: row.acceptedCommercialVersion ?? null,
    acceptedByPhone: row.acceptedByPhone ?? null,
    acceptedDocumentSha256: row.acceptedDocumentSha256 ?? null,
    agreementAcceptedAt: row.agreementAcceptedAt ?? null,
    agreementRejectReason: row.agreementRejectReason ?? null,
    agreementUpdatedAt: row.agreementUpdatedAt ?? null,
  };
}

/**
 * Detaches captured quotation objects from transaction-scoped Prisma rows so rendering
 * runs cleanly outside the read transaction without mutability coupling or float loss.
 */
export function detachInitiationRenderData<T>(value: T): T {
  if (value === null || value === undefined || typeof value !== 'object') {
    return value;
  }
  if (value instanceof Date) {
    return new Date(value.getTime()) as unknown as T;
  }
  if (Array.isArray(value)) {
    return value.map((item) => detachInitiationRenderData(item)) as unknown as T;
  }
  if (
    Object.getPrototypeOf(value) !== Object.prototype &&
    typeof (value as any).toFixed === 'function'
  ) {
    return (value as any).toString();
  }
  const copy: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    copy[k] = detachInitiationRenderData(v);
  }
  return copy as T;
}

export function cloneOwnedCandidatePdf(pdf: Buffer | Uint8Array): Buffer {
  if (!(pdf instanceof Uint8Array) || pdf.length === 0) {
    throw new AgreementInfrastructureErrorException();
  }
  return Buffer.from(
    Uint8Array.from(
      new Uint8Array(pdf.buffer, pdf.byteOffset, pdf.byteLength),
    ),
  );
}

function cloneOwnedTypedArraySliceOrEmpty(pdf: unknown): Buffer {
  if (!(pdf instanceof Uint8Array)) {
    throw new AgreementIntegrityConflictException({
      statusCode: 409,
      code: 'AGREEMENT_PDF_MISSING',
      codes: ['AGREEMENT_PDF_MISSING'],
      message: 'The original issued agreement PDF document is missing and will not be regenerated.',
      operation: 'VERIFY_NEW_ISSUANCE',
      classification: 'INCONSISTENT_AGREEMENT_STATE',
      verificationContext: 'PERSISTED_REVISION',
    });
  }
  if (pdf.byteLength === 0) {
    return Buffer.alloc(0);
  }
  return Buffer.from(
    Uint8Array.from(new Uint8Array(pdf.buffer, pdf.byteOffset, pdf.byteLength)),
  );
}

/**
 * Performs a non-normalizing own-property clone of plain objects and dense arrays,
 * deep-freezing plain containers without altering values, omitting keys, or silently
 * repairing malformed inputs. Invalid or non-plain nodes fail closed as invalid snapshot.
 */
function cloneSnapshotPreservingSemantics(node: unknown, depth = 0): unknown {
  if (depth > 32) {
    throw new AgreementIntegrityConflictException({
      statusCode: 409,
      code: 'AGREEMENT_SNAPSHOT_INVALID',
      codes: ['AGREEMENT_SNAPSHOT_INVALID'],
      message: 'The issued agreement snapshot record is invalid and cannot be served.',
      operation: 'VERIFY_NEW_ISSUANCE',
      classification: 'INCONSISTENT_AGREEMENT_STATE',
      verificationContext: 'PERSISTED_REVISION',
    });
  }
  if (node === null || typeof node === 'string' || typeof node === 'number' || typeof node === 'boolean') {
    return node;
  }
  if (typeof node !== 'object') {
    throw new AgreementIntegrityConflictException({
      statusCode: 409,
      code: 'AGREEMENT_SNAPSHOT_INVALID',
      codes: ['AGREEMENT_SNAPSHOT_INVALID'],
      message: 'The issued agreement snapshot record is invalid and cannot be served.',
      operation: 'VERIFY_NEW_ISSUANCE',
      classification: 'INCONSISTENT_AGREEMENT_STATE',
      verificationContext: 'PERSISTED_REVISION',
    });
  }
  const obj = node as object;
  if (Object.getOwnPropertySymbols(obj).length > 0) {
    throw new AgreementIntegrityConflictException({
      statusCode: 409,
      code: 'AGREEMENT_SNAPSHOT_INVALID',
      codes: ['AGREEMENT_SNAPSHOT_INVALID'],
      message: 'The issued agreement snapshot record is invalid and cannot be served.',
      operation: 'VERIFY_NEW_ISSUANCE',
      classification: 'INCONSISTENT_AGREEMENT_STATE',
      verificationContext: 'PERSISTED_REVISION',
    });
  }
  if (Array.isArray(obj)) {
    if (Object.getPrototypeOf(obj) !== Array.prototype || Object.getOwnPropertyNames(obj).length !== obj.length + 1) {
      throw new AgreementIntegrityConflictException({
        statusCode: 409,
        code: 'AGREEMENT_SNAPSHOT_INVALID',
        codes: ['AGREEMENT_SNAPSHOT_INVALID'],
        message: 'The issued agreement snapshot record is invalid and cannot be served.',
        operation: 'VERIFY_NEW_ISSUANCE',
        classification: 'INCONSISTENT_AGREEMENT_STATE',
        verificationContext: 'PERSISTED_REVISION',
      });
    }
    const copy = obj.map((el) => cloneSnapshotPreservingSemantics(el, depth + 1));
    return Object.freeze(copy);
  }
  const proto = Object.getPrototypeOf(obj);
  if (proto !== Object.prototype && proto !== null) {
    throw new AgreementIntegrityConflictException({
      statusCode: 409,
      code: 'AGREEMENT_SNAPSHOT_INVALID',
      codes: ['AGREEMENT_SNAPSHOT_INVALID'],
      message: 'The issued agreement snapshot record is invalid and cannot be served.',
      operation: 'VERIFY_NEW_ISSUANCE',
      classification: 'INCONSISTENT_AGREEMENT_STATE',
      verificationContext: 'PERSISTED_REVISION',
    });
  }
  const out: Record<string, unknown> = {};
  for (const key of Object.getOwnPropertyNames(obj)) {
    if (key === '__proto__' || key === 'constructor' || key === 'prototype') {
      throw new AgreementIntegrityConflictException({
        statusCode: 409,
        code: 'AGREEMENT_SNAPSHOT_INVALID',
        codes: ['AGREEMENT_SNAPSHOT_INVALID'],
        message: 'The issued agreement snapshot record is invalid and cannot be served.',
        operation: 'VERIFY_NEW_ISSUANCE',
        classification: 'INCONSISTENT_AGREEMENT_STATE',
        verificationContext: 'PERSISTED_REVISION',
      });
    }
    const desc = Object.getOwnPropertyDescriptor(obj, key);
    if (!desc || !('value' in desc) || !desc.enumerable) {
      throw new AgreementIntegrityConflictException({
        statusCode: 409,
        code: 'AGREEMENT_SNAPSHOT_INVALID',
        codes: ['AGREEMENT_SNAPSHOT_INVALID'],
        message: 'The issued agreement snapshot record is invalid and cannot be served.',
        operation: 'VERIFY_NEW_ISSUANCE',
        classification: 'INCONSISTENT_AGREEMENT_STATE',
        verificationContext: 'PERSISTED_REVISION',
      });
    }
    out[key] = cloneSnapshotPreservingSemantics(desc.value, depth + 1);
  }
  return Object.freeze(out);
}

interface LocallyOwnedPersistenceCandidate {
  readonly capturedToken: CapturedInitiationStateToken;
  readonly candidateContext: TrustedCandidateIssuanceContext & { readonly issuedAt: Date; readonly issuedAtIso: string };
  readonly candidateRevision: AuthoritativeCandidateRevisionPayload;
}

/**
 * E43-FIND-01 & E43P-D02..D06: Establishes locally owned immutable copies of trusted identity,
 * captured state token, snapshot, HTML, PDF bytes (view-safe), and checksums synchronously before
 * entering any asynchronous reload/write path. Redundant top-level properties are ignored/absent.
 */
function establishLocallyOwnedCandidatePayload(
  input: PreparedVerifiedCandidateAgreement,
): LocallyOwnedPersistenceCandidate {
  if (!input || typeof input !== 'object' || !input.capturedToken || !input.candidateContext || !input.candidateRevision) {
    throw new AgreementIntegrityConflictException({
      statusCode: 409,
      code: 'AGREEMENT_STATE_INCONSISTENT',
      codes: ['AGREEMENT_STATE_INCONSISTENT'],
      message: 'Candidate agreement preparation data is incomplete.',
      operation: 'VERIFY_NEW_ISSUANCE',
      classification: 'INCONSISTENT_AGREEMENT_STATE',
      verificationContext: 'PERSISTED_REVISION',
    });
  }

  const rawTok = input.capturedToken;
  const tokUpdatedAt = new Date(rawTok.updatedAtMs);
  if (Number.isNaN(tokUpdatedAt.getTime()) || !rawTok.revisionInventory || rawTok.revisionInventory.isComplete !== true) {
    throw new AgreementIntegrityConflictException({
      statusCode: 409,
      code: 'AGREEMENT_STATE_INCONSISTENT',
      codes: ['AGREEMENT_STATE_INCONSISTENT'],
      message: 'Captured initiation state token is invalid or incomplete.',
      operation: 'VERIFY_NEW_ISSUANCE',
      classification: 'INCONSISTENT_AGREEMENT_STATE',
      verificationContext: 'PERSISTED_REVISION',
    });
  }

  const clonedInventory: AuthoritativeInitiationInventory = Object.freeze({
    totalRevisions: rawTok.revisionInventory.totalRevisions,
    isComplete: true as const,
    revisions: Object.freeze(
      rawTok.revisionInventory.revisions.map((r) =>
        Object.freeze({
          id: String(r.id),
          quotationId: String(r.quotationId),
          commercialVersion: Number(r.commercialVersion),
          issuedAt: r.issuedAt instanceof Date ? new Date(r.issuedAt.getTime()) : String(r.issuedAt),
        }),
      ),
    ),
  });

  const capturedToken: CapturedInitiationStateToken = Object.freeze({
    ...rawTok,
    quotationId: String(rawTok.quotationId),
    quotationNumber: String(rawTok.quotationNumber),
    updatedAtMs: tokUpdatedAt.getTime(),
    updatedAt: tokUpdatedAt,
    commercialVersion: Number(rawTok.commercialVersion),
    reviewVersion: Number(rawTok.reviewVersion),
    revisionInventory: clonedInventory,
    lifecycleQuotation: Object.freeze({ ...rawTok.lifecycleQuotation }),
  });

  const rawCtx = input.candidateContext;
  const ctxIssuedIso = normalizeIsoTimestamp(rawCtx.issuedAt);
  if (!ctxIssuedIso || typeof rawCtx.agreementId !== 'string' || !rawCtx.agreementId.trim() || typeof rawCtx.quotationId !== 'string' || !rawCtx.quotationId.trim()) {
    throw new AgreementIntegrityConflictException({
      statusCode: 409,
      code: 'AGREEMENT_SNAPSHOT_CONTEXT_INCOMPLETE',
      codes: ['AGREEMENT_SNAPSHOT_CONTEXT_INCOMPLETE'],
      message: 'Candidate revision identity metadata is incomplete.',
      operation: 'VERIFY_NEW_ISSUANCE',
      classification: 'INCONSISTENT_AGREEMENT_STATE',
      verificationContext: 'PERSISTED_REVISION',
    });
  }
  const ctxIssuedDate = new Date(ctxIssuedIso);
  const candidateContext = Object.freeze({
    agreementId: String(rawCtx.agreementId),
    quotationId: String(rawCtx.quotationId),
    commercialVersion: Number(rawCtx.commercialVersion),
    issuedAt: ctxIssuedDate,
    issuedAtIso: ctxIssuedIso,
  });

  const rawRev = input.candidateRevision;
  const revIssuedIso = normalizeIsoTimestamp(rawRev.issuedAt);
  if (!revIssuedIso) {
    throw new AgreementIntegrityConflictException({
      statusCode: 409,
      code: 'AGREEMENT_SNAPSHOT_CONTEXT_INCOMPLETE',
      codes: ['AGREEMENT_SNAPSHOT_CONTEXT_INCOMPLETE'],
      message: 'Candidate revision timestamp is invalid.',
      operation: 'VERIFY_NEW_ISSUANCE',
      classification: 'INCONSISTENT_AGREEMENT_STATE',
      verificationContext: 'PERSISTED_REVISION',
    });
  }

  const ownedPdf = cloneOwnedTypedArraySliceOrEmpty(rawRev.pdf);
  const ownedSnapshot = cloneSnapshotPreservingSemantics(rawRev.snapshot);
  const retainedAssets: readonly RetainedCandidateAsset[] = Array.isArray(rawRev.retainedAssets)
    ? Object.freeze(
        rawRev.retainedAssets.map((a: any) =>
          Object.freeze({ assetId: String(a.assetId), sha256: String(a.sha256) }),
        ),
      )
    : Object.freeze([]);
  const candidateRevision: AuthoritativeCandidateRevisionPayload = Object.freeze({
    id: String(rawRev.id),
    quotationId: String(rawRev.quotationId),
    commercialVersion: Number(rawRev.commercialVersion),
    issuedAt: new Date(revIssuedIso),
    issuedAtIso: revIssuedIso,
    snapshot: ownedSnapshot,
    html: typeof rawRev.html === 'string' ? String(rawRev.html) : (rawRev.html as any),
    htmlSha256: typeof rawRev.htmlSha256 === 'string' ? String(rawRev.htmlSha256) : (rawRev.htmlSha256 as any),
    pdf: ownedPdf,
    pdfSha256: typeof rawRev.pdfSha256 === 'string' ? String(rawRev.pdfSha256) : (rawRev.pdfSha256 as any),
    retainedAssets,
  });

  return Object.freeze({
    capturedToken,
    candidateContext,
    candidateRevision,
  });
}

/**
 * Establishes complete authoritative revision inventory from an unpaginated
 * `findMany` query inside a consistent database snapshot.
 */
export function buildAuthoritativeCompleteInventory(
  quotationId: string,
  revisionRows: unknown,
): AuthoritativeInitiationInventory {
  if (!Array.isArray(revisionRows)) {
    throw new AgreementInfrastructureErrorException();
  }

  const entries: AuthoritativeInitiationInventoryEntry[] = [];
  const seenIds = new Set<string>();

  for (const row of revisionRows) {
    if (!row || typeof row !== 'object') {
      throw new AgreementInfrastructureErrorException();
    }
    const r = row as Record<string, unknown>;
    const id = typeof r.id === 'string' && r.id.trim() ? r.id : null;
    const ownerId = typeof r.quotationId === 'string' ? r.quotationId : null;
    const commercialVersion =
      typeof r.commercialVersion === 'number' &&
      Number.isInteger(r.commercialVersion) &&
      r.commercialVersion >= 1
        ? r.commercialVersion
        : null;
    const issuedIso = normalizeIsoTimestamp(r.issuedAt as Date | string | null | undefined);

    if (!id || !ownerId || ownerId !== quotationId || commercialVersion === null || !issuedIso) {
      throw new AgreementIntegrityConflictException({
        statusCode: 409,
        code: 'AGREEMENT_STATE_INCONSISTENT',
        codes: ['AGREEMENT_STATE_INCONSISTENT'],
        message: 'Issued agreement revision history is inconsistent. Please contact the catering desk.',
        operation: 'VERIFY_NEW_ISSUANCE',
        classification: 'INCONSISTENT_AGREEMENT_STATE',
        verificationContext: 'PERSISTED_REVISION',
      });
    }
    if (seenIds.has(id)) {
      throw new AgreementIntegrityConflictException({
        statusCode: 409,
        code: 'AGREEMENT_STATE_INCONSISTENT',
        codes: ['AGREEMENT_STATE_INCONSISTENT'],
        message: 'Issued agreement revision history contains duplicate identities.',
        operation: 'VERIFY_NEW_ISSUANCE',
        classification: 'INCONSISTENT_AGREEMENT_STATE',
        verificationContext: 'PERSISTED_REVISION',
      });
    }
    seenIds.add(id);
    entries.push({
      id,
      quotationId: ownerId,
      commercialVersion,
      issuedAt: r.issuedAt instanceof Date ? new Date(r.issuedAt.getTime()) : issuedIso,
    });
  }

  return {
    totalRevisions: entries.length,
    revisions: entries,
    isComplete: true,
  };
}

/**
 * E4-BC-03: Preserve backend rejection of client-supplied agreement PDF bytes.
 */
export function validateCustomAgreementPdfRejected(customPdfBase64?: string | null): void {
  if (customPdfBase64 === undefined || customPdfBase64 === null) return;
  if (typeof customPdfBase64 !== 'string') {
    throw new BadRequestException('Custom agreement attachments cannot yet be issued as a verified agreement');
  }
  if (customPdfBase64.trim().length > 0) {
    throw new BadRequestException('Custom agreement attachments cannot yet be issued as a verified agreement');
  }
}

export function assertInitiationEligibility(args: {
  rawQuotation: any;
  inventory: AuthoritativeInitiationInventory;
  assertDocumentCompatible: DocumentCompatibilityValidator;
}): void {
  const { rawQuotation, inventory, assertDocumentCompatible } = args;
  const lifecycleState = toTrustedLifecycleState(rawQuotation);
  const lifecycle = classifyAgreementLifecycle(lifecycleState, inventory);

  // Contradictory historical state or missing historical originals fail closed BEFORE any draft/reissuance transition.
  if (
    lifecycle.classification === 'INCONSISTENT_AGREEMENT_STATE' ||
    lifecycle.classification === 'MISSING_HISTORICAL_ORIGINAL'
  ) {
    const integrity = evaluateAgreementOperationIntegrity({
      operation: 'VERIFY_NEW_ISSUANCE',
      quotation: lifecycleState,
      revisionInventory: inventory,
      revision: null,
    });
    throw mapIntegrityFailureToHttpConflict(integrity);
  }

  // Verify referenced active revision metadata consistency when REJECTED history exists.
  if (lifecycle.selectedRevisionId) {
    const consistency = validateInventoryRecordConsistency(
      { revisions: [...inventory.revisions] },
      lifecycle.selectedRevisionId,
      {
        id: lifecycle.selectedRevisionId,
        quotationId: rawQuotation.id,
        commercialVersion:
          inventory.revisions.find((r) => r.id === lifecycle.selectedRevisionId)?.commercialVersion ?? 0,
        issuedAt:
          inventory.revisions.find((r) => r.id === lifecycle.selectedRevisionId)?.issuedAt ?? '',
        snapshot: null,
        html: null,
        htmlSha256: null,
        pdf: null,
        pdfSha256: null,
      },
    );
    if (!consistency.consistent) {
      throw new AgreementIntegrityConflictException({
        statusCode: 409,
        code: consistency.failureCodes[0] ?? 'AGREEMENT_STATE_INCONSISTENT',
        codes: consistency.failureCodes,
        message: 'Issued agreement revision history could not be verified. Please contact the catering desk.',
        operation: 'VERIFY_NEW_ISSUANCE',
        classification: lifecycle.classification,
        verificationContext: 'PERSISTED_REVISION',
      });
    }
  }

  // Preserve service document compatibility and structured issuance restrictions.
  assertDocumentCompatible(rawQuotation);

  if (
    rawQuotation.agreementStatus === AgreementStatus.INITIATED ||
    rawQuotation.agreementStatus === AgreementStatus.ACCEPTED
  ) {
    throw new BadRequestException('An active or accepted agreement cannot be re-initiated');
  }

  if (
    rawQuotation.source === QuotationSource.CUSTOMER_PORTAL &&
    rawQuotation.requestStatus !== CustomerRequestStatus.CONVERTED
  ) {
    throw new BadRequestException(
      'Agreement can be generated only after customer accepts the quoted request',
    );
  }

  if (
    rawQuotation.status !== QuotationStatus.FINALIZED &&
    rawQuotation.source !== QuotationSource.CUSTOMER_PORTAL
  ) {
    throw new BadRequestException(
      'Agreement can be initiated only for finalized quotations',
    );
  }

  const expectedDraftOrRejectedOk =
    (rawQuotation.agreementStatus === AgreementStatus.NOT_INITIATED &&
      lifecycle.classification === 'GENUINE_DRAFT_PREVIEW') ||
    (rawQuotation.agreementStatus === AgreementStatus.REJECTED &&
      lifecycle.classification === 'ISSUED_REVISION_PRESENT');

  if (!expectedDraftOrRejectedOk) {
    const integrity = evaluateAgreementOperationIntegrity({
      operation: 'VERIFY_NEW_ISSUANCE',
      quotation: lifecycleState,
      revisionInventory: inventory,
      revision: null,
    });
    throw mapIntegrityFailureToHttpConflict(integrity);
  }
}

export function buildCapturedStateToken(
  rawQuotation: any,
  inventory: AuthoritativeInitiationInventory,
  companySetting?: {
    checked: boolean;
    defaultTerms: string | null;
    updatedAtMs: number | null;
  },
): CapturedInitiationStateToken {
  const updatedAtDate =
    rawQuotation.updatedAt instanceof Date
      ? new Date(rawQuotation.updatedAt.getTime())
      : new Date(rawQuotation.updatedAt);
  if (Number.isNaN(updatedAtDate.getTime())) {
    throw new AgreementInfrastructureErrorException();
  }

  return {
    quotationId: rawQuotation.id,
    quotationNumber: rawQuotation.quotationNumber,
    updatedAtMs: updatedAtDate.getTime(),
    updatedAt: updatedAtDate,
    commercialVersion: rawQuotation.commercialVersion,
    reviewVersion: rawQuotation.reviewVersion,
    status: rawQuotation.status,
    agreementStatus: rawQuotation.agreementStatus,
    activeAgreementId: rawQuotation.activeAgreementId ?? null,
    acceptedAgreementId: rawQuotation.acceptedAgreementId ?? null,
    acceptedCommercialVersion: rawQuotation.acceptedCommercialVersion ?? null,
    acceptedByPhone: rawQuotation.acceptedByPhone ?? null,
    acceptedDocumentSha256: rawQuotation.acceptedDocumentSha256 ?? null,
    agreementAcceptedAtIso: normalizeIsoTimestamp(rawQuotation.agreementAcceptedAt),
    agreementRejectReason: rawQuotation.agreementRejectReason ?? null,
    source: rawQuotation.source,
    requestStatus: rawQuotation.requestStatus ?? null,
    presentationSchemaVersion: rawQuotation.presentationSchemaVersion ?? null,
    hasCompanySettingCheck: companySetting?.checked === true,
    companyDefaultTerms: companySetting?.defaultTerms ?? null,
    companySettingUpdatedAtMs: companySetting?.updatedAtMs ?? null,
    isDeleted: false,
    revisionInventory: inventory,
    lifecycleQuotation: toTrustedLifecycleState(rawQuotation),
  };
}

/**
 * Explicit transaction-bound authoritative capture for rollback-only interactive tests
 * that already hold an open PostgreSQL transaction client. Production callers must use
 * `captureAuthoritativeInitiationState()` which enforces a RepeatableRead transaction.
 */
export async function captureAuthoritativeInitiationInTransaction(args: {
  tx: ConsistentQuotationQueryClient;
  quotationId: string;
  assertDocumentCompatible: DocumentCompatibilityValidator;
  normalizeCompanySetting: (raw: Record<string, unknown> | null) => any;
}): Promise<CapturedInitiationBundle> {
  if (!args.quotationId || typeof args.quotationId !== 'string' || !args.quotationId.trim()) {
    throw new NotFoundException('Quotation not found');
  }

  const rawQuotation = await args.tx.quotation.findFirst({
    where: { id: args.quotationId, isDeleted: false },
    include: INITIATION_QUOTATION_INCLUDE,
  });

  if (!rawQuotation || rawQuotation.isDeleted === true) {
    throw new NotFoundException('Quotation not found');
  }

  const revisionRows = await args.tx.agreementRevision.findMany({
    where: { quotationId: rawQuotation.id },
    orderBy: [{ issuedAt: 'asc' }, { id: 'asc' }],
    select: INITIATION_REVISION_INVENTORY_SELECT,
  });

  const inventory = buildAuthoritativeCompleteInventory(rawQuotation.id, revisionRows);

  assertInitiationEligibility({
    rawQuotation,
    inventory,
    assertDocumentCompatible: args.assertDocumentCompatible,
  });

  const settingRow = args.tx.setting
    ? await args.tx.setting.findUnique({
        where: { key: 'company' },
        select: { value: true, updatedAt: true },
      })
    : null;
  const rawSetting =
    settingRow?.value && typeof settingRow.value === 'object'
      ? (settingRow.value as Record<string, unknown>)
      : null;
  const company = args.normalizeCompanySetting(rawSetting);
  const companyDefaultTerms =
    rawSetting && typeof rawSetting.defaultTerms === 'string'
      ? rawSetting.defaultTerms.trim()
      : '';
  const settingUpdatedAtDate =
    settingRow?.updatedAt instanceof Date
      ? settingRow.updatedAt
      : typeof settingRow?.updatedAt === 'string'
        ? new Date(settingRow.updatedAt)
        : null;
  const companySettingUpdatedAtMs =
    settingUpdatedAtDate && !Number.isNaN(settingUpdatedAtDate.getTime())
      ? settingUpdatedAtDate.getTime()
      : null;

  const token = buildCapturedStateToken(rawQuotation, inventory, {
    checked: Boolean(args.tx.setting),
    defaultTerms: companyDefaultTerms,
    updatedAtMs: companySettingUpdatedAtMs,
  });
  return {
    token,
    detachedQuotation: detachInitiationRenderData(rawQuotation),
    company: detachInitiationRenderData(company),
  };
}

/**
 * Production authoritative capture entrypoint.
 * E43-FIND-02 & E43-FIND-04: Requires an explicit `$transaction`-capable Prisma client,
 * establishes `RepeatableRead` isolation without fallback, and removes all runtime method-override hooks.
 */
export async function captureAuthoritativeInitiationState(args: {
  prisma: ConsistentQuotationQueryClient;
  quotationId: string;
  assertDocumentCompatible: DocumentCompatibilityValidator;
  normalizeCompanySetting: (raw: Record<string, unknown> | null) => any;
}): Promise<CapturedInitiationBundle> {
  if (!args.quotationId || typeof args.quotationId !== 'string' || !args.quotationId.trim()) {
    throw new NotFoundException('Quotation not found');
  }
  if (!args.prisma || typeof args.prisma.$transaction !== 'function') {
    throw new AgreementInfrastructureErrorException();
  }

  try {
    return await args.prisma.$transaction(
      (tx) =>
        captureAuthoritativeInitiationInTransaction({
          tx,
          quotationId: args.quotationId,
          assertDocumentCompatible: args.assertDocumentCompatible,
          normalizeCompanySetting: args.normalizeCompanySetting,
        }),
      {
        isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead,
        maxWait: 5000,
        timeout: 10000,
      },
    );
  } catch (err) {
    if (err instanceof HttpException) {
      throw err;
    }
    throw new AgreementInfrastructureErrorException();
  }
}

/**
 * Generates server-authoritative agreement artifacts and snapshot outside any write lock,
 * then enforces full E.4.2 candidate integrity via `evaluateAgreementOperationIntegrity(VERIFY_NEW_ISSUANCE)`.
 */
export async function prepareAndVerifyCandidateAgreement(args: {
  captured: CapturedInitiationBundle;
  renderHtml: (quotation: any, company: any, context?: TrustedCandidateIssuanceContext) => Promise<string> | string;
  renderPdf: (quotation: any, company: any, context?: TrustedCandidateIssuanceContext) => Promise<Buffer> | Buffer;
  buildSnapshot?: (quotation: any, company: any, agreementId: string, issuedAt: Date) => unknown;
  generateAgreementId?: () => string;
  now?: () => Date;
}): Promise<PreparedVerifiedCandidateAgreement> {
  const { captured } = args;
  const { token, detachedQuotation, company } = captured;

  const agreementId = (args.generateAgreementId ?? randomUUID)();
  const issuedAt = (args.now ?? (() => new Date()))();
  if (!agreementId || typeof agreementId !== 'string' || !agreementId.trim() || !(issuedAt instanceof Date) || Number.isNaN(issuedAt.getTime())) {
    throw new AgreementInfrastructureErrorException();
  }

  const candidateContext: TrustedCandidateIssuanceContext = {
    agreementId,
    quotationId: token.quotationId,
    commercialVersion: token.commercialVersion,
    issuedAt,
  };

  let html: string;
  let pdfOwned: Buffer;
  let snapshot: unknown;
  const retainedAssetsMap = new Map<string, RetainedCandidateAsset>();
  const visibleImages = Array.isArray(detachedQuotation?.referenceImages)
    ? detachedQuotation.referenceImages.filter((img: any) => img?.isCustomerVisible === true)
    : [];
  for (const img of visibleImages) {
    if (!img?.asset) {
      throw new ConflictException({
        statusCode: 409,
        code: 'REFERENCE_IMAGE_MISSING',
        message: `Selected customer-visible reference image "${img?.caption ?? img?.id ?? 'unknown'}" asset metadata is missing.`,
        imageId: img?.id,
      });
    }
    readVerifiedReferenceAssetBytes({
      id: img.asset.id,
      sha256: img.asset.sha256,
      mimeType: img.asset.mimeType,
      storageKey: img.asset.storageKey,
      caption: img.caption,
    });
    if (!retainedAssetsMap.has(img.asset.id)) {
      retainedAssetsMap.set(img.asset.id, {
        assetId: img.asset.id,
        sha256: img.asset.sha256,
      });
    }
  }
  const retainedAssets = Object.freeze(Array.from(retainedAssetsMap.values()));

  try {
    html = await args.renderHtml(detachedQuotation, company, candidateContext);
    const rawPdf = await args.renderPdf(detachedQuotation, company, candidateContext);
    pdfOwned = cloneOwnedCandidatePdf(rawPdf);
    snapshot = (args.buildSnapshot ?? makeAgreementSnapshot)(
      detachedQuotation,
      company,
      agreementId,
      issuedAt,
    );
  } catch (err) {
    if (err instanceof HttpException) throw err;
    throw err;
  }

  const htmlSha256 = typeof html === 'string' && html.length > 0 ? calculateHtmlSha256(html) : '';
  const pdfSha256 = pdfOwned.length > 0 ? calculatePdfSha256(pdfOwned) : '';
  const ownedSnapshot = cloneSnapshotPreservingSemantics(snapshot);
  const effectiveRetainedAssets = reconcileExactCandidateAssets(ownedSnapshot, retainedAssets);
  const issuedAtCopy = new Date(issuedAt.getTime());
  const issuedAtIso = issuedAtCopy.toISOString();

  const candidateRevision: AuthoritativeCandidateRevisionPayload = Object.freeze({
    id: agreementId,
    quotationId: token.quotationId,
    commercialVersion: token.commercialVersion,
    issuedAt: issuedAtCopy,
    issuedAtIso,
    snapshot: ownedSnapshot,
    html,
    htmlSha256,
    pdf: pdfOwned,
    pdfSha256,
    retainedAssets: effectiveRetainedAssets,
  });

  const integrity = evaluateAgreementOperationIntegrity({
    operation: 'VERIFY_NEW_ISSUANCE',
    quotation: token.lifecycleQuotation,
    revisionInventory: token.revisionInventory,
    revision: candidateRevision,
    candidateContext,
  });

  if (
    !integrity.eligibility.permitted ||
    integrity.verificationContext !== 'CANDIDATE_REVISION' ||
    !integrity.eligibility.candidateArtifactVerified ||
    integrity.eligibility.issuedArtifactVerified !== false
  ) {
    throw mapIntegrityFailureToHttpConflict(integrity);
  }

  return Object.freeze({
    capturedToken: token,
    candidateContext: Object.freeze({ ...candidateContext, issuedAt: new Date(issuedAtCopy.getTime()) }),
    candidateRevision,
    integrity,
  });
}

export interface ProtectedInitiationCommitResult {
  readonly id: string;
  readonly quotationNumber: string;
  readonly customerPhone: string;
  readonly status: QuotationStatus;
  readonly agreementStatus: AgreementStatus;
  readonly agreementId: string;
  readonly commercialVersion: number;
  readonly htmlSha256: string;
  readonly pdfSha256: string;
}

export interface ConsistentQuotationWriteClient extends ConsistentQuotationQueryClient {
  quotation: {
    findFirst: (args: any) => Promise<any>;
    update: (args: any) => Promise<any>;
  };
  agreementRevision: {
    findMany: (args: any) => Promise<any[]>;
    findFirst: (args: any) => Promise<any>;
    create: (args: any) => Promise<any>;
  };
}

/**
 * E43-FIND-03 & E43P-D10: Confirms Prisma P2002 metadata specifically identifies
 * an `AgreementRevision.id` primary-key collision before mapping to an identity conflict.
 * Unrelated or ambiguous uniqueness failures fail closed as controlled HTTP 500 errors.
 */
export function isEstablishedAgreementRevisionIdentityCollision(
  err: Prisma.PrismaClientKnownRequestError,
): boolean {
  if (err.code !== 'P2002') return false;
  const meta = err.meta as Record<string, unknown> | undefined;
  if (!meta || typeof meta !== 'object') return false;
  if (meta.modelName !== 'AgreementRevision') return false;
  const target = meta.target;
  if (Array.isArray(target)) {
    return target.length === 1 && target[0] === 'id';
  }
  if (typeof target === 'string') {
    return target === 'AgreementRevision_pkey' || target === 'id';
  }
  return false;
}

export function mapInitiationPersistenceError(err: unknown): never {
  if (err instanceof HttpException) {
    throw err;
  }
  if (err instanceof Prisma.PrismaClientKnownRequestError) {
    if (err.code === 'P2025' || err.code === 'P2034') {
      throw new ConflictException({
        statusCode: 409,
        code: 'STALE_REVIEW',
        message: 'Quotation or agreement changed; reload and review before trying again.',
      });
    }
    if (err.code === 'P2002' && isEstablishedAgreementRevisionIdentityCollision(err)) {
      throw new AgreementIntegrityConflictException({
        statusCode: 409,
        code: 'AGREEMENT_REVISION_IDENTITY_MISMATCH',
        codes: ['AGREEMENT_REVISION_IDENTITY_MISMATCH'],
        message: 'Candidate agreement revision identity conflicted with an existing record. Please retry initiation.',
        operation: 'VERIFY_NEW_ISSUANCE',
        classification: 'ISSUED_REVISION_PRESENT',
        verificationContext: 'PERSISTED_REVISION',
      });
    }
  }
  throw new AgreementInfrastructureErrorException();
}

export function assertCapturedStateUnchanged(
  captured: CapturedInitiationStateToken,
  reloaded: any,
): void {
  if (!reloaded || reloaded.isDeleted === true) {
    throw new AgreementIntegrityConflictException({
      statusCode: 409,
      code: 'AGREEMENT_STATE_INCONSISTENT',
      codes: ['AGREEMENT_STATE_INCONSISTENT'],
      message: 'Quotation was deleted or is no longer available for initiation.',
      operation: 'VERIFY_NEW_ISSUANCE',
      classification: 'INCONSISTENT_AGREEMENT_STATE',
      verificationContext: 'PERSISTED_REVISION',
    });
  }

  const reloadedUpdatedAtMs =
    reloaded.updatedAt instanceof Date
      ? reloaded.updatedAt.getTime()
      : new Date(reloaded.updatedAt).getTime();

  if (reloaded.commercialVersion !== captured.commercialVersion) {
    throw new AgreementIntegrityConflictException({
      statusCode: 409,
      code: 'AGREEMENT_COMMERCIAL_VERSION_MISMATCH',
      codes: ['AGREEMENT_COMMERCIAL_VERSION_MISMATCH'],
      message: 'Quotation commercial version changed after candidate preparation. Reload and try again.',
      operation: 'VERIFY_NEW_ISSUANCE',
      classification: 'INCONSISTENT_AGREEMENT_STATE',
      verificationContext: 'PERSISTED_REVISION',
    });
  }

  const stateMatches =
    !Number.isNaN(reloadedUpdatedAtMs) &&
    reloadedUpdatedAtMs === captured.updatedAtMs &&
    reloaded.reviewVersion === captured.reviewVersion &&
    reloaded.status === captured.status &&
    reloaded.agreementStatus === captured.agreementStatus &&
    (reloaded.activeAgreementId ?? null) === captured.activeAgreementId &&
    (reloaded.acceptedAgreementId ?? null) === captured.acceptedAgreementId &&
    (reloaded.acceptedCommercialVersion ?? null) === captured.acceptedCommercialVersion &&
    (reloaded.acceptedByPhone ?? null) === captured.acceptedByPhone &&
    (reloaded.acceptedDocumentSha256 ?? null) === captured.acceptedDocumentSha256 &&
    normalizeIsoTimestamp(reloaded.agreementAcceptedAt) === captured.agreementAcceptedAtIso &&
    (reloaded.agreementRejectReason ?? null) === captured.agreementRejectReason &&
    reloaded.source === captured.source &&
    (reloaded.requestStatus ?? null) === captured.requestStatus &&
    (reloaded.presentationSchemaVersion ?? null) === captured.presentationSchemaVersion;

  if (!stateMatches) {
    throw new AgreementIntegrityConflictException({
      statusCode: 409,
      code: 'AGREEMENT_STATE_INCONSISTENT',
      codes: ['AGREEMENT_STATE_INCONSISTENT'],
      message: 'Quotation or agreement state changed after candidate preparation. Reload and try again.',
      operation: 'VERIFY_NEW_ISSUANCE',
      classification: 'INCONSISTENT_AGREEMENT_STATE',
      verificationContext: 'PERSISTED_REVISION',
    });
  }
}

export function assertHistoricalInventoryUnchanged(
  capturedInv: AuthoritativeInitiationInventory,
  reloadedInv: AuthoritativeInitiationInventory,
  candidateAgreementId: string,
): void {
  if (reloadedInv.revisions.some((entry) => entry.id === candidateAgreementId)) {
    throw new AgreementIntegrityConflictException({
      statusCode: 409,
      code: 'AGREEMENT_REVISION_IDENTITY_MISMATCH',
      codes: ['AGREEMENT_REVISION_IDENTITY_MISMATCH'],
      message: 'Candidate agreement revision identity conflicted with existing revision history.',
      operation: 'VERIFY_NEW_ISSUANCE',
      classification: 'ISSUED_REVISION_PRESENT',
      verificationContext: 'PERSISTED_REVISION',
    });
  }

  if (
    reloadedInv.isComplete !== true ||
    reloadedInv.totalRevisions !== capturedInv.totalRevisions ||
    reloadedInv.revisions.length !== capturedInv.revisions.length
  ) {
    throw new AgreementIntegrityConflictException({
      statusCode: 409,
      code: 'AGREEMENT_STATE_INCONSISTENT',
      codes: ['AGREEMENT_STATE_INCONSISTENT'],
      message: 'Agreement revision history changed concurrently. Reload and try again.',
      operation: 'VERIFY_NEW_ISSUANCE',
      classification: 'INCONSISTENT_AGREEMENT_STATE',
      verificationContext: 'PERSISTED_REVISION',
    });
  }

  for (let i = 0; i < capturedInv.revisions.length; i++) {
    const a = capturedInv.revisions[i];
    const b = reloadedInv.revisions[i];
    if (
      a.id !== b.id ||
      a.quotationId !== b.quotationId ||
      a.commercialVersion !== b.commercialVersion ||
      normalizeIsoTimestamp(a.issuedAt) !== normalizeIsoTimestamp(b.issuedAt)
    ) {
      throw new AgreementIntegrityConflictException({
        statusCode: 409,
        code: 'AGREEMENT_STATE_INCONSISTENT',
        codes: ['AGREEMENT_STATE_INCONSISTENT'],
        message: 'Agreement revision history metadata changed concurrently. Reload and try again.',
        operation: 'VERIFY_NEW_ISSUANCE',
        classification: 'INCONSISTENT_AGREEMENT_STATE',
        verificationContext: 'PERSISTED_REVISION',
      });
    }
  }
}

export function buildExplicitInitiationWherePredicate(
  captured: CapturedInitiationStateToken,
): Prisma.QuotationWhereUniqueInput {
  return {
    id: captured.quotationId,
    AND: [
      {
        updatedAt: captured.updatedAt,
        commercialVersion: captured.commercialVersion,
        reviewVersion: captured.reviewVersion,
        status: captured.status,
        agreementStatus: captured.agreementStatus,
        activeAgreementId: captured.activeAgreementId,
        acceptedAgreementId: captured.acceptedAgreementId,
        acceptedCommercialVersion: captured.acceptedCommercialVersion,
        isDeleted: false,
        source: captured.source,
        requestStatus: captured.requestStatus,
        presentationSchemaVersion: captured.presentationSchemaVersion,
      },
    ],
  };
}

/**
 * Persists a verified candidate agreement atomically inside a short `Serializable` transaction
 * after reloading quotation + complete inventory, comparing captured state/history,
 * revalidating `VERIFY_NEW_ISSUANCE` integrity, and applying explicit mutation predicates.
 */
async function executeProtectedPersistenceInsideTransaction(args: {
  tx: ConsistentQuotationWriteClient;
  owned: LocallyOwnedPersistenceCandidate;
  assertDocumentCompatible: DocumentCompatibilityValidator;
}): Promise<ProtectedInitiationCommitResult> {
  const { tx, owned, assertDocumentCompatible } = args;
  const { capturedToken, candidateContext, candidateRevision } = owned;

  const reloaded = await tx.quotation.findFirst({
    where: { id: capturedToken.quotationId },
    include: {
      items: {
        select: {
          pricingKind: true,
          pricingGroupId: true,
          groupPricingMode: true,
        },
      },
    },
  });

  assertCapturedStateUnchanged(capturedToken, reloaded);

  // Verify company settings / default payment terms have not changed concurrently since capture
  if (capturedToken.hasCompanySettingCheck && typeof (tx as any).setting?.findUnique === 'function') {
    const reloadedSetting = await (tx as any).setting.findUnique({
      where: { key: 'company' },
      select: { value: true, updatedAt: true },
    });
    const rawReloadedSetting =
      reloadedSetting?.value && typeof reloadedSetting.value === 'object'
        ? (reloadedSetting.value as Record<string, unknown>)
        : null;
    const reloadedDefaultTerms =
      rawReloadedSetting && typeof rawReloadedSetting.defaultTerms === 'string'
        ? rawReloadedSetting.defaultTerms.trim()
        : '';
    const reloadedSettingUpdatedAt =
      reloadedSetting?.updatedAt instanceof Date
        ? reloadedSetting.updatedAt.getTime()
        : typeof reloadedSetting?.updatedAt === 'string'
          ? new Date(reloadedSetting.updatedAt).getTime()
          : null;

    if (
      reloadedDefaultTerms !== (capturedToken.companyDefaultTerms ?? '') ||
      (capturedToken.companySettingUpdatedAtMs !== null &&
        reloadedSettingUpdatedAt !== null &&
        !Number.isNaN(reloadedSettingUpdatedAt) &&
        reloadedSettingUpdatedAt !== capturedToken.companySettingUpdatedAtMs)
    ) {
      throw new AgreementIntegrityConflictException({
        statusCode: 409,
        code: 'AGREEMENT_STATE_INCONSISTENT',
        codes: ['AGREEMENT_STATE_INCONSISTENT'],
        message: 'Company settings or default payment terms changed concurrently during agreement initiation. Reload and try again.',
        operation: 'VERIFY_NEW_ISSUANCE',
        classification: 'INCONSISTENT_AGREEMENT_STATE',
        verificationContext: 'PERSISTED_REVISION',
      });
    }
  }

  const reloadedRows = await tx.agreementRevision.findMany({
    where: { quotationId: reloaded.id },
    orderBy: [{ issuedAt: 'asc' }, { id: 'asc' }],
    select: INITIATION_REVISION_INVENTORY_SELECT,
  });

  const reloadedInventory = buildAuthoritativeCompleteInventory(reloaded.id, reloadedRows);
  assertHistoricalInventoryUnchanged(
    capturedToken.revisionInventory,
    reloadedInventory,
    candidateContext.agreementId,
  );

  assertInitiationEligibility({
    rawQuotation: reloaded,
    inventory: reloadedInventory,
    assertDocumentCompatible,
  });

  // E43-FIND-01: Verify exact locally owned candidateRevision right before building Prisma create from that SAME object.
  const revalidated = evaluateAgreementOperationIntegrity({
    operation: 'VERIFY_NEW_ISSUANCE',
    quotation: toTrustedLifecycleState(reloaded),
    revisionInventory: reloadedInventory,
    revision: candidateRevision,
    candidateContext,
  });

  if (
    !revalidated.eligibility.permitted ||
    revalidated.verificationContext !== 'CANDIDATE_REVISION' ||
    !revalidated.eligibility.candidateArtifactVerified ||
    revalidated.eligibility.issuedArtifactVerified !== false
  ) {
    throw mapIntegrityFailureToHttpConflict(revalidated);
  }

  const persistedIssuedAt = new Date(candidateContext.issuedAt.getTime());
  const persistedPdfBytes = Uint8Array.from(candidateRevision.pdf);
  const updated = await tx.quotation.update({
    where: buildExplicitInitiationWherePredicate(capturedToken),
    data: {
      status: QuotationStatus.FINALIZED,
      agreementStatus: AgreementStatus.INITIATED,
      agreementRejectReason: null,
      agreementAcceptedAt: null,
      agreementUpdatedAt: new Date(),
      activeAgreementId: candidateContext.agreementId,
      acceptedAgreementId: null,
      acceptedCommercialVersion: null,
      acceptedByPhone: null,
      acceptedDocumentSha256: null,
    },
    select: {
      id: true,
      quotationNumber: true,
      customerPhone: true,
      status: true,
      agreementStatus: true,
      activeAgreementId: true,
      commercialVersion: true,
    },
  });

  // Create revision inside the exact same Serializable transaction so PostgreSQL
  // enforces atomicity and Prisma reports exact AgreementRevision constraint metadata on P2002.
  await tx.agreementRevision.create({
    data: {
      id: candidateRevision.id,
      quotationId: capturedToken.quotationId,
      commercialVersion: candidateRevision.commercialVersion,
      snapshot: candidateRevision.snapshot as Prisma.InputJsonValue,
      html: candidateRevision.html,
      htmlSha256: candidateRevision.htmlSha256,
      pdf: persistedPdfBytes,
      pdfSha256: candidateRevision.pdfSha256,
      issuedAt: persistedIssuedAt,
    },
  });

  const candidateRetained = Array.isArray(candidateRevision.retainedAssets)
    ? candidateRevision.retainedAssets
    : [];
  const expectedRetainedAssets = reconcileExactCandidateAssets(
    candidateRevision.snapshot,
    candidateRetained,
  );

  if (expectedRetainedAssets.length > 0) {
    const retentionRepo = (tx as any)?.agreementRevisionAsset;
    const referenceAssetRepo = (tx as any)?.referenceImageAsset;
    if (
      !retentionRepo ||
      typeof retentionRepo.createMany !== 'function' ||
      typeof retentionRepo.findMany !== 'function' ||
      !referenceAssetRepo ||
      typeof referenceAssetRepo.findMany !== 'function'
    ) {
      throw new ConflictException({
        statusCode: 409,
        code: 'AGREEMENT_ASSET_RETENTION_UNAVAILABLE',
        message: 'Agreement asset retention persistence or metadata verification delegate is unavailable; refusing to issue agreement without verified pinned assets.',
      });
    }

    const dbAssets = await referenceAssetRepo.findMany({
      where: { id: { in: expectedRetainedAssets.map((a) => a.assetId) } },
      select: { id: true, sha256: true, mimeType: true, storageKey: true },
    });
    const dbAssetMap = new Map<string, any>(
      (Array.isArray(dbAssets) ? dbAssets : []).map((a: any) => [a.id, a]),
    );
    for (const reqAsset of expectedRetainedAssets) {
      const dbAsset = dbAssetMap.get(reqAsset.assetId);
      if (!dbAsset || dbAsset.sha256 !== reqAsset.sha256) {
        throw new ConflictException({
          statusCode: 409,
          code: 'REFERENCE_IMAGE_MISSING',
          message: `Required reference image asset "${reqAsset.assetId}" was removed or modified before agreement persistence.`,
        });
      }
      readVerifiedReferenceAssetBytes({
        id: dbAsset.id,
        sha256: dbAsset.sha256,
        mimeType: dbAsset.mimeType,
        storageKey: dbAsset.storageKey,
      });
    }

    const createResult = await retentionRepo.createMany({
      data: expectedRetainedAssets.map((a) => ({
        agreementRevisionId: candidateRevision.id,
        assetId: a.assetId,
        sha256: a.sha256,
      })),
    });
    if (!createResult || createResult.count !== expectedRetainedAssets.length) {
      throw new ConflictException({
        statusCode: 409,
        code: 'AGREEMENT_ASSET_RETENTION_FAILED',
        message: 'Failed to persist all mandatory agreement reference asset retention records.',
      });
    }

    const verifiedRows = await retentionRepo.findMany({
      where: { agreementRevisionId: candidateRevision.id },
      select: { assetId: true, sha256: true },
    });
    const verifiedMap = new Map<string, string>(
      (Array.isArray(verifiedRows) ? verifiedRows : []).map((r: any) => [r.assetId, r.sha256]),
    );
    if (
      verifiedMap.size !== expectedRetainedAssets.length ||
      expectedRetainedAssets.some((reqAsset) => verifiedMap.get(reqAsset.assetId) !== reqAsset.sha256)
    ) {
      throw new ConflictException({
        statusCode: 409,
        code: 'AGREEMENT_ASSET_RETENTION_VERIFICATION_FAILED',
        message: 'Persisted agreement asset retention records did not match the verified V2 snapshot asset set.',
      });
    }
  }

  return {
    id: updated.id,
    quotationNumber: updated.quotationNumber,
    customerPhone: updated.customerPhone,
    status: updated.status,
    agreementStatus: updated.agreementStatus ?? AgreementStatus.INITIATED,
    agreementId: updated.activeAgreementId ?? candidateRevision.id,
    commercialVersion: updated.commercialVersion ?? candidateRevision.commercialVersion,
    htmlSha256: candidateRevision.htmlSha256,
    pdfSha256: candidateRevision.pdfSha256,
  };
}

/**
 * Explicit transaction-bound protected persistence entrypoint for controlled rollback-only tests
 * that execute within an already-open caller transaction. Production callers must use
 * `persistProtectedInitiation()` which enforces `Serializable` transaction isolation.
 */
export async function persistProtectedInitiationInTransaction(args: {
  tx: ConsistentQuotationWriteClient;
  candidate: PreparedVerifiedCandidateAgreement;
  assertDocumentCompatible: DocumentCompatibilityValidator;
}): Promise<ProtectedInitiationCommitResult> {
  const owned = establishLocallyOwnedCandidatePayload(args.candidate);
  try {
    return await executeProtectedPersistenceInsideTransaction({
      tx: args.tx,
      owned,
      assertDocumentCompatible: args.assertDocumentCompatible,
    });
  } catch (err) {
    return mapInitiationPersistenceError(err);
  }
}

/**
 * Production protected persistence entrypoint.
 * E43-FIND-02: Enforces `$transaction` with `Prisma.TransactionIsolationLevel.Serializable`
 * and fails closed when transaction capability is absent (never executes direct unisolated writes).
 */
export async function persistProtectedInitiation(args: {
  prisma: ConsistentQuotationWriteClient;
  candidate: PreparedVerifiedCandidateAgreement;
  assertDocumentCompatible: DocumentCompatibilityValidator;
}): Promise<ProtectedInitiationCommitResult> {
  const { prisma, candidate, assertDocumentCompatible } = args;
  // Establish locally owned copies synchronously BEFORE entering any async operation.
  const owned = establishLocallyOwnedCandidatePayload(candidate);

  if (!prisma || typeof prisma.$transaction !== 'function') {
    throw new AgreementInfrastructureErrorException();
  }

  try {
    return await prisma.$transaction(
      (tx) =>
        executeProtectedPersistenceInsideTransaction({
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
    return mapInitiationPersistenceError(err);
  }
}
