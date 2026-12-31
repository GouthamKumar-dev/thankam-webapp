# THANKAM EVENTS — M4 CATALOG RECONCILIATION: STEP 1 DRY-RUN REPORT

**Execution Mode:** Dry Run & Pre-Reconciliation Hardening Only (`dryRunOnly: true`)  
**Live Catalog Mutations:** **ZERO** (no `--apply`, no `--confirm-approved`, no category creation in live DB, no item moves/retirements/merges)  
**Deliverables:**
- Dry-Run Manifest (`283` moves): `THANKAM-M4-STEP1-DRY-RUN-MANIFEST.json` (`sha256: b62797120074e2515944dcba70c3a653d8021a8a75dfea7981964c4d61531c5a`)
- Target Category Resolution Plan: `THANKAM-M4-STEP1-TARGET-RESOLUTION.json` (`sha256: 83f7a31198d9b675a8b26fd9227cb5a5ff95875dc0be08afc20ac8ee97b966e1`)
- Row-Level Live Dry Run & Rollback Simulation Results: `THANKAM-M4-STEP1-DRY-RUN-RESULTS.json` (`sha256: 518bf2ac18c52a57a16e1cdc9a15574e996e300fd3f5dd4b820145371a6149d9`)

---

## 1. Exact CSV Partition & Scope Assertions (`627` Active Food Rows)

Verified against `THANKAM-MILESTONE-4-CATALOG-RECONCILIATION-REVIEW.csv` (`627` unique Food item UUIDs) and `THANKAM-MILESTONE-4-BUSINESS-APPROVAL-REGISTER.md`:

| Partition | Count | Disposition in Step 1 |
|---|---:|---|
| Part 1B unchanged proposed category moves (`295 - 19` excluded original destinations) | `276` | Included (`MOVE_CATEGORY`) |
| Part 1B revised destinations under `Food > GENERAL` | `7` | Included (`MOVE_CATEGORY`) |
| **Total Step 1 Dry-Run `MOVE_CATEGORY` entries** | **`283`** | **Evaluated in Dry Run** |
| Excluded Part 1B exceptions (`19` excluded `- 7` revised) | `12` | Held (no action) |
| Part 1A previously renamed 3B.2 proposed moves | `8` | Held (no action) |
| Part 1C secondary visibility proposals | `28` | Held (no action) |
| Part 2 duplicate retirements / nested Sadya merges | `31` | Held (no action) |
| Part 3 live-counter service conversions | `6` | Held (no action) |
| Unchanged `KEEP` (`257`) + already-in-target 3B.2 (`2`) | `259` | Held (no action) |
| **Total Food Catalog Accounted For** | **`627`** | **Disjoint 100% match** |

### Revised Moves Resolved 1-to-1 From CSV Prefix

| Prefix | Resolved Full UUID | Item Name | Current Category | Revised Target Category |
|---|---|---|---|---|
| `981d08e9` | `981d08e9-58df-4463-bf52-262aef44b49c` | Crab | Food > GENERAL > Arabian Dishes | Food > GENERAL > Prawns & Seafood |
| `f175d070` | `f175d070-67ae-48a7-87bd-dba7dc44ebab` | Oyster | Food > GENERAL > Arabian Dishes | Food > GENERAL > Prawns & Seafood |
| `fbc37814` | `fbc37814-c00e-49e6-b0c6-cc57f9ca8435` | Toffees | Food > GENERAL > Sweets & Fruits | Food > GENERAL > Confectionery & Cookies |
| `802b6d91` | `802b6d91-a076-42eb-acff-608da2a08a10` | Variety Cookies | Food > GENERAL > Sweets & Fruits | Food > GENERAL > Confectionery & Cookies |
| `8a00025c` | `8a00025c-379c-444d-864e-b8d10bec67ea` | Variety Toffees and Wafers | Food > GENERAL > Special Thattukada | Food > GENERAL > Confectionery & Cookies |
| `b6f1686a` | `b6f1686a-60c5-480d-bcf5-06909e3719ac` | Garlic Paste (Toum) | Food > GENERAL > Arabian Dishes | Food > GENERAL > Dips & Accompaniments |
| `0a4740ee` | `0a4740ee-80c6-483c-95f9-d72ae8bc825b` | Hummus | Food > GENERAL > Arabian Dishes | Food > GENERAL > Dips & Accompaniments |

---

## 2. Target Category Resolution & Proposed Category-Creation Plan (`28` Destinations)

- **Existing Leaf Categories (`3` destinations, `6` items — real DB UUIDs):**
  - `Food > GENERAL > Chicken Dishes` (`f557d479-6469-42fc-b926-0c7166b4fa17`) — `1` move (`Stuffed Chicken`)
  - `Food > GENERAL > Evening Snacks` (`dc3bd47a-ad1c-47fe-ad45-48aca046f91b`) — `4` moves (`Chilly Pakkoda`, `Onion Pakkoda`, `Unnakaya`, `Variety Snacks`)
  - `Food > GENERAL > Fish Dishes` (`123ca218-c8b3-451b-93df-a50f449224f9`) — `1` move (`Stuffed Fish`)
