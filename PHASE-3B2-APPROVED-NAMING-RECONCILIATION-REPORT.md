# Phase 3B.2 — Approved naming reconciliation

## 1. Executive summary

The ten expressly approved dish names were persistently reconciled on the verified local development database in one transaction. Each retained its UUID and acquired its former name as a searchable alias. No Food items or categories were created, removed or moved. This is a local implementation and reconciliation, not a production deployment or a production-readiness claim.

## 2. Explicit business authorization

The Phase 3B.2 request authorized precisely the ten IDs and name changes below, their historical aliases, supporting implementation, and local verification. Other proposals and category changes remain outside the authorization.

## 3. Initial Git state

The checkout contained extensive pre-existing modified and untracked work from earlier phases, including quotation, category, item and frontend changes, migrations, reports and artifacts. None was reset or stashed. The reconciliation was built on top of that work. Git also reported that its user-level ignore file could not be accessed.

## 4. Verified database environment

The configured connection and database-reported identity were checked before writes: PostgreSQL `localhost:5432`, database `thankam_events`, schema `public`. Prisma reported nine applied migrations and an up-to-date schema. No migration was introduced in this phase.

## 5. Pre-operation database baseline

The read-only snapshot contained 627 Food items, all active, in 34 Food categories; 660 catalog items, 50 total categories, 4 MenuItem rows, 14 QuotationItem rows, 4 quotations, 0 AgreementRevision rows and 0 ItemAlias rows. Counts match the previously reported baseline. The baseline records complete target-item fields and deterministic fingerprints for all items, categories, aliases, saved-menu relationships, quotation items, quotations and agreement revisions. No customer personal information or document bodies are exported.

## 6. Approved naming manifest

`artifacts/phase-3b2/approved-naming-manifest.json` and `.csv` contain exactly ten approved UUIDs, source and destination names, historical aliases, category IDs and paths, status, action and reference information. The execution code has an independent fixed allowlist and rejects altered or additional entries.

## 7. Deferred naming proposals

The other 18 proposals are preserved in `artifacts/phase-3b2/deferred-naming-proposals.csv`: 15 depend on duplicate decisions and three concern live-preparation names. The nested SADYA duplicates and the `Mandhi` category remain unchanged.

## 8. Seed consistency implementation

`apps/api/prisma/approved-naming.ts` and `approved-seed.ts` add a narrow mapping for the ten reviewed category paths and source names. Fresh seed runs create the approved names with their historical aliases; legacy rows retain identity; already-standardized rows do not recreate old names; aliases are reused. Coexisting old and new rows cause an error rather than a merge. Unrelated seed entries retain their existing processing. The source seed literals remain historical, but the narrowly scoped helper resolves them to the approved names at execution. Isolated fixture tests passed; the main seed was not run against the local database.

## 9. Reconciliation utility

`apps/api/scripts/approved-naming-reconcile.ts` defaults to read-only behavior, validates the exact allowlist and local database, and uses the existing item service for rename and alias logic. Apply uses a serializable transaction, locks target rows, and revalidates state and invariants before commit. From `apps/api`:

```powershell
npx ts-node scripts/approved-naming-reconcile.ts --dry-run --manifest ..\..\artifacts\phase-3b2\approved-naming-manifest.json
npx ts-node scripts/approved-naming-reconcile.ts --apply --manifest ..\..\artifacts\phase-3b2\approved-naming-manifest.json
npx ts-node scripts/approved-naming-verify.ts
```

Use `--apply` only for the explicitly authorized manifest and verified local target. It is not a general-purpose catalog mutation tool.

## 10. Dry-run results

Before execution, all ten were READY and none blocked; the preserved `naming-dry-run-initial.json` and `.csv` record this result. The post-operation dry run classified all ten ALREADY_APPLIED. Validation checks identity, category path, name and normalized conflicts, alias consistency and expected references. It rejects partial or stale states.

