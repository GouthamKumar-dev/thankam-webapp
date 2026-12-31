# PHASE 2D.5.3 — VERIFIED PERSISTENCE AND TRANSACTION ARCHITECTURE (E.4.3+)

## 1. Authoritative Candidate Data Flow & Ownership
1. `prepareAndVerifyCandidateAgreement()` constructs exactly one `AuthoritativeCandidateRevisionPayload` (`id`, `quotationId`, `commercialVersion`, `issuedAt`, `issuedAtIso`, non-normalizing own-property frozen `snapshot`, `html`, `htmlSha256`, view-isolated `pdf`, `pdfSha256`) verified by `evaluateAgreementOperationIntegrity('VERIFY_NEW_ISSUANCE')`. No duplicate top-level artifact properties exist.
2. Synchronously on entering `persistProtectedInitiation()` or `persistProtectedInitiationInTransaction()`, `establishLocallyOwnedCandidatePayload()` allocates locally owned copies before any `await`: typed-array slice copy via `new Uint8Array(pdf.buffer, pdf.byteOffset, pdf.byteLength)`, fresh `Date` instances, deep-frozen token/inventory/context, and non-normalizing own-property frozen snapshot copy.
3. Inside `executeProtectedPersistenceInsideTransaction()`, after reloading quotation + full unpaginated `AgreementRevision` inventory and confirming unchanged state/history, `evaluateAgreementOperationIntegrity('VERIFY_NEW_ISSUANCE')` validates `owned.candidateRevision` against `owned.candidateContext`. The Prisma writes immediately consume those exact validated properties without re-reading caller objects.

## 2. Production Transaction Entrypoints vs Controlled Test Scope
- Production `captureAuthoritativeInitiationState()` requires `$transaction` and opens `RepeatableRead` isolation (`maxWait: 5000, timeout: 10000`).
- Production `persistProtectedInitiation()` requires `$transaction` and opens `Serializable` isolation (`maxWait: 5000, timeout: 10000`). Missing `$transaction` or transaction establishment failure immediately throws `AgreementInfrastructureErrorException` (HTTP 500) with zero non-transactional fallback.
- Separate explicit helpers `captureAuthoritativeInitiationInTransaction()` and `persistProtectedInitiationInTransaction()` support rollback-only interactive tests that already hold an open caller transaction.

## 3. Atomic Dual-Statement Commit & Narrowed Error Mapping
Within the single `Serializable` transaction:
1. `tx.quotation.update` enforces full explicit nullable `AND` predicates (`buildExplicitInitiationWherePredicate`) updating quotation state to `FINALIZED`/`INITIATED` with `activeAgreementId = candidateRevision.id`.
2. `tx.agreementRevision.create` directly inserts the immutable `AgreementRevision` record. A PostgreSQL or constraint failure on `AgreementRevision.create` rolls back the `Quotation` update inside the same transaction and produces direct `modelName: 'AgreementRevision', target: ['id']` metadata for `P2002`, allowing `isEstablishedAgreementRevisionIdentityCollision()` to classify only established PK collisions as HTTP 409 `AGREEMENT_REVISION_IDENTITY_MISMATCH`.

## 4. Post-Commit Notification Isolation & Retained Limitations
In `QuotationsService.initiateAgreement()`, `workflowGateway.emitQuotationStatusUpdated`, `workflowGateway.emitAgreementInitiated`, and `notifyCustomerByEmail(..., 'AGREEMENT_INITIATED', undefined, undefined, persisted.agreementId)` each run inside independent synchronous `try/catch` + `Promise.resolve(...).catch(...)` boundaries logging only safe identifiers/errors. Acceptance/rejection integrity (`E.4.4`), deletion/manual-email locks (`E.4.5`), external email delivery durability, and browser QA remain outside E.4.3+ scope.
