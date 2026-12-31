import { AgreementIntegrityError, isValidSha256Hex, verifyHtmlArtifactIntegrity, verifyPdfArtifactIntegrity, type ArtifactIntegrityStatus } from './agreement-snapshot-integrity';
import { readAgreementSnapshot } from './agreement-snapshot-reader';
import type { AgreementRevisionContext, ContextVerificationStatus, FieldVerificationState } from './agreement-snapshot-v2';

export const AGREEMENT_INTEGRITY_OPERATIONS = ['RETRIEVE_HTML', 'RETRIEVE_PDF', 'EMAIL_PDF', 'ACCEPT_AGREEMENT', 'REJECT_AGREEMENT', 'VERIFY_NEW_ISSUANCE'] as const;
export type AgreementIntegrityOperation = (typeof AGREEMENT_INTEGRITY_OPERATIONS)[number];

export interface OperationRequirementPolicy {
  readonly snapshotRequired: true;
  readonly htmlRequired: boolean;
  readonly pdfRequired: boolean;
  readonly requiresInitiatedForMutation: boolean;
  readonly isCandidateIssuance: boolean;
}

export const OPERATION_INTEGRITY_REQUIREMENTS: Readonly<Record<AgreementIntegrityOperation, OperationRequirementPolicy>> = Object.freeze({
  RETRIEVE_HTML: Object.freeze({ snapshotRequired: true, htmlRequired: true, pdfRequired: false, requiresInitiatedForMutation: false, isCandidateIssuance: false }),
  RETRIEVE_PDF: Object.freeze({ snapshotRequired: true, htmlRequired: false, pdfRequired: true, requiresInitiatedForMutation: false, isCandidateIssuance: false }),
  EMAIL_PDF: Object.freeze({ snapshotRequired: true, htmlRequired: false, pdfRequired: true, requiresInitiatedForMutation: false, isCandidateIssuance: false }),
  ACCEPT_AGREEMENT: Object.freeze({ snapshotRequired: true, htmlRequired: true, pdfRequired: true, requiresInitiatedForMutation: true, isCandidateIssuance: false }),
  REJECT_AGREEMENT: Object.freeze({ snapshotRequired: true, htmlRequired: true, pdfRequired: true, requiresInitiatedForMutation: true, isCandidateIssuance: false }),
  VERIFY_NEW_ISSUANCE: Object.freeze({ snapshotRequired: true, htmlRequired: true, pdfRequired: true, requiresInitiatedForMutation: false, isCandidateIssuance: true }),
});

export type AgreementLifecycleStatusValue = 'NOT_INITIATED' | 'INITIATED' | 'REJECTED' | 'ACCEPTED';
export type AgreementLifecycleClassification = 'GENUINE_DRAFT_PREVIEW' | 'ISSUED_REVISION_PRESENT' | 'MISSING_HISTORICAL_ORIGINAL' | 'INCONSISTENT_AGREEMENT_STATE';

export type AgreementIntegrityFailureCode =
  | 'AGREEMENT_STATE_INCONSISTENT'
  | 'AGREEMENT_REVISION_INVENTORY_UNAVAILABLE'
  | 'AGREEMENT_HISTORICAL_ORIGINAL_MISSING'
  | 'AGREEMENT_REVISION_MISSING'
  | 'AGREEMENT_REVISION_IDENTITY_MISMATCH'
  | 'AGREEMENT_REVISION_OWNERSHIP_MISMATCH'
  | 'AGREEMENT_COMMERCIAL_VERSION_MISMATCH'
  | 'AGREEMENT_ACCEPTANCE_EVIDENCE_INCONSISTENT'
  | 'AGREEMENT_SNAPSHOT_MISSING'
  | 'AGREEMENT_SNAPSHOT_INVALID'
  | 'AGREEMENT_SNAPSHOT_VERSION_UNSUPPORTED'
  | 'AGREEMENT_SNAPSHOT_CHECKSUM_MISMATCH'
  | 'AGREEMENT_SNAPSHOT_CONTEXT_MISMATCH'
  | 'AGREEMENT_SNAPSHOT_CONTEXT_INCOMPLETE'
  | 'AGREEMENT_HTML_MISSING'
  | 'AGREEMENT_HTML_EMPTY'
  | 'AGREEMENT_HTML_CHECKSUM_MISSING'
  | 'AGREEMENT_HTML_CHECKSUM_MALFORMED'
  | 'AGREEMENT_HTML_CHECKSUM_MISMATCH'
  | 'AGREEMENT_PDF_MISSING'
  | 'AGREEMENT_PDF_EMPTY'
  | 'AGREEMENT_PDF_CHECKSUM_MISSING'
  | 'AGREEMENT_PDF_CHECKSUM_MALFORMED'
  | 'AGREEMENT_PDF_CHECKSUM_MISMATCH'
  | 'AGREEMENT_OPERATION_UNSUPPORTED';

export interface TrustedQuotationLifecycleState {
  readonly id: string;
  readonly agreementStatus: AgreementLifecycleStatusValue | string;
  readonly commercialVersion: number;
  readonly activeAgreementId: string | null;
  readonly acceptedAgreementId: string | null;
  readonly acceptedCommercialVersion: number | null;
  readonly acceptedByPhone: string | null;
  readonly acceptedDocumentSha256: string | null;
  readonly agreementAcceptedAt: Date | string | null;
  readonly agreementRejectReason: string | null;
  readonly agreementUpdatedAt: Date | string | null;
}

export interface TrustedRevisionInventoryEntry {
  readonly id: string;
  readonly quotationId: string;
  readonly commercialVersion: number;
}

export interface TrustedRevisionInventory {
  readonly totalRevisions: number;
  readonly revisions: readonly TrustedRevisionInventoryEntry[];
  readonly isComplete?: boolean;
}

export interface TrustedAgreementRevisionRecord {
  readonly id: string;
  readonly quotationId: string;
  readonly commercialVersion: number;
  readonly issuedAt: Date | string;
  readonly snapshot: unknown;
  readonly html: string | null | undefined;
  readonly htmlSha256: string | null | undefined;
  readonly pdf: Buffer | Uint8Array | null | undefined;
  readonly pdfSha256: string | null | undefined;
}

export interface LifecycleClassificationResult {
  readonly classification: AgreementLifecycleClassification;
  readonly selectedRevisionId: string | null;
  readonly draftPreviewEligible: boolean;
  readonly failureCodes: readonly AgreementIntegrityFailureCode[];
  readonly reasons: readonly string[];
}

