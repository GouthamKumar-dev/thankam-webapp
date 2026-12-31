# Phase 2D.2 — Verification matrix

| Test | Result and scope |
|---|---|
| `node -r ts-node/register --test ...quotation-sections.test.ts ...quotation-structured-persistence.test.ts ...quotation-structured-http.test.ts` | 9 passed: four unit tests, four PostgreSQL integration tests, one HTTP guard test with a mocked service. |
| Structured PostgreSQL fixture | ₹56,175 after save, reload, heading rename, item movement, presentation reordering, unsectioning and duplication; line IDs stable on update, duplicate IDs and pricing-group IDs remapped. Test transaction rolled back. |
| Structured integrity | Real PostgreSQL test rejected foreign/unknown item and section IDs, duplicate IDs, unsafe empty section replacement, stale timestamps and disabled feature gate. Empty section removal, explicit reassignment, explicit line removal and two lines referencing one catalog item were exercised. |
| Atomic rollback | A foreign-key failure after quote and section writes left zero fictional quotation rows. |
| Concurrency | Two independent PostgreSQL connections: simultaneous heading edits, price versus heading, section removal versus assignment, and competing item moves each produced one success and one 409. Test quotes were deleted. |
| Version and issuance | Integration test checked version increment, no-op stability, stale update rejection and service-level blocks on structured preview/PDF/finalization/initiation/acceptance. HTTP test checks JWT and ADMIN role with mocked service; it is not end-to-end authorization coverage for every endpoint. |
| Existing quotation suite | 26 existing tests passed in the final regression run, including the ₹58,275 database fixture, lifecycle, concurrency, persistence, renderer and compatibility checks. The expanded structured suite ran separately. |
| Existing alias suite | 5 passed, including real guard test and rollback-only catalog checks. |
| Existing portal HTTP/presentation tests | 2 passed; HTTP service behavior is mocked. |
| Database preservation | Sanitized before/after hashes of Item, Category, ItemAlias, MenuItem, QuotationItem, Quotation and AgreementRevision match. 627 active Food items, 10 aliases and four existing quotations remain. No actual historical agreement revision was present. |
| TypeScript / Prisma | API and web no-emit checks passed; Prisma schema validated, client generated and local migration status reports all 10 migrations applied. |
| Normal builds | API and web failed with existing TS5033/EPERM output-file errors. Temporary API compilation and Vite bundling succeeded separately. |
| Browser / visual PDF | Not performed. Complete desktop/mobile editing, saved-menu import, customer tracking/acceptance, all document paths and multipage visual checks in later phase. |

Tests use fictional test data and no real notifications. The control group rollback fixture and controlled issued-agreement tests do not replace testing against an existing local issued agreement; none existed. The evidence in `artifacts/phase-2d2` is local and Git-ignored.
