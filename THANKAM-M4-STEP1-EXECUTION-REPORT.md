# THANKAM EVENTS — M4 CATALOG RECONCILIATION: STEP 1 LOCAL EXECUTION REPORT

**Execution Target:** Local Development PostgreSQL (`localhost/thankam_events`, never production)  
**Authorization:** Explicit local Step 1 approval by Goutham (`25` new `Food > GENERAL` leaf categories + `283` exact `MOVE_CATEGORY` moves)  
**Execution Mode:** One atomic PostgreSQL `Serializable` transaction (`dryRunCatalogReconciliation` -> `applyApprovedCatalogReconciliation` -> postcondition verification before commit)  
**Feature Gate / Release Conditions:** `QUOTATION_PRESENTATION_FOUNDATION` remains disabled by default (unset); M3 payment-validation release condition remains in force; zero duplicate merges, zero live-counter conversions, zero M5 work, zero production actions.

---

## 1. Input Verification & Execution Artifacts

- **Accepted Dry-Run Manifest (unchanged):** `THANKAM-M4-STEP1-DRY-RUN-MANIFEST.json` (`sha256: b62797120074e2515944dcba70c3a653d8021a8a75dfea7981964c4d61531c5a`)
- **Accepted Target Plan (unchanged):** `THANKAM-M4-STEP1-TARGET-RESOLUTION.json` (`sha256: 83f7a31198d9b675a8b26fd9227cb5a5ff95875dc0be08afc20ac8ee97b966e1`)
- **Real-UUID Executable Manifest (`283` unique `MOVE_CATEGORY` entries, `approvedBy: "Goutham"`, zero `SIMULATED:*`):** `THANKAM-M4-STEP1-EXECUTABLE-MANIFEST.json` (`132,216` bytes, `sha256: 4dbd3eb7d3a9a2340212dd0e01aa409f549627e18fb0618d111c9d22c7003463`)
- **Category-Creation & Emptied-Category Map (`25` created + `3` existing + `6` emptied intact):** `THANKAM-M4-STEP1-CATEGORY-CREATION-MAP.json` (`9,437` bytes, `sha256: 3aa3a60bf5dfbab7cfc234d0fa75a29dde5002b534b4490727acfe510f5a227d`)
- **Row-Level 283 Applied Results, Rollback Proof, Rerun Proof & Fingerprints:** `THANKAM-M4-STEP1-EXECUTION-RESULTS.json` (`67,590` bytes, `sha256: db3b0d218add6d91e681a51f632981a84d23d7b05c994c9715eb5327c52bab61`)

---

## 2. Category Creation Mapping (`25` New + `3` Existing under `Food > GENERAL`)

Parent `Food > GENERAL`: `b28374f1-3df1-41c4-ae64-4d9ba7407dfa` (`0` categories duplicated on rerun).