export interface RevisionIdentityResult {
  readonly valid: boolean;
  readonly expectedRevisionId: string | null;
  readonly actualRevisionId: string | null;
  readonly quotationId: string | null;
  readonly commercialVersion: number | null;
  readonly issuedAtIso: string | null;
  readonly failureCodes: readonly AgreementIntegrityFailureCode[];
  readonly reasons: readonly string[];
}

export type SnapshotGuaranteeStatus =
  | 'NOT_CHECKED'
  | 'HISTORICAL_V1_COMPATIBLE'
  | 'V2_REVISION_BOUND_VERIFIED'
  | 'SNAPSHOT_MISSING'
  | 'SNAPSHOT_MALFORMED'
  | 'SNAPSHOT_VERSION_UNSUPPORTED'
  | 'SNAPSHOT_PAYLOAD_INTEGRITY_FAILED'
  | 'SNAPSHOT_CONTEXT_MISMATCH'
  | 'SNAPSHOT_CONTEXT_INCOMPLETE';

export interface SnapshotIntegrityResult {
  readonly status: SnapshotGuaranteeStatus;
  readonly schemaVersion: 1 | 2 | null;
  readonly eligible: boolean;
  readonly payloadChecksumVerified: boolean;
  readonly contextStatus: ContextVerificationStatus | null;
  readonly contextFields: Readonly<Record<'agreementId' | 'quotationId' | 'commercialVersion' | 'issuedAt', FieldVerificationState>> | null;
  readonly unavailableGuarantees: readonly string[];
  readonly failureCodes: readonly AgreementIntegrityFailureCode[];
  readonly reasons: readonly string[];
}

export type DetailedArtifactCheckStatus = ArtifactIntegrityStatus | 'ARTIFACT_EMPTY' | 'NOT_CHECKED';

export interface DetailedArtifactIntegrityResult {
  readonly status: DetailedArtifactCheckStatus;
  readonly verified: boolean;
  readonly checked: boolean;
  readonly expectedSha256: string | null;
  readonly actualSha256: string | null;
  readonly failureCode: AgreementIntegrityFailureCode | null;
}

export type IntegrityVerificationContext = 'PERSISTED_REVISION' | 'CANDIDATE_REVISION' | 'NONE';

export interface TrustedCandidateIssuanceContext {
  readonly agreementId: string;
  readonly quotationId: string;
  readonly commercialVersion: number;
  readonly issuedAt: Date | string;
}

export interface AgreementOperationEvaluationInput {
  readonly operation: AgreementIntegrityOperation | string;
  readonly quotation: TrustedQuotationLifecycleState;
  readonly revisionInventory: TrustedRevisionInventory | null | undefined;
  readonly revision: TrustedAgreementRevisionRecord | null | undefined;
  readonly candidateContext?: TrustedCandidateIssuanceContext | null;
  readonly submittedContext?: { readonly agreementId?: string | null; readonly commercialVersion?: number | null };
  readonly inspectAllForDiagnostics?: boolean;
}

export interface AgreementOperationIntegrityResult {
  readonly operation: string;
  readonly verificationContext: IntegrityVerificationContext;
  readonly policy: OperationRequirementPolicy | null;
  readonly lifecycle: LifecycleClassificationResult;
  readonly revisionIdentity: RevisionIdentityResult;
  readonly snapshot: SnapshotIntegrityResult;
  readonly artifacts: {
    readonly html: DetailedArtifactIntegrityResult;
    readonly pdf: DetailedArtifactIntegrityResult;
  };
  readonly eligibility: {
    readonly permitted: boolean;
    readonly verificationContext: IntegrityVerificationContext;
    readonly draftPreviewEligible: boolean;
    readonly issuedArtifactVerified: boolean;
    readonly candidateArtifactVerified: boolean;
    readonly failureCodes: readonly AgreementIntegrityFailureCode[];
    readonly diagnosticFailureCodes: readonly AgreementIntegrityFailureCode[];
  };
  readonly trustBoundaryNote: 'LOCAL_SHA256_INTEGRITY_ONLY_NO_SIGNATURE_OR_ACTOR_AUTH';
}

const VALID_STATUSES = new Set<AgreementLifecycleStatusValue>(['NOT_INITIATED', 'INITIATED', 'REJECTED', 'ACCEPTED']);
const isNonEmptyStr = (v: unknown): v is string => typeof v === 'string' && v.trim().length > 0;
const hasPresentValue = (v: unknown): boolean => v !== null && v !== undefined;
const parseIsoStrict = (v: unknown): string | null => {
  if (v instanceof Date) return Number.isFinite(v.getTime()) ? v.toISOString() : null;
  if (typeof v !== 'string' || !v.trim()) return null;
  const d = new Date(v);
  return Number.isFinite(d.getTime()) ? d.toISOString() : null;
};

function dedup<T>(items: readonly T[]): T[] {
  return [...new Set(items)];
}

/** Validates revision inventory structure against quotation ownership and claimed counts. */
function validateInventory(quotationId: string, inv: TrustedRevisionInventory | null | undefined): { valid: boolean; map: Map<string, TrustedRevisionInventoryEntry>; codes: AgreementIntegrityFailureCode[]; reasons: string[] } {
  const codes: AgreementIntegrityFailureCode[] = [];
  const reasons: string[] = [];
  const map = new Map<string, TrustedRevisionInventoryEntry>();
  if (!inv || typeof inv !== 'object' || !Array.isArray(inv.revisions) || typeof inv.totalRevisions !== 'number' || !Number.isInteger(inv.totalRevisions) || inv.totalRevisions < 0) {
    return { valid: false, map, codes: ['AGREEMENT_REVISION_INVENTORY_UNAVAILABLE'], reasons: ['Agreement revision inventory is unavailable or invalid'] };
  }
  if (inv.revisions.length > inv.totalRevisions || (inv.totalRevisions === 0 && inv.revisions.length > 0) || (inv.isComplete && inv.revisions.length !== inv.totalRevisions) || (inv.totalRevisions > 0 && inv.revisions.length === 0)) {
    codes.push('AGREEMENT_STATE_INCONSISTENT');
    reasons.push('Agreement revision count contradicts supplied revision records');
  }
  for (const r of inv.revisions) {
    if (!r || !isNonEmptyStr(r.id) || !isNonEmptyStr(r.quotationId) || !Number.isInteger(r.commercialVersion) || r.commercialVersion < 1) {
      codes.push('AGREEMENT_STATE_INCONSISTENT');
      reasons.push('Malformed entry in agreement revision inventory');
      continue;
    }
    if (r.quotationId !== quotationId) {
      codes.push('AGREEMENT_REVISION_OWNERSHIP_MISMATCH');
      reasons.push(`Revision inventory entry "${r.id}" belongs to another quotation`);
      continue;
    }
    if (map.has(r.id)) {
      codes.push('AGREEMENT_STATE_INCONSISTENT');
      reasons.push(`Duplicate revision ID "${r.id}" in inventory`);
      continue;
    }
    map.set(r.id, r);
  }
  return { valid: codes.length === 0, map, codes: dedup(codes), reasons };
}

