# THANKAM EVENTS — M4 STEP 2 BUSINESS REVIEW & CONTINUITY HANDOFF

**Status:** Strictly read-only review & continuity handoff following accepted Step 1 local execution.  
**Mutations Performed:** **ZERO** (no DB writes, no category/item/quotation edits, no code edits).

---

## Part A — Quotation & QuotationItem Continuity Reconciliation (Agent Handoff)

Independent comparison against `m4_start_baseline.json` (`2026-12-26T12:58:26.913Z`) and `m4_end_baseline.json` (`2026-12-26T16:22:24.681Z`) in `scratch/`:

| Table | Row Count | `m4_start` / `m4_end` Raw SQL SHA-256 (`$queryRawUnsafe SELECT *`) | Live DB Raw SQL SHA-256 (`$queryRawUnsafe SELECT *`) | Step 1 Script Prisma ORM SHA-256 (`findMany`) | Result |
|---|---:|---|---|---|---:|
| `Quotation` | `4` | `c064efe7de4646e192f899df3abb3121c19809509efab702b8eaff66034f380c` | `c064efe7de4646e192f899df3abb3121c19809509efab702b8eaff66034f380c` | `6983bb4625db47c16b01f1ab4d8d560330b07d4ac73f75ae4fea44372ac84ac6` | **Byte-identical (0 row/field changes)** |
| `QuotationItem` | `14` | `c31d4922e6356dd8ebe3cd98e83d5c3fa502775ad6f08fb94ece3694cbd48cf0` | `c31d4922e6356dd8ebe3cd98e83d5c3fa502775ad6f08fb94ece3694cbd48cf0` | `80a2b1ecef9b277f9c8bc00947bf0491480b2588789e77cc9bdf82d92640d2fa` | **Byte-identical (0 row/field changes)** |

- **Root Cause of Hash Format Difference:** Prior Milestone 4 baseline scripts hashed PostgreSQL driver rows from `$queryRawUnsafe('SELECT * FROM "<table>" ORDER BY id ASC')` (PostgreSQL table column order, with later ALTER columns appended at the end), whereas the Step 1 execution script hashed `db.<model>.findMany({ orderBy: { id: 'asc' } })` (Prisma Client schema key order). No quotation or quotation-item rows were modified, inserted, or deleted.
- **Unchanged Seed Quotations (Read-Only Inventory):**
  - `eb96c8ca-9157-4000-ba14-ea78cb0d7344` (`Q-2026-0001`, `DRAFT`, `ADMIN`, `grandTotal: 34000`, `updatedAt: 2026-12-08T13:42:07.258Z`)
  - `2a93bf93-7c97-4d6f-b018-9a433638d48c` (`Q-2026-0002`, `DRAFT`, `ADMIN`, `grandTotal: 34000`, `updatedAt: 2026-12-08T13:42:14.990Z`)
  - `9d0fd1c9-ffbd-4c20-816a-6c1ccdfe4595` (`Q-2026-0003`, `FINALIZED`, `ADMIN`, `grandTotal: 39000`, `updatedAt: 2026-12-08T13:49:50.493Z`)
  - `acc0b272-7529-40aa-8dc8-6d274bbff273` (`Q-2026-0004`, `DRAFT`, `ADMIN`, `grandTotal: 34000`, `updatedAt: 2026-12-08T13:50:47.731Z`)

---

## Part B — Step 2 Business Review: `28` Duplicate Groups (`31` Candidate Retirements)

Verified read-only against post-Step-1 live PostgreSQL (`75` categories, `660` items):
- **`0 / 59`** items in `D001`–`D028` moved during Step 1; all `28` proposed survivors and `31` proposed retirement candidates remain `isActive: true` in their original categories.
- **`0 / 59`** items currently have saved-menu (`MenuItem`), quotation (`QuotationItem`), template (`EventQuotationTemplateItem`), or event-service (`EventServiceCatalogItem`) references (`0/0/0/0` across all groups).

### Key Business Decisions Needed Before Authorizing Step 2 Execution

