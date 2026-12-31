# Phase 2D.5.1 — Test Matrix

## 1. Non-Overlapping Regression Suite (`64` unique tests passed, `0` failed, `0` skipped)

Executed sequentially via `node -r ts-node/register --test` in `apps/api`:

| Test File | Scope | Notes |
|---|---|---|
| `src/modules/quotations/quotation-customer-presentation.test.ts` | Projection contract, 4 pricing fixtures, edge cases, packages, legacy, service scope, privacy, catalog independence (PG), ordering, perf | 14 tests (incl. rollback-only PG tests for ₹61,000 & catalog mutation) |
| `src/modules/quotations/quotation-pricing.test.ts` | Pricing rules, rounding, adjustments, GST | Included in 64-test run |
| `src/modules/quotations/quotation-state.test.ts` | Lifecycle state & concurrency guards | Included in 64-test run |
| `src/modules/quotations/quotation-presentation-controller.test.ts` | Admin/customer detail parity | Included in 64-test run |
| `src/modules/quotations/quotation-renderer.test.ts` | Actual HTML & PDF renderers, multi-page PDF, legacy/mixed | Included in 64-test run |
| `src/modules/quotations/quotation-sections.test.ts` | Section hierarchy & validation | Included in 64-test run |
| `src/modules/quotations/service-details.test.ts` | Service details normalization & private-note exclusion | Included in 64-test run |
| `src/modules/quotations/quotation-integrity.test.ts` | Agreement snapshot & immutable revision integrity (PG rollback) | Included in 64-test run |
| `src/modules/quotations/quotation-lifecycle.test.ts` | Draft, issue, response, agreement, duplicate, request conversion | Included in 64-test run |
| `src/modules/quotations/quotation-structured-http.test.ts` | JWT + ADMIN guards, default-off capability, private notes | Guarded/mocked HTTP |
| `src/modules/quotations/quotation-http.test.ts` | Portal customer auth & review identity | Guarded/mocked HTTP |
| `src/modules/quotations/quotation-persistence.test.ts` | Transactional create/update/duplicate (₹58,275) | PG rollback/cleanup |
| `src/modules/quotations/quotation-structured-persistence.test.ts` | Structured persistence & concurrent edits (PG) | 4 tests |
| `src/modules/quotations/quotation-concurrency.test.ts` | Concurrent quotation/agreement responses (PG) | Included in 64-test run |
| `src/modules/quotations/quotation-builder-update.test.ts` | Builder update timestamp forwarding | Included in 64-test run |
| `src/modules/quotations/service-details-persistence.test.ts` | Complete event ₹244,125, private-only update, duplication (PG rollback) | Included in 64-test run |
| `scripts/phase-2d3-frontend-contract.test.ts` | Frontend serialization ₹56,175 (PG) | Included in 64-test run |
| `src/modules/items/item-aliases.test.ts` | Item alias normalization & rollback | Included in 64-test run |
| `src/modules/items/item-alias-http.test.ts` | Alias HTTP JWT + ADMIN guard | Included in 64-test run |
| **Total (Unique)** | **All 19 files (`64` passed, `0` failed, `0` skipped)** | **Single sequential run** |

## 2. Pricing Fixtures Verified

- **₹58,275** (Legacy mixed pricing): Passed in `quotation-customer-presentation.test.ts` and `quotation-persistence.test.ts`.
- **₹56,175** (Structured quotation, PostgreSQL): Passed in `scripts/phase-2d3-frontend-contract.test.ts`.
- **₹244,125** (Complete event quotation, PostgreSQL rollback): Passed in `service-details-persistence.test.ts`.
- **₹61,000** (Multiple commercial packages, in-memory + PostgreSQL rollback): Passed in `quotation-customer-presentation.test.ts`.

## 3. TypeScript & Build Verification

- `apps/api`: `npx tsc -p tsconfig.build.json --noEmit` (**PASS**), `npm run build` (**PASS**), `npx tsc --noEmit` (**FAIL** — 7 pre-existing `basePrice` errors in 4 inactive `scripts/*.ts` files).
- `apps/web`: `npx tsc -p tsconfig.app.json --noEmit` (**PASS**), `npm run build` (**PASS**).
- `apps/api`: `npx prisma migrate status` (**PASS** — 11 migrations current).