/**
 * Deterministically classifies a quotation's agreement lifecycle state using persisted
 * quotation markers and supplied revision inventory without inventing or repairing state.
 */
export function classifyAgreementLifecycle(quotation: TrustedQuotationLifecycleState, revisionInventory: TrustedRevisionInventory | null | undefined): LifecycleClassificationResult {
  if (!quotation || typeof quotation !== 'object' || !isNonEmptyStr(quotation.id) || !Number.isInteger(quotation.commercialVersion) || quotation.commercialVersion < 1) {
    return { classification: 'INCONSISTENT_AGREEMENT_STATE', selectedRevisionId: null, draftPreviewEligible: false, failureCodes: ['AGREEMENT_STATE_INCONSISTENT'], reasons: ['Missing or invalid quotation lifecycle metadata'] };
  }
  if (!VALID_STATUSES.has(quotation.agreementStatus as AgreementLifecycleStatusValue)) {
    return { classification: 'INCONSISTENT_AGREEMENT_STATE', selectedRevisionId: null, draftPreviewEligible: false, failureCodes: ['AGREEMENT_STATE_INCONSISTENT'], reasons: [`Unsupported agreementStatus "${String(quotation.agreementStatus)}"`] };
  }
  const inv = validateInventory(quotation.id, revisionInventory);
  if (!inv.valid) {
    return { classification: 'INCONSISTENT_AGREEMENT_STATE', selectedRevisionId: null, draftPreviewEligible: false, failureCodes: inv.codes, reasons: inv.reasons };
  }

  const totalRevs = revisionInventory!.totalRevisions;
  const hasAnyAcceptMarker = hasPresentValue(quotation.acceptedAgreementId) || hasPresentValue(quotation.acceptedCommercialVersion) || hasPresentValue(quotation.acceptedByPhone) || hasPresentValue(quotation.acceptedDocumentSha256) || hasPresentValue(quotation.agreementAcceptedAt);
  const status = quotation.agreementStatus as AgreementLifecycleStatusValue;

  if (status === 'NOT_INITIATED') {
    const clean =
      totalRevs === 0 &&
      !hasPresentValue(quotation.activeAgreementId) &&
      !hasAnyAcceptMarker &&
      !hasPresentValue(quotation.agreementRejectReason) &&
      !hasPresentValue(quotation.agreementUpdatedAt);
    if (clean) {
      return { classification: 'GENUINE_DRAFT_PREVIEW', selectedRevisionId: null, draftPreviewEligible: true, failureCodes: [], reasons: [] };
    }
    const reasons: string[] = [];
    if (totalRevs > 0) reasons.push('NOT_INITIATED quotation has historical AgreementRevision records');
    if (hasPresentValue(quotation.activeAgreementId)) reasons.push('NOT_INITIATED quotation has activeAgreementId');
    if (hasAnyAcceptMarker) reasons.push('NOT_INITIATED quotation has historical acceptance markers');
    if (hasPresentValue(quotation.agreementRejectReason) || hasPresentValue(quotation.agreementUpdatedAt)) reasons.push('NOT_INITIATED quotation has historical agreement timestamps or rejection markers');
    return { classification: 'INCONSISTENT_AGREEMENT_STATE', selectedRevisionId: null, draftPreviewEligible: false, failureCodes: ['AGREEMENT_STATE_INCONSISTENT'], reasons };
  }

  if (status === 'INITIATED' || status === 'REJECTED') {
    if (hasAnyAcceptMarker) {
      return { classification: 'INCONSISTENT_AGREEMENT_STATE', selectedRevisionId: null, draftPreviewEligible: false, failureCodes: ['AGREEMENT_ACCEPTANCE_EVIDENCE_INCONSISTENT', 'AGREEMENT_STATE_INCONSISTENT'], reasons: [`${status} agreement contains leftover acceptance markers`] };
    }
    if (status === 'REJECTED' && quotation.agreementRejectReason != null && !isNonEmptyStr(quotation.agreementRejectReason)) {
      return { classification: 'INCONSISTENT_AGREEMENT_STATE', selectedRevisionId: null, draftPreviewEligible: false, failureCodes: ['AGREEMENT_STATE_INCONSISTENT'], reasons: ['REJECTED agreement has blank rejection reason'] };
    }
    if (quotation.activeAgreementId != null && !isNonEmptyStr(quotation.activeAgreementId)) {
      return { classification: 'INCONSISTENT_AGREEMENT_STATE', selectedRevisionId: null, draftPreviewEligible: false, failureCodes: ['AGREEMENT_STATE_INCONSISTENT'], reasons: ['Malformed empty activeAgreementId'] };
    }
    if (!quotation.activeAgreementId) {
      return { classification: 'MISSING_HISTORICAL_ORIGINAL', selectedRevisionId: null, draftPreviewEligible: false, failureCodes: ['AGREEMENT_HISTORICAL_ORIGINAL_MISSING', 'AGREEMENT_REVISION_MISSING'], reasons: [`${status} agreement is missing activeAgreementId`] };
    }
    if (!inv.map.has(quotation.activeAgreementId)) {
      return { classification: 'MISSING_HISTORICAL_ORIGINAL', selectedRevisionId: quotation.activeAgreementId, draftPreviewEligible: false, failureCodes: ['AGREEMENT_HISTORICAL_ORIGINAL_MISSING', 'AGREEMENT_REVISION_MISSING'], reasons: [`Active revision "${quotation.activeAgreementId}" is missing from persisted inventory`] };
    }
    return { classification: 'ISSUED_REVISION_PRESENT', selectedRevisionId: quotation.activeAgreementId, draftPreviewEligible: false, failureCodes: [], reasons: [] };
  }

  // status === 'ACCEPTED'
  if (quotation.acceptedAgreementId != null && !isNonEmptyStr(quotation.acceptedAgreementId)) {
    return { classification: 'INCONSISTENT_AGREEMENT_STATE', selectedRevisionId: null, draftPreviewEligible: false, failureCodes: ['AGREEMENT_STATE_INCONSISTENT'], reasons: ['Malformed empty acceptedAgreementId'] };
  }
  if (!quotation.acceptedAgreementId && !quotation.activeAgreementId) {
    return { classification: 'MISSING_HISTORICAL_ORIGINAL', selectedRevisionId: null, draftPreviewEligible: false, failureCodes: ['AGREEMENT_HISTORICAL_ORIGINAL_MISSING', 'AGREEMENT_REVISION_MISSING'], reasons: ['ACCEPTED agreement lacks acceptedAgreementId and activeAgreementId'] };
  }
  if (!quotation.acceptedAgreementId || quotation.activeAgreementId !== quotation.acceptedAgreementId) {
    return { classification: 'INCONSISTENT_AGREEMENT_STATE', selectedRevisionId: null, draftPreviewEligible: false, failureCodes: ['AGREEMENT_STATE_INCONSISTENT', 'AGREEMENT_ACCEPTANCE_EVIDENCE_INCONSISTENT'], reasons: ['Contradictory activeAgreementId and acceptedAgreementId on ACCEPTED agreement'] };
  }
  const missingEvidence = !parseIsoStrict(quotation.agreementAcceptedAt) || !isNonEmptyStr(quotation.acceptedByPhone) || !isValidSha256Hex(quotation.acceptedDocumentSha256) || typeof quotation.acceptedCommercialVersion !== 'number' || !Number.isInteger(quotation.acceptedCommercialVersion) || quotation.acceptedCommercialVersion < 1;
  if (missingEvidence) {
    return { classification: 'INCONSISTENT_AGREEMENT_STATE', selectedRevisionId: null, draftPreviewEligible: false, failureCodes: ['AGREEMENT_ACCEPTANCE_EVIDENCE_INCONSISTENT', 'AGREEMENT_STATE_INCONSISTENT'], reasons: ['ACCEPTED agreement has incomplete or malformed acceptance evidence'] };
  }
  const accRev = inv.map.get(quotation.acceptedAgreementId);
  if (!accRev) {
    return { classification: 'MISSING_HISTORICAL_ORIGINAL', selectedRevisionId: quotation.acceptedAgreementId, draftPreviewEligible: false, failureCodes: ['AGREEMENT_HISTORICAL_ORIGINAL_MISSING', 'AGREEMENT_REVISION_MISSING'], reasons: [`Accepted revision "${quotation.acceptedAgreementId}" is missing from persisted inventory`] };
  }
  if (quotation.acceptedCommercialVersion !== accRev.commercialVersion) {
    return { classification: 'INCONSISTENT_AGREEMENT_STATE', selectedRevisionId: quotation.acceptedAgreementId, draftPreviewEligible: false, failureCodes: ['AGREEMENT_COMMERCIAL_VERSION_MISMATCH', 'AGREEMENT_ACCEPTANCE_EVIDENCE_INCONSISTENT'], reasons: ['acceptedCommercialVersion does not match accepted revision commercialVersion'] };
  }
  return { classification: 'ISSUED_REVISION_PRESENT', selectedRevisionId: quotation.acceptedAgreementId, draftPreviewEligible: false, failureCodes: [], reasons: [] };
}

