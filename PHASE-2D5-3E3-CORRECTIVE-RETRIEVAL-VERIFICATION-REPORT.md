# PHASE 2D.5.3 — CHECKPOINT E.3+: TARGETED HISTORICAL AGREEMENT RETRIEVAL CORRECTIONS REPORT

## 1. Executive Summary

Phase 2D.5.3 Checkpoint E.3+ resolves all seven independent review findings (`E3-REV-01` through `E3-REV-07`) within the approved E.3 retrieval scope while preserving the E.2/E.2+ integrity evaluator, V1/V2 snapshot contracts, renderers, Prisma schema, existing E.3 evidence, database state, and E.4 deferral boundaries.

- **Corrected retrieval boundary:** [agreement-revision-retrieval.ts](file:///e:/Thankam-Events/thankam_events/apps/api/src/modules/quotations/agreement-revision-retrieval.ts)
- **Updated runtime consumers:** [quotations.service.ts](file:///e:/Thankam-Events/thankam_events/apps/api/src/modules/quotations/quotations.service.ts)
- **Unmodified admin route guards (retained from E.3):** [quotations.controller.ts](file:///e:/Thankam-Events/thankam_events/apps/api/src/modules/quotations/quotations.controller.ts) (`@Roles(Role.ADMIN)`)
- **Expanded verification & two-connection PostgreSQL concurrency suite:** [agreement-revision-retrieval.test.ts](file:///e:/Thankam-Events/thankam_events/apps/api/src/modules/quotations/agreement-revision-retrieval.test.ts)
- **Reconciled regression result:** `27` active test files, `105` tests passed, `0` failed, `0` cancelled, `0` skipped.
- **Production & E.4 status:** `QUOTATION_PRESENTATION_FOUNDATION` remains unset/default-off; Checkpoint E.4 has not started.

---

## 2. Independent Review Findings, Root Causes & Source Fixes

### `E3-REV-01` — Mandatory Soft-Deletion (`isDeleted: false`) Enforcement
- **Root cause:** Previous E.3 retrieval accepted a generic `quotationWhere: Record<string, unknown>` without enforcing `isDeleted: false`, and `notifyCustomerByEmail` queried `quotation.findUnique({ where: { id: quotationId } })` without checking `isDeleted: false`.
- **Fix & line references:**
  - Replaced generic `quotationWhere` with explicit typed `AuthoritativeQuotationLookup` discriminated union and `buildAuthoritativeQuotationWhere()` ([agreement-revision-retrieval.ts](file:///e:/Thankam-Events/thankam_events/apps/api/src/modules/quotations/agreement-revision-retrieval.ts#L313-L335)), unconditionally enforcing `isDeleted: false` on `ADMIN_BY_ID`, `CUSTOMER_PORTAL`, and `EMAIL_BY_ID` plus defensive post-read guard ([agreement-revision-retrieval.ts](file:///e:/Thankam-Events/thankam_events/apps/api/src/modules/quotations/agreement-revision-retrieval.ts#L611-L616)) before `agreementRevision.findMany`.
  - Updated `notifyCustomerByEmail()` ([quotations.service.ts](file:///e:/Thankam-Events/thankam_events/apps/api/src/modules/quotations/quotations.service.ts#L2383-L2399)) so `AGREEMENT_INITIATED` and `AGREEMENT_ACCEPTED` load `{ id: quotationId, isDeleted: false }` via `findFirst` before extracting customer contact info or verifying the PDF attachment.
- **Verification (`12/12` checks across 10 required scenarios):** [E3plus-soft-deletion-access-results.json](file:///e:/Thankam-Events/thankam_events/artifacts/phase-2d5-3e3plus/verification/E3plus-soft-deletion-access-results.json) confirms HTTP `404`, `0` inventory queries, `0` integrity diagnostics exposed on corrupted/missing soft-deleted records, email suppression on soft-deleted agreements, and HTTP `200` on equivalent non-deleted records.

### `E3-REV-02` — Customer Portal Source (`CUSTOMER_PORTAL`) Enforcement
- **Root cause:** Previous `getMyPortalAgreementHtml` / `generatePortalPdfStream` E.3 retrieval passed phone filters without `source: QuotationSource.CUSTOMER_PORTAL`.
- **Fix & line references:**
  - `buildAuthoritativeQuotationWhere()` ([agreement-revision-retrieval.ts](file:///e:/Thankam-Events/thankam_events/apps/api/src/modules/quotations/agreement-revision-retrieval.ts#L325-L334)) mandates `{ id, OR: phoneOr, source: QuotationSource.CUSTOMER_PORTAL, isDeleted: false }` (rejecting empty `phoneOr` arrays with `404 NotFoundException`).
  - `loadConsistentQuotationAndInventory()` enforces `rawQuotation.source !== QuotationSource.CUSTOMER_PORTAL` -> `404 NotFoundException` before `agreementRevision.findMany` ([agreement-revision-retrieval.ts](file:///e:/Thankam-Events/thankam_events/apps/api/src/modules/quotations/agreement-revision-retrieval.ts#L614-L616)).
  - `QuotationsService` portal HTML ([quotations.service.ts](file:///e:/Thankam-Events/thankam_events/apps/api/src/modules/quotations/quotations.service.ts#L1831-L1846)) and PDF ([quotations.service.ts](file:///e:/Thankam-Events/thankam_events/apps/api/src/modules/quotations/quotations.service.ts#L2321-L2337)) pass `this.buildPortalPhoneWhere(normalizedPhone)` (`Prisma.QuotationWhereInput[]`) without overrideable filter spreading.
- **Verification (`14/14` sub-checks covering scenarios 1–8):** [E3plus-customer-source-authorization-results.json](file:///e:/Thankam-Events/thankam_events/artifacts/phase-2d5-3e3plus/verification/E3plus-customer-source-authorization-results.json) proves customer portal returns `404` with `0` inventory queries and `0` integrity evaluations on valid, corrupted, or missing `ADMIN`-source agreements, while `Role.ADMIN` retains HTTP `200` access to non-deleted `ADMIN` agreements.

### `E3-REV-03` — Genuine Draft Preview Consistency
- **Root cause:** Previous E.3 classified `GENUINE_DRAFT_PREVIEW` inside `runConsistentRead()` and then closed the transaction, allowing `renderGenuineDraft()` to reload mutable state via `this.findOne(id)` and `this.getCompanyBranding()` after classification.
- **Fix & line references:**
  - Added `captureGenuineDraftWithinRead()` and `detachDraftRenderInput()` ([agreement-revision-retrieval.ts](file:///e:/Thankam-Events/thankam_events/apps/api/src/modules/quotations/agreement-revision-retrieval.ts#L540-L570), [L701-L718](file:///e:/Thankam-Events/thankam_events/apps/api/src/modules/quotations/agreement-revision-retrieval.ts#L701-L718)) inside `runConsistentRead()`, capturing `{ quotation, companySettingValue }` atomically within the `RepeatableRead` snapshot and detaching plain structures before closing the transaction.
  - Updated `retrieveProtectedAdminAgreementHtml` ([agreement-revision-retrieval.ts](file:///e:/Thankam-Events/thankam_events/apps/api/src/modules/quotations/agreement-revision-retrieval.ts#L744-L788)), `retrieveProtectedAdminAgreementPdf` ([L822-L878](file:///e:/Thankam-Events/thankam_events/apps/api/src/modules/quotations/agreement-revision-retrieval.ts#L822-L878)), `QuotationsService.getAgreementHtml` ([quotations.service.ts](file:///e:/Thankam-Events/thankam_events/apps/api/src/modules/quotations/quotations.service.ts#L661-L680)), and `QuotationsService.generatePdfStream` ([quotations.service.ts](file:///e:/Thankam-Events/thankam_events/apps/api/src/modules/quotations/quotations.service.ts#L2295-L2314)) to apply `assertDocumentCompatible`, `FINALIZED` check, and `normalizeCompanySetting(capturedDraft.companySettingValue)` strictly to the captured input without re-querying DB.
- **Consistency boundary:** The DB transaction closes before HTML/PDF rendering begins; once classified as `GENUINE_DRAFT_PREVIEW` and captured inside `RepeatableRead`, subsequent DB mutations or initiations do not alter the already-captured preview payload (and an already-issued response cannot be recalled).
- **Verification (`6/6` scenarios):** [E3plus-genuine-draft-consistency-results.json](file:///e:/Thankam-Events/thankam_events/artifacts/phase-2d5-3e3plus/verification/E3plus-genuine-draft-consistency-results.json).

### `E3-REV-04` — Infrastructure Error vs. Historical Conflict Classification
- **Root cause:** `loadConsistentQuotationAndInventory()` wrapped `agreementRevision.findMany()` in `try/catch` and converted every query exception into HTTP `409` (`AGREEMENT_REVISION_INVENTORY_UNAVAILABLE`).
- **Fix & line references:**
  - Removed the `try/catch` conflict mask around `db.agreementRevision.findMany()` ([agreement-revision-retrieval.ts](file:///e:/Thankam-Events/thankam_events/apps/api/src/modules/quotations/agreement-revision-retrieval.ts#L618-L624)).
  - Added `AgreementInfrastructureErrorException` (`extends InternalServerErrorException`, `{ statusCode: 500, code: 'AGREEMENT_INFRASTRUCTURE_ERROR', message: 'Agreement storage is temporarily unavailable.' }`) and `rethrowControlledInfrastructureError()` inside `runConsistentRead()` ([agreement-revision-retrieval.ts](file:///e:/Thankam-Events/thankam_events/apps/api/src/modules/quotations/agreement-revision-retrieval.ts#L42-L57), [L395-L426](file:///e:/Thankam-Events/thankam_events/apps/api/src/modules/quotations/agreement-revision-retrieval.ts#L395-L426)), preserving `HttpException` (`400`/`401`/`403`/`404`/`409`) while converting unexpected DB/transaction/query exceptions to sanitized HTTP `500` without raw Prisma/connection/stack details.
- **Verification:** [E3plus-infrastructure-error-mapping-results.json](file:///e:/Thankam-Events/thankam_events/artifacts/phase-2d5-3e3plus/verification/E3plus-infrastructure-error-mapping-results.json).

### `E3-REV-05` — Complete Database-Backed Historical V1 Accepted Matrix
- **Verification:** Created 7 isolated DB-backed historical V1 `ACCEPTED` quotation/revision rows inside rollback-only PostgreSQL transaction tests covering all **12** required scenarios (valid HTML, valid PDF, valid `EMAIL_PDF`, corrupted HTML allowing PDF download & email PDF, corrupted PDF allowing HTML, contradictory `acceptedDocumentSha256` blocking both HTML & PDF, missing accepted revision row, contradictory active/accepted IDs, `acceptedCommercialVersion` contradiction, explicit `SNAPSHOT_PAYLOAD_CHECKSUM` unavailable guarantee without checksum invention, and unchanged DB artifacts).
- **Evidence matrix:** [E3plus-v1-accepted-operation-matrix.json](file:///e:/Thankam-Events/thankam_events/artifacts/phase-2d5-3e3plus/verification/E3plus-v1-accepted-operation-matrix.json).

### `E3-REV-06` — Runtime `RepeatableRead` PostgreSQL Concurrency & Buffer Ownership Isolation
- **Fix & documentation:**
  - Added explicit caller responsibility documentation on `runConsistentRead()` ([agreement-revision-retrieval.ts](file:///e:/Thankam-Events/thankam_events/apps/api/src/modules/quotations/agreement-revision-retrieval.ts#L404-L412)) distinguishing `PrismaClient` `RepeatableRead` transaction creation from pass-through `TransactionClient`.
  - Added `cloneAndVerifyPdfOwnership()` ([agreement-revision-retrieval.ts](file:///e:/Thankam-Events/thankam_events/apps/api/src/modules/quotations/agreement-revision-retrieval.ts#L572-L590)) returning a freshly copied `Buffer` and verifying `calculatePdfSha256(copy) === revision.pdfSha256` (`verifiedPdfSha256`) at the ownership boundary.
- **Two-connection PostgreSQL concurrency test:** Using two independent `PrismaClient` connections (`dbA`, `dbB`) against isolated `randomUUID()` records cleaned up in `finally`, verified runtime `RepeatableRead` isolates reader `A` to `rev1` (exact `rev1` SHA-256 bytes, no replacement read to `rev2`) while `B` commits `rev2`, fresh reads after commit see `rev2`, stale `EMAIL_PDF` for `rev1` fails closed (`AGREEMENT_REVISION_IDENTITY_MISMATCH`), spoofed caller `providedPdfBuffer` is ignored in `notifyCustomerByEmail`, post-verification buffer mutation does not corrupt subsequent reads, and concurrent genuine draft capture preserves pre-mutation draft input.
- **Evidence:** [E3plus-runtime-transaction-verification.json](file:///e:/Thankam-Events/thankam_events/artifacts/phase-2d5-3e3plus/verification/E3plus-runtime-transaction-verification.json), [E3plus-retrieval-concurrency-results.json](file:///e:/Thankam-Events/thankam_events/artifacts/phase-2d5-3e3plus/verification/E3plus-retrieval-concurrency-results.json), [E3plus-email-delivery-results.json](file:///e:/Thankam-Events/thankam_events/artifacts/phase-2d5-3e3plus/verification/E3plus-email-delivery-results.json).

### `E3-REV-07` — Preservation Scope & Regression Reconciliation
- **Repository scope reconciliation (`E.2` `530` vs. `E.3` `303+152` vs. `E.3+` `718`):** E.2 hashed `530` files across root `.md` reports, `apps/api/src`, `apps/api/prisma`, `apps/api/scripts`, `apps/web/src`, and `152` accepted C/D artifacts. E.3 split the `152` accepted C/D artifacts into a separate artifact manifest and scoped its `303`-file repo inventory to `apps/` + manifests without root `.md` reports. E.3+ reconciles the full `718`-file workspace across all 7 explicit categories in [E3plus-inventory-scope-reconciliation.json](file:///e:/Thankam-Events/thankam_events/artifacts/phase-2d5-3e3plus/verification/E3plus-inventory-scope-reconciliation.json).
- **Regression baseline reconciliation (`102` -> `103` -> `105`):**
  - E.2/E.2+: `26` files (`25` under `apps/api/src/**/*.test.ts` + `apps/api/scripts/phase-2d3-frontend-contract.test.ts`), `102` tests.
  - E.3 omitted `apps/api/scripts/phase-2d3-frontend-contract.test.ts` (`1` test) while adding `2` tests in `agreement-revision-retrieval.test.ts` (`102 - 1 + 2 = 103` across `26` files).
  - E.3+ runs all **`27` active test files** sequentially (`102 + 3 = 105` unique tests passed, `0` failed, `0` skipped, `durationMs: 327293.511`).
  - Evidence: [E3plus-complete-regression-test-inventory.json](file:///e:/Thankam-Events/thankam_events/artifacts/phase-2d5-3e3plus/verification/E3plus-complete-regression-test-inventory.json), [E3plus-regression-baseline-reconciliation.json](file:///e:/Thankam-Events/thankam_events/artifacts/phase-2d5-3e3plus/verification/E3plus-regression-baseline-reconciliation.json), [E3plus-regression-test-results.json](file:///e:/Thankam-Events/thankam_events/artifacts/phase-2d5-3e3plus/verification/E3plus-regression-test-results.json).

---

## 3. Authorization & Error Mapping Summary

- Admin endpoints `GET /quotations/:id/agreement-html` and `GET /quotations/:id/agreement-pdf` enforce `@Roles(Role.ADMIN)` via real `RolesGuard` + `Reflector` (`401` unauthenticated, `403` `Role.STAFF`, `404` missing/soft-deleted quotation). Note: admin HTTP tests use a test-only `JwtAuthGuard` verification shim for signing test tokens while preserving real `RolesGuard` role enforcement.
- Portal endpoints `GET /portal/quotations/my/:id/agreement-html` and `GET /portal/quotations/my/:id/agreement-pdf` use real `CustomerPortalAuthGuard`, enforce 10-digit normalized phone + `source: CUSTOMER_PORTAL` + `isDeleted: false` (`404` before diagnostics), `400` on uninitiated/non-finalized quotations, `409` on sanitized historical conflicts, and `500` (`AGREEMENT_INFRASTRUCTURE_ERROR`) on unexpected DB failures.

---

## 4. Build, Typecheck & Fresh Preservation Evidence

| Check / Verification | Command / Evidence File | Outcome |
| --- | --- | --- |
| API TypeScript | `cd apps/api; npx tsc -p tsconfig.build.json --noEmit` | Exit `0` |
| API Build | `cd apps/api; npm run build` | Exit `0` |
| Web TypeScript | `cd apps/web; npx tsc --noEmit` | Exit `0` |
| Web Build | `cd apps/web; npm run build` | Exit `0` |
| Full Reconciled Suite | `node -r ts-node/register --test --test-concurrency=1 <27 files>` | `105/105` passed (`327293.51 ms`) |
| DB Preservation | [E3plus-database-preservation-comparison.json](file:///e:/Thankam-Events/thankam_events/artifacts/phase-2d5-3e3plus/verification/E3plus-database-preservation-comparison.json) | `migrationsMatch: true`, `countsMatch: true`, `allFingerprintsExactMatch: true` (all 9 hashes) |
| Accepted Artifacts | [E3plus-accepted-artifact-preservation-comparison.json](file:///e:/Thankam-Events/thankam_events/artifacts/phase-2d5-3e3plus/verification/E3plus-accepted-artifact-preservation-comparison.json) | `152/152` exact match (`mismatchCount: 0`) |
| Repo Preservation | [E3plus-repository-preservation-comparison.json](file:///e:/Thankam-Events/thankam_events/artifacts/phase-2d5-3e3plus/verification/E3plus-repository-preservation-comparison.json) | `unexpectedChangeCount: 0`, `allProtectedFoundationsUnchanged: true` (`6` existing `artifacts/phase-2d2..2d4` files refreshed by regression tests) |

---

## 5. Deferred Scope, Outstanding Limitations & E.4 Dependencies

All E.4 mutation paths (`initiateAgreement`, `acceptMyPortalAgreement`, `rejectMyPortalAgreement`, `remove()`, `manuallySendQuotationEmail()`, `E2-OBS-08` incomplete candidate inventory guard), E.5 portal structured activation (`QUOTATION_PRESENTATION_FOUNDATION` default-off), obsolete `Item.basePrice` maintenance scripts, and prior Phase 2D.5.2/2D.5.3 architectural limitations remain unchanged and documented in [E3plus-outstanding-limitations-register.json](file:///e:/Thankam-Events/thankam_events/artifacts/phase-2d5-3e3plus/verification/E3plus-outstanding-limitations-register.json) and [PHASE-2D5-3E3-RECONCILIATION-AND-E4-HANDOVER.md](file:///e:/Thankam-Events/thankam_events/PHASE-2D5-3E3-RECONCILIATION-AND-E4-HANDOVER.md).

## 6. Final Status

All seven E.3+ corrective findings are resolved and verified. E.4 has not started.
