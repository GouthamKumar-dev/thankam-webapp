# PHASE 2D.5.3 — E.4.3 TO E.4.4 ACCEPTANCE AND REJECTION HANDOVER

## 1. Established Protected Initiation Contract
All newly initiated agreements produced via `POST /quotations/:id/agreement/initiate` ([quotations.controller.ts](file:///e:/Thankam-Events/thankam_events/apps/api/src/modules/quotations/quotations.controller.ts#L156-L167)) and [QuotationsService.initiateAgreement](file:///e:/Thankam-Events/thankam_events/apps/api/src/modules/quotations/quotations.service.ts#L1301-L1372) now commit atomically under `Serializable` isolation with:
- Independently generated `AgreementRevision.id` (`uuid`) and `issuedAt`.
- Verified non-empty `html`/`htmlSha256`, `pdf`/`pdfSha256`, and V1 `snapshot` verified through `evaluateAgreementOperationIntegrity('VERIFY_NEW_ISSUANCE')`.
- Consistent `Quotation.activeAgreementId = revision.id`, `commercialVersion`, and preserved prior revisions on reissuance.

## 2. E.4.4 Scope & Mandatory Changes (Not Implemented in E.4.3)
1. **DTO & Frontend Viewed Version Binding (`E4-BC-01`):**
   - Update [respond-agreement.dto.ts](file:///e:/Thankam-Events/thankam_events/apps/api/src/modules/quotations/dto/respond-agreement.dto.ts) (`RespondAgreementDto`) and [reject-agreement.dto.ts](file:///e:/Thankam-Events/thankam_events/apps/api/src/modules/quotations/dto/reject-agreement.dto.ts) (`RejectAgreementDto`) to require viewed `agreementId` **and** `commercialVersion`.
   - Expose `commercialVersion` from `GET /portal/quotations/my/:id/agreement-html` and submit both `agreementId` and `commercialVersion` from [agreement.tsx](file:///e:/Thankam-Events/thankam_events/apps/web/src/pages/customer/agreement.tsx). *(Respect global `ValidationPipe({ forbidNonWhitelisted: true })`: coordinate DTO update before frontend submission.)*
2. **Fail-Closed Integrity for `ACCEPT_AGREEMENT` & `REJECT_AGREEMENT` (`E41-ACCEPTANCE-001`, `E41-REJECTION-001`, `E-BP-02`):**
   - Wrap both `acceptMyPortalAgreement()` and `rejectMyPortalAgreement()` in `RepeatableRead` capture + `Serializable` persistence (or full `Serializable` reload) loading full unpaginated revision inventory (`isComplete: true`).
   - Run `evaluateAgreementOperationIntegrity` with `operation: 'ACCEPT_AGREEMENT'` or `'REJECT_AGREEMENT'`, supplying `submittedContext: { agreementId, commercialVersion }` — enforcing Snapshot + HTML SHA-256 + PDF SHA-256 for BOTH acceptance and rejection.
   - Bind `Quotation.acceptedDocumentSha256` from verified `revision.htmlSha256` only after recalculated SHA-256 verification succeeds, keeping historical V1 snapshot compatibility without inventing V2 checksums.
   - Retain all existing acceptance evidence fields separate from immutable issued artifacts; bind post-commit `AGREEMENT_ACCEPTED` email strictly to the committed `acceptedAgreementId` (`EMAIL_PDF`).
3. **Explicitly Deferred Beyond E.4.4:**
   - `E.4.5`: Accepted-quotation soft-deletion blocking (`E-BP-04`), accepted request-status locking (`E4-BC-05`), and alternate-email non-mutation on `manuallySendQuotationEmail` (`E-BP-05`).
   - `E.4.6`: Cross-lifecycle concurrency suite across initiation, edit, acceptance, rejection, retrieval, deletion, and email.
   - Production activation remains **prohibited** until legacy HTML/PDF payment wording contradiction is resolved and E.4.4–E.4.6 close cleanly.