- **Missing Leaf Categories (`25` destinations, `277` items — flagged `simulatedTarget: true` with `SIMULATED:...` placeholders in manifest, never real UUIDs):**
  - Parent for all 25: `Food > GENERAL` (`b28374f1-3df1-41c4-ae64-4d9ba7407dfa`)
  - Categories needing creation: `Arabic Grills & Shawarma` (`21`), `Biriyani` (`14`), `Breads & Flatbreads` (`19`), `Chaat` (`8`), `Confectionery & Cookies` (`3`), `Dips & Accompaniments` (`2`), `Egg Dishes` (`3`), `Fast Food & Sides` (`5`), `Fried Rice` (`6`), `Fruits & Fruit Preparations` (`3`), `Ice Cream & Desserts` (`15`), `Juices & Drinks` (`35`), `Mojitos & Mocktails` (`16`), `Momos` (`1`), `Payasam Varieties` (`2`), `Pickles & Chutneys` (`3`), `Poultry & Specialty` (`1`), `Prawns & Seafood` (`14`), `Shakes & Smoothies` (`7`), `Soups` (`14`), `South Indian Breakfast` (`17`), `Starters & Tandoor` (`22`), `Tea & Coffee` (`4`), `Traditional Sweets` (`13`), `Vegetarian Dishes` (`29`).
- **Non-leaf / Path-Collision Targets:** `0`

---

## 3. Dry-Run & Rollback Simulation Outcomes

1. **Live No-Write DB Dry Run (`dryRunCatalogReconciliation(db, manifest)`):**
   - `mode: "DRY_RUN"`, `committed: false`
   - `readyCount: 6` (the 6 moves into the 3 existing leaf categories)
   - `alreadyAppliedCount: 0`
   - `blockedCount: 277` (only because the 25 target categories have `simulatedTarget: true` / `SIMULATED:...` and do not yet exist in PostgreSQL)
2. **Disposable Rollback-Only Simulation (`db.$transaction` with temporary missing categories, rolled back cleanly):**
   - `mode: "DRY_RUN"`, `committed: false`, `rolledBack: true`
   - `readyCount: 283` (`100%`), `alreadyAppliedCount: 0`, `blockedCount: 0` (zero item-name collisions, zero cross-branch errors, zero stale IDs).

---

## 4. `M4-F01` / `M4-F02` Safeguards Incorporated

- **Legacy / Customer Portal Active-Item Validation (`M4-F01`):** `apps/api/src/modules/quotations/quotations.service.ts` (`normalizeItems`, `create`, `createPublicRequest`, `update`) blocks newly added inactive `itemId`s while preserving existing lines during edits of existing quotations.
- **Reliable Food Ancestry in Fallback Data (`M4-F01`):** `apps/api/src/modules/items/items.service.ts` (`findAll`), `apps/web/src/features/items/items.service.ts`, and `apps/web/src/pages/admin/quotations.tsx` expose and consume `isFoodBranch` and full `categoryPath`.
- **Mandatory Ref Counts, Unstranded Conversions, Merge-Ledger Survivor Verification & Simulated-Target Guard (`M4-F02`):** `apps/api/src/modules/items/catalog-reconciliation.ts` requires all 4 explicit `expected*RefCount` integers on `RETIRE_DUPLICATE_MERGE`, blocks `CONVERT_TO_LIVE_COUNTER` when saved-menu/template/event-service refs (`> 0`) would be stranded, verifies inactive merge retries against `Setting` key `catalog_reconciliation_merge_ledger` instead of alias/name matching alone, and rejects `simulatedTarget: true` / `SIMULATED:*` on `applyApprovedCatalogReconciliation`.

---

## 5. Verification, Builds & Preservation

- **Backend Builds & Typecheck:** `npm --workspace=@thankam/api run build` passed (exit `0`).
- **Frontend Builds & Typecheck:** `npx --workspace=@thankam/web tsc --noEmit` and `npm --workspace=@thankam/web run build` passed (exit `0`).
- **Frontend Tests:** `16/16` passed across `quotation-builder-helpers.test.ts`, `approved-naming-search.test.ts`, and `structured-builder-model.test.ts` (`0` failed, `0` skipped).
- **Backend Regression Suite:** `147/147` passed across `32` test files (`0` failed, `0` skipped), including expanded `catalog-milestone4.test.ts` (`6/6`).
- **Database Preservation (`step1_pre_baseline` vs `step1_post_baseline`):**
  - `13/13` baseline tables exact row counts and SHA-256 fingerprints identical (`User: 3`, `Category: 50`, `Item: 660`, `ItemAlias: 10`, `Menu: 1`, `MenuItem: 4`, `Quotation: 4`, `QuotationItem: 14`, `QuotationSection: 0`, `AgreementRevision: 0`, `Setting: 1`, `EventQuotationTemplate: 0`, `ReferenceImageAsset: 0`).
  - M4 tables unchanged: `ItemCategoryVisibility: 0`, `EventServiceCatalogItem: 0`.
  - Migrations unchanged: `13` applied migrations.
  - Orphan private reference-image files: `0`.
  - Artifact file count unchanged (`796` total files, `91` HTML/PDF documents; only existing test-harness verification JSON logs were refreshed during suite runs).

---

## 6. Execution Gate (Not Executed)

Live execution remains **blocked pending explicit approval** to:
1. Create the `25` missing `Food > GENERAL > ...` leaf categories in PostgreSQL, and
2. Compile a real-ID executable Step 1 manifest (replacing `SIMULATED:...` placeholders with the created category UUIDs, removing `dryRunOnly: true`, adding `approvedBy` / `approvalReference`) for controlled `--apply --confirm-approved` execution.
