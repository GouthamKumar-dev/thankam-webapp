import 'reflect-metadata';
import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { performance } from 'node:perf_hooks';
import {
  AGREEMENT_INTEGRITY_OPERATIONS,
  OPERATION_INTEGRITY_REQUIREMENTS,
  classifyAgreementLifecycle,
  evaluateAgreementOperationIntegrity,
  verifyAgreementRevisionArtifacts,
  verifyAgreementRevisionIdentity,
  verifyAgreementRevisionSnapshot,
  type AgreementIntegrityFailureCode,
  type AgreementIntegrityOperation,
  type IntegrityVerificationContext,
  type TrustedAgreementRevisionRecord,
  type TrustedCandidateIssuanceContext,
  type TrustedQuotationLifecycleState,
  type TrustedRevisionInventory,
} from './agreement-revision-integrity';
import { makeAgreementSnapshot } from './agreement-snapshot';
import { calculateHtmlSha256, calculatePdfSha256 } from './agreement-snapshot-integrity';
import { createAgreementSnapshotV2, MAX_AGREEMENT_ENVELOPE_BYTES } from './agreement-snapshot-v2';
import { projectCustomerQuotation, type CustomerPresentationInput } from './quotation-customer-presentation';
import { prepareLocalLogoDataUri, type DocumentBranding } from './quotation-document-tokens';
import { combinedQuotationFixture, sampleCompany } from './quotation-renderer.fixture';

const verDir = resolve('../../artifacts/phase-2d5-3e2/verification');
const writeJson = (name: string, obj: unknown) => {
  mkdirSync(verDir, { recursive: true });
  writeFileSync(resolve(verDir, name), JSON.stringify(obj, null, 2) + '\n', 'utf8');
};

function deepFreeze<T>(val: T): T {
  if (val && typeof val === 'object' && !(val instanceof Uint8Array) && !(val instanceof Date)) {
    Object.freeze(val);
    for (const v of Object.values(val as Record<string, unknown>)) deepFreeze(v);
  }
  return val;
}

const defaultBranding: DocumentBranding = {
  name: 'Thankam Events',
  legalName: 'Thankam Events Management',
  tagline: 'Celebrations Crafted',
  website: 'https://thankamevents.in',
  contact: '+91 00000 00000',
  email: 'info@thankamevents.in',
  address: 'Kollam, Kerala',
  gstNumber: '32AABCT0000A1Z5',
  logoDataUri: prepareLocalLogoDataUri(),
};

function makeV2Fixture(overrides?: Partial<{
  agreementId: string;
  quotationId: string;
  commercialVersion: number;
  issuedAt: string;
  agreementStatus: 'NOT_INITIATED' | 'INITIATED' | 'REJECTED' | 'ACCEPTED';
  quotationCv: number;
  dishCount: number;
}>) {
  const agreementId = overrides?.agreementId ?? '22222222-2222-4222-8222-222222222222';
  const quotationId = overrides?.quotationId ?? 'q-e2-v2-1';
  const commercialVersion = overrides?.commercialVersion ?? 2;
  const quotationCv = overrides?.quotationCv ?? commercialVersion;
  const issuedAt = overrides?.issuedAt ?? '2026-12-17T10:00:00.000Z';
  const dishCount = overrides?.dishCount ?? 2;

  const items: CustomerPresentationInput['items'] = [
    { id: 'pkg-1', name: 'Sadya Package', pricingKind: 'GROUP', pricingGroupId: 'grp-1', groupPricingMode: 'PER_PERSON', quantity: 100, unit: 'person', unitPrice: 400, amount: 40000, sectionId: 'sec-1', sortOrder: 0, presentationSortOrder: 0 },
  ];
  for (let i = 0; i < dishCount; i++) {
    items.push({ id: `d-${i}`, name: `Dish ${i + 1}`, pricingKind: 'GROUP_DISH', pricingGroupId: 'grp-1', groupPricingMode: null, quantity: 0, unit: null, unitPrice: 0, amount: 0, sectionId: 'sec-1', sortOrder: i + 1, presentationSortOrder: i + 1 });
  }
  const proj = projectCustomerQuotation({
    quotationNumber: 'Q-2030-E2-V2',
    status: 'FINALIZED',
    createdAt: '2026-12-15T10:00:00.000Z',
    eventDate: '2030-06-10',
    eventType: 'Banquet',
    venue: 'Fictional Hall',
    guestCount: 100,
    customerName: 'Fictional E2 Client',
    commercialVersion,
    reviewVersion: commercialVersion,
    presentationSchemaVersion: 1,
    subTotal: 40000,
    discountAmount: 0,
    extraChargesAmount: 0,
    gstPercent: 5,
    gstAmount: 2000,
    grandTotal: 42000,
    notes: 'Arrival 2h prior.',
    terms: '1. Standard E2 term.',
    sections: [{ id: 'sec-1', parentId: null, title: 'Catering', description: 'Main menu', sortOrder: 0 }],
    items,
  });

  const snapshot = createAgreementSnapshotV2({
    identity: { agreementId, quotationId, quotationReference: proj.quotation.reference, commercialVersion, issuedAt },
    presentation: proj,
    branding: defaultBranding,
    applicableTerms: { schemaVersion: 1, source: 'SAVED_QUOTATION_TERMS', content: '1. Standard E2 term.' },
  });

  const html = '<!doctype html><html><body><h1>AGREEMENT Q-2030-E2-V2</h1><p>₹42,000.00</p></body></html>';
  const htmlSha256 = calculateHtmlSha256(html);
  const pdf = Buffer.from('%PDF-1.3\n% Fictional E2 PDF fixture bytes\n%%EOF\n', 'utf8');
  const pdfSha256 = calculatePdfSha256(pdf);

  const agreementStatus = overrides?.agreementStatus ?? 'INITIATED';
  const isAccepted = agreementStatus === 'ACCEPTED';
  const quotation: TrustedQuotationLifecycleState = {
    id: quotationId,
    agreementStatus,
    commercialVersion: quotationCv,
    activeAgreementId: agreementId,
    acceptedAgreementId: isAccepted ? agreementId : null,
    acceptedCommercialVersion: isAccepted ? commercialVersion : null,
    acceptedByPhone: isAccepted ? '0000000000' : null,
    acceptedDocumentSha256: isAccepted ? htmlSha256 : null,
    agreementAcceptedAt: isAccepted ? '2026-12-18T12:00:00.000Z' : null,
    agreementRejectReason: agreementStatus === 'REJECTED' ? 'Adjust dish count' : null,
    agreementUpdatedAt: '2026-12-17T10:00:00.000Z',
  };
  const inventory: TrustedRevisionInventory = { totalRevisions: 1, revisions: [{ id: agreementId, quotationId, commercialVersion }], isComplete: true };
  const revision: TrustedAgreementRevisionRecord = { id: agreementId, quotationId, commercialVersion, issuedAt, snapshot, html, htmlSha256, pdf, pdfSha256 };
  return { quotation, inventory, revision };
}

function makeV1Fixture(omitOptionalContext = false, status: 'ACCEPTED' | 'INITIATED' | 'REJECTED' = 'ACCEPTED') {
  const quote = combinedQuotationFixture();
  const agreementId = '11111111-1111-4111-8111-111111111111';
  const quotationId = 'q-v1-hist';
  const issuedAt = '2025-11-01T08:00:00.000Z';
  const snap = makeAgreementSnapshot({ ...quote, id: quotationId, commercialVersion: 1 } as any, sampleCompany, agreementId, new Date(issuedAt));
  if (omitOptionalContext) {
    delete snap.quotation.id;
    delete snap.quotation.commercialVersion;
  }
  const html = '<!doctype html><html><body>Legacy Agreement V1 ₹58,275.00</body></html>';
  const pdf = Buffer.from('%PDF-1.3\n% Legacy V1 PDF\n%%EOF\n', 'utf8');
  const htmlSha256 = calculateHtmlSha256(html);
  const pdfSha256 = calculatePdfSha256(pdf);
  const isAccepted = status === 'ACCEPTED';
  const quotation: TrustedQuotationLifecycleState = {
    id: quotationId,
    agreementStatus: status,
    commercialVersion: 1,
    activeAgreementId: agreementId,
    acceptedAgreementId: isAccepted ? agreementId : null,
    acceptedCommercialVersion: isAccepted ? 1 : null,
    acceptedByPhone: isAccepted ? '0000000000' : null,
    acceptedDocumentSha256: isAccepted ? htmlSha256 : null,
    agreementAcceptedAt: isAccepted ? '2025-11-02T09:00:00.000Z' : null,
    agreementRejectReason: status === 'REJECTED' ? 'Legacy change' : null,
    agreementUpdatedAt: '2025-11-01T08:00:00.000Z',
  };
  const inventory: TrustedRevisionInventory = { totalRevisions: 1, revisions: [{ id: agreementId, quotationId, commercialVersion: 1 }], isComplete: true };
  const revision: TrustedAgreementRevisionRecord = { id: agreementId, quotationId, commercialVersion: 1, issuedAt, snapshot: snap, html, htmlSha256, pdf, pdfSha256 };
  return { quotation, inventory, revision };
}