## 11. Transactional execution results

All ten were newly APPLIED, none previously applied. The transaction verified all catalog and relationship invariants before commit. A deliberately failed mid-batch rollback-only transaction test confirmed that earlier test changes were not persisted.

## 12. Actual before-and-after naming table

| Original name and historical alias | Current display name | Item UUID |
|---|---|---|
| Veg Biriyani | Vegetable Biriyani | bc4ee8b3-144f-43ba-9487-c356b327478a |
| Alfahm Mandhi | Alfahm Mandi | b29d2efc-bb12-44ce-8c93-85abddf489aa |
| Beef Mandhi | Beef Mandi | 06ec7bb3-9c94-4cde-81a1-91f784f9a3f8 |
| Chicken Mandhi | Chicken Mandi | 23d6c7d3-6f54-4ef2-9b78-306e3556eb25 |
| Fish Mandhi | Fish Mandi | 53bfff5d-c044-45b5-9500-b2b19a00e7b3 |
| Mutton Mandhi | Mutton Mandi | a9a45589-e405-47d8-9967-603a10944e6a |
| Veg Noodles | Vegetable Noodles | b934a18c-a9ab-4612-8849-dd814baba5d0 |
| Veg Fried Rice | Vegetable Fried Rice | 1782c2f6-95bf-44f4-9ee7-d702ef4c6525 |
| Veg Momos | Vegetable Momos | 1d5641a2-9ab9-4d2c-ac2a-5e9f1b43c591 |
| Aviyal | Avial | b2a02d50-b83e-4123-83c6-1a81ad046380 |

## 13. Historical alias creation

Ten aliases were created, one per renamed item; the result and rollback manifests record their IDs. No other aliases were added. Existing category assignments, active status, descriptions, units and images were preserved.

## 14. Search verification

Fifty backend item-service queries checked each approved display name, historical name, case variants and supported punctuation/whitespace normalization, preserving the original UUID and current name. The public catalog tree contained all ten items and their historical aliases. Quotation-picker helper tests exercised all ten actual exported name/alias fixtures; existing tests verify distinct matching IDs remain distinct and duplicate matches do not duplicate an item. These are service/helper tests, not interactive browser verification. Admin category selection and saved-menu selection need the manual browser checks below.

## 15. Saved-menu relationship verification

Alfahm, Beef, Chicken and Mutton Mandi retain the four original saved-menu references and item UUIDs. All MenuItem rows and their relationships match their pre-operation fingerprints. Tests cover saved references and quotation picker behavior; actual interactive menu retrieval and import remain in the manual checklist.

## 16. Historical commercial integrity verification

Complete before/after fingerprints of the 14 quotation items and four quotation records matched, including stored names, references, pricing, totals, versions and acceptance fields. AgreementRevision fingerprints matched, but the local database contains zero historical agreement revisions, so preservation of an actual issued local agreement could not be observed. Controlled lifecycle, snapshot and renderer fixtures passed; they do not replace verification with an existing issued agreement.

## 17. Inventory preservation verification

Transaction-wide comparison confirmed all 660 item IDs and all 50 categories remained; only the ten authorized item names and their normal update metadata changed. No Food or non-food items were created, deleted, moved or deactivated; no category, image, unit, description, unrelated item name or unrelated alias changed. The final inventory remains 627 active Food items and 34 Food categories. Relationship and commercial fingerprints remain unchanged.

## 18. Idempotence verification

The subsequent dry run returned ten ALREADY_APPLIED results. A second explicit apply returned `All ten ALREADY_APPLIED; no write transaction performed.` A subsequent full fingerprint verification matched the committed state, including timestamps, aliases, relationships and commercial records.

## 19. Rollback preparation