/**
 * Verifies exact revision ownership, UUID binding, issued timestamp, and operation-specific
 * commercial-version consistency using trusted database state.
 */
export function verifyAgreementRevisionIdentity(input: {
  readonly operation: AgreementIntegrityOperation | string;
  readonly quotation: TrustedQuotationLifecycleState;
  readonly expectedRevisionId: string | null;
  readonly expectedIssuedAtIso?: string | null;
  readonly revision: TrustedAgreementRevisionRecord | null | undefined;
  readonly submittedContext?: { readonly agreementId?: string | null; readonly commercialVersion?: number | null };
}): RevisionIdentityResult {
  const { operation, quotation, expectedRevisionId, expectedIssuedAtIso, revision, submittedContext } = input;
  const codes: AgreementIntegrityFailureCode[] = [];
  const reasons: string[] = [];

  if (!Object.prototype.hasOwnProperty.call(OPERATION_INTEGRITY_REQUIREMENTS, operation)) {
    return { valid: false, expectedRevisionId, actualRevisionId: revision?.id ?? null, quotationId: revision?.quotationId ?? quotation?.id ?? null, commercialVersion: null, issuedAtIso: null, failureCodes: ['AGREEMENT_OPERATION_UNSUPPORTED'], reasons: ['Unsupported agreement integrity operation'] };
  }

  if (!revision || typeof revision !== 'object') {
    return { valid: false, expectedRevisionId, actualRevisionId: null, quotationId: quotation.id, commercialVersion: null, issuedAtIso: null, failureCodes: ['AGREEMENT_REVISION_MISSING'], reasons: ['Revision record not supplied'] };
  }
  if (!isNonEmptyStr(revision.id)) {
    codes.push('AGREEMENT_REVISION_IDENTITY_MISMATCH');
    reasons.push('Revision id is missing or empty');
  }
  if (!isNonEmptyStr(revision.quotationId) || revision.quotationId !== quotation.id) {
    codes.push('AGREEMENT_REVISION_OWNERSHIP_MISMATCH');
    reasons.push('Revision does not belong to target quotation');
  }
  if (expectedRevisionId !== null && revision.id !== expectedRevisionId) {
    codes.push('AGREEMENT_REVISION_IDENTITY_MISMATCH');
    reasons.push(`Expected revision "${expectedRevisionId}" but loaded "${revision.id}"`);
  }
  const hasValidCv = typeof revision.commercialVersion === 'number' && Number.isInteger(revision.commercialVersion) && revision.commercialVersion >= 1;
  if (!hasValidCv) {
    codes.push('AGREEMENT_COMMERCIAL_VERSION_MISMATCH');
    reasons.push('Revision commercialVersion must be a positive integer');
  }
  const issuedAtIso = parseIsoStrict(revision.issuedAt);
  if (!issuedAtIso) {
    codes.push('AGREEMENT_REVISION_IDENTITY_MISMATCH');
    reasons.push('Revision issuedAt timestamp is missing or invalid');
  } else if (expectedIssuedAtIso && issuedAtIso !== expectedIssuedAtIso) {
    codes.push('AGREEMENT_REVISION_IDENTITY_MISMATCH');
    reasons.push(`Revision issuedAt "${issuedAtIso}" does not match expected "${expectedIssuedAtIso}"`);
  }

  const policy = OPERATION_INTEGRITY_REQUIREMENTS[operation as AgreementIntegrityOperation];
  if (policy.requiresInitiatedForMutation) {
    if (quotation.agreementStatus !== 'INITIATED') {
      codes.push('AGREEMENT_STATE_INCONSISTENT');
      reasons.push(`Operation ${operation} requires INITIATED status, got ${quotation.agreementStatus}`);
    }
    if (hasValidCv && revision.commercialVersion !== quotation.commercialVersion) {
      codes.push('AGREEMENT_COMMERCIAL_VERSION_MISMATCH');
      reasons.push(`Active ${operation} revision commercialVersion (${revision.commercialVersion}) does not match current quotation commercialVersion (${quotation.commercialVersion})`);
    }
  } else if (policy.isCandidateIssuance) {
    if (hasValidCv && revision.commercialVersion !== quotation.commercialVersion) {
      codes.push('AGREEMENT_COMMERCIAL_VERSION_MISMATCH');
      reasons.push(`Candidate issuance commercialVersion (${revision.commercialVersion}) does not match quotation commercialVersion (${quotation.commercialVersion})`);
    }
  } else if (quotation.agreementStatus === 'ACCEPTED') {
    if (quotation.acceptedCommercialVersion !== null && hasValidCv && revision.commercialVersion !== quotation.acceptedCommercialVersion) {
      codes.push('AGREEMENT_COMMERCIAL_VERSION_MISMATCH');
      reasons.push('Accepted revision commercialVersion contradicts acceptedCommercialVersion');
    }
    if (!isValidSha256Hex(quotation.acceptedDocumentSha256) || !isValidSha256Hex(revision.htmlSha256) || quotation.acceptedDocumentSha256 !== revision.htmlSha256) {
      codes.push('AGREEMENT_ACCEPTANCE_EVIDENCE_INCONSISTENT');
      reasons.push('Accepted document SHA-256 metadata does not match accepted revision htmlSha256');
    }
  }

  if (submittedContext?.agreementId !== undefined && submittedContext.agreementId !== revision.id) {
    codes.push('AGREEMENT_REVISION_IDENTITY_MISMATCH');
    reasons.push('Submitted agreementId does not match revision id');
  }
  if (submittedContext?.commercialVersion !== undefined && submittedContext.commercialVersion !== revision.commercialVersion) {
    codes.push('AGREEMENT_COMMERCIAL_VERSION_MISMATCH');
    reasons.push('Submitted commercialVersion does not match revision commercialVersion');
  }

  return {
    valid: codes.length === 0,
    expectedRevisionId,
    actualRevisionId: revision.id ?? null,
    quotationId: revision.quotationId ?? null,
    commercialVersion: hasValidCv ? revision.commercialVersion : null,
    issuedAtIso,
    failureCodes: dedup(codes),
    reasons,
  };
}

