# Thankam Events — Phase 3A Food Catalog Analysis Report

## 1. Executive Summary

The verified local database contains **627 Food items** in 34 Food categories: 560 under GENERAL and 67 under SADYA. The seed defines 619 Food entries. All 619 seed path/name combinations exist in the database; eight additional rows are in an unexpected nested `Food > SADYA > SADYA` category. There are 27 exact-name duplicate groups and 28 expanded candidate groups (59 item rows) using the documented candidate rules. These are review candidates, not approved merges. Four Food items have saved-menu references; none has a quotation-item reference or a detected agreement-snapshot item-ID mention in this local database.

This phase produced read-only exports and proposals. No Food rows, references, migrations or seed files were changed. Catalog decisions remain subject to business review.

## 2. Initial Git State

The workspace already contained extensive unstaged and untracked changes from prior phases, including migration directories and reports. Nothing was staged. Those changes were preserved. Phase 3A added only the extraction script, local artifacts and this report.

## 3. Verified Database Environment

Prisma reported PostgreSQL `localhost:5432`, database `thankam_events`, schema `public`; eight migrations were already applied and up to date. Extraction used `apps/api/scripts/phase-3a-catalog.cjs`: a Prisma interactive transaction explicitly executes `SET TRANSACTION READ ONLY`, then reads category/item records and aggregate/reference information. A separate static TypeScript AST parser reads literal `categorySeeds` from `apps/api/prisma/seed.ts` without importing or running it. Only IDs and aggregate statuses are read for quotation references; no customer names, contact data, event details or agreement documents are exported.

## 4. Current Food Inventory Counts

| Measure | Current result |
| --- | ---: |
| Food items | 627 |
| Active / inactive | 627 / 0 |
| Food categories including root | 34 |
| GENERAL items | 560 |
| SADYA items, including nested category | 67 |
| Other Food paths | 0 |
| Current item images / descriptions present | 479 / 50 |
| Exact-name duplicate groups | 27 |
| Normalized duplicate groups, this script's punctuation/case/whitespace rule | 27 |
| Expanded candidate groups / item rows | 28 / 59 |

The historical audit listed 619 seed entries, 627 Food rows, 27 exact groups, 29 normalized groups and eight nested SADYA rows. Current seed/item/exact/nested counts agree. The normalized count differs by two; the prior normalization implementation is not established here, so this is a comparison of definitions, not proof that records changed. Expanded candidate matching additionally includes explicit transliteration candidates and a conservative plural heuristic.

## 5. Current Category Hierarchy

Counts below are direct item counts; SADYA's total includes its nested child. Full IDs, images, order and subtree counts are in `food-category-tree.json` and `category-tree-flat.csv`.

```text
Food (0 direct; 627 total)
├─ GENERAL (0 direct; 560 total)
│  ├─ Welcome Drinks 41       ├─ Mocktails 16
│  ├─ Malabar Snacks 20       ├─ Starters 37
│  ├─ Salads 29               ├─ Soup 14
│  ├─ Breads 32               ├─ Rice Varieties 25
│  ├─ Noodles 5               ├─ Dum Biriyani 15
│  ├─ Mandhi 5                ├─ Mutton Dishes 20
│  ├─ Beef Dishes 21          ├─ Chicken Dishes 37
│  ├─ Duck Dishes 5           ├─ Pork Dishes 10
│  ├─ Fish Dishes 23          ├─ Prawns Dishes 12
│  ├─ Veg Dishes 28           ├─ Arabian Dishes 29
│  ├─ Tandoor Counter 6       ├─ Chaat & Live Counters 11
│  ├─ Evening Snacks 17       ├─ Special Thattukada 31
│  ├─ Sweets & Fruits 9       ├─ Desserts 23
│  ├─ Kids 5                  ├─ Hot Beverages 8
│  ├─ Herbal Tea 15           └─ Dosa Varieties 11
└─ SADYA (59 direct; 67 total)
   └─ SADYA (8 direct)
```

There are no empty Food categories. `SADYA` is the repeated category name, at different levels. The parent SADYA has both 59 direct items and one child, contrary to the current category/item creation rules (`categories.service.ts` and `items.service.ts`). `descendantItemCount` in the export is the entire subtree **including direct items**.

## 6. Seed versus Database Comparison

All 619 seed entries have an exact name and category-path match; there are no seed-only exact-path entries. Eight database-only exact-path rows occur under the nested SADYA and each has the same name at the direct SADYA path:

| Name | Nested item ID |
| --- | --- |
| Kichadi | `9a8fd645-154a-4e03-97a5-aedc38e1e4b1` |
| Kichadi (Pavakka / Bitter Gourd) | `2d1d7f84-1f39-4212-a8c6-768b285e5e73` |
| Madhura Pachadi | `8e1ab28a-60de-499e-81cb-a986d662b228` |
| Pachadi | `278fe5d7-d28c-460d-b078-7b53b293c903` |
| Pachadi (Beetroot) | `7b33c898-1dce-4d66-952b-ebab5a110527` |
| Pachadi (Pineapple) | `3f165ce1-f9a3-437a-865d-8315d149e88a` |
| Thoran | `cfb3cf50-c800-4971-9981-435a7e60af8f` |
| Thoran (Beans Poriyal) | `483294b3-a212-4066-a509-a1a78ec82579` |

