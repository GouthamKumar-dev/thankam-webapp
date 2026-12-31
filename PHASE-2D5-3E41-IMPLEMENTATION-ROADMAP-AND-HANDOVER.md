# PHASE 2D.5.3 — E.4.1: IMPLEMENTATION ROADMAP AND HANDOVER

## 1. Stage-by-Stage Plan (E.4.2 – E.4.6)

| Stage | Scope & Deliverable | Depends On | Stop Condition |
| --- | --- | --- | --- |
| **E.4.2** | Fix `E2-OBS-08` in [agreement-revision-integrity.ts](file:///e:/Thankam-Events/thankam_events/apps/api/src/modules/quotations/agreement-revision-integrity.ts) (`inv.isComplete === true` required in `validateInventory`/candidate check) + pure unit tests proving incomplete inventory fails closed | E.4.1 | Pure candidate tests & regression pass; runtime mutation paths untouched |
| **E.4.3** | Harden `initiateAgreement()` with trusted candidate context, external render + `VERIFY_NEW_ISSUANCE` check, atomic `RepeatableRead` revalidation + full `WHERE` predicates, committed-revision notification binding | E.4.2 | Initiation tests & builds pass; acceptance/rejection/deletion untouched |
| **E.4.4** | Upgrade `acceptMyPortalAgreement` / `rejectMyPortalAgreement` (`ACCEPT_AGREEMENT` / `REJECT_AGREEMENT` + `RepeatableRead` revalidation, `E-BP-02`), add `commercialVersion` to DTOs & frontend viewer contract | E.4.2 | Positive, negative & corrupted V1/V2 accept/reject tests pass; deletion untouched |
| **E.4.5** | Block `ACCEPTED` soft deletion in `remove()` (`HTTP 409`, `E-BP-04`), fix `manuallySendQuotationEmail()` non-mutating alternate-email & verified PDF (`E-BP-05`), guard `updateCustomerRequestStatus` / `setStatus` | E.4.4 | Deletion & alternate-email tests pass; regression & preservation verified |
| **E.4.6** | Multi-connection PostgreSQL concurrency suite (`RACE-01`..`RACE-18`), verified fixture cleanup, full sequential regression baseline, complete E.4 closeout package | E.4.3, E.4.4, E.4.5 | Complete concurrency, regression, build & preservation evidence accepted |

## 2. Business Clarification Escalations (Section 34)

1. **Client transition policy for `commercialVersion` in `accept`/`reject` DTOs:**
   - *Current:* Global `ValidationPipe` (`forbidNonWhitelisted: true`) rejects unknown fields; current DTOs have only `agreementId` (plus `reason`).
   - *Question:* Should E.4.4 require `commercialVersion` strictly on day one (`400 BadRequest` for stale clients) or accept a transitional optional header/field cleanly?
   - *Recommendation:* Require `commercialVersion: number` on `RespondAgreementDto` and `RejectAgreementDto` alongside coordinated frontend `agreement.tsx` & `customer-portal.service.ts` update (`myAgreementHtml` returns `commercialVersion`). Making it optional silently weakens stale-version guarantees.

2. **Admin legacy PDF endpoints (`GET :id/pdf-data`, `GET :id/pdf`, `GET :id/print-html`) role policy (`E-BP-03`):**
   - *Current:* Only `@Roles(Role.ADMIN)` protects `:id/agreement-pdf` and `:id/agreement-html`; quotation PDF/print-HTML routes remain open to `Role.STAFF`.
   - *Recommendation:* Retain current separation (`ADMIN` for agreements, existing quotation roles unchanged) unless `STAFF` should also be restricted from quotation PDFs.

3. **Admin client-side `pdfBase64` generation in [customer-requests.tsx](file:///e:/Thankam-Events/thankam_events/apps/web/src/pages/admin/customer-requests.tsx#L1203):**
   - *Current:* Admin portal request page sends client `pdfBase64`, which server `initiateAgreement()` rejects (`400`).
   - *Recommendation:* Remove client-side PDF attachment generation from `onSendAgreement` in `customer-requests.tsx` when server-authoritative initiation is wired in E.4.3/E.4.4.

4. **Private operational note updates after `FINALIZED` / `ACCEPTED`:**
   - *Current:* Both `QuotationsService.update()` and `writeStructured()` reject ALL updates (including `privateOperationalNotes`) once `FINALIZED`, `INITIATED`, or `ACCEPTED`.
   - *Recommendation:* Preserve full `ACCEPTED` immutability during E.4 (`commercial` + `scope`), keeping post-acceptance operational edits out of E.4 unless separately approved.

5. **Status of `updateCustomerRequestStatus` when `agreementStatus === ACCEPTED`:**
   - *Recommendation:* Block changing `requestStatus` or incrementing `reviewVersion` once an agreement is `ACCEPTED` (during E.4.5).

6. **Manual recovery of historical corrupted/missing agreements (`E-BP-06`):**
   - *Confirmed:* Remains strictly out of scope for E.4 (`fail closed 409` cleanly); any recovery workflow requires separate future approval.
