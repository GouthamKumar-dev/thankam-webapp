# THANKAM EVENTS — M4 STEP 2: APPROVED DUPLICATE RECONCILIATION DRY-RUN REPORT (FINAL REVISION)

**Execution Mode:** Read-Only Dry Run & Controlled Rolled-Back Simulation Only (`dryRunOnly: true`)  
**Target Database:** Local Development PostgreSQL (`localhost/thankam_events`, never production)  
**Live Database Mutations:** **ZERO** (`allTableFingerprintsIdentical: true` across all 15 tracked tables before & after)  
**Feature Gates / Restrictions:** `QUOTATION_PRESENTATION_FOUNDATION` remains disabled by default; M3 payment-validation release condition remains in force; schema, uniqueness constraint (`@@unique([categoryId, name])`), and `13` migrations unchanged; zero live mutations, M5, or production work.

---

## 1. Deliverables & Verified SHA-256 Checksums

- **Revised Step 2 Approved Dry-Run Manifest (`48` entries = `23` `COMPOUND_UPDATE` + `25` `RETIRE_DUPLICATE_MERGE`, `dryRunOnly: true`):**  
  `THANKAM-M4-STEP2-APPROVED-MANIFEST.json` (`41,602` bytes, `sha256: 6f57fde6ca5fa586e694d8e2ae79a143382aff68e33b9fa19cd691c3626c4c36`; previous `05a0bf7677425c6e41b2db102d2898d86f5652ee851c43508a8437baeb94ea72`)
- **Row-Level Dry-Run Results, Six-Record Manifest Diff, Rollback Simulation & Preservation Evidence:**  
  `THANKAM-M4-STEP2-DRY-RUN-RESULTS.json` (`77,827` bytes, `sha256: 4e7a257ad47ccfd1d8a28d0b92dae4437751583d25886276753dfc5fa3d620be`)

---

## 2. Six-Record Manifest Diff (`D009`, `D010`, `D013` Revised In Place; Other `20` Groups Unchanged)

| Group | Previous Manifest | Revised Manifest | Approved Changes Preserved |
|---|---|---|---|
| **D009** (`Kinnathappam`) | `97998bf5` (`Starters`) `COMPOUND_UPDATE` → `Evening Snacks`; `fc9f81a9` `RETIRE_DUPLICATE_MERGE` | **`fc9f81a9`** (`Evening Snacks`) `COMPOUND_UPDATE` (retains `Evening Snacks`, `plate`, `img=661fa1533926226.webp`, sec `[]` — **verified no-op**); **`97998bf5`** (`Starters`) `RETIRE_DUPLICATE_MERGE` → `fc9f81a9` | Eliminates `(Evening Snacks, Kinnathappam)` collision; preserves `97998bf5` ID, name, image (`6610e5e55f3ac26.webp`) when retired; `0/0/0/0` refs. |
| **D010** (`Mulaku Bajji`) | `9f2eea34` (`Special Thattukada`) `COMPOUND_UPDATE` (blocked); `be123302` `RETIRE_DUPLICATE_MERGE` | **`be123302`** (`Evening Snacks`) `COMPOUND_UPDATE` (retains `Evening Snacks`, `piece`, `img=661fa199c786026.webp`, adds `Special Thattukada` `91505fd1-...` sec visibility); **`9f2eea34`** (`Special Thattukada`) `RETIRE_DUPLICATE_MERGE` → `be123302` | Removes `contentConflictReason`; sets exact approved survivor description: *"Crispy golden batter-fried long green banana chillies (Mirchi Bajji), served hot with onion-coconut chutney. Available for live preparation."* Preserves `9f2eea34` ID/name/desc/image intact; `0/0/0/0` refs. |
| **D013** (`Vazhakka Bajji`) | `161172eb` (`Special Thattukada`) `COMPOUND_UPDATE` (blocked); `4ac78c03` `RETIRE_DUPLICATE_MERGE` | **`4ac78c03`** (`Evening Snacks`) `COMPOUND_UPDATE` (retains `Evening Snacks`, `piece`, `img=661fa199c786026.webp`, adds `Special Thattukada` `91505fd1-...` sec visibility); **`161172eb`** (`Special Thattukada`) `RETIRE_DUPLICATE_MERGE` → `4ac78c03` | Removes `contentConflictReason`; sets exact approved survivor description: *"Thinly sliced raw banana dipped in spiced gram flour batter and fried crisp in fresh coconut oil. Available for live preparation."* Preserves `161172eb` ID/name/desc/image intact; `0/0/0/0` refs. |

