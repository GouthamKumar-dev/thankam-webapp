# THANKAM EVENTS MANAGEMENT — MILESTONE 3 TARGETED COMPLETION REPORT

## Resolution of Independent Review Findings `M3-F01` through `M3-F05`

**Repository:** `E:\Thankam-Events\thankam_events`  
**Scope:** Targeted completion of `M3-F01` through `M3-F05` preserving existing Milestone 3 functionality, historical data, and production feature gates.  
**Feature Gate Status:** Dormant behind `QUOTATION_PRESENTATION_FOUNDATION=true` outside local tests/QA; production deployment and Milestone 4 not started.

---

## 1. Findings-by-Finding Resolution

### `M3-F01` — Complete Payment Obligation Validation
- **Root Cause:** `evaluatePaymentTerms()` in `apps/api/src/modules/quotations/agreement-snapshot-v2.ts` previously validated clauses via isolated keyword regexes without numeric reconciliation, allowing incomplete percentages (`"50% advance on confirmation."`), overpayments (`"150%..."`, `"50% + 40% + 30% = 120%"`), and ambiguous `"unspecified"` wording without checking total coverage against the authoritative quotation total.
- **Changes Made:**
  - Upgraded `evaluatePaymentTerms(text, { quotationTotal })` using exact integer basis-points (`10000 = 100.00%`) and exact integer INR paise arithmetic (`BigInt` decimal string parsing, zero floating-point drift) with multi-milestone comma/semicolon/"and" clause extraction preserving Indian formatted INR numbers (`Rs.`, `INR`, `₹`).
  - Reconciles percentages, fixed INR installments, explicit remaining balances, and mixed `% + INR` allocations against `quotation.grandTotal` (`<= 1n` paisa tolerance only when rounding percentage tranches), while preserving non-payment clauses (`"Advance notice..."`, venue terms) via lookahead exclusion (`advance(?!\s+(?:notice|intimation|warning)\b)`).
  - Rejects `150%`, incomplete `50%`, combined `120%`, over/under-allocated fixed INR without remaining balance, remaining-balance without prior advance, missing payment timing, negative/zero obligations, `"unspecified"`, `"unresolved"`, and all prior deferral phrases without silent fallback to company defaults.
  - Wired `quotationTotal` (`grandTotal` / `summary.total`) through `resolveApplicableAgreementTerms()`, Legacy V1 and Structured V2 `initiateAgreement()`, draft `getAgreementHtml()` / `generatePdfStream()`, `POST /api/quotations/payment-terms/validate`, and `StructuredQuotationBuilder` (`apps/web/src/features/quotations/quotations.service.ts` + `structured-quotation-builder.tsx`) so live UI previews and blocking banners match authoritative backend validation.
  - **Review Closure Hardening (Duplicate Clauses & Non-Payment Percentages):** Rejected duplicate/conflicting `full-payment` clauses (`"Full payment on confirmation, full payment upon completion."`, `"100% full payment on confirmation, full payment upon completion."`) and duplicate `remaining-balance` clauses (`"50% advance on confirmation, remaining balance due on event morning, remaining balance due upon completion."`) via explicit clause counters rather than boolean flags, and added `stripNonPaymentPercentagesAndAmounts()` so discounts (`"10% early-bird discount"`), GST/taxes (`"5% GST"`), cancellation penalties (`"Cancellation fee of 25%"`), surcharges, overtime, and guest-variance percentages are never miscounted as payment installments.

