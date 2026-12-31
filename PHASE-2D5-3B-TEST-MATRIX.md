# Phase 2D.5.3B — Test Matrix

- **Focused Suite (`agreement-snapshot-v2.test.ts`):** `5/5` passed:
  1. `B-06 & B-05`: Fixture A (`₹58,275`) V1 compatibility + Fixtures B (`₹56,175`), C (`₹2,44,125`), D (`₹61,000`), and restored original Fixture E (`Q-2030-SAMPLE-WEDDING`, `₹4,31,550`) full `assert.deepEqual(adapted.presentation, proj)` preservation + complete verifiable envelope/canonical/presentation exports.
  2. `B-01`: `NOT_CHECKED`, `PARTIALLY_VERIFIED`, `VERIFIED`, 4 context mismatch rejections, and historical V1 `UNAVAILABLE_HISTORICAL` handling.
  3. `B-02 & B-03`: `15/15` semantic & terms negative tests with **recalculated valid SHA-256** checksums, plus `EXPLICIT_APPROVED_TERMS` Unicode/whitespace preservation.
  4. `B-04 & B-07`: `7` unsafe-input canonicalization/boundary rejections, `9` exact stored-payload tamper checks (original checksum retained), key-reordering pass, 7-level privacy checks, and HTML/PDF artifact integrity checks.
  5. Rollback-only PostgreSQL `AgreementRevision` JSONB round-trip verifying `SNAPSHOT_CHECKSUM_VERIFIED`, `contextVerification.status === 'VERIFIED'`, and identical `payloadSha256`.
- **Full Regression Suite:** `86` passed, `0` failed, `0` skipped, `0` cancelled across `23` test files (`node -r ts-node/register --test --test-concurrency=1`).
- **Builds:** `apps/api` (`npx tsc -p tsconfig.build.json --noEmit`, `npm run build`) and `apps/web` (`npx tsc -p tsconfig.app.json --noEmit`, `npm run build`) exited `0`.