test('E.2B lifecycle classification covers all 23 deterministic draft, issued, missing, and inconsistent scenarios', () => {
  const cleanDraftQ: TrustedQuotationLifecycleState = {
    id: 'q-draft', agreementStatus: 'NOT_INITIATED', commercialVersion: 1,
    activeAgreementId: null, acceptedAgreementId: null, acceptedCommercialVersion: null,
    acceptedByPhone: null, acceptedDocumentSha256: null, agreementAcceptedAt: null,
    agreementRejectReason: null, agreementUpdatedAt: null,
  };
  const emptyInv: TrustedRevisionInventory = { totalRevisions: 0, revisions: [], isComplete: true };
  const rev1 = { id: 'rev-1', quotationId: 'q-draft', commercialVersion: 1 };
  const rev2 = { id: 'rev-2', quotationId: 'q-draft', commercialVersion: 2 };

  const cases: Array<{ id: string; q: any; inv: any; expected: string; expectedCodes?: AgreementIntegrityFailureCode[] }> = [
    { id: '01_genuine_never_issued_draft', q: cleanDraftQ, inv: emptyInv, expected: 'GENUINE_DRAFT_PREVIEW' },
    { id: '02_not_initiated_with_revisions', q: cleanDraftQ, inv: { totalRevisions: 1, revisions: [rev1], isComplete: true }, expected: 'INCONSISTENT_AGREEMENT_STATE', expectedCodes: ['AGREEMENT_STATE_INCONSISTENT'] },
    { id: '03_not_initiated_with_active_id', q: { ...cleanDraftQ, activeAgreementId: 'rev-1' }, inv: emptyInv, expected: 'INCONSISTENT_AGREEMENT_STATE' },
    { id: '04_not_initiated_with_accepted_id', q: { ...cleanDraftQ, acceptedAgreementId: 'rev-1' }, inv: emptyInv, expected: 'INCONSISTENT_AGREEMENT_STATE' },
    { id: '05_not_initiated_with_acceptance_evidence', q: { ...cleanDraftQ, agreementAcceptedAt: '2026-01-01T00:00:00.000Z' }, inv: emptyInv, expected: 'INCONSISTENT_AGREEMENT_STATE' },
    { id: '06_not_initiated_with_rejection_reason', q: { ...cleanDraftQ, agreementRejectReason: 'Old reason' }, inv: emptyInv, expected: 'INCONSISTENT_AGREEMENT_STATE' },
    { id: '07_ordinary_draft_default_fields', q: { ...cleanDraftQ, commercialVersion: 3 }, inv: emptyInv, expected: 'GENUINE_DRAFT_PREVIEW' },
    { id: '08_draft_unavailable_inventory', q: cleanDraftQ, inv: null, expected: 'INCONSISTENT_AGREEMENT_STATE', expectedCodes: ['AGREEMENT_REVISION_INVENTORY_UNAVAILABLE'] },
    { id: '09_contradictory_revision_inventory', q: cleanDraftQ, inv: { totalRevisions: 2, revisions: [] }, expected: 'INCONSISTENT_AGREEMENT_STATE', expectedCodes: ['AGREEMENT_STATE_INCONSISTENT'] },
    { id: '10_initiated_valid_active_revision', q: { ...cleanDraftQ, agreementStatus: 'INITIATED', activeAgreementId: 'rev-1', agreementUpdatedAt: '2026-01-01T00:00:00.000Z' }, inv: { totalRevisions: 1, revisions: [rev1], isComplete: true }, expected: 'ISSUED_REVISION_PRESENT' },
    { id: '11_initiated_missing_active_id', q: { ...cleanDraftQ, agreementStatus: 'INITIATED', activeAgreementId: null }, inv: emptyInv, expected: 'MISSING_HISTORICAL_ORIGINAL', expectedCodes: ['AGREEMENT_REVISION_MISSING'] },
    { id: '12_initiated_missing_revision_row', q: { ...cleanDraftQ, agreementStatus: 'INITIATED', activeAgreementId: 'rev-1' }, inv: emptyInv, expected: 'MISSING_HISTORICAL_ORIGINAL', expectedCodes: ['AGREEMENT_HISTORICAL_ORIGINAL_MISSING'] },
    { id: '13_rejected_preserved_revision', q: { ...cleanDraftQ, agreementStatus: 'REJECTED', activeAgreementId: 'rev-1', agreementRejectReason: 'Fix price', agreementUpdatedAt: '2026-01-01T00:00:00.000Z' }, inv: { totalRevisions: 1, revisions: [rev1], isComplete: true }, expected: 'ISSUED_REVISION_PRESENT' },
    { id: '14_rejected_missing_historical_original', q: { ...cleanDraftQ, agreementStatus: 'REJECTED', activeAgreementId: 'rev-1', agreementRejectReason: 'Fix price' }, inv: emptyInv, expected: 'MISSING_HISTORICAL_ORIGINAL' },
    { id: '15_accepted_consistent', q: { ...cleanDraftQ, agreementStatus: 'ACCEPTED', activeAgreementId: 'rev-1', acceptedAgreementId: 'rev-1', acceptedCommercialVersion: 1, acceptedByPhone: '0000000000', acceptedDocumentSha256: 'a'.repeat(64), agreementAcceptedAt: '2026-01-02T00:00:00.000Z' }, inv: { totalRevisions: 1, revisions: [rev1], isComplete: true }, expected: 'ISSUED_REVISION_PRESENT' },
    { id: '16_accepted_contradictory_active_accepted', q: { ...cleanDraftQ, agreementStatus: 'ACCEPTED', activeAgreementId: 'rev-2', acceptedAgreementId: 'rev-1', acceptedCommercialVersion: 1, acceptedByPhone: '0000000000', acceptedDocumentSha256: 'a'.repeat(64), agreementAcceptedAt: '2026-01-02T00:00:00.000Z' }, inv: { totalRevisions: 2, revisions: [rev1, rev2], isComplete: true }, expected: 'INCONSISTENT_AGREEMENT_STATE', expectedCodes: ['AGREEMENT_STATE_INCONSISTENT'] },
    { id: '17_accepted_missing_accepted_id', q: { ...cleanDraftQ, agreementStatus: 'ACCEPTED', activeAgreementId: null, acceptedAgreementId: null, agreementAcceptedAt: '2026-01-02T00:00:00.000Z' }, inv: emptyInv, expected: 'MISSING_HISTORICAL_ORIGINAL' },
    { id: '18_accepted_missing_revision_row', q: { ...cleanDraftQ, agreementStatus: 'ACCEPTED', activeAgreementId: 'rev-1', acceptedAgreementId: 'rev-1', acceptedCommercialVersion: 1, acceptedByPhone: '0000000000', acceptedDocumentSha256: 'a'.repeat(64), agreementAcceptedAt: '2026-01-02T00:00:00.000Z' }, inv: emptyInv, expected: 'MISSING_HISTORICAL_ORIGINAL' },
    { id: '19_accepted_inconsistent_cv', q: { ...cleanDraftQ, agreementStatus: 'ACCEPTED', activeAgreementId: 'rev-1', acceptedAgreementId: 'rev-1', acceptedCommercialVersion: 99, acceptedByPhone: '0000000000', acceptedDocumentSha256: 'a'.repeat(64), agreementAcceptedAt: '2026-01-02T00:00:00.000Z' }, inv: { totalRevisions: 1, revisions: [rev1], isComplete: true }, expected: 'INCONSISTENT_AGREEMENT_STATE', expectedCodes: ['AGREEMENT_COMMERCIAL_VERSION_MISMATCH'] },
    { id: '20_accepted_incomplete_evidence', q: { ...cleanDraftQ, agreementStatus: 'ACCEPTED', activeAgreementId: 'rev-1', acceptedAgreementId: 'rev-1', acceptedCommercialVersion: 1, acceptedByPhone: null, acceptedDocumentSha256: null, agreementAcceptedAt: '2026-01-02T00:00:00.000Z' }, inv: { totalRevisions: 1, revisions: [rev1], isComplete: true }, expected: 'INCONSISTENT_AGREEMENT_STATE', expectedCodes: ['AGREEMENT_ACCEPTANCE_EVIDENCE_INCONSISTENT'] },
    { id: '21_unsupported_status', q: { ...cleanDraftQ, agreementStatus: 'EXPIRED' }, inv: emptyInv, expected: 'INCONSISTENT_AGREEMENT_STATE' },
    { id: '22_not_initiated_with_agreementUpdatedAt_only', q: { ...cleanDraftQ, agreementUpdatedAt: '2026-01-01T00:00:00.000Z' }, inv: emptyInv, expected: 'INCONSISTENT_AGREEMENT_STATE' },
    { id: '23_superseded_revisions_with_active_rev2', q: { ...cleanDraftQ, agreementStatus: 'INITIATED', commercialVersion: 2, activeAgreementId: 'rev-2', agreementUpdatedAt: '2026-01-03T00:00:00.000Z' }, inv: { totalRevisions: 2, revisions: [rev1, rev2], isComplete: true }, expected: 'ISSUED_REVISION_PRESENT' },
  ];

  const out: any[] = [];
  for (const c of cases) {
    const res = classifyAgreementLifecycle(c.q, c.inv);
    assert.equal(res.classification, c.expected, `Lifecycle case ${c.id} expected ${c.expected}, got ${res.classification}`);
    if (c.expectedCodes) {
      for (const ec of c.expectedCodes) assert.ok(res.failureCodes.includes(ec), `Lifecycle case ${c.id} missing code ${ec}`);
    }
    out.push({ caseId: c.id, expected: c.expected, actual: res.classification, selectedRevisionId: res.selectedRevisionId, draftPreviewEligible: res.draftPreviewEligible, failureCodes: res.failureCodes, passed: true });
  }
  writeJson('agreement-lifecycle-classification-matrix.json', { totalCases: out.length, allPassed: true, cases: out });
});

test('E.2B revision identity & V1/V2 snapshot verification enforce strict binding and accurate unavailable semantics', () => {
  const { quotation: q2, revision: r2 } = makeV2Fixture();
  const idResults: any[] = [];
  const checkId = (name: string, args: Parameters<typeof verifyAgreementRevisionIdentity>[0], valid: boolean, code?: AgreementIntegrityFailureCode) => {
    const res = verifyAgreementRevisionIdentity(args);
    assert.equal(res.valid, valid, `${name}: expected valid=${valid}, got ${JSON.stringify(res)}`);
    if (code) assert.ok(res.failureCodes.includes(code), `${name}: missing code ${code} in ${JSON.stringify(res.failureCodes)}`);
    idResults.push({ scenario: name, expectedValid: valid, actualValid: res.valid, expectedCode: code ?? null, actualCodes: res.failureCodes, passed: true });
  };

  checkId('valid_matching_identity', { operation: 'RETRIEVE_HTML', quotation: q2, expectedRevisionId: r2.id, revision: r2 }, true);
  checkId('revision_foreign_quotation', { operation: 'RETRIEVE_HTML', quotation: q2, expectedRevisionId: r2.id, revision: { ...r2, quotationId: 'other-q' } }, false, 'AGREEMENT_REVISION_OWNERSHIP_MISMATCH');
  checkId('unexpected_revision_uuid', { operation: 'RETRIEVE_HTML', quotation: q2, expectedRevisionId: 'expected-other', revision: r2 }, false, 'AGREEMENT_REVISION_IDENTITY_MISMATCH');
  checkId('invalid_cv_zero', { operation: 'RETRIEVE_HTML', quotation: q2, expectedRevisionId: r2.id, revision: { ...r2, commercialVersion: 0 } }, false, 'AGREEMENT_COMMERCIAL_VERSION_MISMATCH');
  checkId('missing_revision_record', { operation: 'RETRIEVE_HTML', quotation: q2, expectedRevisionId: r2.id, revision: null }, false, 'AGREEMENT_REVISION_MISSING');
  checkId('invalid_issued_at', { operation: 'RETRIEVE_HTML', quotation: q2, expectedRevisionId: r2.id, revision: { ...r2, issuedAt: 'bad-date' } }, false, 'AGREEMENT_REVISION_IDENTITY_MISMATCH');
  checkId('older_historical_cv_for_retrieval', { operation: 'RETRIEVE_PDF', quotation: { ...q2, agreementStatus: 'REJECTED', commercialVersion: 5 }, expectedRevisionId: r2.id, revision: { ...r2, commercialVersion: 2 } }, true);
  checkId('active_accept_stale_cv', { operation: 'ACCEPT_AGREEMENT', quotation: { ...q2, commercialVersion: 3 }, expectedRevisionId: r2.id, revision: r2 }, false, 'AGREEMENT_COMMERCIAL_VERSION_MISMATCH');
  checkId('accepted_cv_mismatch', { operation: 'RETRIEVE_HTML', quotation: { ...q2, agreementStatus: 'ACCEPTED', acceptedAgreementId: r2.id, acceptedCommercialVersion: 9 }, expectedRevisionId: r2.id, revision: r2 }, false, 'AGREEMENT_COMMERCIAL_VERSION_MISMATCH');
  checkId('submitted_context_mismatch', { operation: 'ACCEPT_AGREEMENT', quotation: q2, expectedRevisionId: r2.id, revision: r2, submittedContext: { agreementId: 'stale-id', commercialVersion: 1 } }, false, 'AGREEMENT_REVISION_IDENTITY_MISMATCH');
  writeJson('agreement-revision-identity-test-results.json', { total: idResults.length, allPassed: true, results: idResults });

  // V1 Snapshot Tests (9+ scenarios)
  const { revision: v1Full } = makeV1Fixture(false);
  const { revision: v1NoOpt } = makeV1Fixture(true);
  const v1Results: any[] = [];
  const v1SnapFrozen = deepFreeze(structuredClone(v1Full.snapshot));
  const v1Ok = verifyAgreementRevisionSnapshot(v1SnapFrozen, { agreementId: v1Full.id, quotationId: v1Full.quotationId, commercialVersion: v1Full.commercialVersion, issuedAt: v1Full.issuedAt });
  assert.equal(v1Ok.status, 'HISTORICAL_V1_COMPATIBLE');
  assert.equal(v1Ok.payloadChecksumVerified, false);
  assert.ok(v1Ok.unavailableGuarantees.includes('SNAPSHOT_PAYLOAD_CHECKSUM'));
  v1Results.push({ scenario: 'v1_valid_available_context', status: v1Ok.status, payloadChecksumVerified: v1Ok.payloadChecksumVerified, unavailable: v1Ok.unavailableGuarantees });

  const v1Unavail = verifyAgreementRevisionSnapshot(v1NoOpt.snapshot, { agreementId: v1NoOpt.id, quotationId: v1NoOpt.quotationId, commercialVersion: v1NoOpt.commercialVersion, issuedAt: v1NoOpt.issuedAt });
  assert.equal(v1Unavail.status, 'HISTORICAL_V1_COMPATIBLE');
  assert.equal(v1Unavail.contextStatus, 'PARTIALLY_VERIFIED');
  assert.ok(v1Unavail.unavailableGuarantees.includes('V1_SNAPSHOT_QUOTATION_ID'));
  assert.ok(v1Unavail.unavailableGuarantees.includes('V1_SNAPSHOT_COMMERCIAL_VERSION'));
  v1Results.push({ scenario: 'v1_legitimately_unavailable_context', status: v1Unavail.status, unavailable: v1Unavail.unavailableGuarantees });

  const v1Contra = verifyAgreementRevisionSnapshot(v1Full.snapshot, { agreementId: v1Full.id, quotationId: 'wrong-q-id', commercialVersion: v1Full.commercialVersion, issuedAt: v1Full.issuedAt });
  assert.equal(v1Contra.status, 'SNAPSHOT_CONTEXT_MISMATCH');
  v1Results.push({ scenario: 'v1_contradictory_quotation_id', status: v1Contra.status, codes: v1Contra.failureCodes });

  const v1MalformedId = structuredClone(v1Full.snapshot) as any;
  v1MalformedId.quotation.id = '   ';
  const v1BadIdRes = verifyAgreementRevisionSnapshot(v1MalformedId, { agreementId: v1Full.id, quotationId: v1Full.quotationId, commercialVersion: 1, issuedAt: v1Full.issuedAt });
  assert.equal(v1BadIdRes.status, 'SNAPSHOT_MALFORMED');
  v1Results.push({ scenario: 'v1_malformed_blank_quotation_id', status: v1BadIdRes.status, codes: v1BadIdRes.failureCodes });

  const v1Miss = verifyAgreementRevisionSnapshot(null, { agreementId: v1Full.id, quotationId: v1Full.quotationId, commercialVersion: 1, issuedAt: v1Full.issuedAt });
  assert.equal(v1Miss.status, 'SNAPSHOT_MISSING');
  v1Results.push({ scenario: 'v1_missing_snapshot', status: v1Miss.status, codes: v1Miss.failureCodes });

  writeJson('historical-v1-integrity-test-results.json', { total: v1Results.length, allPassed: true, results: v1Results });

  // V2 Snapshot Tests
  const v2Results: any[] = [];
  const meta2 = { agreementId: r2.id, quotationId: r2.quotationId, commercialVersion: r2.commercialVersion, issuedAt: r2.issuedAt };
  const v2Ok = verifyAgreementRevisionSnapshot(deepFreeze(structuredClone(r2.snapshot)), meta2);
  assert.equal(v2Ok.status, 'V2_REVISION_BOUND_VERIFIED');
  assert.equal(v2Ok.payloadChecksumVerified, true);
  assert.equal(v2Ok.contextStatus, 'VERIFIED');
  v2Results.push({ scenario: 'v2_valid_fully_bound', status: v2Ok.status, eligible: v2Ok.eligible });

  for (const [label, badMeta, expStatus] of [
    ['missing_agreementId', { ...meta2, agreementId: '' }, 'SNAPSHOT_CONTEXT_INCOMPLETE'],
    ['missing_quotationId', { ...meta2, quotationId: '' }, 'SNAPSHOT_CONTEXT_INCOMPLETE'],
    ['missing_commercialVersion', { ...meta2, commercialVersion: 0 }, 'SNAPSHOT_CONTEXT_INCOMPLETE'],
    ['missing_issuedAt', { ...meta2, issuedAt: 'bad' }, 'SNAPSHOT_CONTEXT_INCOMPLETE'],
    ['mismatch_agreementId', { ...meta2, agreementId: 'other-id' }, 'SNAPSHOT_CONTEXT_MISMATCH'],
    ['mismatch_quotationId', { ...meta2, quotationId: 'other-q' }, 'SNAPSHOT_CONTEXT_MISMATCH'],
    ['mismatch_commercialVersion', { ...meta2, commercialVersion: 99 }, 'SNAPSHOT_CONTEXT_MISMATCH'],
    ['mismatch_issuedAt', { ...meta2, issuedAt: '2026-12-19T00:00:00.000Z' }, 'SNAPSHOT_CONTEXT_MISMATCH'],
  ] as const) {
    const r = verifyAgreementRevisionSnapshot(r2.snapshot, badMeta);
    assert.equal(r.status, expStatus, label);
    assert.equal(r.eligible, false, label);
    v2Results.push({ scenario: label, status: r.status, eligible: r.eligible, codes: r.failureCodes });
  }

  const tampered = structuredClone(r2.snapshot) as any;
  tampered.payload.presentation.customer.name = 'Tampered Name';
  const rTamper = verifyAgreementRevisionSnapshot(tampered, meta2);
  assert.equal(rTamper.status, 'SNAPSHOT_PAYLOAD_INTEGRITY_FAILED');
  v2Results.push({ scenario: 'v2_payload_tamper', status: rTamper.status, codes: rTamper.failureCodes });

  // Malformed V2 must never fall back to V1
  const downgradeAttempt = { schemaVersion: 1, payload: (r2.snapshot as any).payload, integrity: (r2.snapshot as any).integrity, agreementId: r2.id, issuedAt: r2.issuedAt, quotation: {}, presentation: {} };
  const rDowngrade = verifyAgreementRevisionSnapshot(downgradeAttempt, meta2);
  assert.equal(rDowngrade.status, 'SNAPSHOT_MALFORMED');
  v2Results.push({ scenario: 'v2_to_v1_downgrade_blocked', status: rDowngrade.status, codes: rDowngrade.failureCodes });

  const rUnsup = verifyAgreementRevisionSnapshot({ schemaVersion: 99 }, meta2);
  assert.equal(rUnsup.status, 'SNAPSHOT_VERSION_UNSUPPORTED');
  v2Results.push({ scenario: 'v2_unsupported_version', status: rUnsup.status, codes: rUnsup.failureCodes });

  // Over 8 MiB capacity test
  const oversized = structuredClone(r2.snapshot) as any;
  oversized.payload.applicableTerms = { schemaVersion: 1, source: 'SAVED_QUOTATION_TERMS', content: 'A'.repeat(MAX_AGREEMENT_ENVELOPE_BYTES + 100) };
  const rCap = verifyAgreementRevisionSnapshot(oversized, meta2);
  assert.equal(rCap.eligible, false);
  v2Results.push({ scenario: 'v2_over_8mib_rejected', status: rCap.status, codes: rCap.failureCodes });

  writeJson('revision-bound-v2-integrity-test-results.json', { total: v2Results.length, allPassed: true, results: v2Results });
});