/**
 * Verifies a stored V1 or V2 agreement snapshot strictly against trusted revision metadata.
 * V2 requires exact canonical SHA-256 verification and all 4 revision context fields VERIFIED.
 * Historical V1 never claims payload SHA-256 verification or upgrades/rewrites stored JSON.
 */
export function verifyAgreementRevisionSnapshot(snapshot: unknown, trustedRevisionMeta: {
  readonly agreementId: string;
  readonly quotationId: string;
  readonly commercialVersion: number;
  readonly issuedAt: Date | string;
}): SnapshotIntegrityResult {
  if (snapshot === null || snapshot === undefined) {
    return { status: 'SNAPSHOT_MISSING', schemaVersion: null, eligible: false, payloadChecksumVerified: false, contextStatus: null, contextFields: null, unavailableGuarantees: [], failureCodes: ['AGREEMENT_SNAPSHOT_MISSING'], reasons: ['Agreement revision snapshot is missing'] };
  }
  const issuedAtIso = parseIsoStrict(trustedRevisionMeta.issuedAt);
  if (!isNonEmptyStr(trustedRevisionMeta.agreementId) || !isNonEmptyStr(trustedRevisionMeta.quotationId) || typeof trustedRevisionMeta.commercialVersion !== 'number' || !Number.isInteger(trustedRevisionMeta.commercialVersion) || trustedRevisionMeta.commercialVersion < 1 || !issuedAtIso) {
    return { status: 'SNAPSHOT_CONTEXT_INCOMPLETE', schemaVersion: null, eligible: false, payloadChecksumVerified: false, contextStatus: null, contextFields: null, unavailableGuarantees: [], failureCodes: ['AGREEMENT_SNAPSHOT_CONTEXT_INCOMPLETE'], reasons: ['Trusted revision context is incomplete for snapshot verification'] };
  }

  // Reject malformed non-null optional v1 identity values before delegating so contradictory types never appear UNAVAILABLE_HISTORICAL
  if (snapshot && typeof snapshot === 'object' && !Array.isArray(snapshot) && (snapshot as Record<string, unknown>).schemaVersion === 1) {
    const q = (snapshot as Record<string, unknown>).quotation as Record<string, unknown> | undefined;
    if (q && typeof q === 'object' && !Array.isArray(q)) {
      if (q.id !== undefined && q.id !== null && (typeof q.id !== 'string' || !q.id.trim())) {
        return { status: 'SNAPSHOT_MALFORMED', schemaVersion: 1, eligible: false, payloadChecksumVerified: false, contextStatus: null, contextFields: null, unavailableGuarantees: [], failureCodes: ['AGREEMENT_SNAPSHOT_INVALID'], reasons: ['Historical V1 snapshot contains malformed quotation.id'] };
      }
      if (q.commercialVersion !== undefined && q.commercialVersion !== null && (!Number.isInteger(q.commercialVersion) || (q.commercialVersion as number) < 1)) {
        return { status: 'SNAPSHOT_MALFORMED', schemaVersion: 1, eligible: false, payloadChecksumVerified: false, contextStatus: null, contextFields: null, unavailableGuarantees: [], failureCodes: ['AGREEMENT_SNAPSHOT_INVALID'], reasons: ['Historical V1 snapshot contains malformed quotation.commercialVersion'] };
      }
    }
  }

  const context: AgreementRevisionContext = {
    agreementId: trustedRevisionMeta.agreementId,
    quotationId: trustedRevisionMeta.quotationId,
    commercialVersion: trustedRevisionMeta.commercialVersion,
    issuedAt: issuedAtIso,
  };

  try {
    const res = readAgreementSnapshot(snapshot, context);
    if (res.schemaVersion === 1) {
      const unavailable: string[] = ['SNAPSHOT_PAYLOAD_CHECKSUM'];
      if (res.contextVerification.fields.quotationId === 'UNAVAILABLE_HISTORICAL') unavailable.push('V1_SNAPSHOT_QUOTATION_ID');
      if (res.contextVerification.fields.commercialVersion === 'UNAVAILABLE_HISTORICAL') unavailable.push('V1_SNAPSHOT_COMMERCIAL_VERSION');
      return {
        status: 'HISTORICAL_V1_COMPATIBLE',
        schemaVersion: 1,
        eligible: true,
        payloadChecksumVerified: false,
        contextStatus: res.contextVerification.status,
        contextFields: res.contextVerification.fields,
        unavailableGuarantees: unavailable,
        failureCodes: [],
        reasons: [],
      };
    }

    if (res.integrityStatus !== 'SNAPSHOT_CHECKSUM_VERIFIED' || !res.contextVerified || res.contextVerification.status !== 'VERIFIED') {
      return { status: 'SNAPSHOT_CONTEXT_INCOMPLETE', schemaVersion: 2, eligible: false, payloadChecksumVerified: false, contextStatus: res.contextVerification.status, contextFields: res.contextVerification.fields, unavailableGuarantees: [], failureCodes: ['AGREEMENT_SNAPSHOT_CONTEXT_INCOMPLETE'], reasons: ['V2 snapshot did not achieve full VERIFIED 4-field revision context'] };
    }

    return {
      status: 'V2_REVISION_BOUND_VERIFIED',
      schemaVersion: 2,
      eligible: true,
      payloadChecksumVerified: true,
      contextStatus: res.contextVerification.status,
      contextFields: res.contextVerification.fields,
      unavailableGuarantees: [],
      failureCodes: [],
      reasons: [],
    };
  } catch (err) {
    if (err instanceof AgreementIntegrityError) {
      const c = err.code;
      if (c === 'UNSUPPORTED_SNAPSHOT_VERSION') {
        return { status: 'SNAPSHOT_VERSION_UNSUPPORTED', schemaVersion: null, eligible: false, payloadChecksumVerified: false, contextStatus: null, contextFields: null, unavailableGuarantees: [], failureCodes: ['AGREEMENT_SNAPSHOT_VERSION_UNSUPPORTED'], reasons: [err.message] };
      }
      if (c === 'SNAPSHOT_CHECKSUM_MISMATCH') {
        return { status: 'SNAPSHOT_PAYLOAD_INTEGRITY_FAILED', schemaVersion: 2, eligible: false, payloadChecksumVerified: false, contextStatus: null, contextFields: null, unavailableGuarantees: [], failureCodes: ['AGREEMENT_SNAPSHOT_CHECKSUM_MISMATCH'], reasons: [err.message] };
      }
      if (c === 'AGREEMENT_IDENTITY_MISMATCH' || c === 'QUOTATION_IDENTITY_MISMATCH' || c === 'COMMERCIAL_VERSION_MISMATCH' || c === 'ISSUED_AT_MISMATCH') {
        return { status: 'SNAPSHOT_CONTEXT_MISMATCH', schemaVersion: null, eligible: false, payloadChecksumVerified: false, contextStatus: null, contextFields: null, unavailableGuarantees: [], failureCodes: ['AGREEMENT_SNAPSHOT_CONTEXT_MISMATCH'], reasons: [err.message] };
      }
      return { status: 'SNAPSHOT_MALFORMED', schemaVersion: null, eligible: false, payloadChecksumVerified: false, contextStatus: null, contextFields: null, unavailableGuarantees: [], failureCodes: ['AGREEMENT_SNAPSHOT_INVALID'], reasons: [err.message] };
    }
    throw err;
  }
}