### `M3-F02` — Bounded JPEG Decoding
- **Root Cause:** `sanitizeJpegBuffer()` in `quotation-reference-images.ts` previously validated container markers (`SOI`, `SOF0..2`, `DQT`, `SOS`, `EOI`) without decoding compressed JPEG entropy scan data.
- **Dependency Added:** Installed maintained pure-JS decoder `jpeg-js` + `@types/jpeg-js` in `@thankam/api` (`apps/api/package.json`).
- **Changes Made:** Preserved all pre-decode container/metadata stripping (`APP1`/`EXIF`, `APP2`, `APP13`, `COM`, trailing post-`EOI` payload rejection) and dimension/pixel bounds (`<= 3 MiB`, `16..4096 px`, `<= 16 MP`) **before** allocating decode buffers, then executed `jpeg.decode(sanitized, { useTArray: true, formatAsRGBA: true, tolerantDecoding: false, maxResolutionInMP: 16, maxMemoryUsageInMB: 128 })` explicitly disabling `jpeg-js` default tolerant decoding, and verified decoded `width`, `height`, and RGBA byte length (`width * height * 4`). Corrupt scan entropy, truncated bitstreams, missing MCU block intervals, and pixel bombs fail closed with `400 BadRequestException`.
- **Fixture & Regression Note:** Added a `DRI = 3` malformed-block scan fixture cleanly accepted under `tolerantDecoding: true` and proved `sanitizeAndValidateReferenceImage()` rejects it under explicit `tolerantDecoding: false`. Replaced the old 3-byte `[0x28, 0xa2, 0x8a]` fixture payload with a spec-compliant `[0x00, 0x00]` baseline entropy stream in valid fixtures while keeping `[0x28, 0xa2, 0x8a]` as an explicit corrupt-scan rejection check.
- **M3-F01 Fixture Reconciliation Note:** Updated one legacy placeholder string in `apps/api/src/modules/quotations/agreement-milestone2-integration.test.ts` (line `366`) from `'Terms v1: 50% booking advance.'` to `'Terms v1: 50% booking advance, balance due on event morning.'` so Workflow B lifecycle assertions remain intact under strict M3-F01 enforcement.

### `M3-F03` — Template Feature-Gate Enforcement
- **Root Cause:** `deleteOrArchiveEventTemplate()` and `readTemplateReferenceImageContent()` in `event-quotation-templates.ts` lacked explicit `assertFeatureEnabled()` guards.
- **Changes Made:** Added `assertFeatureEnabled()` to both functions and audited all `11` exported runtime template functions (`listEventQuotationTemplates`, `getEventQuotationTemplateById`, `createEventQuotationTemplate`, `saveQuotationAsEventTemplate`, `updateEventQuotationTemplate`, `duplicateEventQuotationTemplate`, `deleteOrArchiveEventTemplate`, `applyEventQuotationTemplate`, `attachUploadedImageToTemplate`, `removeTemplateReferenceImage`, `readTemplateReferenceImageContent`). Preserved `ADMIN` RBAC, existing ownership checks, and unaffected retrieval of historical issued agreements when `QUOTATION_PRESENTATION_FOUNDATION` is disabled.

### `M3-F04` — Transaction-Safe Image Cleanup
- **Root Cause:** `cleanupOrphanedReferenceAssetIfUnused()` in `quotation-reference-images.ts` previously called `fs.unlinkSync()` immediately inside an active transaction before DB commit and without storage-key serialization.
- **Changes Made:**
  - `cleanupOrphanedReferenceAssetIfUnused(tx, assetId, deferredStorageKeys)` now acquires a `FOR UPDATE` row lock on `ReferenceImageAsset`, re-verifies zero `quotationImages`/`templateImages`/`agreementAssets` references, deletes the DB row, and queues `storageKey` into `deferredStorageKeys`—never deleting disk files during an uncommitted transaction.
  - **Review Closure Hardening (Continuous Lock Through Physical Unlink & Fresh Snapshot):** `finalizeDeferredReferenceAssetCleanup(prisma, storageKeys, unlinkFn)` now opens a dedicated post-commit `ReadCommitted` transaction (`Prisma.TransactionIsolationLevel.ReadCommitted` so statements run after blocking on the lock never use a stale `t=0` snapshot), requires `acquireStorageKeyAdvisoryLock(tx, storageKey, true)` (`pg_advisory_xact_lock`) and all four delegate checks (`referenceImageAsset`, `quotationReferenceImage`, `eventQuotationTemplateImage`, `agreementRevisionAsset`), and calls `unlinkFn(filePath)` **while still holding the exclusive advisory lock inside that transaction**. Locking or reference-verification failure fails safe and retains the file without unlinking; concurrent uploads block until physical removal and commit finish, and then safely recreate fresh bytes on disk. Verified in `agreement-milestone3.test.ts` across rollback, commit, shared references, FS failure/retry idempotence, missing lock capability, reverse stale-snapshot concurrent upload, and active orphan-to-new-reference race during locked `unlinkFn`.