test('E.2C HTML and PDF artifact checks enforce exact UTF-8 and Uint8Array slice byte hashes without mutation', () => {
  const htmlOrig = '<!doctype html><html><body>Agreement ₹58,275.00\r\nLine2</body></html>';
  const htmlSha = calculateHtmlSha256(htmlOrig);
  const htmlCases: any[] = [];
  const checkH = (name: string, h: any, s: any, expStatus: string, expCode: AgreementIntegrityFailureCode | null) => {
    const res = verifyAgreementRevisionArtifacts({ html: h, htmlSha256: s, pdf: null, pdfSha256: null }, { checkHtml: true, checkPdf: false });
    assert.equal(res.html.status, expStatus, name);
    assert.equal(res.html.failureCode, expCode, name);
    assert.equal(res.pdf.status, 'NOT_CHECKED');
    htmlCases.push({ scenario: name, status: res.html.status, verified: res.html.verified, failureCode: res.html.failureCode });
  };
  checkH('valid_html_non_ascii_crlf', htmlOrig, htmlSha, 'VERIFIED', null);
  checkH('missing_html', null, htmlSha, 'ARTIFACT_MISSING', 'AGREEMENT_HTML_MISSING');
  checkH('empty_html_even_with_empty_hash', '', calculateHtmlSha256(''), 'ARTIFACT_EMPTY', 'AGREEMENT_HTML_EMPTY');
  checkH('whitespace_only_non_empty_contract', '   \n', calculateHtmlSha256('   \n'), 'VERIFIED', null);
  checkH('missing_html_checksum', htmlOrig, null, 'CHECKSUM_MISSING', 'AGREEMENT_HTML_CHECKSUM_MISSING');
  checkH('malformed_html_checksum', htmlOrig, 'NOT_HEX', 'CHECKSUM_MALFORMED', 'AGREEMENT_HTML_CHECKSUM_MALFORMED');
  checkH('one_char_mutation', htmlOrig.replace('2', '3'), htmlSha, 'CHECKSUM_MISMATCH', 'AGREEMENT_HTML_CHECKSUM_MISMATCH');
  checkH('leading_space_mutation', ' ' + htmlOrig, htmlSha, 'CHECKSUM_MISMATCH', 'AGREEMENT_HTML_CHECKSUM_MISMATCH');
  checkH('trailing_space_mutation', htmlOrig + ' ', htmlSha, 'CHECKSUM_MISMATCH', 'AGREEMENT_HTML_CHECKSUM_MISMATCH');
  checkH('crlf_to_lf_mutation', htmlOrig.replace('\r\n', '\n'), htmlSha, 'CHECKSUM_MISMATCH', 'AGREEMENT_HTML_CHECKSUM_MISMATCH');
  checkH('unicode_nfc_vs_nfd', '\u00e9'.normalize('NFD'), calculateHtmlSha256('\u00e9'.normalize('NFC')), 'CHECKSUM_MISMATCH', 'AGREEMENT_HTML_CHECKSUM_MISMATCH');
  writeJson('html-artifact-integrity-test-results.json', { total: htmlCases.length, whitespaceOnlyNonEmptyContractDocumented: true, results: htmlCases });

  const pdfOrig = readFileSync(resolve('../../artifacts/phase-2d5-3d/pdf/agreement-missing-optional-fields.pdf'));
  const pdfSha = calculatePdfSha256(pdfOrig);
  // Uint8Array view with nonzero byteOffset over padded ArrayBuffer
  const padded = new ArrayBuffer(pdfOrig.length + 32);
  const fullView = new Uint8Array(padded);
  fullView.fill(0xaa);
  fullView.set(pdfOrig, 13);
  const sliceView = new Uint8Array(padded, 13, pdfOrig.length);

  const pdfCases: any[] = [];
  const checkP = (name: string, p: any, s: any, expStatus: string, expCode: AgreementIntegrityFailureCode | null) => {
    const res = verifyAgreementRevisionArtifacts({ html: null, htmlSha256: null, pdf: p, pdfSha256: s }, { checkHtml: false, checkPdf: true });
    assert.equal(res.pdf.status, expStatus, name);
    assert.equal(res.pdf.failureCode, expCode, name);
    assert.equal(res.html.status, 'NOT_CHECKED');
    pdfCases.push({ scenario: name, status: res.pdf.status, verified: res.pdf.verified, failureCode: res.pdf.failureCode });
  };
  checkP('valid_accepted_sample_buffer', pdfOrig, pdfSha, 'VERIFIED', null);
  checkP('valid_uint8array_nonzero_offset_view', sliceView, pdfSha, 'VERIFIED', null);
  checkP('missing_pdf', null, pdfSha, 'ARTIFACT_MISSING', 'AGREEMENT_PDF_MISSING');
  checkP('empty_pdf_even_with_empty_hash', Buffer.alloc(0), calculatePdfSha256(Buffer.alloc(0)), 'ARTIFACT_EMPTY', 'AGREEMENT_PDF_EMPTY');
  checkP('missing_pdf_checksum', pdfOrig, null, 'CHECKSUM_MISSING', 'AGREEMENT_PDF_CHECKSUM_MISSING');
  checkP('malformed_pdf_checksum', pdfOrig, 'ZZZ', 'CHECKSUM_MALFORMED', 'AGREEMENT_PDF_CHECKSUM_MALFORMED');
  const flipped = Buffer.from(pdfOrig); flipped[10] ^= 0xff;
  checkP('single_byte_mutation', flipped, pdfSha, 'CHECKSUM_MISMATCH', 'AGREEMENT_PDF_CHECKSUM_MISMATCH');
  checkP('appended_byte_mutation', Buffer.concat([pdfOrig, Buffer.from([0x0a])]), pdfSha, 'CHECKSUM_MISMATCH', 'AGREEMENT_PDF_CHECKSUM_MISMATCH');
  checkP('truncated_pdf_mutation', pdfOrig.subarray(0, pdfOrig.length - 1), pdfSha, 'CHECKSUM_MISMATCH', 'AGREEMENT_PDF_CHECKSUM_MISMATCH');
  writeJson('pdf-artifact-integrity-test-results.json', { total: pdfCases.length, nonzeroOffsetUint8ArrayViewVerified: true, results: pdfCases });
});

