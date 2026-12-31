# THANKAM EVENTS — M4 STEP 2: APPROVED DUPLICATE RECONCILIATION LOCAL EXECUTION REPORT

**Execution Target:** Local Development PostgreSQL (`localhost/thankam_events`, never production)  
**Authorization:** Explicit local Step 2 approval for revised `THANKAM-M4-STEP2-APPROVED-MANIFEST.json` (`41,602` bytes, `sha256: 6f57fde6ca5fa586e694d8e2ae79a143382aff68e33b9fa19cd691c3626c4c36`)  
**Execution Mode:** One atomic PostgreSQL `Serializable` transaction (`dryRunCatalogReconciliation` gate → `applyApprovedCatalogReconciliation` → full postcondition checks before commit)  
**Release Conditions:** `QUOTATION_PRESENTATION_FOUNDATION` remains disabled by default; M3 negated-payment-term production release condition remains in force; schema, uniqueness constraint (`@@unique([categoryId, name])`), `13` migrations unchanged; stopped before Step 3 conversions, Milestone 5, feature activation, or production deployment.

---

## 1. Execution Artifacts & Verified SHA-256 Checksums

- **Source Approved Manifest (unchanged):** `THANKAM-M4-STEP2-APPROVED-MANIFEST.json` (`41,602` bytes, `sha256: 6f57fde6ca5fa586e694d8e2ae79a143382aff68e33b9fa19cd691c3626c4c36`)
- **Executable Manifest (entries byte-identical to source; authorization metadata only added):** `THANKAM-M4-STEP2-EXECUTABLE-MANIFEST.json` (`41,266` bytes, `sha256: 875c2e8528c68fa5450b3a64a5018deab1c5152db230678a688aa3a7c76d6b91`)
- **Row-Level Applied Results, Merge-Ledger Provenance, Held-Record Verification & Fingerprints:** `THANKAM-M4-STEP2-EXECUTION-RESULTS.json` (`72,987` bytes, `sha256: 3754fd8108e42b7be26a2dd3e4cd20f581477a0353a76131e993f0a7a8a60c7f`)
- **Recoverable Pre-Execution Backup:** `C:\Users\vivom\.gemini\antigravity\brain\5fe0e1c1-d06f-42ff-974d-dcdbda33ca35\scratch\step2_pre_exec_backup.json`
- **Regression & Build Logs:**
  - `step2-review-logs/step2-backend-regression.txt` (`34,694` bytes, `sha256: 694c6b0f46fbf7302ecf1452d61b2625ac7808b85f62217b55df9518452b5aed`)
  - `step2-review-logs/step2-backend-regression-summary.json` (`6,712` bytes, `sha256: c442ea44c97b5cfee9a4033238fed32f16b4f93adb8faffe8d82f44806de07d1`)
  - `step2-review-logs/step2-builds-and-web-tests.txt` (`9,399` bytes, `sha256: 14617f0762eaebfa4972d5297c3ac99846c4f6fd04e83238a2346489c3516237`)
- **Reconciliation Source & Tests Reviewed:**
  - `apps/api/src/modules/items/catalog-reconciliation.ts` (`52,916` bytes, `sha256: b8ba362ad67b1c95df324989b7f4b3dcaaf01541a62c36471320f02635edf444`)
  - `apps/api/src/modules/items/catalog-milestone4.test.ts` (`67,881` bytes, `sha256: 15e29f6d4fa10a180cebdf13b9d6645e516b5bdbaf9b2fc89003cf8f6fcc143a`)

---

## 2. Single Atomic Transaction Outcome & Read-Only Idempotency

1. **In-Transaction Gate (`dryRunCatalogReconciliation`):** `48/48` validated (`47 READY`, `1` `ALREADY_APPLIED` for unchanged D009 survivor `fc9f81a9`, `0 BLOCKED`).
2. **Committed Execution (`applyApprovedCatalogReconciliation`):**
   - `committed: true`, **`appliedCount: 47`** (`22` changing survivor `COMPOUND_UPDATE` + `25` soft `RETIRE_DUPLICATE_MERGE`), **`alreadyAppliedCount: 1`** (`fc9f81a9` verified no-op, not counted as a retirement), **`blockedCount: 0`**.
   - `7` approved renames (`Chapati`, `Muttamala`, `Pazhampori (Banana Fry)`, `Samosa`, `Vegetable Cutlet`, `Beetroot Pachadi`, `Pineapple Pachadi`); `10` actual primary category moves; `D009`/`D010`/`D013` retained in `Evening Snacks` with exact approved descriptions (`D010`, `D013`) and `Special Thattukada` visibility (`D010`, `D013`).
   - All `25` retired duplicates retained exact original `id`, `name`, `categoryId`, `unit`, `imageUrl`, and `description` with `isActive: false`, and all `25` merge provenance links were recorded in `Setting` key `catalog_reconciliation_merge_ledger`.