### `M3-F05` — Mandatory Agreement Asset Retention
- **Root Cause:** `agreement-protected-initiation.ts` previously conditioned `agreementRevisionAsset.createMany()` on `&& (tx as any).agreementRevisionAsset`, risking silent bypass when retention persistence was unavailable or failed, and did not reconcile retained assets directly against the verified V2 snapshot.
- **Changes Made:**
  - Added `extractRequiredAssetsFromSnapshotV2(snapshot)` extracting deduplicated `{ assetId, sha256 }` pairs across `sections`, `unsectionedEntries`, and `commercialPackages`, and `reconcileExactCandidateAssets()` requiring exact bidirectional set equality (`assetId` + `sha256`) between verified V2 snapshots and candidate retention payloads (including zero-image cases, refusing to silently discard extra assets).
  - Removed both conditional bypasses in `executeProtectedPersistenceInsideTransaction()`: whenever `expectedRetainedAssets.length > 0`, both `(tx as any).agreementRevisionAsset` (`createMany`/`findMany`) and `(tx as any).referenceImageAsset.findMany` are mandatory (never skipped), verifying live DB metadata and SHA-256 disk bytes inside `tx`, short `createMany` counts, and `findMany` readback verification (`ConflictException` rolls back `AgreementRevision` and `Quotation` atomically prior to post-commit notifications).
  - Preserved V1 compatibility and zero-image V2 canonical hashes (`0` retention rows when snapshot contains no customer-visible images).

---

## 2. Scoped Modified Files & Stability Verification

All modified source files were SHA-256 hashed (`m3t_final_source_hashes.json`) cleanly after final edits and verified against builds and tests without reversion:

| File | Bytes | Final SHA-256 |
|---|---:|---|
| `apps/api/src/modules/quotations/agreement-snapshot-v2.ts` | `75,979` | `3ff53ba0605954723bb82c7ce53ed1d6e59ec665c85cb01e7fdeae71fc16223b` |
| `apps/api/src/modules/quotations/quotation-reference-images.ts` | `46,800` | `d648cf5c7e00aa9b03ede138c0c96bafd01a50af05685c8c96646059eb3ede5b` |
| `apps/api/src/modules/quotations/event-quotation-templates.ts` | `45,718` | `dab293213dc8878b51201c4d0eb98ca54ceedb258959afe17ca972bed135cfe1` |
| `apps/api/src/modules/quotations/agreement-protected-initiation.ts` | `56,579` | `558271f75869b0ab5f07223cb1a83a825f29c9ca3e7527654e4e13e2b6dacf62` |
| `apps/api/src/modules/quotations/quotations.service.ts` | `132,482` | `c5adec1cd4a34f7ff7fcdbcfda27be61dd8dfa807f0279ed35c56bf850c6f215` |
| `apps/api/src/modules/quotations/quotations.controller.ts` | `14,484` | `7696051465c9ce5d64f0fdb70a8d14a182afeba3ce39e9fe8d955831e1e0f98d` |
| `apps/api/src/modules/quotations/agreement-milestone3.test.ts` | `91,029` | `b134150ee388d2e105f8ffe2aa3f6b376a637a2c62719331b750d209d5752cbc` |
| `apps/web/src/features/quotations/quotations.service.ts` | `13,779` | `d17e48d81f73874f5d78f51a51b48bba0fb251a3f3b7252159651d0fe3462949` |
| `apps/web/src/pages/admin/structured-quotation-builder.tsx` | `54,724` | `21747e3f885b8f780c4a5caf63bf46dd2966f127390196e180db94d269eb67d1` |
| `apps/web/src/components/quotations/authorized-image.tsx` | `2,140` | `c1e1f486fd88cc58002c58b6c5b7dcdf9a34953f71f50a65f111304f2dc41d61` |