const NOT_CHECKED_ARTIFACT: DetailedArtifactIntegrityResult = Object.freeze({ status: 'NOT_CHECKED', verified: false, checked: false, expectedSha256: null, actualSha256: null, failureCode: null });

function inspectSingleHtml(html: string | null | undefined, htmlSha256: string | null | undefined): DetailedArtifactIntegrityResult {
  const res = verifyHtmlArtifactIntegrity(html, htmlSha256);
  if (res.status === 'VERIFIED') return { ...res, checked: true, failureCode: null };
  if (res.status === 'ARTIFACT_MISSING') {
    const empty = typeof html === 'string' && html.length === 0;
    return { ...res, status: empty ? 'ARTIFACT_EMPTY' : 'ARTIFACT_MISSING', checked: true, failureCode: empty ? 'AGREEMENT_HTML_EMPTY' : 'AGREEMENT_HTML_MISSING' };
  }
  const map: Record<'CHECKSUM_MISSING' | 'CHECKSUM_MALFORMED' | 'CHECKSUM_MISMATCH', AgreementIntegrityFailureCode> = {
    CHECKSUM_MISSING: 'AGREEMENT_HTML_CHECKSUM_MISSING',
    CHECKSUM_MALFORMED: 'AGREEMENT_HTML_CHECKSUM_MALFORMED',
    CHECKSUM_MISMATCH: 'AGREEMENT_HTML_CHECKSUM_MISMATCH',
  };
  return { ...res, checked: true, failureCode: map[res.status] };
}

function inspectSinglePdf(pdf: Buffer | Uint8Array | null | undefined, pdfSha256: string | null | undefined): DetailedArtifactIntegrityResult {
  const res = verifyPdfArtifactIntegrity(pdf, pdfSha256);
  if (res.status === 'VERIFIED') return { ...res, checked: true, failureCode: null };
  if (res.status === 'ARTIFACT_MISSING') {
    const empty = pdf instanceof Uint8Array && pdf.length === 0;
    return { ...res, status: empty ? 'ARTIFACT_EMPTY' : 'ARTIFACT_MISSING', checked: true, failureCode: empty ? 'AGREEMENT_PDF_EMPTY' : 'AGREEMENT_PDF_MISSING' };
  }
  const map: Record<'CHECKSUM_MISSING' | 'CHECKSUM_MALFORMED' | 'CHECKSUM_MISMATCH', AgreementIntegrityFailureCode> = {
    CHECKSUM_MISSING: 'AGREEMENT_PDF_CHECKSUM_MISSING',
    CHECKSUM_MALFORMED: 'AGREEMENT_PDF_CHECKSUM_MALFORMED',
    CHECKSUM_MISMATCH: 'AGREEMENT_PDF_CHECKSUM_MISMATCH',
  };
  return { ...res, checked: true, failureCode: map[res.status] };
}

/**
 * Independently verifies original HTML and PDF artifacts without modifying, normalizing,
 * or re-rendering bytes; uninspected artifacts remain explicitly `NOT_CHECKED`.
 */
export function verifyAgreementRevisionArtifacts(
  artifacts: { readonly html: string | null | undefined; readonly htmlSha256: string | null | undefined; readonly pdf: Buffer | Uint8Array | null | undefined; readonly pdfSha256: string | null | undefined },
  options: { readonly checkHtml: boolean; readonly checkPdf: boolean },
): { readonly html: DetailedArtifactIntegrityResult; readonly pdf: DetailedArtifactIntegrityResult } {
  return {
    html: options.checkHtml ? inspectSingleHtml(artifacts.html, artifacts.htmlSha256) : NOT_CHECKED_ARTIFACT,
    pdf: options.checkPdf ? inspectSinglePdf(artifacts.pdf, artifacts.pdfSha256) : NOT_CHECKED_ARTIFACT,
  };
}