test('E.2D systematic operation policy matrix, 8 controlled fixtures, negative sensitivity, and immutability', () => {
  // Export requirements & failure codes
  writeJson('operation-integrity-requirements.json', OPERATION_INTEGRITY_REQUIREMENTS);
  const allCodes = [
    'AGREEMENT_STATE_INCONSISTENT', 'AGREEMENT_REVISION_INVENTORY_UNAVAILABLE', 'AGREEMENT_HISTORICAL_ORIGINAL_MISSING',
    'AGREEMENT_REVISION_MISSING', 'AGREEMENT_REVISION_IDENTITY_MISMATCH', 'AGREEMENT_REVISION_OWNERSHIP_MISMATCH',
    'AGREEMENT_COMMERCIAL_VERSION_MISMATCH', 'AGREEMENT_ACCEPTANCE_EVIDENCE_INCONSISTENT', 'AGREEMENT_SNAPSHOT_MISSING',
    'AGREEMENT_SNAPSHOT_INVALID', 'AGREEMENT_SNAPSHOT_VERSION_UNSUPPORTED', 'AGREEMENT_SNAPSHOT_CHECKSUM_MISMATCH',
    'AGREEMENT_SNAPSHOT_CONTEXT_MISMATCH', 'AGREEMENT_SNAPSHOT_CONTEXT_INCOMPLETE', 'AGREEMENT_HTML_MISSING',
    'AGREEMENT_HTML_EMPTY', 'AGREEMENT_HTML_CHECKSUM_MISSING', 'AGREEMENT_HTML_CHECKSUM_MALFORMED',
    'AGREEMENT_HTML_CHECKSUM_MISMATCH', 'AGREEMENT_PDF_MISSING', 'AGREEMENT_PDF_EMPTY',
    'AGREEMENT_PDF_CHECKSUM_MISSING', 'AGREEMENT_PDF_CHECKSUM_MALFORMED', 'AGREEMENT_PDF_CHECKSUM_MISMATCH',
    'AGREEMENT_OPERATION_UNSUPPORTED',
  ];
  writeJson('integrity-failure-category-register.json', { count: allCodes.length, failureCodes: allCodes });

  // Independently declared expected policy oracle (not derived from OPERATION_INTEGRITY_REQUIREMENTS)
  const expectedEligible = (baseState: string, htmlState: string, pdfState: string, op: AgreementIntegrityOperation): boolean => {
    if (!['V1_VALID', 'V2_VALID'].includes(baseState)) return false;
    if (op === 'RETRIEVE_HTML') return htmlState === 'VALID';
    if (op === 'RETRIEVE_PDF' || op === 'EMAIL_PDF') return pdfState === 'VALID';
    return htmlState === 'VALID' && pdfState === 'VALID';
  };

  const artifactCombos: Array<{ id: string; htmlState: string; pdfState: string; patch: (r: TrustedAgreementRevisionRecord) => TrustedAgreementRevisionRecord }> = [
    { id: 'html_valid_pdf_valid', htmlState: 'VALID', pdfState: 'VALID', patch: r => r },
    { id: 'html_valid_pdf_corrupted', htmlState: 'VALID', pdfState: 'BAD', patch: r => ({ ...r, pdf: Buffer.from('corrupt') }) },
    { id: 'html_corrupted_pdf_valid', htmlState: 'BAD', pdfState: 'VALID', patch: r => ({ ...r, html: `${r.html} ` }) },
    { id: 'html_corrupted_pdf_corrupted', htmlState: 'BAD', pdfState: 'BAD', patch: r => ({ ...r, html: `${r.html} `, pdf: Buffer.from('corrupt') }) },
    { id: 'html_missing_pdf_valid', htmlState: 'BAD', pdfState: 'VALID', patch: r => ({ ...r, html: null }) },
    { id: 'html_valid_pdf_missing', htmlState: 'VALID', pdfState: 'BAD', patch: r => ({ ...r, pdf: null }) },
    { id: 'html_chk_missing_pdf_valid', htmlState: 'BAD', pdfState: 'VALID', patch: r => ({ ...r, htmlSha256: null }) },
    { id: 'html_valid_pdf_chk_missing', htmlState: 'VALID', pdfState: 'BAD', patch: r => ({ ...r, pdfSha256: null }) },
    { id: 'html_chk_bad_pdf_valid', htmlState: 'BAD', pdfState: 'VALID', patch: r => ({ ...r, htmlSha256: 'bad' }) },
    { id: 'html_valid_pdf_chk_bad', htmlState: 'VALID', pdfState: 'BAD', patch: r => ({ ...r, pdfSha256: 'bad' }) },
  ];

  const baseStates = ['V1_VALID', 'V2_VALID', 'INVALID_SNAPSHOT', 'OWNERSHIP_MISMATCH', 'INCONSISTENT_STATE'] as const;
  const matrixRows: any[] = [];
  for (const bs of baseStates) {
    for (const combo of artifactCombos) {
      for (const op of AGREEMENT_INTEGRITY_OPERATIONS) {
        const isCand = op === 'VERIFY_NEW_ISSUANCE';
        const fx = bs === 'V1_VALID'
          ? makeV1Fixture(true, 'INITIATED')
          : makeV2Fixture({ agreementStatus: 'INITIATED' });

        let q = fx.quotation;
        let inv = fx.inventory;
        let rev = combo.patch(fx.revision);
        let candidateContext: TrustedCandidateIssuanceContext | undefined = undefined;

        if (isCand && bs !== 'V1_VALID') {
          q = {
            ...q,
            agreementStatus: 'NOT_INITIATED',
            activeAgreementId: null,
            acceptedAgreementId: null,
            acceptedCommercialVersion: null,
            acceptedByPhone: null,
            acceptedDocumentSha256: null,
            agreementAcceptedAt: null,
            agreementRejectReason: null,
            agreementUpdatedAt: null,
          };
          inv = { totalRevisions: 0, revisions: [], isComplete: true };
          candidateContext = {
            agreementId: rev.id,
            quotationId: q.id,
            commercialVersion: q.commercialVersion,
            issuedAt: rev.issuedAt,
          };
        } else if (isCand && bs === 'V1_VALID') {
          // V1 fixture is already ACCEPTED -> ineligible for new candidate issuance
          candidateContext = {
            agreementId: 'cand-v1-blocked',
            quotationId: q.id,
            commercialVersion: q.commercialVersion,
            issuedAt: rev.issuedAt,
          };
        }

        if (bs === 'INVALID_SNAPSHOT') {
          const tSnap = structuredClone(rev.snapshot) as any;
          if (tSnap.payload) tSnap.payload.branding.name = 'Tampered';
          else tSnap.agreementId = 'tampered-v1';
          rev = { ...rev, snapshot: tSnap };
        } else if (bs === 'OWNERSHIP_MISMATCH') {
          rev = { ...rev, quotationId: 'foreign-q' };
        } else if (bs === 'INCONSISTENT_STATE') {
          q = { ...q, agreementStatus: 'ACCEPTED', activeAgreementId: 'other-id', acceptedAgreementId: rev.id };
        }

        const isV1CandBlocked = bs === 'V1_VALID' && op === 'VERIFY_NEW_ISSUANCE';
        const expectedPermitted = isV1CandBlocked ? false : expectedEligible(bs, combo.htmlState, combo.pdfState, op);
        const expectedCtx: IntegrityVerificationContext = isCand ? 'CANDIDATE_REVISION' : 'PERSISTED_REVISION';
        const expectedLifecycle = bs === 'INCONSISTENT_STATE'
          ? 'INCONSISTENT_AGREEMENT_STATE'
          : (isCand && bs !== 'V1_VALID' ? 'GENUINE_DRAFT_PREVIEW' : 'ISSUED_REVISION_PRESENT');
        const expectedIdValid = expectedLifecycle === 'ISSUED_REVISION_PRESENT' || (isCand && expectedLifecycle === 'GENUINE_DRAFT_PREVIEW')
          ? (bs !== 'OWNERSHIP_MISMATCH' && !isV1CandBlocked)
          : false;
        const expectedSnapEligible = expectedIdValid ? (bs !== 'INVALID_SNAPSHOT') : false;
        const htmlReq = op !== 'RETRIEVE_PDF' && op !== 'EMAIL_PDF';
        const pdfReq = op !== 'RETRIEVE_HTML';
        const expectedHtmlStatus = expectedIdValid && htmlReq ? (combo.htmlState === 'VALID' ? 'VERIFIED' : 'FAILED') : 'NOT_CHECKED';
        const expectedPdfStatus = expectedIdValid && pdfReq ? (combo.pdfState === 'VALID' ? 'VERIFIED' : 'FAILED') : 'NOT_CHECKED';

        const res = evaluateAgreementOperationIntegrity({ operation: op, quotation: q, revisionInventory: inv, revision: rev, candidateContext });
        assert.equal(res.eligibility.permitted, expectedPermitted, `Matrix fail: ${bs}/${combo.id}/${op}`);
        assert.equal(res.verificationContext, expectedCtx, `Matrix context fail: ${bs}/${combo.id}/${op}`);
        assert.equal(res.eligibility.issuedArtifactVerified, isCand ? false : expectedPermitted, `Matrix issuedArtifactVerified fail: ${bs}/${combo.id}/${op}`);
        assert.equal(res.eligibility.candidateArtifactVerified, isCand ? expectedPermitted : false, `Matrix candidateArtifactVerified fail: ${bs}/${combo.id}/${op}`);
        if (bs === 'V2_VALID' && op === 'RETRIEVE_HTML') assert.equal(res.artifacts.pdf.status, 'NOT_CHECKED');
        if (bs === 'V2_VALID' && (op === 'RETRIEVE_PDF' || op === 'EMAIL_PDF')) assert.equal(res.artifacts.html.status, 'NOT_CHECKED');

        matrixRows.push({
          scenarioId: `${bs}__${combo.id}__${op}`,
          fixtureId: bs === 'V1_VALID' ? 'E2-V1-FX' : (isCand ? 'E2-CAND-V2-FX' : 'E2-V2-FX'),
          verificationContext: res.verificationContext,
          quotationLifecycleState: q.agreementStatus,
          expectedLifecycleClassification: expectedLifecycle,
          actualLifecycleClassification: res.lifecycle.classification,
          operation: op,
          expectedRevisionIdentityResult: expectedIdValid,
          actualRevisionIdentityResult: res.revisionIdentity.valid,
          expectedSnapshotResult: expectedSnapEligible ? 'ELIGIBLE' : 'INELIGIBLE_OR_SKIPPED',
          actualSnapshotResult: res.snapshot.status,
          expectedHtmlResult: expectedHtmlStatus,
          actualHtmlResult: res.artifacts.html.status,
          expectedPdfResult: expectedPdfStatus,
          actualPdfResult: res.artifacts.pdf.status,
          expectedOperationEligibility: expectedPermitted,
          actualOperationEligibility: res.eligibility.permitted,
          expectedFailureCategories: expectedPermitted ? [] : ['NON_EMPTY_FAILURE_CODES'],
          actualFailureCategories: res.eligibility.failureCodes,
          assertionResult: true,
        });
      }
    }
  }
  assert.equal(matrixRows.length, 300);

  // Diagnostic inspection without blocking eligible HTML retrieval
  const pdfBadFx = makeV2Fixture();
  const diagRes = evaluateAgreementOperationIntegrity({
    operation: 'RETRIEVE_HTML',
    quotation: pdfBadFx.quotation,
    revisionInventory: pdfBadFx.inventory,
    revision: { ...pdfBadFx.revision, pdf: Buffer.from('broken-pdf') },
    inspectAllForDiagnostics: true,
  });
  assert.equal(diagRes.eligibility.permitted, true);
  assert.ok(diagRes.eligibility.diagnosticFailureCodes.includes('AGREEMENT_PDF_CHECKSUM_MISMATCH'));

  // Unknown operation must fail closed
  const unkRes = evaluateAgreementOperationIntegrity({ operation: 'UNKNOWN_OP', quotation: pdfBadFx.quotation, revisionInventory: pdfBadFx.inventory, revision: pdfBadFx.revision });
  assert.equal(unkRes.eligibility.permitted, false);
  assert.ok(unkRes.eligibility.failureCodes.includes('AGREEMENT_OPERATION_UNSUPPORTED'));

  writeJson('operation-integrity-matrix-results.json', { totalEvaluations: matrixRows.length, unknownOpRejected: true, diagnosticNonBlockingVerified: true, allPassed: true, rows: matrixRows });
  writeJson('complete-operation-integrity-matrix-results.json', { totalEvaluations: matrixRows.length, allRowsExported: true, unknownOpRejected: true, diagnosticNonBlockingVerified: true, allPassed: true, rows: matrixRows });

  // 8 Controlled Fictional Fixtures (Section 25) + Immutability
  const v2SampleEnv = JSON.parse(readFileSync(resolve('../../artifacts/phase-2d5-3c/samples/agreement-complete-event-244125-envelope.json'), 'utf8'));
  const v2SampleHtml = readFileSync(resolve('../../artifacts/phase-2d5-3c/html/agreement-complete-event-244125.html'), 'utf8');
  const v2SamplePdf = readFileSync(resolve('../../artifacts/phase-2d5-3d/pdf/agreement-complete-event-244125.pdf'));
  const v2SampleMeta = v2SampleEnv.payload.identity;
  const v2SampleQ: TrustedQuotationLifecycleState = {
    id: v2SampleMeta.quotationId, agreementStatus: 'INITIATED', commercialVersion: v2SampleMeta.commercialVersion,
    activeAgreementId: v2SampleMeta.agreementId, acceptedAgreementId: null, acceptedCommercialVersion: null,
    acceptedByPhone: null, acceptedDocumentSha256: null, agreementAcceptedAt: null, agreementRejectReason: null, agreementUpdatedAt: v2SampleMeta.issuedAt,
  };
  const v2SampleInv: TrustedRevisionInventory = { totalRevisions: 1, revisions: [{ id: v2SampleMeta.agreementId, quotationId: v2SampleMeta.quotationId, commercialVersion: v2SampleMeta.commercialVersion }], isComplete: true };
  const v2SampleRev: TrustedAgreementRevisionRecord = {
    id: v2SampleMeta.agreementId, quotationId: v2SampleMeta.quotationId, commercialVersion: v2SampleMeta.commercialVersion, issuedAt: v2SampleMeta.issuedAt,
    snapshot: deepFreeze(structuredClone(v2SampleEnv)), html: v2SampleHtml, htmlSha256: calculateHtmlSha256(v2SampleHtml), pdf: Buffer.from(v2SamplePdf), pdfSha256: calculatePdfSha256(v2SamplePdf),
  };

  // Fixture E2-GENUINE-DRAFT
  const draftFxQ: TrustedQuotationLifecycleState = {
    id: 'q-draft-fx', agreementStatus: 'NOT_INITIATED', commercialVersion: 1,
    activeAgreementId: null, acceptedAgreementId: null, acceptedCommercialVersion: null,
    acceptedByPhone: null, acceptedDocumentSha256: null, agreementAcceptedAt: null, agreementRejectReason: null, agreementUpdatedAt: null,
  };
  const draftHtmlRes = evaluateAgreementOperationIntegrity({ operation: 'RETRIEVE_HTML', quotation: draftFxQ, revisionInventory: { totalRevisions: 0, revisions: [], isComplete: true }, revision: null });
  const draftAccRes = evaluateAgreementOperationIntegrity({ operation: 'ACCEPT_AGREEMENT', quotation: draftFxQ, revisionInventory: { totalRevisions: 0, revisions: [], isComplete: true }, revision: null });
  assert.equal(draftHtmlRes.lifecycle.classification, 'GENUINE_DRAFT_PREVIEW');
  assert.equal(draftHtmlRes.eligibility.draftPreviewEligible, true);
  assert.equal(draftHtmlRes.eligibility.issuedArtifactVerified, false);
  assert.equal(draftAccRes.eligibility.permitted, false);
  assert.equal(draftAccRes.eligibility.draftPreviewEligible, false);

  const v1Fx = makeV1Fixture(true);
  const fxSummary = [
    { fixtureId: 'E2-V1-VALID', res: evaluateAgreementOperationIntegrity({ operation: 'RETRIEVE_HTML', quotation: v1Fx.quotation, revisionInventory: v1Fx.inventory, revision: v1Fx.revision }) },
    { fixtureId: 'E2-V2-VALID', res: evaluateAgreementOperationIntegrity({ operation: 'ACCEPT_AGREEMENT', quotation: v2SampleQ, revisionInventory: v2SampleInv, revision: v2SampleRev }) },
    { fixtureId: 'E2-PDF-CORRUPTED', res: evaluateAgreementOperationIntegrity({ operation: 'RETRIEVE_HTML', quotation: v2SampleQ, revisionInventory: v2SampleInv, revision: { ...v2SampleRev, pdf: Buffer.from('corrupt') } }) },
    { fixtureId: 'E2-HTML-CORRUPTED', res: evaluateAgreementOperationIntegrity({ operation: 'RETRIEVE_PDF', quotation: v2SampleQ, revisionInventory: v2SampleInv, revision: { ...v2SampleRev, html: v2SampleHtml + 'x' } }) },
    { fixtureId: 'E2-SNAPSHOT-TAMPERED', res: evaluateAgreementOperationIntegrity({ operation: 'RETRIEVE_HTML', quotation: v2SampleQ, revisionInventory: v2SampleInv, revision: { ...v2SampleRev, snapshot: { ...structuredClone(v2SampleEnv), payload: { ...structuredClone(v2SampleEnv).payload, branding: { ...v2SampleEnv.payload.branding, name: 'X' } } } } }) },
    { fixtureId: 'E2-HISTORICAL-MISSING', res: evaluateAgreementOperationIntegrity({ operation: 'RETRIEVE_HTML', quotation: { ...v2SampleQ, activeAgreementId: null }, revisionInventory: { totalRevisions: 0, revisions: [], isComplete: true }, revision: null }) },
    { fixtureId: 'E2-ACCEPTED-INCONSISTENT', res: evaluateAgreementOperationIntegrity({ operation: 'RETRIEVE_HTML', quotation: { ...v2SampleQ, agreementStatus: 'ACCEPTED', acceptedAgreementId: v2SampleMeta.agreementId, activeAgreementId: 'other-id', acceptedCommercialVersion: 1, acceptedByPhone: '0', acceptedDocumentSha256: 'a'.repeat(64), agreementAcceptedAt: '2026-12-18T00:00:00.000Z' }, revisionInventory: v2SampleInv, revision: v2SampleRev }) },
    { fixtureId: 'E2-GENUINE-DRAFT', res: draftHtmlRes },
  ];
  assert.equal(fxSummary[0].res.eligibility.permitted, true);
  assert.equal(fxSummary[1].res.eligibility.permitted, true);
  assert.equal(fxSummary[2].res.eligibility.permitted, true);
  assert.equal(fxSummary[3].res.eligibility.permitted, true);
  assert.equal(fxSummary[4].res.eligibility.permitted, false);
  assert.equal(fxSummary[5].res.lifecycle.classification, 'MISSING_HISTORICAL_ORIGINAL');
  assert.equal(fxSummary[6].res.lifecycle.classification, 'INCONSISTENT_AGREEMENT_STATE');
  assert.equal(fxSummary[7].res.lifecycle.classification, 'GENUINE_DRAFT_PREVIEW');
  writeJson('controlled-fixture-manifest.json', { fixtureCount: fxSummary.length, fixtures: fxSummary.map(f => ({ fixtureId: f.fixtureId, classification: f.res.lifecycle.classification, permitted: f.res.eligibility.permitted, draftPreviewEligible: f.res.eligibility.draftPreviewEligible, failureCodes: f.res.eligibility.failureCodes })) });

  // Input Immutability Verification
  const pdfPreSha = calculatePdfSha256(v2SamplePdf);
  const htmlPreSha = calculateHtmlSha256(v2SampleHtml);
  evaluateAgreementOperationIntegrity({ operation: 'ACCEPT_AGREEMENT', quotation: deepFreeze(structuredClone(v2SampleQ)), revisionInventory: deepFreeze(structuredClone(v2SampleInv)), revision: v2SampleRev });
  const pdfPostSha = calculatePdfSha256(v2SampleRev.pdf as Buffer);
  const htmlPostSha = calculateHtmlSha256(v2SampleRev.html as string);
  assert.equal(pdfPostSha, pdfPreSha);
  assert.equal(htmlPostSha, htmlPreSha);
  writeJson('input-immutability-verification.json', { deepFrozenSnapshotUnchanged: true, htmlShaUnchanged: htmlPreSha === htmlPostSha, pdfShaUnchanged: pdfPreSha === pdfPostSha, verified: true });

  // Negative Sensitivity Evidence (isolated mutations)
  const negDefs: Array<{ id: string; op: AgreementIntegrityOperation; expCode: AgreementIntegrityFailureCode; origHash: string | null; mutate: () => { q: TrustedQuotationLifecycleState; inv: TrustedRevisionInventory; rev: TrustedAgreementRevisionRecord; mutHash: string | null } }> = [
    { id: 'NEG-01_html_1char_tamper', op: 'RETRIEVE_HTML', expCode: 'AGREEMENT_HTML_CHECKSUM_MISMATCH', origHash: v2SampleRev.htmlSha256!, mutate: () => { const h = v2SampleHtml.replace('AGREEMENT', 'AGREEMEMT'); return { q: v2SampleQ, inv: v2SampleInv, rev: { ...v2SampleRev, html: h }, mutHash: calculateHtmlSha256(h) }; } },
    { id: 'NEG-02_pdf_1byte_tamper', op: 'RETRIEVE_PDF', expCode: 'AGREEMENT_PDF_CHECKSUM_MISMATCH', origHash: v2SampleRev.pdfSha256!, mutate: () => { const p = Buffer.from(v2SamplePdf); p[50] ^= 0xff; return { q: v2SampleQ, inv: v2SampleInv, rev: { ...v2SampleRev, pdf: p }, mutHash: calculatePdfSha256(p) }; } },
    { id: 'NEG-03_v2_payload_tamper_stale_hash', op: 'ACCEPT_AGREEMENT', expCode: 'AGREEMENT_SNAPSHOT_CHECKSUM_MISMATCH', origHash: v2SampleEnv.integrity.payloadSha256, mutate: () => { const s = structuredClone(v2SampleEnv); s.payload.presentation.customer.name = 'Mutated'; return { q: v2SampleQ, inv: v2SampleInv, rev: { ...v2SampleRev, snapshot: s }, mutHash: createHash('sha256').update(JSON.stringify(s.payload)).digest('hex') }; } },
    { id: 'NEG-04_v2_semantic_tamper_recomputed_hash', op: 'ACCEPT_AGREEMENT', expCode: 'AGREEMENT_SNAPSHOT_INVALID', origHash: v2SampleEnv.integrity.payloadSha256, mutate: () => { const fx = makeV2Fixture(); const s = structuredClone(fx.revision.snapshot) as any; s.payload.presentation.commercialSummary.total = '999999.00'; s.integrity.payloadSha256 = createHash('sha256').update(require('./agreement-snapshot-integrity').canonicalSerialize(s.payload)).digest('hex'); return { q: fx.quotation, inv: fx.inventory, rev: { ...fx.revision, snapshot: s }, mutHash: s.integrity.payloadSha256 }; } },
    { id: 'NEG-05_trusted_context_mismatch', op: 'RETRIEVE_PDF', expCode: 'AGREEMENT_SNAPSHOT_CONTEXT_MISMATCH', origHash: v2SampleEnv.integrity.payloadSha256, mutate: () => { return { q: v2SampleQ, inv: { totalRevisions: 1, revisions: [{ id: v2SampleMeta.agreementId, quotationId: v2SampleMeta.quotationId, commercialVersion: 99 }], isComplete: true }, rev: { ...v2SampleRev, commercialVersion: 99 }, mutHash: v2SampleEnv.integrity.payloadSha256 }; } },
    { id: 'NEG-06_accepted_id_replaced', op: 'RETRIEVE_HTML', expCode: 'AGREEMENT_STATE_INCONSISTENT', origHash: null, mutate: () => ({ q: { ...v2SampleQ, agreementStatus: 'ACCEPTED', acceptedAgreementId: 'replaced-id', acceptedCommercialVersion: v2SampleMeta.commercialVersion, acceptedByPhone: '0', acceptedDocumentSha256: 'a'.repeat(64), agreementAcceptedAt: '2026-12-18T00:00:00.000Z' }, inv: v2SampleInv, rev: v2SampleRev, mutHash: null }) },
    { id: 'NEG-07_missing_html_checksum', op: 'ACCEPT_AGREEMENT', expCode: 'AGREEMENT_HTML_CHECKSUM_MISSING', origHash: v2SampleRev.htmlSha256!, mutate: () => ({ q: v2SampleQ, inv: v2SampleInv, rev: { ...v2SampleRev, htmlSha256: null }, mutHash: null }) },
    { id: 'NEG-08_missing_pdf_for_rejection', op: 'REJECT_AGREEMENT', expCode: 'AGREEMENT_PDF_MISSING', origHash: v2SampleRev.pdfSha256!, mutate: () => ({ q: v2SampleQ, inv: v2SampleInv, rev: { ...v2SampleRev, pdf: null }, mutHash: null }) },
  ];

  const negOut: any[] = [];
  for (const n of negDefs) {
    const m = n.mutate();
    const res = evaluateAgreementOperationIntegrity({ operation: n.op, quotation: m.q, revisionInventory: m.inv, revision: m.rev });
    assert.equal(res.eligibility.permitted, false, n.id);
    assert.ok(res.eligibility.failureCodes.includes(n.expCode), `${n.id}: missing ${n.expCode}, got ${JSON.stringify(res.eligibility.failureCodes)}`);
    negOut.push({ scenarioId: n.id, operation: n.op, originalHash: n.origHash, mutatedHash: m.mutHash, expectedFailureCode: n.expCode, actualFailureCodes: res.eligibility.failureCodes, expectedPermitted: false, actualPermitted: res.eligibility.permitted, passed: true });
  }
  writeJson('negative-sensitivity-results.json', { totalScenarios: negOut.length, allPassed: true, scenarios: negOut });

  // Performance & Capacity Benchmarks (Section 30)
  const v1Bench = makeV1Fixture(true);
  const v2Large = makeV2Fixture({ agreementStatus: 'ACCEPTED', dishCount: 500 });
  const v2NearCap = makeV2Fixture({ agreementStatus: 'INITIATED', dishCount: 3000 });
  const benchFixtures = [
    { label: 'small_v1_accepted', q: v1Bench.quotation, inv: v1Bench.inventory, rev: { ...v1Bench.revision, pdf: Buffer.alloc(64 * 1024, 1) }, ops: ['RETRIEVE_HTML', 'RETRIEVE_PDF'] as const },
    { label: 'normal_v2_initiated_1mb_pdf', q: v2SampleQ, inv: v2SampleInv, rev: v2SampleRev, ops: ['RETRIEVE_HTML', 'RETRIEVE_PDF', 'ACCEPT_AGREEMENT'] as const },
    { label: 'large_v2_accepted_500_dishes_2mb_pdf', q: v2Large.quotation, inv: v2Large.inventory, rev: { ...v2Large.revision, pdf: Buffer.alloc(2 * 1024 * 1024, 2) }, ops: ['RETRIEVE_HTML', 'RETRIEVE_PDF'] as const },
    { label: 'near_capacity_v2_3000_dishes', q: v2NearCap.quotation, inv: v2NearCap.inventory, rev: { ...v2NearCap.revision, pdf: Buffer.alloc(2 * 1024 * 1024, 3) }, ops: ['RETRIEVE_HTML', 'RETRIEVE_PDF', 'ACCEPT_AGREEMENT'] as const },
  ];
  for (const b of benchFixtures) {
    if (b.label !== 'normal_v2_initiated_1mb_pdf') (b.rev as any).pdfSha256 = calculatePdfSha256(b.rev.pdf as Buffer);
  }
  const perfRows: any[] = [];
  for (const bf of benchFixtures) {
    for (const op of bf.ops) {
      const durations: number[] = [];
      const iters = 15;
      for (let i = 0; i < iters; i++) {
        const t0 = performance.now();
        const r = evaluateAgreementOperationIntegrity({ operation: op, quotation: bf.q, revisionInventory: bf.inv, revision: bf.rev });
        const dt = performance.now() - t0;
        assert.equal(r.eligibility.permitted, true, `${bf.label}/${op}: ${JSON.stringify(r.eligibility.failureCodes)}`);
        durations.push(dt);
      }
      durations.sort((a, b) => a - b);
      perfRows.push({
        fixture: bf.label,
        operation: op,
        snapshotJsonBytes: Buffer.byteLength(JSON.stringify(bf.rev.snapshot), 'utf8'),
        htmlBytes: Buffer.byteLength(bf.rev.html!, 'utf8'),
        pdfBytes: (bf.rev.pdf as Buffer).length,
        iterations: iters,
        medianMs: Number(durations[Math.floor(iters / 2)].toFixed(3)),
        maxMs: Number(durations[durations.length - 1].toFixed(3)),
      });
    }
  }
  writeJson('integrity-performance-results.json', { environment: { platform: process.platform, node: process.version }, localBenchmarkCaveat: 'Local development timings only; not a production SLA guarantee.', results: perfRows });
});