3. **Final Database State Confirmed:**
   - **Categories:** `75` (`0` new/modified categories)
   - **Catalog Records:** `660` total (`0` hard deletions)
   - **Active Food Items:** **`602`** (**`543` `GENERAL` / `59` `SADYA`** by primary category)
   - **Inactive Duplicate Records:** **`25`** (`0` refs each)
   - **Unchanged Non-Food Records:** **`33`**
   - **`ItemAlias`:** **`19`** (`10` existing + `9` new)
   - **`ItemCategoryVisibility`:** **`13`** (`0` existing + `13` new)
4. **Read-Only Rerun Idempotency (`dryRunCatalogReconciliation(db, execManifest)`):** `48/48` `ALREADY_APPLIED`, `0 READY`, `0 BLOCKED` (no second write transaction needed).

---

## 3. Held Records Verification (`5` Groups / `11` Records — Byte-Identical)

All `11` records across **`D004`** (`Beef Khorma`: `2782731f`, `fccb138f`), **`D011`** (`Parippu Vada`: `0e04ba3b`, `59e793b2`, `7a330a1b`), **`D015`** (`Fish Curry`: `e5bda959`, `a4cec2af`), **`D018`** (`Kappa Mulaku Chutney`: `127921a2`, `84b43413`), and **`D019`** (`Sambar`: `850b3e94`, `e1073852`) are verified `isActive: true` and byte-identical to pre-execution snapshots (`byteIdenticalToPreExecution: true` for all `11/11` in `THANKAM-M4-STEP2-EXECUTION-RESULTS.json`).

---

## 4. Public Catalog, Portal, Regressions & Preservation

- **Public Catalog & Portal Checks:** `CategoriesService.findTree()` preserves all `75` categories including empty `Food > SADYA > SADYA` (`785f8008-...`); `CategoriesService.findPublicTree()` hides empty `Food > SADYA > SADYA` plus the `6` Step 1 emptied categories and serves `602` unique active Food items (`615` tree placements with `13` secondary visibility links); `ItemsService.findAll()` resolves all renamed items & `19` aliases with zero duplicate picker hits; rolled-back `QuotationsService.createPublicRequest()` rejects retired `4951bd18` (`400 BadRequestException`) and accepts survivor `be123302`.
- **Builds & Complete Regression Suite (Executed After Final Test Update):**
  - `npm --workspace=@thankam/api run build`, `npx --workspace=@thankam/web tsc --noEmit`, `npm --workspace=@thankam/web run build`: **Passed (exit `0`)**.
  - **Frontend Tests:** **`16/16` passed** (`0` failed, `0` skipped).
  - **Backend Regression Suite (`m4_run_api_tests.js`):** **`147/147` passed across `32` test files** (`0` failed, `0` skipped, incl. `catalog-milestone4.test.ts` `6/6`).
- **Raw SQL Fingerprints (`$queryRawUnsafe SELECT *`):**
  - **Immediately Post-Commit (`pre` → `post`):** All `11` non-scope tables (`User` `1ec55f...`, `Category` `5be967...`, `Menu` `1f1e38...`, `MenuItem` `06bdf6...`, `Quotation` `c064ef...`, `QuotationItem` `c31d49...`, `QuotationSection`/`AgreementRevision`/`EventQuotationTemplate`/`ReferenceImageAsset`/`EventServiceCatalogItem` `4f53cd...`) stayed **100% byte-identical**. Scoped changes occurred only on `Item` (`8ddd1a...` → `ae84a1...`), `ItemAlias` (`5cb610...` → `69e437...`), `ItemCategoryVisibility` (`4f53cd...` → `6acaca...`), and `Setting` (`41af78...` → `374bc2...`, adding `catalog_reconciliation_merge_ledger` while preserving `company` byte-identical).
  - **Post-Regression Check:** `14/15` tables matched the committed post-Step-2 SHA-256 fingerprints byte-for-byte; `Setting` (`374bc2...` → `688f5b...`) refreshed only `catalog_reconciliation_merge_ledger.updatedAt` when Test 3 cleanly restored the `25`-key ledger (`company` setting untouched, `updatedAt: 2026-11-08T21:04:42.174Z`).
- **Migrations, Orphans & Artifacts:** `13` migrations unchanged; `0` residual test records; `0` orphaned private reference-image files; `152` historical artifacts (`phase-2d5-3c` + `phase-2d5-3d`) **byte-identical** (`sha256: 0504f19dd1d0a513af7ca9bcfa69143051349e92bf8d7656dbfa9aded7947bd7`); broader `artifacts/` count `796`.

**Stopped after Step 2 local execution and verification.**