1. **Nested `Food > SADYA > SADYA` Cleanup (`D021`–`D028`, 8 candidates):**
   - All `8` items currently inside `Food > SADYA > SADYA` duplicate identically named dishes directly under `Food > SADYA`.
   - **Critical Observation:** All `8` candidates in `Food > SADYA > SADYA` hold culinary `description` text, while all `8` survivors in `Food > SADYA` have `description: null`. Also, `Part 1C` currently proposes adding secondary visibility back into `Food > SADYA > SADYA`.
   - **Decision:** Confirm (a) merging `D021`–`D028`, (b) preserving candidate `description`s onto the `Food > SADYA` survivors, and (c) **omitting** secondary visibility back into `Food > SADYA > SADYA` so the nested folder is emptied and hidden from customer view (`findPublicTree()`).
2. **Candidate Descriptions Without Survivor Description in `GENERAL` (`D008` `Pazham Pori`, `D011` `Parippu Vada`, `D014` `Veg Cutlet`, `D018` `Kappa Mulaku Chutney`):**
   - `applyApprovedCatalogReconciliation` (`RETIRE_DUPLICATE_MERGE`) does **not** copy `source.description` onto the survivor automatically. Confirm whether to retain/copy these candidate descriptions onto the survivors before retiring the candidates.
3. **Different Units / Possible Recipe or Service Differences (`D004`, `D005`, `D006`, `D007`, `D008`, `D014`, `D015`, `D017`, `D020`):**
   - Units differ between survivor and candidate (e.g., `guest` vs `plate` on `Beef Khorma`, `Fish Curry`, `Paneer Tikka`; `piece` vs `plate` on `Chappathi`, `Parotta`, `Mutta Mala`/`Muttamala`, `Pazhampori`/`Banana Fry`, `Veg Cutlet`, `Unniyappam`). Confirm recipe equivalence (and surviving `unit`) vs keeping separate.
4. **Sadya vs Thattukada/Snacks Overlap (`D011` `Parippu Vada`, `D018` `Kappa Mulaku Chutney`, `D019` `Sambar`) & Held Compound Primary Moves (`D001`–`D003`, `D009`, `D010`, `D012`, `D013`, `D016`, `D020`):**
   - Confirm whether `Sambar` (`SADYA` vs `Special Thattukada`), `Parippu Vada`, and `Kappa Mulaku Chutney` share one recipe.
   - For survivors whose own primary category move is part of `Part 1C` compound updates (e.g., `D001`–`D003` → `Arabic Grills & Shawarma`; `D009`, `D010`, `D012`, `D013` → `Evening Snacks`; `D016` → `Tea & Coffee`; `D020` → `Starters & Tandoor`), confirm whether their `MOVE_CATEGORY` + secondary visibility apply together with Step 2 (and note `D009`, `D010`, `D012`, `D013` do not need secondary visibility to `Evening Snacks` once `Evening Snacks` is their primary category).

### Complete Group-by-Group Table (`D001`–`D028`)

