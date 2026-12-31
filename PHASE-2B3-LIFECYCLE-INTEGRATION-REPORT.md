# Thankam Events — Phase 2B.3 Lifecycle Integration Report

> **Resumption update:** The sections immediately below supersede the earlier interruption-era statuses where they differ. Previous sections remain as the historical record of where work stopped.

## Resumption: completed implementation and verification

- The builder now explicitly moves a requested individual item into a per-person or fixed-price group while retaining its name and optional catalog reference. Its label explains that the individual charge is removed; no rate is assigned automatically. Items may remain individual and services remain independent. Browser interaction is not yet verified.
- The blanket fixed/multiple-group rejection was replaced with a check for ambiguous groups (missing/duplicate group IDs, orphan children or invalid group modes). Authorization, lifecycle, commercial-version and immutable-revision checks remain. Typed customer previews use saved server HTML/PDF and the agreement breakdown uses the issued revision's presentation.
- A rollback-only database test executes the combined fixture through create, edit, reload, preview, PDF, request issuance, stale-version rejection, customer acceptance, agreement initiation and acceptance, preserved download and duplication **without overriding the production guard**. It confirms the ₹58,275 total and PDF checksum. A second rollback-only test creates an actual customer request with both catalog and custom dishes, converts them to a group, saves and reloads contact, event and source data. This is service integration, not a browser test.
- Independent PostgreSQL connections tested competing quotation responses, quotation update versus acceptance, agreement initiation versus update, agreement acceptance versus rejection, and simultaneous agreement acceptance. They use deterministic barriers and narrowly scoped fictional-record cleanup. Stale agreement IDs and document-generation failure are also exercised. Storage-write failure and a broader stress test remain untested.
- An actual local Nest HTTP test exercises the real customer JWT guard and DTO validation for quotation and agreement responses and the agreement PDF endpoint, including 401, 400, 404, 409 and successful responses. The service is mocked for this HTTP test, including its ownership and stale checks; real cross-customer ownership and stale version are separately checked in database/service tests. Full admin and document endpoint integration against the real service remains untested.
- Six fictional sample documents were generated under `artifacts/phase-2b3/`: `combined-quotation.html`, `combined-quotation.pdf`, `issued-agreement.html`, `issued-agreement.pdf`, `large-menu-quotation.pdf`, and `large-menu-agreement.pdf`. The issued agreement came from a stored revision inside a rolled-back transaction, and retrieved PDF bytes matched its SHA-256. The large-menu samples are generated directly, not issued revisions. Generated files are local and have not been committed.
- Previous interruption's automated approval-review usage limit was resolved for this resumed work. The previously blocked builder edit is now implemented.
- Current test counts: 4 lifecycle/concurrency/HTTP tests, 14 pricing/state/controller tests, and 7 renderer/integrity tests passed. Prisma validation and migration status passed. API and frontend no-emit TypeScript checks passed. Normal `npm run build` failed on both apps with Windows `EPERM` writing `apps/api/dist`, `apps/api/tsconfig.build.tsbuildinfo`, and frontend `tsconfig.app.tsbuildinfo` / `tsconfig.node.tsbuildinfo`. API compilation to `%TEMP%/thankam-phase2b3-api` passed; a temporary-output Vite build also failed at `apps/web/node_modules/.vite-temp` with `EPERM`. `git diff --check` passed with line-ending warnings.
- Exact sample directory: `E:\Thankam-Events\thankam_events\artifacts\phase-2b3`. The directory's `.gitignore` excludes generated HTML and PDF binaries. No source catalog, seed, existing migration or production deployment was changed.

### Current lifecycle matrix

| Pricing | Saved rendering | Issuance / response | Agreement revision | Verification |
| --- | --- | --- | --- | --- |
| Individual item | Implemented | Implemented | Implemented | Existing renderer, integrity and race tests |
| Per-person group | Implemented | Implemented | Implemented | Included in combined lifecycle test |
| Fixed group | Implemented | Implemented | Implemented | Included in combined lifecycle test |
| Multiple groups and mixed pricing | Implemented | Implemented | Implemented | Rollback-only service lifecycle; browser and full HTTP verification pending |

**Readiness:** Core service integration is working in the controlled lifecycle, but do not treat this as production-ready or start Phase 2C until the remaining full API authorization, browser interaction, visual document and normal build checks are addressed. Legacy agreements without preserved revisions and custom PDF issuance remain separately restricted.

## 1. Executive Summary