Additional dependency/test updates: `apps/api/package.json`, root `package-lock.json`, and `apps/api/src/modules/quotations/agreement-milestone2-integration.test.ts`. No source reversion occurred during or after any edit, test run, or build.

---

## 3. Verification Results

- **Backend Builds & Typechecks (`apps/api`):**
  - `npm --workspace=@thankam/api run build` (`prisma generate && nest build`) -> `API_BUILD=0` (clean exit `0`); `npx --workspace=@thankam/api tsc --noEmit` reported `0` errors in `src/modules/quotations` (pre-existing legacy seed scripts outside `tsconfig.build.json` remain untouched).
- **Full Backend Regression Suite (`apps/api`):**
  - Executed all `31` `.test.ts` files (`node -r ts-node/register --test` via `m3t_run_api_tests.js`): **`141/141` passed** (`failedFiles: 0`, `totalFail: 0`, `totalSkipped: 0`), including:
    - All `132` prior accepted backend tests (`300`-case integrity matrix, commercial calculation fixtures, protected lifecycle concurrency/retrieval/acceptance).
    - All `6/6` tests in `agreement-milestone2-integration.test.ts`.
    - All `9/9` tests in `agreement-milestone3.test.ts` covering Workflows A–D and all `M3-F01` through `M3-F05` closure fixes (duplicate/discount clauses, explicit `tolerantDecoding: false` `DRI=3` scan rejection, `pg_advisory_xact_lock` held continuously through `unlinkFn` under `ReadCommitted`, reverse stale-snapshot concurrent upload guard, missing lock fail-safe, mandatory `referenceImageAsset.findMany`, and exact V2 zero/extra-asset equality).
- **Frontend Builds & Unit Tests (`apps/web`):**
  - `npx --workspace=@thankam/web tsc --noEmit` -> `WEB_TSC=0`; `npm --workspace=@thankam/web run build` (`tsc -b && vite build`, `3,419` modules) -> `WEB_BUILD=0`; **`14/14` frontend tests** (`approved-naming-search.test.ts`, `quotation-builder-helpers.test.ts`, `structured-builder-model.test.ts`) -> `WEB_TESTS=0`.
- **Reused Accepted Browser & Visual PDF QA Evidence (`m3t_01a..m3t_03`, `m3t_agreement.pdf`):**
  - Backend-only closure refinements (`M3-F01`, `M3-F02`, `M3-F04`, `M3-F05`) altered zero frontend UI files or document renderers; prior visual browser & 2-page PDF parity evidence from the preceding review package remains valid.

---

## 4. Database, Artifact Preservation & Limitations

- **Preservation Check (`m3_end_baseline.json` vs `m3_start_baseline.json`):**
  - `countsMatchStart: true` (`User: 3`, `Category: 50`, `Item: 660`, `Menu: 1`, `Quotation: 4`, `QuotationItem: 14`, `QuotationSection: 0`, `AgreementRevision: 0`, `Setting: 1`).
  - `nonQuotationFingerprintsMatchStart: true`; `quotationPreM3MatchesStart: true` (all `4` existing rows have `paymentPolicyMode: null`).
  - `allM3CountsZero: true` (`0` rows across all `7` new M3 tables).
  - `migrationCount: 12` (`prior11MigrationsUnchanged: true` + authorized additive `20261226000000_milestone3_reference_images_and_templates`).
  - `artifactCount: 152`, `artifactInventoryHash: "58333103176ed70345db5fd538c59f194dc5761099bb6bd70f1bc18087301031"` (`artifactBaselinePreserved: true`).
  - `orphanedPrivateRefImageFiles: 0`; no running QA servers or residual browser processes.
- **Limitations:** `QUOTATION_PRESENTATION_FOUNDATION` remains disabled by default outside automated tests and local QA. Legacy placeholder strings inside unissued historical tests that used incomplete `50%` percentages without remaining-balance clauses require explicit completion or Company Default selection before new agreement issuance under `M3-F01` (existing issued agreements remain immutable). No production deployment or Milestone 4 work occurred.
