# PHASE 2D.5.3 — CHECKPOINT E.3: PRESERVATION & TEST SUMMARY

## 1. Automated Regression Suite (`26` Files, `103 / 103` Passed)

Command: `cd apps/api; node -r ts-node/register --test --test-concurrency=1 <26 test files>`

- **Total test files:** 26
- **Total test cases:** 103
- **Passed:** 103
- **Failed:** 0
- **Skipped / Cancelled:** 0
- **Total duration:** 262881.19 ms

Evidence file: [E3-regression-test-results.json](file:///e:/Thankam-Events/thankam_events/artifacts/phase-2d5-3e3/verification/E3-regression-test-results.json)

## 2. TypeScript & Production Builds

| Check | Directory | Result | Evidence |
| --- | --- | --- | --- |
| `npx tsc -p tsconfig.build.json --noEmit` | `apps/api` | Passed (exit `0`) | [E3-build-and-typecheck-results.json](file:///e:/Thankam-Events/thankam_events/artifacts/phase-2d5-3e3/verification/E3-build-and-typecheck-results.json) |
| `npm run build` (`prisma generate && nest build`) | `apps/api` | Passed (exit `0`) | [E3-build-and-typecheck-results.json](file:///e:/Thankam-Events/thankam_events/artifacts/phase-2d5-3e3/verification/E3-build-and-typecheck-results.json) |
| `npx tsc --noEmit` | `apps/web` | Passed (exit `0`) | [E3-build-and-typecheck-results.json](file:///e:/Thankam-Events/thankam_events/artifacts/phase-2d5-3e3/verification/E3-build-and-typecheck-results.json) |
| `npm run build` (`tsc -b && vite build`) | `apps/web` | Passed (exit `0`) | [E3-build-and-typecheck-results.json](file:///e:/Thankam-Events/thankam_events/artifacts/phase-2d5-3e3/verification/E3-build-and-typecheck-results.json) |

## 3. Repository, Artifact & Database Preservation

- **Database preservation:** [E3-database-preservation-comparison.json](file:///e:/Thankam-Events/thankam_events/artifacts/phase-2d5-3e3/verification/E3-database-preservation-comparison.json) confirms `migrationsMatch: true` (11 migrations), `countsMatch: true`, `lifecycleDistributionMatch: true`, and `allFingerprintsExactMatch: true` across all 9 SHA-256 table fingerprints.
- **Accepted artifacts preservation:** [E3-accepted-artifact-preservation-comparison.json](file:///e:/Thankam-Events/thankam_events/artifacts/phase-2d5-3e3/verification/E3-accepted-artifact-preservation-comparison.json) confirms all 152 Phase 2D.5.3 C & D files are byte-for-byte identical (`mismatchCount: 0`).
- **Source & diff preservation:** [E3-source-preservation-comparison.json](file:///e:/Thankam-Events/thankam_events/artifacts/phase-2d5-3e3/verification/E3-source-preservation-comparison.json) and [E3-scoped-diff-manifest.json](file:///e:/Thankam-Events/thankam_events/artifacts/phase-2d5-3e3/verification/E3-scoped-diff-manifest.json) confirm `0` unexpected edits and exact preservation of all 18 schema, integrity, snapshot, and renderer files.
