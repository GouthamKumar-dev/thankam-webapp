# E1 Supporting Audit — Proposed Checkpoint E.2 to E.5 Implementation Roadmap

Machine-readable roadmap: [proposed-e2-e5-implementation-plan.json](file:///e:/Thankam-Events/thankam_events/artifacts/phase-2d5-3e1/verification/proposed-e2-e5-implementation-plan.json).

## 1. Checkpoint Scope & Boundary Breakdown

- **E.2 — Stored Snapshot & Artifact Integrity Boundary:** Introduce a small internal verifier (e.g. `agreement-revision-integrity.ts`) reusing `readAgreementSnapshot()` and `verifyHtmlArtifactIntegrity()` / `verifyPdfArtifactIntegrity()` plus draft-vs-historical state classification (`GENUINE_DRAFT_PREVIEW`, `ISSUED_VERIFIED`, `MISSING_HISTORICAL_ORIGINAL`, `CORRUPTED_ARTIFACT`, `SNAPSHOT_INTEGRITY_FAILED`, `INCONSISTENT_AGREEMENT_STATE`). No schema changes, no new cryptography, no route activation.
- **E.3 — Historical Retrieval & Compatibility Enforcement:** Wire E.2 into `getAgreementHtml()`, `generatePdfStream(..., 'AGREEMENT')`, `getMyPortalAgreementHtml()`, `generatePortalPdfStream(..., 'AGREEMENT')`, and `notifyCustomerByEmail()`. Select `acceptedAgreementId` when `ACCEPTED`, return verified original HTML/PDF bytes verbatim, allow admin draft fallback **only** for `GENUINE_DRAFT_PREVIEW`, and keep `QUOTATION_PRESENTATION_FOUNDATION` default-off and `assertDocumentCompatible()` active.
- **E.4 — Acceptance Binding, Concurrency & Lifecycle Locking:** Wrap `acceptMyPortalAgreement()` inside an interactive `$transaction` running E.2 + 4-field context verification on the active revision before conditional `quotation.update`. Harden `initiateAgreement()` `WHERE` predicates (`commercialVersion`, `reviewVersion`, `agreementStatus`, `activeAgreementId`, `acceptedAgreementId`). Block `remove()` and unguarded `manuallySendQuotationEmail(overrideEmail)` mutations when `agreementStatus === ACCEPTED`. Keep `acceptedDocumentSha256` = `htmlSha256` without mutating `AgreementRevision`.
- **E.5 — Controlled Lifecycle Regression:** Execute the `29` rollback-only PostgreSQL scenarios, full sequential regression suite, normal API/Web builds, and DB preservation checks.

## 2. Decisions Required Before Authorizing E.2

1. **Integrity Failure HTTP Mapping:** Confirm HTTP status/code contract (`409 Conflict` vs `422`/`500`) returned to admin vs customer callers when a stored revision fails checksum or snapshot validation.
2. **Corrupted-Revision Rejection Policy:** Confirm whether `rejectMyPortalAgreement()` should still allow customer rejection (so admin can re-issue) or fail closed when stored artifacts fail integrity checks.
3. **`STAFF` Read/Download Access (`E1-AUTHORIZATION-001`):** Confirm whether `GET /quotations/:id/agreement-html` and `/agreement-pdf` should add `@Roles(Role.ADMIN)` or preserve `Role.STAFF` read access.
4. **Soft-Delete on Accepted Quotations (`E1-STORAGE-001`):** Confirm returning `400`/`409` from `DELETE /quotations/:id` when `agreementStatus === ACCEPTED`.

## 3. Preserved Outstanding Limitations

All 13 categories in [outstanding-limitations-register.json](file:///e:/Thankam-Events/thankam_events/artifacts/phase-2d5-3e1/verification/outstanding-limitations-register.json) remain preserved and unresolved during E.1 (including D+ verifier/WinRT/HTML verifier limits, Fixture B/C historical recovery, 8 MiB snapshot limit, zero historical DB revisions locally, legacy HTML escaping/payment wording, obsolete `Item.basePrice` scripts, customer portal structured UI integration, and production gating).
