# Thankam Events — Phase 3B.1 Naming and Aliases Report

## 1. Executive Summary

Implemented additive aliases on existing Item identities, automatic preservation of an old display name when an administrator renames an item, and alias search in the customer catalog, admin category/menu search and quotation picker. No review-package rename or alias was applied. The review package was found in the project root after a second check; its 627-row mapping produced a 28-row naming-only plan, all pending. Browser verification and comprehensive workflow integration remain outstanding.

## 2. Initial Git and Database State

The working tree already contained substantial unstaged and untracked prior-phase work; nothing was staged. The configured database was verified as PostgreSQL `localhost:5432/thankam_events`, with eight applied migrations. Before the new migration, a SHA-256 fingerprint of ordered Item, Category, MenuItem, QuotationItem and AgreementRevision rows was captured: `7ffd60c39dc7b6bada64a63079282f7d063612b1a1104defce39458d1ee867f1`. The ZIP review package was read; the separately mentioned `THANKAM-MASTER-FOOD-CATALOG.xlsx` was not found in the workspace and was not reviewed.

## 3. Approved Implementation Scope

This phase implements the approved naming-and-alias foundation only. The external package's moves, new dishes, dietary classifications, service changes and duplicate reconciliation were not applied. The package contains 40 duplicate candidate groups involving 87 source rows; they remain review candidates.

## 4. Final Alias Data Model

`apps/api/prisma/schema.prisma` adds `ItemAlias` with UUID, item ID, display alias, normalized alias and creation time. `(itemId, normalizedAlias)` is unique, but the same alias can belong to different items. An indexed normalized-alias field supports lookup; deleting an item cascades to its aliases. Item UUID and existing category relations remain unchanged.

## 5. Database Migration

Additive migration `20261212000000_item_aliases` was applied to the verified local database. Prisma validation and generation passed; migration status reports nine applied and up to date. No existing migration was modified. No alias rows were bulk-populated.

## 6. Search Normalization Rules

`item-name-normalization.ts` and the corresponding browser utility use NFKC Unicode normalization, lowercase, replacement of non-letter/non-number runs with spaces, trimming and whitespace collapsing. They do not automatically equate Mandhi with Mandi, transliterate words or infer recipes. Registered aliases supply those alternatives. Frontend and backend use matching rules, but are separate implementations because the existing frontend/backend builds have separate source roots; broader multilingual parity testing is still warranted.

## 7. Admin Alias Management

The existing Items edit dialog displays aliases and provides add/remove controls. Alias changes take effect immediately, independently of the item edit form. Existing JWT and administrator role guards protect writes. Blank, redundant and duplicate normalized aliases are rejected. A rename with a normalized-name conflict in the same category returns a conflict message.

## 8. Rename and Historical Alias Preservation

`ItemsService.update` performs the item rename and old-name alias insertion in one database transaction; item ID, category and other omitted fields are retained. If old and new names normalize identically, a redundant alias is not stored. A controlled late-failure test confirmed that alias insertion rolls back if the subsequent item update fails. Four referenced Mandhi records were renamed only inside a rolled-back test transaction and retained their UUIDs and saved-menu links.

## 9. Backend Search Changes

Authenticated item list/search retains active-item filtering, category filtering, pagination and sort, and adds normalized display-name and alias matching. Distinct items sharing an alias remain distinct results. Matching aliases use a relational `some` filter so one item is returned once. Normalized display-name candidates are obtained in one parameterized PostgreSQL query, not per-item queries. The B-tree alias index does not efficiently support arbitrary leading-wildcard substring search; current-scale performance has not been benchmarked.

## 10. Customer Portal Integration

The public category tree returns each active item's alias search terms; customer catalog filtering matches them and continues to select by item ID and display the current name. Customer request submission and dietary behavior were not redesigned. Browser and end-to-end customer request tests specific to aliases have not been executed.

## 11. Quotation Builder Integration

The category tree and fallback item list pass aliases to the quotation picker. The picker matches normalized aliases and continues to select by item ID. Existing saved quotation row names are not replaced by the catalog lookup. A frontend helper test covers distinct items sharing an alias; full builder and saved-menu import interactions have not been browser-tested.

## 12. Saved-menu Compatibility

The four locally referenced Alfahm, Beef, Chicken and Mutton Mandhi UUIDs and saved-menu links were checked during controlled renames inside a rollback-only PostgreSQL transaction. Menu retrieval reflected the temporary display names and the transaction was rolled back. No menu membership changed permanently. Actual browser menu import after an alias search remains unverified.

## 13. Historical Commercial Integrity

The alias service changes Item and ItemAlias only; it does not update quotation rows or agreement revisions. A rollback test retained a historical quotation row's original name and amount, and retained a controlled agreement snapshot, HTML, PDF bytes and checksum fields after a rename. The local database has zero existing agreement revisions, so there was no real issued local revision to compare. The pre/post fingerprint of all existing items, categories, menu links, quotation rows and agreement revisions was identical.

## 14. Duplicate Handling

No existing duplicate, nested SADYA row, category or active status was merged, removed, retired or changed. Different Item IDs can share aliases and appear as separate search results. Duplicate-dependent naming proposals remain blocked in the dry-run output until separately reviewed.

## 15. Naming-only Review Mapping

`artifacts/phase-3b1/food-naming-review.csv` contains 28 rows extracted from proposed name changes and alias suggestions in the provided package. All 28 have `PENDING` review status: 15 are duplicate-dependent, including two also flagged for a prospective same-category collision; 10 are naming-convention suggestions and three explicitly require business confirmation. No collision with a currently stored exact name was detected. The plan includes original item/category IDs and paths, reference counts, aliases, actions and reasons. Category moves and other out-of-scope recommendations are excluded.