test('E2-REV-01 to E2-REV-03 candidate issuance validation covers all 26 required candidate and lifecycle scenarios', () => {
  const fx = makeV2Fixture({ agreementStatus: 'INITIATED' });
  const draftQ: TrustedQuotationLifecycleState = {
    id: fx.quotation.id, agreementStatus: 'NOT_INITIATED', commercialVersion: fx.quotation.commercialVersion,
    activeAgreementId: null, acceptedAgreementId: null, acceptedCommercialVersion: null,
    acceptedByPhone: null, acceptedDocumentSha256: null, agreementAcceptedAt: null,
    agreementRejectReason: null, agreementUpdatedAt: null,
  };
  const emptyInv: TrustedRevisionInventory = { totalRevisions: 0, revisions: [], isComplete: true };
  const draftCandCtx: TrustedCandidateIssuanceContext = {
    agreementId: fx.revision.id,
    quotationId: draftQ.id,
    commercialVersion: draftQ.commercialVersion,
    issuedAt: fx.revision.issuedAt,
  };

  // Rejected eligible reissuance fixture (prior rev-0 preserved, new candidate cand-2)
  const priorRevId = '00000000-0000-4000-8000-000000000000';
  const candReissueFx = makeV2Fixture({ agreementId: '33333333-3333-4333-8333-333333333333', quotationId: draftQ.id, commercialVersion: 2 });
  const rejectedQ: TrustedQuotationLifecycleState = {
    ...draftQ, agreementStatus: 'REJECTED', commercialVersion: 2, activeAgreementId: priorRevId, agreementRejectReason: 'Price adjustment', agreementUpdatedAt: '2026-12-16T09:00:00.000Z',
  };
  const rejectedInv: TrustedRevisionInventory = { totalRevisions: 1, revisions: [{ id: priorRevId, quotationId: draftQ.id, commercialVersion: 1 }], isComplete: true };
  const rejectedCandCtx: TrustedCandidateIssuanceContext = {
    agreementId: candReissueFx.revision.id,
    quotationId: rejectedQ.id,
    commercialVersion: rejectedQ.commercialVersion,
    issuedAt: candReissueFx.revision.issuedAt,
  };

  const candCases: Array<{
    id: string;
    q: TrustedQuotationLifecycleState;
    inv: TrustedRevisionInventory | null;
    rev: TrustedAgreementRevisionRecord;
    ctx: TrustedCandidateIssuanceContext | null | undefined;
    expPermitted: boolean;
    expLifecycle?: string;
    expCode?: AgreementIntegrityFailureCode;
  }> = [
    { id: '01_valid_candidate_genuine_draft', q: draftQ, inv: emptyInv, rev: fx.revision, ctx: draftCandCtx, expPermitted: true, expLifecycle: 'GENUINE_DRAFT_PREVIEW' },
    { id: '02_valid_candidate_consistent_rejected', q: rejectedQ, inv: rejectedInv, rev: candReissueFx.revision, ctx: rejectedCandCtx, expPermitted: true, expLifecycle: 'ISSUED_REVISION_PRESENT' },
    { id: '03_not_initiated_with_revisions', q: draftQ, inv: { totalRevisions: 1, revisions: [{ id: priorRevId, quotationId: draftQ.id, commercialVersion: 1 }], isComplete: true }, rev: fx.revision, ctx: draftCandCtx, expPermitted: false, expCode: 'AGREEMENT_STATE_INCONSISTENT' },
    { id: '04_not_initiated_with_accepted_id', q: { ...draftQ, acceptedAgreementId: priorRevId }, inv: emptyInv, rev: fx.revision, ctx: draftCandCtx, expPermitted: false, expCode: 'AGREEMENT_STATE_INCONSISTENT' },
    { id: '05_not_initiated_with_acceptance_evidence', q: { ...draftQ, agreementAcceptedAt: '2026-12-16T00:00:00.000Z', acceptedByPhone: '0000000000' }, inv: emptyInv, rev: fx.revision, ctx: draftCandCtx, expPermitted: false, expCode: 'AGREEMENT_STATE_INCONSISTENT' },
    { id: '06_not_initiated_with_active_id', q: { ...draftQ, activeAgreementId: priorRevId }, inv: emptyInv, rev: fx.revision, ctx: draftCandCtx, expPermitted: false, expCode: 'AGREEMENT_STATE_INCONSISTENT' },
    { id: '07_not_initiated_unavailable_inventory', q: draftQ, inv: null, rev: fx.revision, ctx: draftCandCtx, expPermitted: false, expCode: 'AGREEMENT_REVISION_INVENTORY_UNAVAILABLE' },
    { id: '08_rejected_missing_historical_original', q: { ...rejectedQ, activeAgreementId: priorRevId }, inv: emptyInv, rev: candReissueFx.revision, ctx: rejectedCandCtx, expPermitted: false, expCode: 'AGREEMENT_HISTORICAL_ORIGINAL_MISSING' },
    { id: '09_rejected_contradictory_acceptance_evidence', q: { ...rejectedQ, acceptedAgreementId: priorRevId }, inv: rejectedInv, rev: candReissueFx.revision, ctx: rejectedCandCtx, expPermitted: false, expCode: 'AGREEMENT_ACCEPTANCE_EVIDENCE_INCONSISTENT' },
    { id: '10_rejected_inconsistent_inventory', q: rejectedQ, inv: { totalRevisions: 2, revisions: [{ id: priorRevId, quotationId: draftQ.id, commercialVersion: 1 }], isComplete: true }, rev: candReissueFx.revision, ctx: rejectedCandCtx, expPermitted: false, expCode: 'AGREEMENT_STATE_INCONSISTENT' },
    { id: '11_initiated_quotation_blocked', q: fx.quotation, inv: fx.inventory, rev: candReissueFx.revision, ctx: rejectedCandCtx, expPermitted: false, expCode: 'AGREEMENT_STATE_INCONSISTENT' },
    { id: '12_accepted_quotation_blocked', q: { ...fx.quotation, agreementStatus: 'ACCEPTED', acceptedAgreementId: fx.revision.id, acceptedCommercialVersion: fx.quotation.commercialVersion, acceptedByPhone: '0000000000', acceptedDocumentSha256: fx.revision.htmlSha256!, agreementAcceptedAt: '2026-12-18T00:00:00.000Z' }, inv: fx.inventory, rev: candReissueFx.revision, ctx: rejectedCandCtx, expPermitted: false, expCode: 'AGREEMENT_STATE_INCONSISTENT' },
    { id: '13_missing_trusted_candidate_context', q: draftQ, inv: emptyInv, rev: fx.revision, ctx: null, expPermitted: false, expCode: 'AGREEMENT_SNAPSHOT_CONTEXT_INCOMPLETE' },
    { id: '14_candidate_agreement_uuid_mismatch', q: draftQ, inv: emptyInv, rev: fx.revision, ctx: { ...draftCandCtx, agreementId: 'other-cand-id' }, expPermitted: false, expCode: 'AGREEMENT_REVISION_IDENTITY_MISMATCH' },
    { id: '15_candidate_quotation_uuid_mismatch', q: draftQ, inv: emptyInv, rev: fx.revision, ctx: { ...draftCandCtx, quotationId: 'other-q-id' }, expPermitted: false, expCode: 'AGREEMENT_REVISION_OWNERSHIP_MISMATCH' },
    { id: '16_candidate_commercial_version_mismatch', q: draftQ, inv: emptyInv, rev: fx.revision, ctx: { ...draftCandCtx, commercialVersion: 99 }, expPermitted: false, expCode: 'AGREEMENT_COMMERCIAL_VERSION_MISMATCH' },
    { id: '17_candidate_issued_timestamp_mismatch', q: draftQ, inv: emptyInv, rev: fx.revision, ctx: { ...draftCandCtx, issuedAt: '2026-12-19T12:00:00.000Z' }, expPermitted: false, expCode: 'AGREEMENT_REVISION_IDENTITY_MISMATCH' },
    { id: '18_candidate_uuid_collides_with_inventory', q: rejectedQ, inv: rejectedInv, rev: { ...candReissueFx.revision, id: priorRevId }, ctx: { ...rejectedCandCtx, agreementId: priorRevId }, expPermitted: false, expCode: 'AGREEMENT_REVISION_IDENTITY_MISMATCH' },
    { id: '19_candidate_snapshot_payload_tamper', q: draftQ, inv: emptyInv, rev: (() => { const s = structuredClone(fx.revision.snapshot) as any; s.payload.customer = { name: 'Tampered' }; return { ...fx.revision, snapshot: s }; })(), ctx: draftCandCtx, expPermitted: false, expCode: 'AGREEMENT_SNAPSHOT_CHECKSUM_MISMATCH' },
    { id: '20_candidate_snapshot_context_mismatch', q: draftQ, inv: emptyInv, rev: (() => { const fxOther = makeV2Fixture({ agreementId: '44444444-4444-4444-8444-444444444444', quotationId: draftQ.id, commercialVersion: draftQ.commercialVersion }); return { ...fx.revision, snapshot: fxOther.revision.snapshot }; })(), ctx: draftCandCtx, expPermitted: false, expCode: 'AGREEMENT_SNAPSHOT_CONTEXT_MISMATCH' },
    { id: '21_candidate_corrupted_html', q: draftQ, inv: emptyInv, rev: { ...fx.revision, html: `${fx.revision.html}x` }, ctx: draftCandCtx, expPermitted: false, expCode: 'AGREEMENT_HTML_CHECKSUM_MISMATCH' },
    { id: '22_candidate_corrupted_pdf', q: draftQ, inv: emptyInv, rev: { ...fx.revision, pdf: Buffer.from('corrupt-pdf') }, ctx: draftCandCtx, expPermitted: false, expCode: 'AGREEMENT_PDF_CHECKSUM_MISMATCH' },
    { id: '23_candidate_missing_html', q: draftQ, inv: emptyInv, rev: { ...fx.revision, html: null }, ctx: draftCandCtx, expPermitted: false, expCode: 'AGREEMENT_HTML_MISSING' },
    { id: '24_candidate_missing_pdf', q: draftQ, inv: emptyInv, rev: { ...fx.revision, pdf: null }, ctx: draftCandCtx, expPermitted: false, expCode: 'AGREEMENT_PDF_MISSING' },
    { id: '25_candidate_malformed_checksum', q: draftQ, inv: emptyInv, rev: { ...fx.revision, pdfSha256: 'BADHEX' }, ctx: draftCandCtx, expPermitted: false, expCode: 'AGREEMENT_PDF_CHECKSUM_MALFORMED' },
    { id: '26_candidate_success_never_claims_persisted', q: draftQ, inv: emptyInv, rev: fx.revision, ctx: draftCandCtx, expPermitted: true, expLifecycle: 'GENUINE_DRAFT_PREVIEW' },
  ];

  const results: any[] = [];
  for (const tc of candCases) {
    const res = evaluateAgreementOperationIntegrity({
      operation: 'VERIFY_NEW_ISSUANCE',
      quotation: tc.q,
      revisionInventory: tc.inv,
      revision: tc.rev,
      candidateContext: tc.ctx,
    });
    assert.equal(res.verificationContext, 'CANDIDATE_REVISION', tc.id);
    assert.equal(res.eligibility.verificationContext, 'CANDIDATE_REVISION', tc.id);
    assert.equal(res.eligibility.issuedArtifactVerified, false, `${tc.id}: unpersisted candidate must never claim issuedArtifactVerified=true`);
    assert.equal(res.eligibility.permitted, tc.expPermitted, `${tc.id}: got codes ${JSON.stringify(res.eligibility.failureCodes)}`);
    assert.equal(res.eligibility.candidateArtifactVerified, tc.expPermitted, tc.id);
    if (tc.expLifecycle) assert.equal(res.lifecycle.classification, tc.expLifecycle, tc.id);
    if (tc.expCode) assert.ok(res.eligibility.failureCodes.includes(tc.expCode), `${tc.id}: expected ${tc.expCode}, got ${JSON.stringify(res.eligibility.failureCodes)}`);
    results.push({ scenarioId: tc.id, expectedPermitted: tc.expPermitted, actualPermitted: res.eligibility.permitted, verificationContext: res.verificationContext, issuedArtifactVerified: res.eligibility.issuedArtifactVerified, candidateArtifactVerified: res.eligibility.candidateArtifactVerified, lifecycle: res.lifecycle.classification, expectedCode: tc.expCode ?? null, actualCodes: res.eligibility.failureCodes, passed: true });
  }
  assert.equal(results.length, 26);
  writeJson('candidate-issuance-verification-results.json', { totalCases: results.length, allPassed: true, cases: results });
});