The seed contains 19 exact duplicate-name groups across paths and 454 entries with images. All current Food rows are active; the seed's upsert sets active true. Exact path/name comparison cannot establish whether other records were historically renamed; `seed-database-comparison.csv` records matches and path differences without asserting a rename.

## 7. Duplicate Analysis

Candidate keys normalize case, Unicode, whitespace and punctuation; explicitly consider `vegetable/veg`, `parotta/porotta`, `mandhi/mandi`, `pazham pori/pazhampori`, `mutta mala/muttamala`, `banana fry/pazhampori`, and a conservative trailing-s rule. These rules find candidates only. The CSV contains every candidate's ID, name, category path, description, reference counts, suggested action, reasoning and confidence. Similar-name groups are marked ambiguous unless the raw names match; even an exact name match does not establish recipe equivalence.

For example, candidate group D008 contains `Banana Fry` in Evening Snacks (`d1ddc6d9-1207-4651-8463-efb2ed23592a`) and Starters (`19db43fa-8d30-42d1-babd-4f9925e2963c`), `Pazham Pori` (`4951bd18-dce8-4738-a3b3-f3f4aa2b4400`) and `Pazhampori` (`735ffa3a-fbee-486d-8359-7c640b3c683c`). The user's explanation supports considering them aliases, but recipe and canonical visibility still require approval.

## 8. Genuine Preparation Variants

Chicken versus vegetable momos, beef versus mutton Mandhi, and generic versus ingredient-specific Pachadi remain separate identities in the exports. Matching words are not sufficient evidence to merge different meats, ingredients, cooking methods or regional preparations. Existing descriptions are often absent, so ambiguous equivalence is left for business review.

## 9. SADYA Inventory Findings

The separate CSV contains all 67 rows: 59 directly under SADYA and eight in its duplicate-named child. The eight nested rows have same-name direct counterparts; no merge or move was performed. The intended future structure is `Food > SADYA > selectable dishes`, subject to compatibility and business approval. SADYA and GENERAL share names including Sambar, Parippu Vada and Kappa Mulaku Chutney.

## 10. GENERAL Inventory Findings

The GENERAL CSV contains all 560 rows across 30 leaf categories, including existing Mandhi, noodles, Arabian dishes, Mocktails, Starters and live-counter-related categories. It includes `Beef Mandhi`, `Mutton Mandhi`, `Schezwan Noodles`, chicken and veg momos, multiple mojitos and French Fries. These should not be added again under alternate spellings without review.

## 11. Proposed Category Classification

The mapping has one row for each current ID. It preserves the current name, suggests selected straightforward labels such as `Mandhi → Mandi & Arabic Rice`, `Dum Biriyani → Biriyani`, `Breads → Indian Breads` and `Noodles → Indo-Chinese`, and otherwise retains the current path for review. These are **unapproved suggestions**, not a final hierarchy. Separate business design is needed for breakfast, seafood, Arabic grills, fast food, desserts and categories that mix dishes with services. No extra nesting is proposed as a database change in this phase.

## 12. Cross-category Visibility

`cross-category-visibility.csv` lists the 59 candidate rows whose name group spans category paths. Examples include Sambar in SADYA and Special Thattukada; Parippu Vada in SADYA, Evening Snacks and Special Thattukada; and Chicken Tikka in Arabian Dishes and Tandoor Counter. A future canonical item may be visible in multiple browsing categories, but saved-menu membership, quotation-group membership and live-service compatibility are distinct relationships. Similar names do not automatically establish shared identity.

## 13. Dietary Classification Recommendations

The Item schema has no dietary field. The proposed mapping marks all items `UNKNOWN` pending recipe/ingredient review. Do not infer vegetarian, egg or non-vegetarian status solely from category; no vegan, allergen or gluten-free claims are made.

## 14. Live Counter and Service Candidates

The candidate CSV contains 52 records selected by counter/thattukada/chaat/tandoor category or explicit live/counter wording. Existing names include `Live Noodles Counter`, `Live Pasta Counter`, `Tea (Live)`, `Puttu (Live)` and `Filter Coffee (Live)`. A name or category does not prove whether a row is a dish, service or package. `proposed-live-counters.csv` separately lists service ideas for business review. Live Appam Counter means appam preparation only; curry is separate unless explicitly selected.

## 15. Existing Reference Analysis

Four items have saved-menu references: Alfahm Mandhi (`b29d2efc-bb12-44ce-8c93-85abddf489aa`), Beef Mandhi (`06ec7bb3-9c94-4cde-81a1-91f784f9a3f8`), Chicken Mandhi (`23d6c7d3-6f54-4ef2-9b78-306e3556eb25`) and Mutton Mandhi (`a9a45589-e405-47d8-9967-603a10944e6a`), one menu reference each. No current Food item has a quotation-item FK reference, including soft-deleted quotations, and no Food ID text was detected in stored agreement snapshot JSON. Snapshot matching is a text-mention heuristic, not a foreign key or proof that no historical textual name exists. Of the 627 items, 623 have neither menu nor quotation-item FK references; that is not a deletion recommendation.

