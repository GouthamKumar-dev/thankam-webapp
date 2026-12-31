# Thankam Events — Phase 2B.2 Commercial Integrity Report

## 1. Executive Summary

Implemented versioned customer responses and database-backed agreement revisions containing saved commercial data, issued HTML and PDF bytes, and SHA-256 checksums. Existing mixed-pricing guards remain. The implementation passes controlled and rollback-only checks but Phase 2B.2 should not be considered fully verified: a true concurrent-transaction race test, browser review, and verification of all legacy and API scenarios remain outstanding.

## 2. Initial Git and Database State

All prior work was uncommitted: 23 tracked modifications plus numerous untracked prior-phase files and migrations; nothing was staged. The configured PostgreSQL database was confirmed as `localhost:5432/thankam_events` before any migration. Seven migrations were initially applied. No existing records were deleted or truncated; no seed or notification was run.

## 3. Existing Architecture Findings

Agreement lifecycle state was stored on `Quotation`; no revision table existed. Customer agreement HTML/PDF was generated in the browser using live data. Backend PDF and HTML were generated using current quotation, catalog and company values. The existing upload service handles public image/video uploads and is unsuitable for private contractual artifacts.

## 4. Chosen Commercial Versioning Design

`Quotation.commercialVersion` identifies commercial content, starting at 1. `reviewVersion` is a separate customer-review token, also starting at 1, and changes for content changes and relevant status transitions. Conditional writes retain `updatedAt` as a second concurrency check. See `apps/api/src/modules/quotations/quotations.service.ts:308`.

## 5. Commercial Mutation Inventory

Admin updates and eligible customer-request edits share `update`. Customer response notes are recorded through a separate response operation; notification email lookup no longer writes a customer email back to the quotation. The commercial comparison covers customer/contact data, event data, menu, notes, terms, template style, discount, extra charges, GST, and ordered item/group/service details. Notes are treated as commercial because they appear in customer documents. Existing status and request-status operations alter the review token, not commercial content. Duplication creates an independent quotation.

## 6. Version Increment and Issuance Rules

A changed set of commercial fields increments each version once in the same Prisma nested update as the changed rows and totals. No-op updates do not increment. Status/request-status transitions invalidate prior review tokens even without a content change; reissuing a previously quoted request therefore invalidates an old review. A direct database change outside the application is not automatically versioned.

## 7. Customer Quotation Response Protection

The authenticated portal response requires `reviewVersion`; missing values fail DTO validation and stale values return HTTP 409 with `STALE_QUOTATION`. The write also checks current review version, `QUOTED` status, `updatedAt` and non-deleted state. A competing write that loses the conditional update gets `STALE_REVIEW`. Ownership is verified by the existing customer portal lookup.

## 8. Frontend Stale-Review Handling

The quotation response dialog captures the review token when opened; a 409 closes it, refreshes the displayed details and asks for another explicit response. Agreement response requires opening the issued agreement first and submits the identity returned with that exact HTML. A 409 clears the reviewed identity and refreshes without automatic acceptance. Browser behavior has not been tested.

## 9. Agreement Snapshot Architecture

`AgreementRevision` is an append-only application record per issuance with a UUID, quotation and commercial version, schema-versioned JSON, company details, quotation fields, normalized ordered presentation, issuance time, HTML, PDF and checksums. Creation of the revision and update of the active agreement pointer are one nested database write after successful rendering. A rejected revision remains in the table when the existing re-initiation workflow creates a new one; accepted agreements cannot be re-initiated. The database does not enforce append-only behavior against privileged direct SQL.

## 10. Final Prisma Schema Changes

`apps/api/prisma/schema.prisma:156` adds quotation commercial/review versions, current and accepted agreement identities, accepted commercial version, accepting phone and accepted HTML checksum. `AgreementRevision` at line 206 stores snapshot JSON, `html`, `htmlSha256`, `pdf` bytea, `pdfSha256`, issuance timestamp and parent quotation reference.

## 11. Migration and Legacy Compatibility

Additive migration `20261211000000_commercial_integrity` was applied only to the verified local database; `prisma migrate status` reports eight applied and up to date. Historical quotation versions default to 1. Existing agreements have no revision and are not claimed to be immutable: customer agreement HTML/PDF and acceptance require a verified revision; legacy records remain stored and admin legacy rendering remains available. No historical snapshots were fabricated. Local historical agreement counts were not established.

## 12. Agreement Document Storage and Checksum Strategy

The database privately stores exact issued UTF-8 HTML and PDF bytes, plus SHA-256 for each. Customer agreement view uses stored HTML; customer/admin PDF download and agreement email attachment use stored PDF once issued. Acceptance records the HTML checksum because that is the document the customer is required to open. The PDF is a separately generated existing template; equivalence of its legal wording to the HTML has not been independently verified. HTML may reference external image URLs, so stored HTML bytes alone do not freeze external image content. Database backup, access control and retention are operational requirements.

Custom PDF uploads at agreement initiation are temporarily rejected because the existing custom attachment is not the HTML document reviewed and cannot safely be represented as the same accepted artifact. This is a functional restriction requiring a supported workflow and business decision before re-enabling.

## 13. Agreement Acceptance Protection

The customer submits an `agreementId`; the backend verifies authorized ownership, active ID, revision ownership and commercial version, finalized quotation and initiated agreement. One conditional write records acceptance timestamp, ID, version, normalized phone and issued HTML hash. Subsequent acceptance or rejection cannot downgrade the accepted agreement. Legacy agreements without a revision cannot be accepted under a fabricated identity.

