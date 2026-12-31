# E1 Supporting Audit — Initiation, Acceptance, Rejection & Lifecycle

## 1. Agreement Initiation (`E1-INITIATION-001`)

- **Entry Point:** `POST /quotations/:id/agreement/initiate` -> `QuotationsService.initiateAgreement(id, customPdfBase64?, customPdfFilename?)` ([quotations.service.ts:1285–1370](file:///e:/Thankam-Events/thankam_events/apps/api/src/modules/quotations/quotations.service.ts#L1285-L1370)).
- **Current Flow:** Loads quotation (`findOne`), enforces `assertDocumentCompatible()`, rejects non-empty `customPdfBase64`, verifies `agreementStatus` is not `INITIATED`/`ACCEPTED`, checks `CONVERTED` (portal) or `FINALIZED` (admin), fetches live company branding, renders legacy HTML/PDF + SHA-256 + `makeAgreementSnapshot()` **outside** a transaction, then executes `prisma.quotation.update({ where: { id, updatedAt, isDeleted: false }, data: { status: FINALIZED, agreementStatus: INITIATED, ..., agreementRevisions: { create } } })`.
- **Observations:** Structured issuance remains blocked by `assertDocumentCompatible()`. Adding `commercialVersion`, `reviewVersion`, `agreementStatus`, `activeAgreementId`, and `acceptedAgreementId` to the conditional `WHERE` predicate eliminates optimistic state-drift risk.

## 2. Customer Acceptance (`E1-ACCEPTANCE-001`, `E1-ACCEPTANCE-002`)

- **Entry Point:** `POST /portal/quotations/my/:id/agreement/accept` with `{ agreementId }` ([RespondAgreementDto](file:///e:/Thankam-Events/thankam_events/apps/api/src/modules/quotations/dto/respond-agreement.dto.ts)) -> `acceptMyPortalAgreement(phone, id, agreementId)` (`lines 1845–1895`).
- **Observed Behavior:** Validates ownership (`getMyPortalQuotationById`), `assertDocumentCompatible()`, `agreementId === quotation.activeAgreementId` (`409 STALE_AGREEMENT`), and finds revision `{ id: agreementId, quotationId: id, commercialVersion: quotation.commercialVersion }`, then updates `Quotation` conditionally with `acceptedAgreementId`, `acceptedCommercialVersion`, `acceptedByPhone`, `acceptedDocumentSha256: revision.htmlSha256`, `agreementAcceptedAt`.
- **Confirmed Gaps:** Never verifies stored `html` against `htmlSha256`, never fetches/verifies `pdf` against `pdfSha256`, never calls `readAgreementSnapshot()`, and reads revision outside an interactive `$transaction`. (`acceptedDocumentSha256` stores `htmlSha256` — preserve semantic meaning in E.4.)

## 3. Customer Rejection (`E1-REJECTION-001`)

- **Entry Point:** `POST /portal/quotations/my/:id/agreement/reject` with `{ agreementId, reason }` ([RejectAgreementDto](file:///e:/Thankam-Events/thankam_events/apps/api/src/modules/quotations/dto/reject-agreement.dto.ts)) -> `rejectMyPortalAgreement` (`lines 1897–1949`).
- **Preservation:** Leaves the rejected `AgreementRevision` untouched (`activeAgreementId` stays pointing at it until re-initiation creates a new UUID). Blocks stale `agreementId` (`409`). Emits WebSocket feedback only (no email notification, no checksum check).

## 4. Accepted-Agreement Locking & Frontend Lifecycle (`E1-FRONTEND-001`)

- `update()` (`334`), `writeStructured()` ([structured-quotation.ts:26](file:///e:/Thankam-Events/thankam_events/apps/api/src/modules/quotations/structured-quotation.ts#L26)), `setStatus()` (`437`), `initiateAgreement()` (`1292`), `accept` (`1856`), and `reject` (`1912`) block mutations on `ACCEPTED` quotations. However, `remove()` (`1954`) and `manuallySendQuotationEmail(overrideEmail)` (`2640`) bypass the lock.
- **Frontend Modules:** [customer/agreement.tsx](file:///e:/Thankam-Events/thankam_events/apps/web/src/pages/customer/agreement.tsx) binds acceptance/rejection to `reviewedAgreement.agreementId` (from modal `myAgreementHtml`), but omits `commercialVersion` and PDF revision tracking. Admin [quotations.tsx](file:///e:/Thankam-Events/thankam_events/apps/web/src/pages/admin/quotations.tsx#L1045-L1125) renders client-side `generateAgreementHtml()` directly from React state without fetching stored revisions.