No duplicate candidate row currently has an FK reference in this local dataset. `MenuItem` has a unique `(menuId,itemId)` constraint, so future remapping can collide if two candidates are already in the same menu; `MenuItem.item` uses `onDelete: Restrict`. `QuotationItem.item` uses `onDelete: SetNull`, while quotation row names and amounts are stored separately. Issued agreement revisions preserve snapshot/document content, but old agreements without revisions do not acquire historical immutability retroactively. Recheck all production references and JSON snapshots before any later reconciliation.

## 16. Customer Portal Compatibility

`categories.service.ts:findPublicTree` includes active items and excludes a hardcoded list of non-food root names. `customer/portal.tsx` traverses the tree, derives subcategory and leaf labels from paths, recognizes SADYA names, applies `isVegDish` heuristics, and uses item IDs in selection and request payloads. A canonical item appearing in multiple categories therefore needs a clear selection-identity policy to avoid duplicate charges or selection loss. Do not replace recipe-based dietary review with the existing heuristic.

## 17. Quotation Builder Compatibility

The admin quotation catalog picker receives a flattened category tree and uses IDs for selection; saved menu imports preserve item IDs and quotation-specific names. Secondary category visibility would need deduplicated identity-aware display and search. Existing free-text lines and immutable agreement revisions must remain readable if catalog IDs or names change.

## 18. Proposed New Dishes

`proposed-new-dishes.csv` distinguishes potential gaps from existing overlaps. Broasted chicken, burger and pizza have no direct-name match in this local inventory and are candidates for business review, not assumptions about actual offerings. Beef/Mutton Mandi, Schezwan noodles, momos, mojitos and French fries already have probable or exact counterparts; the CSV flags those overlaps. All suggestions require business approval. Live preparation ideas are in the separate proposed-counter CSV.

## 19. Business Decisions Required

Approve the canonical name and recipe equivalence for each duplicate group; choose primary and secondary visibility; confirm actual offered new dishes and preparation variants; classify ingredients/dietary status; define live-counter inclusions; decide handling of the nested SADYA category; and approve the reference-preserving reconciliation and rollback strategy. No merge is authorized by the candidate output.

## 20. Exported Artifact Paths

All files are in `E:\Thankam-Events\thankam_events\artifacts\phase-3a` and ignored from Git by the local `.gitignore`:

- `food-catalog-current.json`, `food-catalog-current.csv`, `food-category-tree.json`, `food-catalog-seed.json`.
- `food-duplicate-candidates.csv`, `sadya-inventory.csv`, `general-inventory.csv`, `food-catalog-proposed-mapping.csv`, `live-counter-candidates.csv`, `proposed-new-dishes.csv`.
- Additional review equivalents: `summary.csv`, `category-tree-flat.csv`, `seed-inventory.csv`, `proposed-classification.csv`, `cross-category-visibility.csv`, `reference-analysis.csv`, `business-review-required.csv`, `seed-database-comparison.csv`, `proposed-live-counters.csv`, and `food-analysis-summary.json`.

An XLSX workbook was not generated: the spreadsheet skill requires the workspace dependency loader and `@oai/artifact-tool`, but no such loader/tool was available in this session. The named CSVs provide the equivalent review tables without adding dependencies.

## 21. Inventory Completeness Verification

The read-only transaction exported 627 unique item IDs and 34 category nodes. Mapping IDs are unique and cover all 627 inventory IDs; every duplicate-candidate ID is present. SADYA 67 plus GENERAL 560 equals 627, with zero unexpected paths. JSON and CSV files were reopened and parsed, yielding 627 current/mapping rows, 619 seed rows, 67 SADYA rows, 560 GENERAL rows and 59 candidate rows. CSV is UTF-8 with BOM and quoted escaping for commas, quotes and line breaks. Item relations were inspected in `schema.prisma`; snapshot ID mentions were checked separately without exporting snapshot contents. No customer identity or event fields were queried for the exported reference analysis.

## 22. Recommended Phase 3B Architecture

After approval, separate canonical item identity, reviewed aliases, category visibility and service/counter relationships. Preserve current quote-row names/amounts and immutable agreement revisions. Plan ID mapping, menu uniqueness collision checks, historical behavior, rollback and audited changes before any migration. Decide dietary values only with reliable recipe evidence. This is a recommendation, not an implemented schema.

## 23. Final Git Status

Earlier uncommitted changes remain. Phase 3A added `apps/api/scripts/phase-3a-catalog.cjs`, `artifacts/phase-3a/.gitignore`, generated local ignored exports, and this report. Nothing was staged, reset, stashed or discarded; no migration was created or applied. See `git status --short` for the complete live list.
