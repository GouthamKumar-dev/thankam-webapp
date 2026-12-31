# PHASE 2D.5.3 — E.4.3+ TO E.4.4 ACCEPTANCE AND REJECTION HANDOVER

## 1. Established Protected Initiation Contract
`POST /quotations/:id/agreement/initiate` -> [QuotationsService.initiateAgreement](file:///e:/Thankam-Events/thankam_events/apps/api/src/modules/quotations/quotations.service.ts#L1301-L1399) enforces `RepeatableRead` authoritative capture, detached single-source candidate verification (`VERIFY_NEW_ISSUANCE`), strict `Serializable` transactional revalidation and atomic persistence (`Quotation.update` + `AgreementRevision.create`), narrow `P2002` identity collision handling, and isolated post-commit notifications bound to `persisted.agreementId`. Client-side `pdfBase64` initiation submission remains removed ([customer-requests.tsx](file:///e:/Thankam-Events/thankam_events/apps/web/src/pages/admin/customer-requests.tsx)).

## 2. E.4.4 Scope & Mandatory Requirements (Deferred — Not Started)
1. **Customer Response DTO & Frontend Contract (`E4-BC-01`):**
   - Update [respond-agreement.dto.ts](file:///e:/Thankam-Events/thankam_events/apps/api/src/modules/quotations/dto/respond-agreement.dto.ts) (`RespondAgreementDto`) and [reject-agreement.dto.ts](file:///e:/Thankam-Events/thankam_events/apps/api/src/modules/quotations/dto/reject-agreement.dto.ts) (`RejectAgreementDto`) to require both `agreementId` and `commercialVersion` (missing/invalid -> HTTP 400; stale identity/version -> HTTP 409).
   - Return `commercialVersion` from `GET /portal/quotations/my/:id/agreement-html` and update [agreement.tsx](file:///e:/Thankam-Events/thankam_events/apps/web/src/pages/customer/agreement.tsx) after DTO coordination under `ValidationPipe({ forbidNonWhitelisted: true })`.
2. **Integrity & Transactional Revalidation for `ACCEPT_AGREEMENT` & `REJECT_AGREEMENT`:**
   - Execute inside `RepeatableRead` capture + `Serializable` persistence requiring `$transaction` capability (consistent with E43-FIND-02).
   - Enforce normalized phone ownership + `CUSTOMER_PORTAL` source + `isDeleted: false` before any integrity diagnostic.
   - Invoke `evaluateAgreementOperationIntegrity` (`ACCEPT_AGREEMENT` / `REJECT_AGREEMENT`) verifying applicable snapshot + recalculated HTML SHA-256 + recalculated PDF SHA-256 (`E-BP-02` fail-closed rejection).
   - Preserve historical V1 snapshot compatibility without inventing payload checksums; enforce full V2 revision-bound verification; set `acceptedDocumentSha256` from verified `htmlSha256` without mutating issued revision artifacts; keep `REJECTED` revisions immutable; bind `AGREEMENT_ACCEPTED` email via `EMAIL_PDF`.
3. **Retained Release Blockers & Later Stages:**
   - `E.4.5`: `ACCEPTED` deletion lock (`E-BP-04`), request-status lock (`E4-BC-05`), alternate-email non-mutation (`E-BP-05`).
   - Production deployment remains prohibited due to unresolved legacy HTML vs PDF payment wording contradiction.
