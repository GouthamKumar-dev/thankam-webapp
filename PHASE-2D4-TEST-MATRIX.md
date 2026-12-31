# Phase 2D.4 — Test matrix

| Check | Actual result |
|---|---|
| Backend quotation, pricing, lifecycle, renderer, catalog/alias, HTTP and service suite | 42 passed in the combined regression run. HTTP guard tests use real JWT/role guards with mocked service behavior; they are not complete end-to-end authorization coverage. |
| Final targeted service/security tests | 9 passed after the final validation changes, including 3 guarded HTTP tests, 3 PostgreSQL persistence/concurrency/rollback tests and 3 validation/projection unit tests. |
| Frontend model and existing picker tests | 14 passed. These do not exercise the React editor in a browser. |
| Frontend serializer to PostgreSQL | 1 passed using the ₹56,175 fictional fixture with stage and Thattukada details and duplicate private-note omission. |
| Pricing fixtures | ₹58,275 existing mixed quote; ₹56,175 structured quote; ₹244,125 complete event all passed in PostgreSQL-backed tests. |
| Private notes | Fictional marker excluded from explicit customer and agreement snapshot projections; ADMIN/STAFF guarded HTTP read behavior checked. Actual historical issued agreement verification was unavailable because there are zero local revisions. |
| Data | Existing counts and pre-existing-field fingerprints matched; isolated test rows were rolled back or deleted. |
| Prisma and types | Schema validation and migration status passed; client generation succeeded. API and frontend no-emit checks passed. |
| Browser | Attempted, but headless Chrome failed with `GPU process isn't usable`; no authenticated desktop/mobile interaction or screenshots were obtained. |
| Builds | Normal API/frontend builds failed with TS5033/EPERM in the existing output locations. Temporary-output compilation and bundling are supplementary checks; see report. |

Final evidence completion: the affected PostgreSQL persistence and service-details test files passed all 6 tests. The ?244,125 fixture, stable identity, duplication, projections, rollback and concurrency checks passed. The ?56,175 integration test was not modified or rerun during this evidence-only completion. Sanitized create/update, reload, duplicate and leakage JSON exports are in `artifacts/phase-2d4/`; see `sanitization.md` for capture boundaries. JSON parsing and privacy checks passed, and the post-test database baseline matched. Browser QA and normal builds remain release blockers.
