# PHASE 2D.5.3 — CHECKPOINT E.3: HISTORICAL AGREEMENT RETRIEVAL AND COMPATIBILITY VERIFICATION REPORT

## 1. Executive Summary

Phase 2D.5.3 Checkpoint E.3 integrates the accepted E.2/E.2+ revision integrity boundary into protected runtime agreement retrieval and agreement-lifecycle PDF email delivery while preserving historical V1 compatibility, V2 revision-bound verification, route security, and strict checkpoint isolation.

- **Protected retrieval foundation:** [agreement-revision-retrieval.ts](file:///e:/Thankam-Events/thankam_events/apps/api/src/modules/quotations/agreement-revision-retrieval.ts)
- **Controller route integration:** [quotations.controller.ts](file:///e:/Thankam-Events/thankam_events/apps/api/src/modules/quotations/quotations.controller.ts) (`@Roles(Role.ADMIN)` on `GET :id/agreement-html` and `GET :id/agreement-pdf`)
- **Service integration:** [quotations.service.ts](file:///e:/Thankam-Events/thankam_events/apps/api/src/modules/quotations/quotations.service.ts) (`getAgreementHtml`, `generatePdfStream`, `getMyPortalAgreementHtml`, `generatePortalPdfStream`, `notifyCustomerByEmail`, `initiateAgreement`, `acceptMyPortalAgreement`)
- **Verification suite:** [agreement-revision-retrieval.test.ts](file:///e:/Thankam-Events/thankam_events/apps/api/src/modules/quotations/agreement-revision-retrieval.test.ts)
- **Production / schema activation status:** Unchanged (`QUOTATION_PRESENTATION_FOUNDATION` remains unset/default-off; 0 schema changes; 0 migrations).

---

## 2. E.3 Scope & Consumer Integration

| Consumer Path | Operation | Access Control | Behavior Implemented in E.3 |
| --- | --- | --- | --- |
| `GET /quotations/:id/agreement-html` | `RETRIEVE_HTML` | `JwtAuthGuard` + `@Roles(Role.ADMIN)` | Verified original HTML via `retrieveProtectedAdminAgreementHtml`; genuine draft preview fallback **only** on `GENUINE_DRAFT_PREVIEW` (consistent `NOT_INITIATED` with zero revisions); fails closed with sanitized HTTP `409` on corruption, missing historical original, or inconsistent lifecycle/inventory. |
| `GET /quotations/:id/agreement-pdf` | `RETRIEVE_PDF` | `JwtAuthGuard` + `@Roles(Role.ADMIN)` | Verified copied original PDF bytes (`Buffer.from(...)`) via `retrieveProtectedAdminAgreementPdf` with sanitized `Content-Disposition` filename; draft preview fallback only on `GENUINE_DRAFT_PREVIEW`; fails closed (`409`) otherwise. |
| `GET /portal/quotations/my/:id/agreement-html` | `RETRIEVE_HTML` | `CustomerPortalAuthGuard` + 10-digit phone ownership before diagnostics | Ownership lookup (`404` on mismatch or invalid phone) occurs **before** revision inventory or integrity diagnostics. Blocks non-finalized/uninitiated quotations (`400`), fails closed (`409`) on contradictory `NOT_INITIATED` or corrupted/missing revisions, and returns `{ html, agreementId, presentation }` from verified `readAgreementSnapshot()`. |
| `GET /portal/quotations/my/:id/agreement-pdf` | `RETRIEVE_PDF` | `CustomerPortalAuthGuard` + 10-digit phone ownership before diagnostics | Ownership check (`404` first), blocks genuine draft preview (`400`), fails closed (`409`) on inconsistent/missing/corrupted revisions, returns exact verified PDF byte copy with sanitized filename. |
| `notifyCustomerByEmail` (`AGREEMENT_INITIATED` / `AGREEMENT_ACCEPTED`) | `EMAIL_PDF` | Internal service | Requires explicit `intendedAgreementId`, verifies `lifecycle.selectedRevisionId === intendedAgreementId` and `EMAIL_PDF` integrity inside `RepeatableRead` read consistency, ignores unverified caller buffers, and never falls back to `activeAgreementId` or regenerates PDFs. |
| `manuallySendQuotationEmail()` | Untouched | Deferred to E.4 | Intentionally unchanged per `E-BP-05` (`QUOTATION_UPDATED` path & `customerEmail` mutation remain deferred to Checkpoint E.4). |

---

## 3. Consistent Read Semantics & E2-OBS-09 Resolution

1. **Consistent Snapshot Reads (`runConsistentRead`):**
   - Uses `Prisma.TransactionIsolationLevel.RepeatableRead` (`maxWait: 5000`, `timeout: 10000`) whenever `$transaction` is present (`PrismaService`/`PrismaClient`), preventing concurrent read-skew between quotation lifecycle pointers, revision inventory, and loaded `AgreementRevision` payload/artifacts.
   - Supports direct pass-through when already executing inside a `Prisma.TransactionClient` (`tx`), preserving compatibility with rollback-only PostgreSQL test suites.
2. **Inventory-vs-Record Consistency (`E2-OBS-09` Resolved):**
   - `loadConsistentQuotationAndInventory` loads all revision rows for the quotation (`select: { id, quotationId, commercialVersion, issuedAt }`) without `take` truncation.
   - `validateInventoryRecordConsistency` checks uniqueness of every inventory entry ID and verifies exact equality of `id`, `quotationId`, `commercialVersion`, and normalized ISO `issuedAt` between the inventory entry and loaded `AgreementRevision` record. Any mismatch fails closed with sanitized HTTP `409` (`AGREEMENT_STATE_INCONSISTENT`).
3. **E2-OBS-08 Explicitly Deferred:**
   - Candidate issuance non-empty incomplete inventory checks belong to E.4 candidate issuance paths and were intentionally not altered during E.3.

---

## 4. Historical V1 & Revision-Bound V2 Compatibility

- **V1 Compatibility (`schemaVersion: 1`):** Verified on both `INITIATED` and `ACCEPTED` historical V1 snapshots (`LEGACY_SNAPSHOT_WITHOUT_CHECKSUM` / `HISTORICAL_V1_COMPATIBLE`) without fabricating missing payload checksums or branding fields, while still enforcing SHA-256 verification of stored `html`/`htmlSha256` and `pdf`/`pdfSha256` for the requested operation (`RETRIEVE_HTML`, `RETRIEVE_PDF`, `EMAIL_PDF`).
- **V2 Integrity (`schemaVersion: 2`):** Verified with complete 4-field revision binding (`agreementId`, `quotationId`, `commercialVersion`, normalized `issuedAt`), canonical JSON SHA-256 verification, and tamper rejection across customer fields, schema version upgrades/downgrades, and artifact checksums.
- **No Regeneration Guarantee:** Spy instrumentation confirms `renderAgreementHtml`, `pdfService.generateAgreementPdf`, and `getCompanyBranding` are called `0` times for all valid issued retrieval paths and `0` times when stored historical originals are missing or corrupted.

---

## 5. Verification, Build & Preservation Summary

- **Sequential API Regression Suite (`node -r ts-node/register --test --test-concurrency=1`):** `26` files, `103` tests passed, `0` failed, `0` skipped, `0` cancelled (duration `262881.19 ms`).
- **TypeScript & Builds (`exitCode: 0` across all 4 checks):**
  - `apps/api`: `npx tsc -p tsconfig.build.json --noEmit`
  - `apps/api`: `npm run build` (`prisma generate && nest build`)
  - `apps/web`: `npx tsc --noEmit`
  - `apps/web`: `npm run build` (`tsc -b && vite build`)
- **Database Preservation:** `thankam_events` (`public`, `5432`, `11` migrations, `4` quotations in `NOT_INITIATED`, `0` agreements) has `allFingerprintsExactMatch: true` across all 9 SHA-256 table fingerprints (`countsMatch: true`, `migrationsMatch: true`, `lifecycleDistributionMatch: true`).
- **Accepted Artifacts Preservation:** `152 / 152` accepted Phase 2D.5.3 C & D files matched byte-for-byte (`mismatchCount: 0`).
- **Source Preservation:** `18` protected schema, snapshot, integrity, structured renderer, and test files remain hash-identical; only [quotations.controller.ts](file:///e:/Thankam-Events/thankam_events/apps/api/src/modules/quotations/quotations.controller.ts) and [quotations.service.ts](file:///e:/Thankam-Events/thankam_events/apps/api/src/modules/quotations/quotations.service.ts) were modified, and [agreement-revision-retrieval.ts](file:///e:/Thankam-Events/thankam_events/apps/api/src/modules/quotations/agreement-revision-retrieval.ts) + [agreement-revision-retrieval.test.ts](file:///e:/Thankam-Events/thankam_events/apps/api/src/modules/quotations/agreement-revision-retrieval.test.ts) were added.