## 14. Transaction and Concurrency Protection

Quote and agreement responses use conditional single-row writes including the previously read `updatedAt` and their relevant version, status and identity. A stale request or competing update must fail its predicate. Initiation stores the revision and status atomically as one Prisma nested write; rendering failure occurs before publication. A rollback-only test exercised sequential duplicate acceptance and stale versions. An attempted simultaneous test inside one interactive transaction caused both operations to fail when a conditional write aborted that transaction; this is not a valid independent-transaction race test, which remains outstanding.

## 15. Catalog and Template Independence Tests

In a rollback-only local PostgreSQL transaction a test item was created as `Banana Fry`, used for an issued agreement, and renamed to `Pazhampori (Banana Fry)`. Company branding was changed in the test and the renderer was replaced with a throwing stub to simulate template change. Retrieved HTML remained byte-for-byte identical and the retrieved PDF hash still matched the issued PDF. No business catalog record was altered. Actual template-file modifications and externally referenced image changes were not tested.

## 16. Quotation Duplication Behavior

The existing duplicate path creates a new quotation through `create`; it receives version 1 and null active/accepted revision metadata. A rollback-only test checked that the new quotation does not inherit agreement identity or acceptance.

## 17. API Contract Changes

Portal quotation responses now require `{ "action": "ACCEPT", "reviewVersion": 2 }` (plus `reason` for decline). Agreement acceptance requires `{ "agreementId": "<issued-uuid>" }`; rejection also requires `reason`. The authorized agreement HTML endpoint returns `{ "html": "...", "agreementId": "<issued-uuid>" }`. Missing version or ID fails DTO validation; previously deployed clients must be updated together with the API. Example conflict shape from the implemented exception: `{ "code": "STALE_QUOTATION", "message": "This quotation has been updated. Please review the latest details before responding." }`; actual HTTP envelope depends on global exception handling and was not captured through a running server.

## 18. Files Created and Modified

Modified: `apps/api/prisma/schema.prisma`, quotation service, public controller, quotation-response and agreement-rejection DTOs, quotation state test; `apps/web/src/features/customer-portal/customer-portal.service.ts`, customer tracking and agreement pages. Created: migration `20261211000000_commercial_integrity/migration.sql`, `agreement-snapshot.ts`, `dto/respond-agreement.dto.ts`, `quotation-integrity.test.ts`, and this report. Other pre-existing changes were preserved.

## 19. Automated Tests and Results

- New integrity test: 2 passed, including combined snapshot and one rollback-only PostgreSQL lifecycle test.
- Existing pricing/state/controller suite: 14 passed.
- Existing renderer suite: 5 passed.
- Existing rollback-only mixed-pricing persistence suite: 1 passed.
- Tested stale/missing review version at service level, wrong customer, snapshot hashes, stale agreement ID, catalog and template changes, accepted metadata, duplicate response and accepted agreement protections. HTTP DTO validation, actual simultaneous transactions, frontend conflict behavior, failed document storage, every alternate mutation, all legacy cases, and delivery transport integration still need dedicated tests.

## 20. Combined Quotation Regression Results

The controlled snapshot test preserves the five ordered sections, fixed-group basis and included snacks, taxable amount ₹55,500 and total ₹58,275. Existing renderer and rollback-only persistence tests retain the combined fixture. Production mixed-pricing guards were not bypassed to initiate it.

## 21. Build and TypeScript Verification

Prisma validation and client generation passed. API and frontend no-emit TypeScript checks passed. API compilation to a temporary directory passed. Both normal API and frontend builds failed with Windows `EPERM` writing existing `dist` or `tsbuildinfo` files; they are not successful normal builds. `git diff --check` passed with line-ending warnings. Browser/visual verification remains unavailable.

## 22. Compatibility Guards Retained

The server's `assertDocumentCompatible` checks remain for fixed and multiple groups, including portal agreement HTML, downloads, responses and notifications. Existing frontend `requiresNewPresentation` checks remain. Lifecycle and customer authorization checks remain in place. This work does not authorize their removal.

## 23. Remaining Issues and Blockers

Independent concurrent-transaction tests, complete authorization/API validation tests, all mutation-path and legacy scenarios, UI tests and visual document inspection remain. HTML and PDF agreement templates need contractual equivalence review; linked HTML assets are mutable. Revision immutability is enforced by application paths, not database privilege separation or a trigger. A revised quotation's commercial values are protected while initiated/accepted, but privileged direct database writes can circumvent these application guards. Custom PDF issuance is restricted as described above.

## 24. Decisions Requiring Business Approval

Decide how a customer should review and accept an administrator-supplied PDF and whether the existing HTML and PDF agreement templates should contain identical contractual clauses. Review the pre-existing agreement clauses and company branding. Decide handling of historical agreements with no preserved issued artifact.

## 25. Phase 2B.3 Recommendations

Complete independent concurrent transactions, HTTP authorization and lifecycle tests; test reissue and all customer conversion paths; align agreement templates and freeze referenced assets; restore a safe custom-document workflow if approved; visually verify documents and builds. Only then consider removing mixed-pricing compatibility guards.

## 26. Final Git Status

Earlier modifications and untracked work remain; the files listed above were added or changed for Phase 2B.2. Nothing was staged, reset, stashed or discarded. Run `git status --short` for the complete current list.