**Incomplete.** A combined quotation passed an internal, rollback-only backend lifecycle test with the temporary compatibility guard disabled only on the test instance. New customer-facing integration uses saved server HTML for typed quotation previews and retrieves the issued agreement presentation from the preserved revision. Two real two-connection race scenarios passed. Production mixed-pricing guards remain in place. Automatic approval review did not complete an attempted customer-request conversion edit because the account hit its usage limit; the requested end-to-end integration and verification remain unfinished.

## 2. Initial Git and Database State

The working tree contained many unstaged and untracked earlier-phase changes; nothing was staged. They were preserved. `prisma migrate status` identified local PostgreSQL `localhost:5432/thankam_events`, with all eight migrations applied. No migration or seed was run during this phase.

## 3. Compatibility Guard Inventory

`apps/api/src/modules/quotations/quotations.service.ts` calls `assertDocumentCompatible` for finalization, request issuance, saved quotation and agreement HTML, initiation, customer responses, downloads and email. It rejects fixed groups or more than one group because earlier renderers were incompatible. `apps/web/src/features/quotations/presentation-compatibility.ts` originally selected legacy browser presentation for single-group and simple typed cases and blocked complex previews.

## 4. Guards Removed and Retained

No backend compatibility, lifecycle, authorization, version or snapshot guard was removed. The frontend selector was changed so every typed quotation uses normalized presentation instead of the legacy single-per-person interpretation. Typed customer preview now requests saved backend HTML. Since backend guards remain, complex quotations are still blocked in normal use; this is not a completed guard removal.

## 5. Admin Quotation Workflow Results

**Partially tested.** The combined fixture was created, edited, reloaded, rendered and duplicated in a rollback-only service test with notifications mocked. The guard was disabled only on that test object. Actual browser interactions and normal guarded mixed-pricing issuance are not verified.

## 6. Customer Quotation Workflow Results

**Implemented but not fully verified.** Added authenticated `GET /portal/quotations/my/:id/html` and a typed quotation preview that uses saved server HTML and server PDF download. Typed breakdowns use the normalized presentation. No HTTP integration or browser test has run, and complex quotations remain blocked by the backend guard.

## 7. Customer Request Conversion Results

**Blocked/incomplete.** The existing builder loads untyped request rows without saving on open. It lacks a direct way to move a requested custom or catalog dish into an existing pricing group while retaining it. An attempted edit to add explicit assignment was not executed because automatic approval review could not complete after the usage limit was reached. Full request conversion is not verified.

## 8. Agreement Lifecycle Results

**Partially tested.** The controlled combined service fixture exercised initiation, snapshot, authorized HTML/PDF retrieval and acceptance with the test-only guard override. The customer agreement page now requests the issued revision's presentation instead of using the live quotation presentation for typed agreements. This source integration has passed TypeScript checks but has not been verified in a browser.

## 9. Immutable Document Verification

The controlled lifecycle test checked the stored PDF SHA-256 against authorized retrieval and checked that issued HTML remained unchanged after acceptance. Earlier Phase 2B.2 tests cover stored HTML checksum and controlled catalog/template changes. The existing PDF and HTML templates may contain different legal wording, and HTML may reference mutable external images.

## 10. Independent Concurrency Test Results

`quotation-concurrency.test.ts` uses two independent Prisma clients against the verified local database, a uniquely identified fictional record, deterministic read barriers, mocked notifications and cleanup restricted to that record. One automated test passed: competing quotation acceptance/decline and competing agreement acceptance/rejection each produced exactly one successful response. The requested update-versus-acceptance, two simultaneous acceptances, issuance-versus-update, stale revision and failed storage races remain untested.

## 11. Legacy Quotation Compatibility

Existing renderer tests cover basic untyped rows and mixed typed/untyped rows. Other requested historical per-person, orphan, inactive and missing-catalog scenarios have not been exhaustively verified in this phase. Legacy compatibility must be reviewed before guard removal.

## 12. Legacy Agreement Compatibility

Prior-phase behavior remains: an agreement without a preserved revision cannot be accepted through the protected path. Customer retrieval of historical issued agreements without revisions is restricted; accepted/rejected historical readability still needs a business-approved implementation. No historical snapshot was fabricated.

## 13. Custom PDF Support Status

**Deferred.** The prior restriction remains because the attachment was not necessarily the same document reviewed by the customer. A safe issuance and review workflow needs separate work.

## 14. Duplication and Saved-Menu Regression

The controlled combined lifecycle test verified duplicated pricing/order and no inherited active agreement. Saved-menu duplication was verified by the prior rollback-only persistence test; it was not rerun specifically as part of the new controlled lifecycle test.