`naming-rollback-manifest.json` records original and applied names, UUIDs, created alias IDs, pre-existing aliases, expected post-state and seed changes. The conditional inverse helper checks current state and aliases before restoring the name and removing only the alias created by this operation; it bypasses automatic rename alias creation to avoid introducing an inverse alias. A rollback-only transaction tested the inverse and stale-state rejection, then rolled back. No persistent rollback was executed; a future rollback must be separately authorized and should address the seed mapping too.

## 20. Files created and modified

Phase-specific files include `apps/api/prisma/approved-naming.ts`, `approved-seed.ts`, `approved-seed.test.ts`, `apps/api/scripts/approved-naming-{reconcile,rollback,verify}.ts` and their reconciliation, rollback and transaction tests, `apps/web/approved-naming-search.test.ts`, the Phase 3B.2 artifacts and this report. `apps/api/prisma/seed.ts` was narrowly updated, and the existing item alias tests were adapted to accept the now-approved names. Earlier unrelated working-tree changes were retained.

## 21. Automated test results

- Naming, manifest, seed, alias HTTP, rollback and transaction suites: 13 passed.
- Quotation pricing, lifecycle, concurrency, integrity, persistence and renderer suites: 18 passed. The combined fixture retained the expected ₹58,275 total.
- Frontend quotation helper and approved-name fixture tests: 4 passed.
- Backend post-verification: 50 search queries, ten public catalog entries and four saved-menu references verified.

Controlled tests used isolated or rollback-only data; they did not send real notifications. Search was checked through services and helpers; no end-to-end browser result is claimed.

## 22. TypeScript and build results

API `npx tsc --noEmit --incremental false -p tsconfig.build.json` and web `npx tsc --noEmit --incremental false -p tsconfig.app.json` passed. `npx prisma validate`, `npx prisma migrate status` and `git diff --check` passed (Git emitted line-ending warnings). The normal API `npm run build` failed with TS5033 / EPERM when writing files under `apps/api/dist`, e.g. `apps/api/dist/modules/categories/categories.service.js`, and `apps/api/tsconfig.build.tsbuildinfo`. The normal frontend `npm run build` failed with TS5033 / EPERM for `apps/web/tsconfig.app.tsbuildinfo` and `apps/web/tsconfig.node.tsbuildinfo`. API compilation and Vite frontend bundling to temporary output directories both succeeded as supplementary checks; these are not successful normal builds. Vite reported an existing large-chunk warning.

## 23. Browser verification

Interactive browser automation was unavailable. Manual QA remains: on desktop and mobile, inspect the ten admin display names and edit-dialog aliases; search `Mandhi`/`Mandi` and `Aviyal`/`Avial`; select the results in category management, saved menus, customer catalog and quotation builder; import a saved menu; inspect an existing quotation for unchanged stored names. Confirm category filtering, pagination and active/non-food behavior in the actual UI.

## 24. Remaining blockers

The Windows build-output permission errors and the interactive browser QA remain unresolved. No existing local issued agreement was available for historical agreement verification. Production configuration, deployment and production data have not been checked.

## 25. Exported artifact paths

All files are under `artifacts/phase-3b2/`: `approved-naming-manifest.json` / `.csv`, `pre-operation-baseline.json`, `naming-dry-run-initial.json` / `.csv`, `naming-dry-run-report.json` / `.csv`, `naming-reconciliation-result.json` / `.csv`, `naming-rollback-manifest.json`, `inventory-verification.json`, `deferred-naming-proposals.csv`, and `search-fixtures.json`. The data exports are ignored by Git to avoid accidental publication. Phase 3B.1 review artifacts remain intact.

## 26. Recommended next phase

Complete the manual checks and resolve normal-build permissions. Any subsequent duplicate, category or live-counter work requires its own reviewed scope and authorization. No subsequent phase was started.

## 27. Final Git status

The checkout remains dirty with pre-existing and Phase 3B.2 modified/untracked files; nothing was staged, reset or stashed. See `git status --short` for the current full list. Local review CSV/JSON exports are intentionally ignored.