| Target Category | Status | Actual DB UUID | Moves |
|---|---|---|---:|
| Arabic Grills & Shawarma | CREATED_NEW_LEAF | `e4a1215b-3447-4e78-8f90-208b5674061d` | 21 |
| Biriyani | CREATED_NEW_LEAF | `3aff56f4-e6d2-4f1b-9709-0707a6a9393c` | 14 |
| Breads & Flatbreads | CREATED_NEW_LEAF | `5b199f8e-1a61-4f5d-a029-2d2ddebd12c8` | 19 |
| Chaat | CREATED_NEW_LEAF | `2835cda9-44fb-44c6-b2ae-aafbce0e02fd` | 8 |
| Chicken Dishes | EXISTING_LEAF | `f557d479-6469-42fc-b926-0c7166b4fa17` | 1 |
| Confectionery & Cookies | CREATED_NEW_LEAF | `b0b34e4f-aa3d-4ac6-944a-9a6c82cedfc7` | 3 |
| Dips & Accompaniments | CREATED_NEW_LEAF | `cf3c93b2-e6fc-4b82-98bf-78a37ccbbd6d` | 2 |
| Egg Dishes | CREATED_NEW_LEAF | `a8f5280a-dd85-45bd-9ceb-503a332da00e` | 3 |
| Evening Snacks | EXISTING_LEAF | `dc3bd47a-ad1c-47fe-ad45-48aca046f91b` | 4 |
| Fast Food & Sides | CREATED_NEW_LEAF | `626493c8-e87e-4bf7-beb2-2b812e187113` | 5 |
| Fish Dishes | EXISTING_LEAF | `123ca218-c8b3-451b-93df-a50f449224f9` | 1 |
| Fried Rice | CREATED_NEW_LEAF | `535dc9f0-1a29-40a0-a040-e343eef31c37` | 6 |
| Fruits & Fruit Preparations | CREATED_NEW_LEAF | `564a6597-06b3-4072-a6f3-84e3f38e1b0e` | 3 |
| Ice Cream & Desserts | CREATED_NEW_LEAF | `176944ca-6360-4c77-a3dd-2a8345dd6e55` | 15 |
| Juices & Drinks | CREATED_NEW_LEAF | `fde64c25-1752-41c2-8a9a-516e5f9da822` | 35 |
| Mojitos & Mocktails | CREATED_NEW_LEAF | `ccf09e00-a6c0-4bfc-9271-5ed0ee0dae87` | 16 |
| Momos | CREATED_NEW_LEAF | `66cb28f5-8608-4aab-bf0d-3019b3221eac` | 1 |
| Payasam Varieties | CREATED_NEW_LEAF | `137e0fc5-c4fa-4aa6-99fe-98392a5eefdc` | 2 |
| Pickles & Chutneys | CREATED_NEW_LEAF | `01a84991-0f05-4411-b3fa-d845acd492e3` | 3 |
| Poultry & Specialty | CREATED_NEW_LEAF | `2f56e03d-c035-484a-9b54-375a88702e09` | 1 |
| Prawns & Seafood | CREATED_NEW_LEAF | `6c3ac8b8-4fcb-403a-badb-3aa17df4c8c2` | 14 |
| Shakes & Smoothies | CREATED_NEW_LEAF | `9b6b582c-a5f1-4e76-89e0-26f4dec4867e` | 7 |
| Soups | CREATED_NEW_LEAF | `46470ad4-de03-4749-804c-4f12c7675104` | 14 |
| South Indian Breakfast | CREATED_NEW_LEAF | `ec312959-129b-4a3d-a448-bd2cd4c59ac5` | 17 |
| Starters & Tandoor | CREATED_NEW_LEAF | `8c3c47e5-13ba-414a-8d96-31e1b6b7d2ca` | 22 |
| Tea & Coffee | CREATED_NEW_LEAF | `d33d8797-6025-49e3-8c80-39783ee923c7` | 4 |
| Traditional Sweets | CREATED_NEW_LEAF | `6c631ae6-9319-4065-8a70-028a3b3ac7a4` | 13 |
| Vegetarian Dishes | CREATED_NEW_LEAF | `1225c1f6-6393-46e0-a0c6-24309211f0d6` | 29 |

### Six Emptied Source Categories Preserved Intact (`activeItemCount: 0`, excluded from `findPublicTree()`)
`Mocktails` (`9b54acf2-3bef-4c00-b164-b764a476ea57`), `Prawns Dishes` (`074e2f5c-95e8-4eeb-8e54-e1936922347f`), `Soup` (`2d6a41d6-008c-4cf4-8a56-5a175fe86ed2`), `Sweets & Fruits` (`c86dffb0-124b-4cb9-8054-ca6e767e07e4`), `Veg Dishes` (`7fcb1823-d9b9-46c9-a84c-5e47eff31965`), `Welcome Drinks` (`2050a875-452d-40f4-9002-a222a721be2b`).

---

## 3. Atomic Transaction Commit, Rollback & Idempotent Rerun Evidence

1. **Pre-Commit Rollback Proof:** Inside `Serializable` `$transaction`, created `25` categories and injected drift on entry `#283` (`0a4740ee-80c6-483c-95f9-d72ae8bc825b`); `applyApprovedCatalogReconciliation` threw `409 ConflictException` (`"Source item name or category drifted before move."`), rolling back all `25` categories (`Category: 50`) and leaving `Item` fingerprint unchanged.
2. **Atomic Local Commit (`Serializable` `$transaction`):**
   - Created `25` new leaf categories under `Food > GENERAL`.
   - `dryRunCatalogReconciliation(txProxy, executableManifest)` -> `readyCount: 283`, `alreadyAppliedCount: 0`, `blockedCount: 0`.
   - `applyApprovedCatalogReconciliation(txProxy, executableManifest, { requireApprovalMetadata: true })` -> `committed: true`, `appliedCount: 283`, `alreadyAppliedCount: 0`, `blockedCount: 0`.
   - Row-level verification: exactly `283` moved `Item` rows updated only `categoryId` + `updatedAt`; `377` non-moved `Item` rows byte-identical; `50` pre-existing `Category` rows byte-identical.
3. **Already-Correct Rerun Verification:** Post-commit rerun resolved `0` new categories (`Category: 75`), `dryRunCatalogReconciliation` returned `alreadyAppliedCount: 283, readyCount: 0, blockedCount: 0`, and `applyApprovedCatalogReconciliation` returned `appliedCount: 0, alreadyAppliedCount: 283, blockedCount: 0`.