All other `42` manifest entries (`D001`–`D003`, `D005`–`D008`, `D012`, `D014`, `D016`–`D017`, `D020`–`D028`) and all `5` held groups (`D004`, `D011`×2, `D015`, `D018`, `D019` — `6` candidates) remain unchanged.

---

## 3. Zero-Blocker Dry-Run & Rolled-Back Simulation Evidence

1. **Live No-Write `dryRunCatalogReconciliation(db, manifest)`:**
   - `mode: "DRY_RUN"`, `committed: false`
   - **Validated Total:** `48` / `48` entries
   - **`readyCount: 47`** (`22` `COMPOUND_UPDATE` + `25` `RETIRE_DUPLICATE_MERGE`)
   - **`alreadyAppliedCount: 1`** (`fc9f81a9-85b8-4f0d-bbce-42dbcf52872e` — D009 unchanged `Kinnathappam` survivor explicitly recorded as a verified `COMPOUND_UPDATE` no-op; **not** counted as a retirement)
   - **`blockedCount: 0`** (**ZERO blockers**; existing conflict/uniqueness guards preserved intact)
2. **Controlled Rolled-Back `Serializable` Simulation (`applyApprovedCatalogReconciliation` directly on revised manifest):**
   - Executed `applyApprovedCatalogReconciliation` inside a rolled-back `Serializable` transaction (`appliedCount: 47`, `alreadyAppliedCount: 1`, `blockedCount: 0`, `rolledBack: true`):
   - **Projected After-State Confirmed:**
     - **Categories:** `75` (`10` actual primary moves across `D001`–`D003`, `D005`–`D007`, `D012`, `D014`, `D016`, `D020`; `0` category creations/restructurings)
     - **Total Catalog Records:** `660` (`602` active Food = **`543` `GENERAL` / `59` `SADYA`**; **`25` inactive duplicate records**; **`33` unchanged non-Food records**)
     - **`ItemAlias` Count:** **`19`** (`10` existing + **`+9`** net new distinct aliases)
     - **`ItemCategoryVisibility` Count:** **`13`** (`0` existing + **`+13`** net new visibility links)
     - **Preservation & Visibility Checks:** `97998bf5`, `9f2eea34`, `161172eb` retain exact original IDs, names, descriptions, and image URLs with `isActive = false`; `be123302` and `4ac78c03` receive exact approved descriptions and `Special Thattukada` visibility; nested `Food > SADYA > SADYA` is hidden in `findPublicTree()` when empty; `0` duplicate search hits.

---

## 4. Verification Reuse & Raw SQL Preservation

- **Application Code:** Zero source edits required (`catalog-reconciliation.ts` conflict/uniqueness/provenance guards preserved unchanged); reuses accepted `27/27` focused backend test pass (`catalog-milestone4.test.ts`, `item-aliases.test.ts`, `item-alias-http.test.ts`, `quotation-persistence.test.ts`, `quotation-http.test.ts`, `quotation-customer-presentation.test.ts`) and `npm --workspace=@thankam/api run build` pass.
- **Database Preservation (Consistent Raw SQL `$queryRawUnsafe SELECT *` Serialization):**
  - All `15/15` tables match pre/post SHA-256 fingerprints (`User: 3`, `Category: 75`, `Item: 660`, `ItemAlias: 10`, `Menu: 1`, `MenuItem: 4`, `Quotation: 4` `c064efe7de4646e192f899df3abb3121c19809509efab702b8eaff66034f380c`, `QuotationItem: 14` `c31d4922e6356dd8ebe3cd98e83d5c3fa502775ad6f08fb94ece3694cbd48cf0`, `QuotationSection: 0`, `AgreementRevision: 0`, `Setting: 1`, `EventQuotationTemplate: 0`, `ReferenceImageAsset: 0`, `ItemCategoryVisibility: 0`, `EventServiceCatalogItem: 0`).
  - `13` migrations unchanged, `0` orphaned private reference-image files, `152` original artifacts (`phase-2d5-3c` + `phase-2d5-3d`) byte-identical (`sha256: 0504f19dd1d0a513af7ca9bcfa69143051349e92bf8d7656dbfa9aded7947bd7`), broader `artifacts/` count `796`.

**Stopped without catalog mutations.** Ready for explicit local Step 2 execution authorization.