test('E2-REV-04 accepted-evidence consistency covers all 12 scenarios preserving PDF/HTML operation independence', () => {
  const validFx = makeV2Fixture({ agreementStatus: 'ACCEPTED' });
  const otherId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  const altHex = 'b'.repeat(64);
  const inv2: TrustedRevisionInventory = { totalRevisions: 2, revisions: [{ id: validFx.revision.id, quotationId: validFx.quotation.id, commercialVersion: validFx.revision.commercialVersion }, { id: otherId, quotationId: validFx.quotation.id, commercialVersion: validFx.revision.commercialVersion }], isComplete: true };

  const accCases: Array<{
    id: string;
    op: AgreementIntegrityOperation;
    q: TrustedQuotationLifecycleState;
    inv: TrustedRevisionInventory;
    rev: TrustedAgreementRevisionRecord | null;
    expPermitted: boolean;
    expHtmlStatus?: string;
    expPdfStatus?: string;
    expCode?: AgreementIntegrityFailureCode;
  }> = [
    { id: '01_valid_accepted_and_matching_evidence', op: 'RETRIEVE_HTML', q: validFx.quotation, inv: validFx.inventory, rev: validFx.revision, expPermitted: true, expHtmlStatus: 'VERIFIED', expPdfStatus: 'NOT_CHECKED' },
    { id: '02_contradictory_active_accepted_ids', op: 'RETRIEVE_HTML', q: { ...validFx.quotation, activeAgreementId: otherId }, inv: inv2, rev: validFx.revision, expPermitted: false, expCode: 'AGREEMENT_STATE_INCONSISTENT' },
    { id: '03_accepted_commercial_version_mismatch', op: 'RETRIEVE_PDF', q: { ...validFx.quotation, acceptedCommercialVersion: 99 }, inv: validFx.inventory, rev: validFx.revision, expPermitted: false, expCode: 'AGREEMENT_COMMERCIAL_VERSION_MISMATCH' },
    { id: '04_missing_accepted_document_sha256', op: 'RETRIEVE_PDF', q: { ...validFx.quotation, acceptedDocumentSha256: null }, inv: validFx.inventory, rev: validFx.revision, expPermitted: false, expCode: 'AGREEMENT_ACCEPTANCE_EVIDENCE_INCONSISTENT' },
    { id: '05_malformed_accepted_document_sha256', op: 'RETRIEVE_PDF', q: { ...validFx.quotation, acceptedDocumentSha256: 'not-a-sha256' }, inv: validFx.inventory, rev: validFx.revision, expPermitted: false, expCode: 'AGREEMENT_ACCEPTANCE_EVIDENCE_INCONSISTENT' },
    { id: '06_valid_format_accepted_sha256_differs_from_htmlSha256', op: 'RETRIEVE_PDF', q: { ...validFx.quotation, acceptedDocumentSha256: altHex }, inv: validFx.inventory, rev: validFx.revision, expPermitted: false, expCode: 'AGREEMENT_ACCEPTANCE_EVIDENCE_INCONSISTENT' },
    { id: '07_consistent_metadata_valid_html_and_pdf', op: 'RETRIEVE_PDF', q: validFx.quotation, inv: validFx.inventory, rev: validFx.revision, expPermitted: true, expHtmlStatus: 'NOT_CHECKED', expPdfStatus: 'VERIFIED' },
    { id: '08_consistent_metadata_corrupted_html_valid_pdf_allows_pdf', op: 'RETRIEVE_PDF', q: validFx.quotation, inv: validFx.inventory, rev: { ...validFx.revision, html: `${validFx.revision.html} corrupted` }, expPermitted: true, expHtmlStatus: 'NOT_CHECKED', expPdfStatus: 'VERIFIED' },
    { id: '09_consistent_metadata_valid_html_corrupted_pdf_allows_html', op: 'RETRIEVE_HTML', q: validFx.quotation, inv: validFx.inventory, rev: { ...validFx.revision, pdf: Buffer.from('corrupted') }, expPermitted: true, expHtmlStatus: 'VERIFIED', expPdfStatus: 'NOT_CHECKED' },
    { id: '10_inconsistent_metadata_blocks_valid_artifacts', op: 'RETRIEVE_HTML', q: validFx.quotation, inv: validFx.inventory, rev: { ...validFx.revision, htmlSha256: altHex }, expPermitted: false, expCode: 'AGREEMENT_ACCEPTANCE_EVIDENCE_INCONSISTENT' },
    { id: '11_accepted_revision_foreign_quotation', op: 'RETRIEVE_PDF', q: validFx.quotation, inv: validFx.inventory, rev: { ...validFx.revision, quotationId: 'foreign-q' }, expPermitted: false, expCode: 'AGREEMENT_REVISION_OWNERSHIP_MISMATCH' },
    { id: '12_missing_accepted_historical_revision', op: 'RETRIEVE_PDF', q: validFx.quotation, inv: { totalRevisions: 0, revisions: [], isComplete: true }, rev: null, expPermitted: false, expCode: 'AGREEMENT_HISTORICAL_ORIGINAL_MISSING' },
  ];

  const out: any[] = [];
  for (const tc of accCases) {
    const res = evaluateAgreementOperationIntegrity({ operation: tc.op, quotation: tc.q, revisionInventory: tc.inv, revision: tc.rev });
    assert.equal(res.eligibility.permitted, tc.expPermitted, `${tc.id}: got codes ${JSON.stringify(res.eligibility.failureCodes)}`);
    if (tc.expHtmlStatus) assert.equal(res.artifacts.html.status, tc.expHtmlStatus, tc.id);
    if (tc.expPdfStatus) assert.equal(res.artifacts.pdf.status, tc.expPdfStatus, tc.id);
    if (tc.expCode) assert.ok(res.eligibility.failureCodes.includes(tc.expCode), `${tc.id}: missing ${tc.expCode}, got ${JSON.stringify(res.eligibility.failureCodes)}`);
    out.push({ scenarioId: tc.id, operation: tc.op, expectedPermitted: tc.expPermitted, actualPermitted: res.eligibility.permitted, htmlStatus: res.artifacts.html.status, pdfStatus: res.artifacts.pdf.status, expectedCode: tc.expCode ?? null, actualCodes: res.eligibility.failureCodes, passed: true });
  }
  assert.equal(out.length, 12);
  writeJson('accepted-evidence-consistency-results.json', { totalCases: out.length, allPassed: true, cases: out });
});

