# E2 Supporting Report — Regression, Builds & Performance Benchmarks

Evidence files: [existing-regression-test-results.json](file:///e:/Thankam-Events/thankam_events/artifacts/phase-2d5-3e2/verification/existing-regression-test-results.json), [unique-test-inventory.json](file:///e:/Thankam-Events/thankam_events/artifacts/phase-2d5-3e2/verification/unique-test-inventory.json), [build-and-typecheck-results.json](file:///e:/Thankam-Events/thankam_events/artifacts/phase-2d5-3e2/verification/build-and-typecheck-results.json), [integrity-performance-results.json](file:///e:/Thankam-Events/thankam_events/artifacts/phase-2d5-3e2/verification/integrity-performance-results.json).

## 1. Sequential Regression Suite (`99/99` Passed)
Executed sequentially via `node -r ts-node/register --test --test-concurrency=1` across `26` active test files:
- **Existing unique tests:** `95` passed (`25` files, preserving Fixtures A `₹58,275`, B `₹56,175`, C `₹244,125`, D `₹61,000`, E `₹431,550`, V1/V2 snapshots, service details, HTML `70` negative scenarios, PDF `80` negative scenarios).
- **New E.2 unique tests:** `4` passed (`1` file, covering `23` lifecycle cases, `300` policy matrix cases, `8` fixtures, `8` negative sensitivity cases).
- **Total:** `99` passed, `0` failed, `0` skipped, `0` cancelled. (Excluded obsolete `approved-seed.test.ts` and `approved-naming-*.test.ts` per prior baseline.)

## 2. Typechecks & Production Builds
- `apps/api`: `npx tsc -p tsconfig.build.json --noEmit` (`4.03s`, exit `0`) and `npm run build` (`7.34s`, exit `0`).
- `apps/web`: `npx tsc -p tsconfig.app.json --noEmit` (`14.38s`, exit `0`) and `npm run build` (`37.99s`, exit `0`).
- *Caveat:* Application TypeScript configs checked; obsolete root scripts referencing removed `Item.basePrice` remain excluded.

## 3. Local Performance & Capacity Observations (`win32`, Node `v24.12.0`, 15 iters)
- `small_v1_accepted` (`5.3 KiB` JSON, `64 KiB` PDF): `RETRIEVE_HTML` median `0.112 ms`, `RETRIEVE_PDF` median `0.154 ms`.
- `normal_v2_initiated_1mb_pdf` (`1.72 MB` JSON, `1.73 MB` HTML, `1.13 MB` PDF): `RETRIEVE_HTML` median `45.316 ms`, `RETRIEVE_PDF` median `45.766 ms`, `ACCEPT_AGREEMENT` median `44.924 ms` (max `73.496 ms`).
- `large_v2_accepted_500_dishes_2mb_pdf` (`1.77 MB` JSON, `2.10 MB` PDF): `RETRIEVE_HTML` median `44.177 ms`, `RETRIEVE_PDF` median `56.454 ms`.
- `near_capacity_v2_3000_dishes` (`2.04 MB` JSON, `2.10 MB` PDF): `RETRIEVE_HTML` median `95.208 ms` (max `114.057 ms`), `RETRIEVE_PDF` median `96.264 ms` (max `110.635 ms`), `ACCEPT_AGREEMENT` median `91.410 ms` (max `116.058 ms`).
- *Transaction Implication for E.4:* Sub-120ms local canonicalization + hashing supports executing V2 + HTML + PDF verification cleanly inside interactive PostgreSQL `$transaction` boundaries in E.4 without long lock holds (not a production SLA guarantee).