---

## 4. Public Catalog, Safeguards & Source Diff Summary

- **Public Catalog & Portal Compatibility (`LIVE_API_PATHS_OK`):**
  - `CategoriesService.findTree()` returns all `75` categories (retaining all `6` emptied categories).
  - `CategoriesService.findPublicTree()` (`GET /portal/catalog`) returns `53` categories and all `627` active Food items across `GENERAL` and `SADYA` (incl. `8` items in nested `Food > SADYA > SADYA`), while excluding all `6` emptied categories (`items.length === 0 && children.length === 0`) and non-Food roots.
  - `ItemsService.findAll()` verified moved target paths (`Prawns & Seafood`, `Dips & Accompaniments`, `Confectionery & Cookies`) with `isFoodBranch: true` and all `10/10` historical `3B.2` aliases.
  - `QuotationsService.createPublicRequest()` verified selecting moved item `Crab` (`981d08e9-...`) inside a rolled-back transaction (`0` persisted test rows).
- **Source Modifications (`git diff --stat`):**
  - `apps/api/src/modules/categories/categories.service.ts` (`findPublicTree` prunes empty leaf/branch nodes)
  - `apps/api/src/modules/items/catalog-reconciliation.ts` (M4-F02 safeguards: mandatory 4 ref counts on `RETIRE_DUPLICATE_MERGE`, block stranding on `CONVERT_TO_LIVE_COUNTER`, `catalog_reconciliation_merge_ledger` retry verification, `simulatedTarget` guard)
  - `apps/api/src/modules/items/items.service.ts` (`categoryPath`, `isFoodBranch` with safe mock fallback)
  - `apps/api/src/modules/quotations/quotations.service.ts` (M4-F01 active-item check on new legacy/portal/menu links while keeping existing lines editable)
  - `apps/api/src/modules/items/catalog-milestone4.test.ts` (M4-F01/F02 tests, public empty-category exclusion test, post-Step-1 category baseline `75`)
  - `apps/web/src/features/items/items.service.ts` & `apps/web/src/pages/admin/quotations.tsx` (`isFoodBranch` / `categoryPath` fallback consumption)

---

## 5. Verification & Preservation Evidence

- **API Build:** `npm --workspace=@thankam/api run build` passed (exit `0`).
- **Web Typecheck & Build:** `npx --workspace=@thankam/web tsc --noEmit` and `npm --workspace=@thankam/web run build` passed (exit `0`).
- **Web Regression Tests:** `16/16` passing across `quotation-builder-helpers.test.ts`, `approved-naming-search.test.ts`, and `structured-builder-model.test.ts` (`0` failed, `0` skipped).
- **Backend Regression Suite:** `147/147` passing across all `32` test files (`0` failed, `0` skipped), including `catalog-milestone4.test.ts` (`6/6`).
- **Database Preservation (`preExec` vs `finalCounts`):**
  - `Category`: `50` (`3143e3ce7286473d5789559637edfe9a821b1ef39aa5d46bc13167c5002640f8`) → `75` (`5be967342f3f3d3529098d398d960d16230d766a6216acec719cb48ea60750e0`)
  - `Item`: `660` (`f34a26b3cad3715feeb7c5e3dd846e5d184cc8addad3fabf693feb6461e1b7d8`) → `660` (`8ddd1a07157bc79f01abb63168fb8b81b34438822260c2a2600b336121c42125`; `283` moved, `377` byte-identical)
  - Other `11` baseline tables byte-identical (`User: 3`, `ItemAlias: 10`, `Menu: 1`, `MenuItem: 4`, `Quotation: 4`, `QuotationItem: 14`, `QuotationSection: 0`, `AgreementRevision: 0`, `Setting: 1`, `EventQuotationTemplate: 0`, `ReferenceImageAsset: 0`).
  - `ItemCategoryVisibility: 0`, `EventServiceCatalogItem: 0`, `13` migrations unchanged, `0` orphaned private reference-image files.
- **Artifact Preservation:**
  - **Original 152-artifact inventory (`phase-2d5-3c` + `phase-2d5-3d`):** `152` files, `sha256: 0504f19dd1d0a513af7ca9bcfa69143051349e92bf8d7656dbfa9aded7947bd7` before & after (`exactMatch: true`, `0` modified `.html`/`.pdf` historical artifacts).
  - **Broader `artifacts/` directory:** `796` total files unchanged in count (existing test-harness verification JSON logs outside `148` historical HTML/PDFs updated naturally during the `147`-test regression run).

**Step 1 Status:** **Complete locally.** Stopped before duplicate merges, live-counter conversions, M5, feature activation, or production operations.