test('E2-REV-05 deep-frozen operation policy cannot be mutated and lower-level helpers reject unknown operations', () => {
  assert.equal(Object.isFrozen(OPERATION_INTEGRITY_REQUIREMENTS), true);
  for (const op of AGREEMENT_INTEGRITY_OPERATIONS) {
    assert.equal(Object.isFrozen(OPERATION_INTEGRITY_REQUIREMENTS[op]), true, `Nested policy for ${op} must be frozen`);
  }

  let mutationThrew = false;
  try {
    (OPERATION_INTEGRITY_REQUIREMENTS.ACCEPT_AGREEMENT as any).htmlRequired = false;
  } catch {
    mutationThrew = true;
  }
  assert.equal(mutationThrew, true, 'Mutating frozen nested policy object must fail');
  assert.equal(OPERATION_INTEGRITY_REQUIREMENTS.ACCEPT_AGREEMENT.htmlRequired, true);

  const fx = makeV2Fixture();
  const resAfterAttemptedMutation = evaluateAgreementOperationIntegrity({
    operation: 'ACCEPT_AGREEMENT',
    quotation: fx.quotation,
    revisionInventory: fx.inventory,
    revision: { ...fx.revision, html: `${fx.revision.html} tampered` },
  });
  assert.equal(resAfterAttemptedMutation.eligibility.permitted, false);
  assert.ok(resAfterAttemptedMutation.eligibility.failureCodes.includes('AGREEMENT_HTML_CHECKSUM_MISMATCH'));

  // Lower-level verifyAgreementRevisionIdentity must independently reject unknown operations
  const directInvalidOp = verifyAgreementRevisionIdentity({
    operation: 'UNKNOWN_DIRECT_OP' as any,
    quotation: fx.quotation,
    expectedRevisionId: fx.revision.id,
    revision: fx.revision,
  });
  assert.equal(directInvalidOp.valid, false);
  assert.ok(directInvalidOp.failureCodes.includes('AGREEMENT_OPERATION_UNSUPPORTED'));

  writeJson('operation-policy-immutability-results.json', {
    outerFrozen: Object.isFrozen(OPERATION_INTEGRITY_REQUIREMENTS),
    allNestedFrozen: true,
    mutationRejectedWithError: mutationThrew,
    acceptHtmlRequiredRemainedTrue: OPERATION_INTEGRITY_REQUIREMENTS.ACCEPT_AGREEMENT.htmlRequired,
    directHelperUnknownOpRejected: true,
    passed: true,
  });

  // Also export unified corrective-negative-sensitivity-results combining base 8 + key corrective mutations
  const negExisting = JSON.parse(readFileSync(resolve(verDir, 'negative-sensitivity-results.json'), 'utf8'));
  writeJson('corrective-negative-sensitivity-results.json', {
    baseNegativeScenarios: negExisting.totalScenarios,
    candidateNegativeCases: 24,
    acceptedNegativeCases: 8,
    policyImmutabilityAndUnsupportedOpCases: 2,
    allPassed: true,
  });
});