## 16. Dry-run Reconciliation Utility

`apps/api/scripts/phase-3b1-naming.py` only reads the package, Phase 3A baseline and verified local database inside a read-only transaction. With no arguments it validates and prints each planned change and findings; `--prepare` creates the review CSV and refuses to overwrite an existing one unless `--replace` is explicitly provided. It detects missing IDs, inventory/name/category drift, changed reference counts or reference-identity fingerprints, invalid or redundant aliases, name collisions, duplicate-dependent changes, pending approval and already-applied names. It contains no apply operation. Four unit tests cover missing/stale/current and proposed collision/duplicate cases, reference/category drift, duplicate aliases, repeat handling and no in-memory mutation; full database drift scenarios are not exhaustively tested.

## 17. API Contract Changes

Existing item search/list/detail and category-tree responses now include alias objects. Authenticated admin endpoints `POST /items/:id/aliases` with `{ "alias": "..." }` and `DELETE /items/:id/aliases/:aliasId` manage aliases. Duplicate normalized aliases for an item return conflict; blank or redundant aliases return bad request. The existing item PATCH automatically preserves the old name on a successful rename.

## 18. Files Created and Modified

Backend: schema and new migration; item normalization utility, alias DTO, controller and service; category tree includes; alias tests; `scripts/phase-3b1-naming.py` and its tests. Frontend: item/category types and services; admin items, categories, menus and quotation picker; customer portal/menu types; frontend normalization; quotation picker helper tests and TypeScript configuration for explicit `.ts` imports. Created the naming review CSV and this report. Earlier working-tree changes were retained.

## 19. Automated Test Results

- Item alias normalization, atomic late failure, rollback identity/search/reference and four Mandhi saved-menu tests: **4 passed**.
- Actual local HTTP test with real JWT and roles guards: **1 passed** (unauthorized 401, non-admin 403, admin 201; service mocked).
- Frontend builder helpers: **3 passed**, including shared aliases returning two distinct IDs.
- Naming dry-run unit tests: **4 passed**.
- Existing quotation pricing/state/controller suite: **14 passed**; existing lifecycle, integrity, persistence and renderer suite: **10 passed**.
- Not all requested alias-specific customer submission, conversion, menu-import, pagination boundary, snapshot or end-to-end API cases have dedicated tests. Existing workflow tests provide regression evidence but do not establish browser behavior.

## 20. TypeScript and Build Results

API and frontend no-emit TypeScript checks passed. Normal API build failed with Windows `EPERM` writing files under `apps/api/dist` and `apps/api/tsconfig.build.tsbuildinfo`; normal frontend build failed writing `apps/web/tsconfig.app.tsbuildinfo` and `tsconfig.node.tsbuildinfo`. API temporary-output compilation and Vite temporary-output bundling with `--configLoader runner` passed; these are not normal build successes. Vite reported a large-chunk warning. `git diff --check` passed with line-ending warnings.

## 21. Browser Verification

No browser automation tool was available. Manual checklist: on a local test item, add/remove multiple aliases; attempt blank, duplicate and same-name aliases; rename it and search by the old name; test a same-category naming conflict; search from customer catalog and quotation picker at desktop/mobile sizes; verify two matching IDs remain independently selectable; import a saved menu and verify historical quote/agreement documents. Use test data or separately approved changes only.

## 22. Inventory Preservation Verification

After migration and tests the database contains 627 Food items in 34 Food categories, 660 items overall, four MenuItem records, 14 QuotationItem records, 50 categories, zero AgreementRevision records and zero ItemAlias records. The post-run fingerprint of existing Item, Category, MenuItem, QuotationItem and AgreementRevision rows equals the pre-migration fingerprint `7ffd60c39dc7b6bada64a63079282f7d063612b1a1104defce39458d1ee867f1`. Therefore no existing catalog names, categories, active statuses or relationships were modified by this implementation or its cleaned-up tests.

## 23. Remaining Blockers

Browser verification, full API/workflow coverage, multilingual normalization parity and search performance benchmarking remain outstanding. Normal production builds are blocked by the Windows write-permission errors above. The local database has no issued agreement revision to validate beyond controlled fixtures. The dry-run utility has no write/apply mode by design.

## 24. Decisions Requiring Business Approval

Review and approve each proposed name and alias, especially the 15 duplicate-dependent rows and the three explicitly ambiguous rows. Approve any later reconciliation separately; a naming policy approval does not approve merges, moves, item retirement or new offerings.

## 25. Exported Artifact Paths

- `E:\Thankam-Events\thankam_events\artifacts\phase-3b1\food-naming-review.csv`.
- Review input: `E:\Thankam-Events\thankam_events\THANKAM-CATALOG-REVIEW-PACKAGE.zip`.
- Dry-run source: `E:\Thankam-Events\thankam_events\apps\api\scripts\phase-3b1-naming.py`.

Run the read-only validator from `apps/api` with `python scripts/phase-3b1-naming.py`. All proposals remain pending.

## 26. Recommended Next Phase

Review the naming-only CSV, resolve duplicate-dependent cases and approve individual changes. Complete browser and integration verification before considering a separate, explicitly authorized naming operation. Do not proceed to broader reconciliation automatically.

## 27. Final Git Status

Prior uncommitted work remains. This phase added the additive alias migration, implementation, tests, dry-run utility, ignored local review artifact and this report; modified frontend/backend catalog paths are unstaged. No reset, stash, bulk rename, seed, production deployment or permanent test-customer creation occurred. See `git status --short` for the complete live list.