/**
 * Exhaustive operation-specific agreement revision integrity boundary.
 * Evaluates lifecycle classification, revision identity, applicable snapshot guarantees,
 * and required HTML/PDF artifacts under deterministic precedence without touching runtime DB/routes.
 */
export function evaluateAgreementOperationIntegrity(input: AgreementOperationEvaluationInput): AgreementOperationIntegrityResult {
  const emptyUnchecked = { html: NOT_CHECKED_ARTIFACT, pdf: NOT_CHECKED_ARTIFACT };
  const unverifiedSnapshot: SnapshotIntegrityResult = { status: 'NOT_CHECKED', schemaVersion: null, eligible: false, payloadChecksumVerified: false, contextStatus: null, contextFields: null, unavailableGuarantees: [], failureCodes: [], reasons: [] };

  if (!Object.prototype.hasOwnProperty.call(OPERATION_INTEGRITY_REQUIREMENTS, input.operation)) {
    const lifecycle = classifyAgreementLifecycle(input.quotation, input.revisionInventory);
    return {
      operation: String(input.operation),
      verificationContext: 'NONE',
      policy: null,
      lifecycle,
      revisionIdentity: { valid: false, expectedRevisionId: null, actualRevisionId: null, quotationId: null, commercialVersion: null, issuedAtIso: null, failureCodes: ['AGREEMENT_OPERATION_UNSUPPORTED'], reasons: ['Unsupported agreement integrity operation'] },
      snapshot: unverifiedSnapshot,
      artifacts: emptyUnchecked,
      eligibility: { permitted: false, verificationContext: 'NONE', draftPreviewEligible: false, issuedArtifactVerified: false, candidateArtifactVerified: false, failureCodes: ['AGREEMENT_OPERATION_UNSUPPORTED'], diagnosticFailureCodes: [] },
      trustBoundaryNote: 'LOCAL_SHA256_INTEGRITY_ONLY_NO_SIGNATURE_OR_ACTOR_AUTH',
    };
  }

  const operation = input.operation as AgreementIntegrityOperation;
  const policy = OPERATION_INTEGRITY_REQUIREMENTS[operation];
  const lifecycle = classifyAgreementLifecycle(input.quotation, input.revisionInventory);

  if (policy.isCandidateIssuance) {
    const q = input.quotation;
    const statusOk =
      (q?.agreementStatus === 'NOT_INITIATED' && lifecycle.classification === 'GENUINE_DRAFT_PREVIEW') ||
      (q?.agreementStatus === 'REJECTED' && lifecycle.classification === 'ISSUED_REVISION_PRESENT');
    if (!statusOk) {
      const codes = dedup<AgreementIntegrityFailureCode>(lifecycle.failureCodes.length > 0 ? lifecycle.failureCodes : ['AGREEMENT_STATE_INCONSISTENT']);
      const reasons = lifecycle.reasons.length > 0 ? lifecycle.reasons : [`Quotation in status "${String(q?.agreementStatus)}" is ineligible for new candidate issuance`];
      return {
        operation,
        verificationContext: 'CANDIDATE_REVISION',
        policy,
        lifecycle,
        revisionIdentity: { valid: false, expectedRevisionId: input.candidateContext?.agreementId ?? null, actualRevisionId: input.revision?.id ?? null, quotationId: q?.id ?? null, commercialVersion: null, issuedAtIso: null, failureCodes: codes, reasons },
        snapshot: unverifiedSnapshot,
        artifacts: emptyUnchecked,
        eligibility: { permitted: false, verificationContext: 'CANDIDATE_REVISION', draftPreviewEligible: false, issuedArtifactVerified: false, candidateArtifactVerified: false, failureCodes: codes, diagnosticFailureCodes: [] },
        trustBoundaryNote: 'LOCAL_SHA256_INTEGRITY_ONLY_NO_SIGNATURE_OR_ACTOR_AUTH',
      };
    }

    const ctx = input.candidateContext;
    const ctxIssuedIso = ctx ? parseIsoStrict(ctx.issuedAt) : null;
    const ctxIncomplete = !ctx || typeof ctx !== 'object' || !isNonEmptyStr(ctx.agreementId) || !isNonEmptyStr(ctx.quotationId) || typeof ctx.commercialVersion !== 'number' || !Number.isInteger(ctx.commercialVersion) || ctx.commercialVersion < 1 || !ctxIssuedIso;
    if (ctxIncomplete) {
      return {
        operation,
        verificationContext: 'CANDIDATE_REVISION',
        policy,
        lifecycle,
        revisionIdentity: { valid: false, expectedRevisionId: ctx?.agreementId ?? null, actualRevisionId: input.revision?.id ?? null, quotationId: q.id, commercialVersion: null, issuedAtIso: null, failureCodes: ['AGREEMENT_SNAPSHOT_CONTEXT_INCOMPLETE'], reasons: ['Trusted candidateContext requires non-empty agreementId, quotationId, commercialVersion >= 1, and valid issuedAt'] },
        snapshot: unverifiedSnapshot,
        artifacts: emptyUnchecked,
        eligibility: { permitted: false, verificationContext: 'CANDIDATE_REVISION', draftPreviewEligible: false, issuedArtifactVerified: false, candidateArtifactVerified: false, failureCodes: ['AGREEMENT_SNAPSHOT_CONTEXT_INCOMPLETE'], diagnosticFailureCodes: [] },
        trustBoundaryNote: 'LOCAL_SHA256_INTEGRITY_ONLY_NO_SIGNATURE_OR_ACTOR_AUTH',
      };
    }

    const preCodes: AgreementIntegrityFailureCode[] = [];
    const preReasons: string[] = [];
    if (ctx.quotationId !== q.id) {
      preCodes.push('AGREEMENT_REVISION_OWNERSHIP_MISMATCH');
      preReasons.push('Candidate context quotationId does not match target quotation');
    }
    if (ctx.commercialVersion !== q.commercialVersion) {
      preCodes.push('AGREEMENT_COMMERCIAL_VERSION_MISMATCH');
      preReasons.push('Candidate context commercialVersion does not match target quotation commercialVersion');
    }
    const inv = input.revisionInventory!;
    if (inv.isComplete !== true || inv.revisions.length !== inv.totalRevisions) {
      preCodes.push('AGREEMENT_REVISION_INVENTORY_UNAVAILABLE');
      preReasons.push('Complete revision inventory (isComplete === true) is required to verify candidate UUID uniqueness');
    } else if (inv.revisions.some(r => r.id === ctx.agreementId) || ctx.agreementId === q.activeAgreementId || ctx.agreementId === q.acceptedAgreementId) {
      preCodes.push('AGREEMENT_REVISION_IDENTITY_MISMATCH');
      preReasons.push(`Candidate agreementId "${ctx.agreementId}" collides with existing revision inventory`);
    }

    const revId = verifyAgreementRevisionIdentity({
      operation,
      quotation: q,
      expectedRevisionId: ctx.agreementId,
      expectedIssuedAtIso: ctxIssuedIso,
      revision: input.revision,
      submittedContext: input.submittedContext,
    });
    const combinedIdCodes = dedup<AgreementIntegrityFailureCode>([...preCodes, ...revId.failureCodes]);
    const combinedIdValid = preCodes.length === 0 && revId.valid;
    const snap = input.revision
      ? verifyAgreementRevisionSnapshot(input.revision.snapshot, { agreementId: ctx.agreementId, quotationId: ctx.quotationId, commercialVersion: ctx.commercialVersion, issuedAt: ctxIssuedIso })
      : unverifiedSnapshot;
    const arts = input.revision
      ? verifyAgreementRevisionArtifacts(input.revision, { checkHtml: policy.htmlRequired, checkPdf: policy.pdfRequired })
      : emptyUnchecked;
    const failureCodes = dedup<AgreementIntegrityFailureCode>([
      ...combinedIdCodes,
      ...snap.failureCodes,
      ...(policy.htmlRequired && arts.html.failureCode ? [arts.html.failureCode] : []),
      ...(policy.pdfRequired && arts.pdf.failureCode ? [arts.pdf.failureCode] : []),
    ]);
    const permitted = combinedIdValid && snap.eligible && arts.html.verified && arts.pdf.verified && failureCodes.length === 0;
    return {
      operation,
      verificationContext: 'CANDIDATE_REVISION',
      policy,
      lifecycle,
      revisionIdentity: { ...revId, valid: combinedIdValid, expectedRevisionId: ctx.agreementId, failureCodes: combinedIdCodes, reasons: [...preReasons, ...revId.reasons] },
      snapshot: snap,
      artifacts: arts,
      eligibility: { permitted, verificationContext: 'CANDIDATE_REVISION', draftPreviewEligible: false, issuedArtifactVerified: false, candidateArtifactVerified: permitted, failureCodes, diagnosticFailureCodes: [] },
      trustBoundaryNote: 'LOCAL_SHA256_INTEGRITY_ONLY_NO_SIGNATURE_OR_ACTOR_AUTH',
    };
  }

  if (lifecycle.classification !== 'ISSUED_REVISION_PRESENT') {
    const draftOk = lifecycle.classification === 'GENUINE_DRAFT_PREVIEW' && (operation === 'RETRIEVE_HTML' || operation === 'RETRIEVE_PDF');
    const codes = dedup<AgreementIntegrityFailureCode>(lifecycle.failureCodes.length > 0 ? lifecycle.failureCodes : ['AGREEMENT_REVISION_MISSING']);
    return {
      operation,
      verificationContext: 'PERSISTED_REVISION',
      policy,
      lifecycle,
      revisionIdentity: { valid: false, expectedRevisionId: lifecycle.selectedRevisionId, actualRevisionId: input.revision?.id ?? null, quotationId: input.quotation?.id ?? null, commercialVersion: null, issuedAtIso: null, failureCodes: codes, reasons: lifecycle.reasons.length ? lifecycle.reasons : ['No issued agreement revision exists'] },
      snapshot: unverifiedSnapshot,
      artifacts: emptyUnchecked,
      eligibility: { permitted: false, verificationContext: 'PERSISTED_REVISION', draftPreviewEligible: draftOk, issuedArtifactVerified: false, candidateArtifactVerified: false, failureCodes: codes, diagnosticFailureCodes: [] },
      trustBoundaryNote: 'LOCAL_SHA256_INTEGRITY_ONLY_NO_SIGNATURE_OR_ACTOR_AUTH',
    };
  }

  const revId = verifyAgreementRevisionIdentity({ operation, quotation: input.quotation, expectedRevisionId: lifecycle.selectedRevisionId, revision: input.revision, submittedContext: input.submittedContext });
  const snap = revId.valid && input.revision && revId.issuedAtIso
    ? verifyAgreementRevisionSnapshot(input.revision.snapshot, { agreementId: input.revision.id, quotationId: input.revision.quotationId, commercialVersion: input.revision.commercialVersion, issuedAt: revId.issuedAtIso })
    : unverifiedSnapshot;

  const checkHtml = policy.htmlRequired || Boolean(input.inspectAllForDiagnostics);
  const checkPdf = policy.pdfRequired || Boolean(input.inspectAllForDiagnostics);
  const arts = input.revision ? verifyAgreementRevisionArtifacts(input.revision, { checkHtml, checkPdf }) : emptyUnchecked;

  const requiredFailureCodes = dedup([
    ...revId.failureCodes,
    ...snap.failureCodes,
    ...(policy.htmlRequired && arts.html.failureCode ? [arts.html.failureCode] : []),
    ...(policy.pdfRequired && arts.pdf.failureCode ? [arts.pdf.failureCode] : []),
  ]);
  const diagnosticFailureCodes = dedup([
    ...(!policy.htmlRequired && arts.html.failureCode ? [arts.html.failureCode] : []),
    ...(!policy.pdfRequired && arts.pdf.failureCode ? [arts.pdf.failureCode] : []),
  ]);

  const htmlReqOk = !policy.htmlRequired || arts.html.verified;
  const pdfReqOk = !policy.pdfRequired || arts.pdf.verified;
  const permitted = revId.valid && snap.eligible && htmlReqOk && pdfReqOk && requiredFailureCodes.length === 0;

  return {
    operation,
    verificationContext: 'PERSISTED_REVISION',
    policy,
    lifecycle,
    revisionIdentity: revId,
    snapshot: snap,
    artifacts: arts,
    eligibility: { permitted, verificationContext: 'PERSISTED_REVISION', draftPreviewEligible: false, issuedArtifactVerified: permitted, candidateArtifactVerified: false, failureCodes: requiredFailureCodes, diagnosticFailureCodes },
    trustBoundaryNote: 'LOCAL_SHA256_INTEGRITY_ONLY_NO_SIGNATURE_OR_ACTOR_AUTH',
  };
}
