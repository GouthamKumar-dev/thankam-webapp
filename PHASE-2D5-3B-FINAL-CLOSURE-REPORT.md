# Phase 2D.5.3 B+ — Final Closure Report

**Status:** COMPLETE LOCALLY — AWAITING CHECKPOINT C AUTHORIZATION  
**Scope:** Narrow closure of remaining B+ findings in `agreement-snapshot-v2.ts` and `agreement-snapshot-v2.test.ts` (no schema, migration, live issuance, or renderer changes).

## 1. Package Association Validation (`agreement-snapshot-v2.ts`)
- Enforced 1-to-1 association between presentation `PACKAGE` entries and `commercialPackages` (`entry.id === pkg.lineId`, `entry.name === pkg.name`, `entry.sectionId === pkg.sectionId`).
- Rejected duplicate `PACKAGE` presentation occurrences for the same `packageId`, `PACKAGE` entries carrying duplicated `serviceDetails`, and ambiguous duplicate `displayReference` values across `commercialPackages`.
- Preserved the explicitly supported package-without-entry fallback when a package has zero `PACKAGE` presentation entries.

## 2. Authoritative Pricing-Rule Consistency (`quotation-pricing.ts` Alignment)
- Aligned `validateStructuredCommercialSemantics()` with `priceQuotationLines()` and `calculateQuotationTotals()`:
  - Rejected negative `rawTaxable` (`subtotal - discount + extraCharges < 0`) instead of clamping to `0`.
  - Rejected `FIXED` packages using per-person units (`person`, `people`, `guest`, `guests`, `pax`).
  - Enforced `PER_PERSON` quantity as integer `>= 1` and `ITEM`/`SERVICE` quantity `> 0`.
  - Enforced non-negative `discount`/`extraCharges` and `0 <= gstPercent <= 999.99`.

## 3. Original Fixture Comparison
- **Fixture A (V1, `58275`):** Exact original `combinedQuotationFixture()` preserved (`LEGACY_SNAPSHOT_WITHOUT_CHECKSUM`).
- **Fixture B (V2, `56175`):** Restored exact original `quotation-sections.test.ts` fixture (`3` root sections, `5` commercial rows: `30000` + `2000` + `15000` + `5000` + `2000 = 54000`, discount `1000`, extra `500`, taxable `53500`, GST `2675`, total `56175`), `exactProjectionMatch: true`, `payloadSha256`: `75768736623e24f8cc1a59f284033b2f112ec9c6cc702c0c87b462a6c0e3a558`. Simplified `56175` fixture retained separately as `fixtureBAlternativeInput()`.
- **Fixtures C (`244125`), D (`61000`), E (`431550`):** Exact original definitions preserved (`exactProjectionMatch: true`).

## 4. Negative Tests, Regression, Builds & DB Preservation
- **New Semantic Negative Tests (with freshly calculated valid SHA-256):** `21/21` in `semantic-negative-results.json` plus `2` multi-package tests (`displayReference` collision, `FIXED` per-person unit) rejected with `INVALID_PRESENTATION` / `INVALID_APPLICABLE_TERMS`; package-without-entry fallback passed.
- **Full Regression Suite:** `86` passed, `0` failed, `0` skipped, `0` cancelled across `23` test files (`node -r ts-node/register --test --test-concurrency=1`).
- **Normal Builds:** `apps/api` (`npx tsc -p tsconfig.build.json --noEmit` + `npm run build`) and `apps/web` (`npx tsc -p tsconfig.app.json --noEmit` + `npm run build`) exited `0`.
- **Database Preservation:** `countsMatch: true` and all `9` SHA-256 `fingerprintsMatch: true` in `artifacts/phase-2d5-3b/verification/database-preservation-verification.json`.

## 5. Snapshot Capacity & Remaining Limitations
- `MAX_AGREEMENT_ENVELOPE_BYTES` remains `8 MiB` (`8 * 1024 * 1024` bytes), `MAX_AGREEMENT_SECTIONS = 500`, `MAX_AGREEMENT_ENTRIES = 5000`, `MAX_AGREEMENT_SERVICE_ITEMS = 500`. Observed large 100-dish/50-spec/50-comp snapshot with embedded ~1.7 MB base64 logo is `1,738,354` bytes (~20.7% of the 8 MiB ceiling); future multi-revision storage/logo optimization remains a Checkpoint C/D/E integration consideration.
- Live issuance, acceptance, agreement HTML/PDF renderers (Checkpoints C & D), and live checksum re-verification (Checkpoint E) remain unimplemented and disabled.
