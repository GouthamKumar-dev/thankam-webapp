# PHASE 2D.5.3 — E.4.2 TO E.4.3 PROTECTED INITIATION HANDOVER

## 1. Accepted Candidate Integrity Entrypoint
- Function: `evaluateAgreementOperationIntegrity()` with `operation: 'VERIFY_NEW_ISSUANCE'` in [agreement-revision-integrity.ts](file:///e:/Thankam-Events/thankam_events/apps/api/src/modules/quotations/agreement-revision-integrity.ts).
- Returns `verificationContext: 'CANDIDATE_REVISION'`, enforcing `eligibility.candidateArtifactVerified` separately from `eligibility.issuedArtifactVerified` (which always stays `false` for unpersisted candidates).

## 2. Explicit Authoritative Inventory Guarantee & Trust Boundary
> **Critical integration rule:** A pure candidate verifier cannot establish that a caller's inventory actually came from a complete authoritative database read merely because the caller supplied `isComplete: true`. E.4.3 must establish that guarantee at the authoritative database loading and transactional persistence boundaries.

Required E.4.3 runtime checks inside `QuotationsService.initiateAgreement()`:
1. Execute authoritative quotation read + full complete revision inventory read (`agreementRevision.findMany({ where: { quotationId }, select: { id, quotationId, commercialVersion, issuedAt } })` with **no** `take` limit, setting `isComplete: true` strictly from that unpaginated query) + company branding read inside a consistent `RepeatableRead` read snapshot.
2. Generate `agreementId = randomUUID()` and `issuedAt = new Date()` independently; capture exact `commercialVersion`, `reviewVersion`, `updatedAt`, and `agreementStatus` from the consistent read.
3. Outside long write locks, render HTML & PDF and construct the snapshot bound to `(agreementId, quotationId, commercialVersion, issuedAt)`, then invoke `evaluateAgreementOperationIntegrity({ operation: 'VERIFY_NEW_ISSUANCE', quotation, revisionInventory, revision: candidateRevision, candidateContext })` — fail closed with sanitized HTTP `409` if `!eligibility.permitted`.
4. Open an atomic `RepeatableRead`/`Serializable` write transaction: reload quotation & revision inventory, verify `updatedAt`, `commercialVersion`, `reviewVersion`, `agreementStatus` (`NOT_INITIATED` or `REJECTED`), `activeAgreementId`, and `acceptedAgreementId: null` are unchanged, validate `E2-OBS-09` inventory uniqueness, and persist `AgreementRevision` + `Quotation` update (`WHERE id, updatedAt, isDeleted: false, status, agreementStatus, commercialVersion, reviewVersion, activeAgreementId, acceptedAgreementId: null`).
5. Trigger post-commit `notifyCustomerByEmail(..., agreementId)` bound strictly to the newly committed `agreementId` via E.3 `EMAIL_PDF`.
6. Apply `E4-BC-03`: remove client-side `pdfBase64` generation from `apps/web/src/pages/admin/customer-requests.tsx` (`onSendAgreement`), while keeping server custom PDF restriction active.

## 3. E.4.3 Verification & Stop Conditions
- Require positive tests (`NOT_INITIATED` and `REJECTED` reissuance), stale `commercialVersion`/`reviewVersion`/lifecycle rejections (`409`), atomic rollback on revision or quotation write failure, post-commit notification binding, concurrent double-initiation tests (`RACE-01`/`02`/`03`/`13`), and structured issuance remaining disabled (`QUOTATION_PRESENTATION_FOUNDATION` default-off).
- Stop after E.4.3 for independent review prior to E.4.4 (acceptance & rejection).
