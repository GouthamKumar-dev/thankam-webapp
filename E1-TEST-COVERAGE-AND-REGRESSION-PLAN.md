# E1 Supporting Audit — Existing Test Coverage & Proposed E.5 Regression Plan

## 1. Existing Test Baseline (`25` Active Files / `95` Tests — Not Executed in E.1)

Machine-readable inventories: [existing-test-coverage-inventory.json](file:///e:/Thankam-Events/thankam_events/artifacts/phase-2d5-3e1/verification/existing-test-coverage-inventory.json) and [future-regression-test-plan.json](file:///e:/Thankam-Events/thankam_events/artifacts/phase-2d5-3e1/verification/future-regression-test-plan.json).

- **Verified Pure/Isolated Helpers (`agreement-snapshot-v2.test.ts`):** `5` tests covering V1 compatibility, V2 canonicalization/checksums, `RevisionContext` states, HTML/PDF integrity helpers, and 1 rollback-only PostgreSQL JSONB test.
- **Renderer Suites:** `agreement-structured-html-renderer.test.ts` (`4` tests, `70` negative HTML scenarios) and `agreement-structured-pdf-renderer.test.ts` (`5` tests, `80` negative PDF scenarios, `15` sample documents).
- **Lifecycle Suites:** `quotation-integrity.test.ts` (`2` tests, rollback-only), `quotation-lifecycle.test.ts` (`2` tests, rollback-only), `quotation-concurrency.test.ts` (`1` test, competing accept/reject & initiate/edit using cleanup rows), `quotation-http.test.ts` (`1` HTTP guard test with mocked service), `quotation-state.test.ts` (`6` unit tests).

## 2. Identified Coverage Gaps & Proposed E.5 Rollback-Only Regression Plan

Existing suites do not test corrupted DB `AgreementRevision` retrieval rejection, corrupted revision acceptance blocking, missing-original historical failure vs draft preview, `acceptedAgreementId` selection when `ACCEPTED`, or blocking `remove()`/`send-email` email mutations on `ACCEPTED` agreements.

Checkpoint **E.5** will add `29` controlled rollback-only PostgreSQL and fictional-fixture regression scenarios covering valid V1/V2 retrieval, byte preservation across catalog/company edits, missing/corrupted HTML/PDF/checksum/snapshot rejections, revision-context mismatch, cross-customer isolation (`404`), stale ID/version `409`s, competing acceptance/rejection/initiation concurrency, rejected revision retention + re-initiation UUID creation, accepted-agreement locking, non-mutation of `AgreementRevision` on acceptance, tx rollback on integrity failure, post-commit notification gating, and default-off structured issuance preservation.