| Group | Survivor (`id8`, Current Category, `unit`, `desc?`) | Candidate(s) to Retire (`id8`, Current Category, `unit`, `desc?`) | Proposed Survivor Primary & Secondary Visibility (Post-Merge) | Review Flags |
|---|---|---|---|---|
| **D001** | Chicken Tikka (`2afb7976`, Arabian Dishes, `guest`, `null`) | Chicken Tikka (`ecc94a4d`, Tandoor Counter, `guest`, `null`) | Primary → `Arabic Grills & Shawarma`; Sec: `Tandoor Counter` | Survivor primary move held in 1C |
| **D002** | Fish Tikka (`8adaa89e`, Arabian Dishes, `guest`, `null`) | Fish Tikka (`ae10d140`, Tandoor Counter, `guest`, `null`) | Primary → `Arabic Grills & Shawarma`; Sec: `Tandoor Counter` | Survivor primary move held in 1C |
| **D003** | Reshmi Kabab (`f2e8d16c`, Arabian Dishes, `guest`, `null`) | Reshmi Kabab (`b7c74f35`, Tandoor Counter, `guest`, `null`) | Primary → `Arabic Grills & Shawarma`; Sec: `Tandoor Counter` | Survivor primary move held in 1C |
| **D004** | Beef Khorma (`2782731f`, Beef Dishes, `guest`, `null`) | Beef Khorma (`fccb138f`, Evening Snacks, `plate`, `null`) | Primary keeps `Beef Dishes`; Sec: `Evening Snacks` | `unit`: `guest` vs `plate` |
| **D005** | Chappathi (`4a3c0829`, Breads, `piece`, `null`) | Chappathi (`de8e2297`, Evening Snacks, `plate`, `null`) | Primary → `Breads & Flatbreads`; Sec: `Evening Snacks` | `unit`: `piece` vs `plate`; primary move in 1C |
| **D006** | Parotta (`c093ca9e`, Breads, `piece`, `null`) | Parotta (`cf4d577e`, Evening Snacks, `plate`, `null`) | Primary → `Breads & Flatbreads`; Sec: `Evening Snacks` | `unit`: `piece` vs `plate`; primary move in 1C |
| **D007** | Mutta Mala (`c128681f`, Desserts, `plate`, `null`) | Muttamala (`d0ade8cd`, Malabar Snacks, `piece`, `null`) | Primary → `Traditional Sweets`; Sec: `Malabar Snacks` | `unit`: `plate` vs `piece`; primary move in 1C; spelling alias |
| **D008** | Pazhampori (`735ffa3a`, Malabar Snacks, `piece`, `null`) | Banana Fry (`d1ddc6d9`, Evening Snacks, `plate`, `null`); Pazham Pori (`4951bd18`, Evening Snacks, `piece`, `desc`); Banana Fry (`19db43fa`, Starters, `plate`, `null`) | Primary keeps `Malabar Snacks`; Sec: `Evening Snacks`; `Starters` | 3 candidates; `unit` diff; `4951bd18` holds description |
| **D009** | Kinnathappam (`97998bf5`, Starters, `plate`, `null`) | Kinnathappam (`fc9f81a9`, Evening Snacks, `plate`, `null`) | Primary → `Evening Snacks` (Sec in CSV also `Evening Snacks`) | Primary move makes Sec redundant |
| **D010** | Mulaku Bajji (`9f2eea34`, Special Thattukada, `piece`, `YES`) | Mulaku Bajji (`be123302`, Evening Snacks, `piece`, `YES`) | Primary → `Evening Snacks` (Sec in CSV also `Evening Snacks`) | Both have descriptions; primary move makes Sec redundant |
| **D011** | Parippu Vada (`0e04ba3b`, `Food > SADYA`, `piece`, `null`) | Parippu Vada (`59e793b2`, Evening Snacks, `piece`, `YES`); Parippu Vada (`7a330a1b`, Special Thattukada, `piece`, `YES`) | Primary keeps `Food > SADYA`; Sec: `Evening Snacks`; `Special Thattukada` | Sadya vs Snacks/Thattukada; 2 candidates hold descriptions |
| **D012** | Samoosa (`a917c8ba`, Starters, `plate`, `null`) | Samoosa (`c4f8bc40`, Evening Snacks, `plate`, `null`) | Primary → `Evening Snacks` (Sec in CSV also `Evening Snacks`) | Primary move makes Sec redundant |
| **D013** | Vazhakka Bajji (`161172eb`, Special Thattukada, `piece`, `YES`) | Vazhakka Bajji (`4ac78c03`, Evening Snacks, `piece`, `YES`) | Primary → `Evening Snacks` (Sec in CSV also `Evening Snacks`) | Both have descriptions; primary move makes Sec redundant |
| **D014** | Veg Cutlet (`66850876`, Starters, `plate`, `null`) | Veg Cutlet (`c55bcf7a`, Evening Snacks, `piece`, `YES`) | Primary → `Evening Snacks` (Sec in CSV also `Evening Snacks`) | `unit`: `plate` vs `piece`; candidate holds description |
| **D015** | Fish Curry (`e5bda959`, Fish Dishes, `guest`, `null`) | Fish Curry (`a4cec2af`, Special Thattukada, `plate`, `null`) | Primary keeps `Fish Dishes`; Sec: `Special Thattukada` | `unit`: `guest` vs `plate` (confirm same curry recipe) |
| **D016** | Sulaimani (`e6e26d95`, Hot Beverages, `glass`, `YES`) | Sulaimani (`384fec65`, Special Thattukada, `glass`, `null`) | Primary → `Tea & Coffee`; Sec: `Special Thattukada` | Survivor primary move held in 1C |
| **D017** | Unniyappam (`23631c2d`, Malabar Snacks, `piece`, `null`) | Unniyappam (`9dc0091f`, Starters, `plate`, `null`) | Primary keeps `Malabar Snacks`; Sec: `Starters` | `unit`: `piece` vs `plate` |
| **D018** | Kappa Mulaku Chutney (`127921a2`, `Food > SADYA`, `plate`, `null`) | Kappa Mulaku Chutney (`84b43413`, Special Thattukada, `plate`, `YES`) | Primary keeps `Food > SADYA`; Sec: `Special Thattukada` | Candidate holds description |
| **D019** | Sambar (`850b3e94`, `Food > SADYA`, `plate`, `null`) | Sambar (`e1073852`, Special Thattukada, `plate`, `null`) | Primary keeps `Food > SADYA`; Sec: `Special Thattukada` | Confirm Sadya Sambar vs Thattukada/Tiffin Sambar |
| **D020** | Paneer Tikka (`37b70469`, Starters, `plate`, `null`) | Paneer Tikka (`a5f3e362`, Tandoor Counter, `guest`, `null`) | Primary → `Starters & Tandoor`; Sec: `Tandoor Counter` | `unit`: `plate` vs `guest`; primary move in 1C |
| **D021** | Kichadi (`f401efb7`, `Food > SADYA`, `plate`, `null`) | Kichadi (`9a8fd645`, `SADYA > SADYA`, `plate`, `YES`) | Keeps `Food > SADYA` (CSV Sec: `SADYA > SADYA`) | Candidate holds description; confirm NO nested `SADYA` Sec |
| **D022** | Kichadi (Pavakka / Bitter Gourd) (`58f8401d`, `Food > SADYA`, `plate`, `null`) | Kichadi (Pavakka / Bitter Gourd) (`2d1d7f84`, `SADYA > SADYA`, `plate`, `YES`) | Keeps `Food > SADYA` (CSV Sec: `SADYA > SADYA`) | Candidate holds description; confirm NO nested `SADYA` Sec |
| **D023** | Madhura Pachadi (`c1183bba`, `Food > SADYA`, `plate`, `null`) | Madhura Pachadi (`8e1ab28a`, `SADYA > SADYA`, `plate`, `YES`) | Keeps `Food > SADYA` (CSV Sec: `SADYA > SADYA`) | Candidate holds description; confirm NO nested `SADYA` Sec |
| **D024** | Pachadi (`1ee1d00f`, `Food > SADYA`, `plate`, `null`) | Pachadi (`278fe5d7`, `SADYA > SADYA`, `plate`, `YES`) | Keeps `Food > SADYA` (CSV Sec: `SADYA > SADYA`) | Candidate holds description; confirm NO nested `SADYA` Sec |
| **D025** | Pachadi (Beetroot) (`e618a9e7`, `Food > SADYA`, `plate`, `null`) | Pachadi (Beetroot) (`7b33c898`, `SADYA > SADYA`, `plate`, `YES`) | Keeps `Food > SADYA` (CSV Sec: `SADYA > SADYA`) | Candidate holds description; confirm NO nested `SADYA` Sec |
| **D026** | Pachadi (Pineapple) (`ce2fa22c`, `Food > SADYA`, `plate`, `null`) | Pachadi (Pineapple) (`3f165ce1`, `SADYA > SADYA`, `plate`, `YES`) | Keeps `Food > SADYA` (CSV Sec: `SADYA > SADYA`) | Candidate holds description; confirm NO nested `SADYA` Sec |
| **D027** | Thoran (`300e7685`, `Food > SADYA`, `plate`, `null`) | Thoran (`cfb3cf50`, `SADYA > SADYA`, `plate`, `YES`) | Keeps `Food > SADYA` (CSV Sec: `SADYA > SADYA`) | Candidate holds description; confirm NO nested `SADYA` Sec |
| **D028** | Thoran (Beans Poriyal) (`54088242`, `Food > SADYA`, `plate`, `null`) | Thoran (Beans Poriyal) (`483294b3`, `SADYA > SADYA`, `plate`, `YES`) | Keeps `Food > SADYA` (CSV Sec: `SADYA > SADYA`) | Candidate holds description; confirm NO nested `SADYA` Sec |