## 15. API Integration and Authorization Tests

The new portal HTML endpoint retains the customer authentication guard and owner lookup. Existing service tests check wrong-customer access and stale tokens. No actual HTTP endpoint or admin authorization integration test has been executed for this phase.

## 16. Renderer Integration Matrix

| Path | Status | Evidence / limit |
| --- | --- | --- |
| Admin quotation HTML/PDF | Implemented, controlled test | Mixed guard overridden only in test |
| Customer typed quotation view | Implemented, not browser verified | Saved presentation and server HTML; backend mixed guard retained |
| Admin/customer agreement HTML/PDF | Implemented, controlled test | Issued revision bytes; backend mixed guard retained |
| Customer response | Partially tested | Service and two-connection race; no HTTP/browser test |
| Email attachment | Not verified end-to-end | Notification transport mocked |

## 17. Combined Quotation Fixture Results

The controlled test retained the five required ordered sections and ₹58,275 total, issued and retrieved an agreement, checked the PDF hash, accepted the revision, and duplicated the quotation. It did not execute the normal production mixed-pricing path because the guard is retained.

## 18. Browser and Visual PDF Verification

Not performed. Browser automation and visual PDF tooling were not available in the prior phase and were not exercised here. Manual checklist: verify admin conversion and saved preview; customer quotation and agreement review/response; stale conflict behavior; desktop, tablet and mobile layout; PDF page breaks, clipping, totals and legal terms.

## 19. Generated Sample Documents and Paths

No new Phase 2B.3 sample artifacts were generated. The earlier fictional Phase 2B.1 samples are documented in `PHASE-2B1-RENDERER-REPORT.md`; they are not claimed as issued Phase 2B.3 agreement artifacts.

## 20. Database and Migration Impact

No schema migration or business record change was made. The independent concurrency test created one identifiable fictional quotation and removed only its own revisions, rows and quotation in cleanup. The combined lifecycle test rolled back its changes.

## 21. Automated Test Counts and Results

- New controlled combined lifecycle: 1 passed with the test-only compatibility override.
- New independent two-connection test: 1 passed, covering two competing-response scenarios.
- Existing pricing/state/controller suite: 14 passed.
- Existing renderer and integrity suites: 7 passed together (5 renderer and 2 integrity tests).
- Prisma schema validation and migration status passed; `git diff --check` passed with line-ending warnings.

## 22. Build and TypeScript Verification

API and frontend no-emit TypeScript checks passed after the customer integration changes. Normal API and frontend builds were not rerun in this phase; the Phase 2B.2 report records prior Windows `EPERM` failures. No production build success is claimed.

## 23. Files Created and Modified

Created `apps/api/src/modules/quotations/quotation-lifecycle.test.ts`, `quotation-concurrency.test.ts`, and this report. Modified quotation service and portal controller, customer portal API client, customer tracking and agreement pages, and frontend presentation selector. All prior work remains in the working tree.

## 24. Remaining Blockers

Complete explicit request-to-group assignment, remaining independent race cases, HTTP authorization and lifecycle tests, legacy agreement policy, browser/visual tests and sample artifacts. Verify each guard's affected paths before removal. Automatic approval review failed to complete the attempted builder edit because of the account usage limit; it was not a determination that the action was unsafe.

## 25. Decisions Requiring Business Approval

Decide how to present historical accepted agreements without preserved revisions, how customers should review and accept a custom PDF, and whether HTML and PDF agreement terms must be identical.

## 26. Phase 2C Recommendations

Do not proceed to Food catalog replacement until Phase 2B.3 integration and verification are complete.

## 27. Final Git Status

Prior uncommitted work remains; the Phase 2B.3 files listed above are additionally modified or untracked. Nothing was staged, reset, stashed or discarded.

## Lifecycle Matrix Before Resumption (Historical)

| Pricing | Draft / direct renderer | Normal issuance | Customer response / agreement | Verification |
| --- | --- | --- | --- | --- |
| Individual item | Existing path | Available subject to lifecycle | Existing guarded path | Prior tests; no new HTTP/browser test |
| One per-person group | Existing path | Available subject to lifecycle | Existing guarded path | Prior tests; no new HTTP/browser test |
| Fixed group | Controlled direct rendering | Blocked by compatibility guard | Blocked by compatibility guard | Not end-to-end |
| Multiple groups / combined | Controlled rollback-only lifecycle passed | Blocked by compatibility guard | Blocked by compatibility guard | No production or browser test |