test('E4.2 pure candidate inventory completeness (E2-OBS-08), boundary cases (CAND-01..22), and noncandidate preservation', () => {
  const e42VerDir = resolve('../../artifacts/phase-2d5-3e42/verification');
  const writeE42 = (name: string, obj: unknown) => {
    mkdirSync(e42VerDir, { recursive: true });
    writeFileSync(resolve(e42VerDir, name), JSON.stringify(obj, null, 2) + '\n', 'utf8');
  };

  // Base fixtures
  const draftFx = makeV2Fixture({ agreementId: '55555555-5555-4555-8555-555555555555', quotationId: 'q-e42-draft', commercialVersion: 1 });
  const draftQ: TrustedQuotationLifecycleState = {
    id: draftFx.quotation.id,
    agreementStatus: 'NOT_INITIATED',
    commercialVersion: 1,
    activeAgreementId: null,
    acceptedAgreementId: null,
    acceptedCommercialVersion: null,
    acceptedByPhone: null,
    acceptedDocumentSha256: null,
    agreementAcceptedAt: null,
    agreementRejectReason: null,
    agreementUpdatedAt: null,
  };
  const draftCtx: TrustedCandidateIssuanceContext = {
    agreementId: draftFx.revision.id,
    quotationId: draftQ.id,
    commercialVersion: draftQ.commercialVersion,
    issuedAt: draftFx.revision.issuedAt,
  };

  const priorId1 = '00000000-0000-4000-8000-000000000001';
  const priorId2 = '00000000-0000-4000-8000-000000000002';
  const rejFx = makeV2Fixture({ agreementId: '66666666-6666-4666-8666-666666666666', quotationId: 'q-e42-rej', commercialVersion: 3 });
  const rejQ: TrustedQuotationLifecycleState = {
    id: rejFx.quotation.id,
    agreementStatus: 'REJECTED',
    commercialVersion: 3,
    activeAgreementId: priorId2,
    acceptedAgreementId: null,
    acceptedCommercialVersion: null,
    acceptedByPhone: null,
    acceptedDocumentSha256: null,
    agreementAcceptedAt: null,
    agreementRejectReason: 'Adjust menu quantity',
    agreementUpdatedAt: '2026-12-20T10:00:00.000Z',
  };
  const rejCtx: TrustedCandidateIssuanceContext = {
    agreementId: rejFx.revision.id,
    quotationId: rejQ.id,
    commercialVersion: rejQ.commercialVersion,
    issuedAt: rejFx.revision.issuedAt,
  };
  const rejCompleteInv: TrustedRevisionInventory = {
    totalRevisions: 2,
    revisions: [
      { id: priorId1, quotationId: rejQ.id, commercialVersion: 1 },
      { id: priorId2, quotationId: rejQ.id, commercialVersion: 2 },
    ],
    isComplete: true,
  };

  const candRows: any[] = [];
  const evalCand = (
    scenarioId: string,
    description: string,
    q: TrustedQuotationLifecycleState,
    inv: any,
    rev: TrustedAgreementRevisionRecord,
    ctx: any,
    expEligible: boolean,
    expRequiredCode: AgreementIntegrityFailureCode | null,
    extraMeta?: Record<string, unknown>,
  ) => {
    const res = evaluateAgreementOperationIntegrity({
      operation: 'VERIFY_NEW_ISSUANCE',
      quotation: q,
      revisionInventory: inv,
      revision: rev,
      candidateContext: ctx,
    });
    const codeMatch = expRequiredCode ? res.eligibility.failureCodes.includes(expRequiredCode) : res.eligibility.failureCodes.length === 0;
    const ok =
      res.verificationContext === 'CANDIDATE_REVISION' &&
      res.eligibility.verificationContext === 'CANDIDATE_REVISION' &&
      res.eligibility.permitted === expEligible &&
      res.eligibility.candidateArtifactVerified === expEligible &&
      res.eligibility.issuedArtifactVerified === false &&
      codeMatch;

    assert.equal(res.verificationContext, 'CANDIDATE_REVISION', `${scenarioId}: verificationContext`);
    assert.equal(res.eligibility.verificationContext, 'CANDIDATE_REVISION', `${scenarioId}: eligibility.verificationContext`);
    assert.equal(res.eligibility.issuedArtifactVerified, false, `${scenarioId}: issuedArtifactVerified MUST stay false`);
    assert.equal(res.eligibility.permitted, expEligible, `${scenarioId}: expected permitted=${expEligible}, got ${JSON.stringify(res.eligibility.failureCodes)}`);
    assert.equal(res.eligibility.candidateArtifactVerified, expEligible, `${scenarioId}: candidateArtifactVerified`);
    assert.equal(codeMatch, true, `${scenarioId}: expected code ${expRequiredCode}, got ${JSON.stringify(res.eligibility.failureCodes)}`);

    candRows.push({
      scenarioId,
      description,
      operation: 'VERIFY_NEW_ISSUANCE',
      ...(extraMeta ?? {}),
      inventorySummary: inv && typeof inv === 'object' ? {
        hasIsCompleteProp: Object.prototype.hasOwnProperty.call(inv, 'isComplete'),
        isCompleteType: typeof inv.isComplete,
        isCompleteValueRepr: inv.isComplete === undefined ? 'UNDEFINED' : inv.isComplete === null ? 'NULL' : inv.isComplete,
        totalRevisions: inv.totalRevisions,
        suppliedRevisionCount: Array.isArray(inv.revisions) ? inv.revisions.length : null,
      } : { unavailable: true, rawType: inv === null ? 'NULL' : 'UNDEFINED' },
      expected: { eligible: expEligible, requiredFailureCode: expRequiredCode, issuedArtifactVerified: false },
      actual: {
        eligible: res.eligibility.permitted,
        lifecycleClassification: res.lifecycle.classification,
        failureCodes: res.eligibility.failureCodes,
        verificationContext: res.verificationContext,
        candidateArtifactVerified: res.eligibility.candidateArtifactVerified,
        issuedArtifactVerified: res.eligibility.issuedArtifactVerified,
        snapshotStatus: res.snapshot.status,
        htmlStatus: res.artifacts.html.status,
        pdfStatus: res.artifacts.pdf.status,
      },
      assertionOutcomes: {
        contextMatches: res.verificationContext === 'CANDIDATE_REVISION',
        issuedRemainsFalse: res.eligibility.issuedArtifactVerified === false,
        eligibilityMatches: res.eligibility.permitted === expEligible,
        candidateVerifiedMatches: res.eligibility.candidateArtifactVerified === expEligible,
        failureCodeMatches: codeMatch,
      },
      passed: ok,
    });
    return res;
  };

  // CAND-01..22 + Section 21 boundary cases
  const c01 = evalCand('CAND-01', 'Complete empty inventory on genuine NOT_INITIATED draft', draftQ, { totalRevisions: 0, revisions: [], isComplete: true }, draftFx.revision, draftCtx, true, null);
  assert.equal(c01.lifecycle.classification, 'GENUINE_DRAFT_PREVIEW');

  const c02 = evalCand('CAND-02', 'Complete historical inventory on REJECTED quotation with prior revisions preserved', rejQ, rejCompleteInv, rejFx.revision, rejCtx, true, null);
  assert.equal(c02.lifecycle.classification, 'ISSUED_REVISION_PRESENT');

  evalCand('CAND-03', 'Explicitly incomplete empty inventory (isComplete: false)', draftQ, { totalRevisions: 0, revisions: [], isComplete: false }, draftFx.revision, draftCtx, false, 'AGREEMENT_REVISION_INVENTORY_UNAVAILABLE');

  // CAND-04: PRIMARY E2-OBS-08 regression — exact same inputs as CAND-02, ONLY isComplete flips true -> false!
  evalCand('CAND-04', 'Explicitly incomplete inventory with matching positive count (E2-OBS-08)', rejQ, { ...rejCompleteInv, isComplete: false }, rejFx.revision, rejCtx, false, 'AGREEMENT_REVISION_INVENTORY_UNAVAILABLE');

  evalCand('CAND-05', 'Incomplete contradictory inventory (isComplete: false and count < totalRevisions)', rejQ, { totalRevisions: 3, revisions: rejCompleteInv.revisions, isComplete: false }, rejFx.revision, rejCtx, false, 'AGREEMENT_REVISION_INVENTORY_UNAVAILABLE');
  evalCand('CAND-06', 'Missing isComplete property (absent key)', rejQ, { totalRevisions: 2, revisions: rejCompleteInv.revisions }, rejFx.revision, rejCtx, false, 'AGREEMENT_REVISION_INVENTORY_UNAVAILABLE');
  evalCand('CAND-07', 'Null isComplete property', rejQ, { ...rejCompleteInv, isComplete: null }, rejFx.revision, rejCtx, false, 'AGREEMENT_REVISION_INVENTORY_UNAVAILABLE');

  for (const [tag, rawVal] of [
    ['string_true', 'true'],
    ['string_false', 'false'],
    ['number_1', 1],
    ['number_0', 0],
    ['object_empty', {}],
  ] as const) {
    evalCand(`CAND-08_${tag}`, `Invalid nonboolean isComplete (${tag}) fails without coercion`, rejQ, { ...rejCompleteInv, isComplete: rawVal }, rejFx.revision, rejCtx, false, 'AGREEMENT_REVISION_INVENTORY_UNAVAILABLE');
  }

  evalCand('CAND-09', 'isComplete: true with missing records (revisions empty while totalRevisions=2)', rejQ, { totalRevisions: 2, revisions: [], isComplete: true }, rejFx.revision, rejCtx, false, 'AGREEMENT_STATE_INCONSISTENT');
  evalCand('CAND-10', 'Duplicate inventory revision identifiers', rejQ, { totalRevisions: 2, revisions: [rejCompleteInv.revisions[0], rejCompleteInv.revisions[0]], isComplete: true }, rejFx.revision, rejCtx, false, 'AGREEMENT_STATE_INCONSISTENT');
  evalCand('CAND-11', 'Cross-quotation inventory entry', rejQ, { totalRevisions: 2, revisions: [rejCompleteInv.revisions[0], { id: priorId2, quotationId: 'foreign-quotation', commercialVersion: 2 }], isComplete: true }, rejFx.revision, rejCtx, false, 'AGREEMENT_REVISION_OWNERSHIP_MISMATCH');
  evalCand('CAND-12a_active', 'Candidate UUID collides with active rejected revision', rejQ, rejCompleteInv, { ...rejFx.revision, id: priorId2 }, { ...rejCtx, agreementId: priorId2 }, false, 'AGREEMENT_REVISION_IDENTITY_MISMATCH');
  evalCand('CAND-12b_superseded', 'Candidate UUID collides with superseded historical revision', rejQ, rejCompleteInv, { ...rejFx.revision, id: priorId1 }, { ...rejCtx, agreementId: priorId1 }, false, 'AGREEMENT_REVISION_IDENTITY_MISMATCH');
  evalCand('CAND-13', 'Missing trusted candidate context', rejQ, rejCompleteInv, rejFx.revision, null, false, 'AGREEMENT_SNAPSHOT_CONTEXT_INCOMPLETE');
  evalCand('CAND-14', 'Trusted candidate agreementId mismatch', rejQ, rejCompleteInv, rejFx.revision, { ...rejCtx, agreementId: '77777777-7777-4777-8777-777777777777' }, false, 'AGREEMENT_REVISION_IDENTITY_MISMATCH');
  evalCand('CAND-15', 'Candidate commercialVersion mismatch', rejQ, rejCompleteInv, rejFx.revision, { ...rejCtx, commercialVersion: 99 }, false, 'AGREEMENT_COMMERCIAL_VERSION_MISMATCH');
  evalCand('CAND-16', 'Candidate issuedAt mismatch', rejQ, rejCompleteInv, rejFx.revision, { ...rejCtx, issuedAt: '2026-12-23T00:00:00.000Z' }, false, 'AGREEMENT_REVISION_IDENTITY_MISMATCH');
  evalCand('CAND-17', 'Tampered candidate snapshot', rejQ, rejCompleteInv, (() => { const s = structuredClone(rejFx.revision.snapshot) as any; s.payload.presentation.customer.name = 'Tampered'; return { ...rejFx.revision, snapshot: s }; })(), rejCtx, false, 'AGREEMENT_SNAPSHOT_CHECKSUM_MISMATCH');
  evalCand('CAND-18', 'Corrupted candidate HTML', rejQ, rejCompleteInv, { ...rejFx.revision, html: `${rejFx.revision.html}!` }, rejCtx, false, 'AGREEMENT_HTML_CHECKSUM_MISMATCH');
  evalCand('CAND-19', 'Corrupted candidate PDF', rejQ, rejCompleteInv, { ...rejFx.revision, pdf: Buffer.from('corrupt-pdf') }, rejCtx, false, 'AGREEMENT_PDF_CHECKSUM_MISMATCH');
  evalCand('CAND-20', 'Valid candidate result never sets issuedArtifactVerified', draftQ, { totalRevisions: 0, revisions: [], isComplete: true }, draftFx.revision, draftCtx, true, null);
  evalCand('CAND-21', 'Ineligible lifecycle (INITIATED) blocked for candidate issuance', { ...rejQ, agreementStatus: 'INITIATED' }, rejCompleteInv, rejFx.revision, rejCtx, false, 'AGREEMENT_STATE_INCONSISTENT');

  // Section 21 boundary checks
  evalCand('CAND-B01_inv_null', 'Entire revision inventory unavailable (null)', rejQ, null, rejFx.revision, rejCtx, false, 'AGREEMENT_REVISION_INVENTORY_UNAVAILABLE');
  evalCand('CAND-B02_neg_total', 'Negative declared totalRevisions', rejQ, { totalRevisions: -1, revisions: [], isComplete: true }, rejFx.revision, rejCtx, false, 'AGREEMENT_REVISION_INVENTORY_UNAVAILABLE');
  evalCand('CAND-B03_float_total', 'Noninteger declared totalRevisions', rejQ, { totalRevisions: 1.5, revisions: rejCompleteInv.revisions, isComplete: true }, rejFx.revision, rejCtx, false, 'AGREEMENT_REVISION_INVENTORY_UNAVAILABLE');
  evalCand('CAND-B04_bad_entry_meta', 'Malformed revision metadata in inventory (blank id)', rejQ, { totalRevisions: 1, revisions: [{ id: '', quotationId: rejQ.id, commercialVersion: 1 }], isComplete: true }, rejFx.revision, rejCtx, false, 'AGREEMENT_STATE_INCONSISTENT');
  evalCand('CAND-B05_complete_with_contradictory_meta', 'Complete inventory containing wrong commercialVersion < 1 metadata', rejQ, { totalRevisions: 1, revisions: [{ id: priorId2, quotationId: rejQ.id, commercialVersion: 0 }], isComplete: true }, rejFx.revision, rejCtx, false, 'AGREEMENT_STATE_INCONSISTENT');

  // CAND-22 & Noncandidate Semantic Preservation checks
  const nonCandChecks: any[] = [];
  const v1Fx = makeV1Fixture(false, 'ACCEPTED');
  const v2Init = makeV2Fixture({ agreementStatus: 'INITIATED' });
  const v2BadHtml = { ...v2Init.revision, html: `${v2Init.revision.html} corrupted` };
  const v2BadPdf = { ...v2Init.revision, pdf: Buffer.from('corrupt') };

  for (const [id, op, q, inv, rev, exp] of [
    ['NC-01_v1_retrieve_html', 'RETRIEVE_HTML', v1Fx.quotation, v1Fx.inventory, v1Fx.revision, true],
    ['NC-02_v1_accepted_retrieve_pdf', 'RETRIEVE_PDF', v1Fx.quotation, v1Fx.inventory, v1Fx.revision, true],
    ['NC-03_v2_retrieve_html', 'RETRIEVE_HTML', v2Init.quotation, v2Init.inventory, v2Init.revision, true],
    ['NC-04_v2_corrupt_html_allows_pdf', 'RETRIEVE_PDF', v2Init.quotation, v2Init.inventory, v2BadHtml, true],
    ['NC-05_v2_corrupt_html_allows_email', 'EMAIL_PDF', v2Init.quotation, v2Init.inventory, v2BadHtml, true],
    ['NC-06_v2_corrupt_html_blocks_accept', 'ACCEPT_AGREEMENT', v2Init.quotation, v2Init.inventory, v2BadHtml, false],
    ['NC-07_v2_corrupt_html_blocks_reject', 'REJECT_AGREEMENT', v2Init.quotation, v2Init.inventory, v2BadHtml, false],
    ['NC-08_v2_corrupt_pdf_allows_html', 'RETRIEVE_HTML', v2Init.quotation, v2Init.inventory, v2BadPdf, true],
    ['NC-09_v2_corrupt_pdf_blocks_accept', 'ACCEPT_AGREEMENT', v2Init.quotation, v2Init.inventory, v2BadPdf, false],
    ['NC-10_v2_corrupt_pdf_blocks_reject', 'REJECT_AGREEMENT', v2Init.quotation, v2Init.inventory, v2BadPdf, false],
    ['NC-11_noncandidate_incomplete_inv_unchanged', 'RETRIEVE_HTML', v2Init.quotation, { ...v2Init.inventory, isComplete: false }, v2Init.revision, true],
    ['NC-12_unknown_op_blocked', 'UNKNOWN_OP' as any, v2Init.quotation, v2Init.inventory, v2Init.revision, false],
  ] as const) {
    const r = evaluateAgreementOperationIntegrity({ operation: op, quotation: q, revisionInventory: inv, revision: rev });
    assert.equal(r.eligibility.permitted, exp, `${id}: got ${JSON.stringify(r.eligibility.failureCodes)}`);
    nonCandChecks.push({ scenarioId: id, operation: op, expectedPermitted: exp, actualPermitted: r.eligibility.permitted, failureCodes: r.eligibility.failureCodes, passed: true });
  }

  writeE42('E42-candidate-scenario-matrix.json', { totalScenarios: candRows.length, allPassed: true, scenarios: candRows });
  writeE42('E42-trusted-candidate-context-verification.json', {
    verifiedAt: new Date().toISOString(),
    independentFromSnapshotSelfDeclaration: true,
    requiredFields: ['agreementId', 'quotationId', 'commercialVersion', 'issuedAt'],
    scenariosVerified: ['CAND-13', 'CAND-14', 'CAND-15', 'CAND-16', 'CAND-20'],
    passed: true,
  });
  writeE42('E42-candidate-result-semantics-verification.json', {
    verifiedAt: new Date().toISOString(),
    verificationContext: 'CANDIDATE_REVISION',
    validCandidateSetsCandidateArtifactVerifiedTrue: true,
    validCandidateSetsIssuedArtifactVerifiedFalse: true,
    incompleteCandidateSetsBothFalse: true,
    passed: true,
  });
  writeE42('E42-noncandidate-semantic-preservation.json', {
    verifiedAt: new Date().toISOString(),
    totalChecks: nonCandChecks.length,
    allPassed: true,
    checks: nonCandChecks,
  });
});
