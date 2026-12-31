# Phase 2D.3 — Test matrix

| Check | Result |
|---|---|
| Frontend model and existing picker tests | 13 passed: serialization, identity mapping, section unassignment, hierarchy validation, pricing estimate, menu collision checks, unchanged field omission, alias search and the actual review ordering helper. These are unit tests, not browser tests. |
| Frontend serializer against backend and PostgreSQL | 1 passed using fictional ₹56,175 fixture. DTO validation, create, reload, remap IDs, presentation moves, second save and duplication ran inside a rolled-back transaction. Saved and duplicated heading and item sequences were checked with the same review helper. React interaction was not exercised. |
| Backend structured, pricing, lifecycle, renderer and alias regression suite | 33 passed, including real ADMIN/STAFF capability HTTP guards with a mocked service, concurrency and rollback tests. Existing ₹58,275 fixture passed. |
| TypeScript, Prisma and Git checks | API/frontend no-emit TypeScript, Prisma schema validation, local migration status and `git diff --check` passed; Git emitted line-ending warnings. |
| Builds | Normal API and frontend builds failed with TS5033 / EPERM in the established output paths. Temporary API compilation and Vite bundling succeeded. |
| Browser and screenshots | Attempted: normal Vite start hit EPERM in `.vite-temp`; runner loader started Vite, but headless Chrome exited with an unusable GPU process. No authenticated desktop/mobile interaction or screenshots. Manual QA remains required. |
| Inventory comparison | Post-test counts and pre-existing-field fingerprints all match the initial inventory. |
| Review ordering | Corrected and tested for root, child, direct item, unsectioned, moved, promoted, empty and tie-order cases without mutating source state. |

All automated fixture data was fictional. Tests with a mocked service do not establish end-to-end browser or comprehensive authorization coverage.
