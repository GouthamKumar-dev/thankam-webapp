# E1 Supporting Audit — Concurrency & Authorization Architecture

## 1. Concurrency & Transaction Risk Matrix (`E1-CONCURRENCY-001`)

Detailed 14-scenario breakdown exported in [agreement-concurrency-risk-matrix.json](file:///e:/Thankam-Events/thankam_events/artifacts/phase-2d5-3e1/verification/agreement-concurrency-risk-matrix.json). Key findings:
- **Existing Strengths:** `writeStructured()` uses `Serializable` interactive `$transaction` with `P2034`/`P2025` conflict mapping (`structured-quotation.ts:24,108`); `acceptMyPortalAgreement()`, `rejectMyPortalAgreement()`, and `initiateAgreement()` use single conditional `quotation.update` statements catching `P2025` -> `409 ConflictException` (`rethrowWriteConflict`, `quotations.service.ts:1974–1979`).
- **Remaining Risks:**
  1. **TOCTOU window for future integrity enforcement:** In `acceptMyPortalAgreement()`, reading `AgreementRevision` outside an interactive transaction before `quotation.update` creates a check-vs-use window if checksum/snapshot checks are added outside `$transaction`.
  2. **Missing predicates in `initiateAgreement()`:** `where: { id, updatedAt, isDeleted: false }` omits `commercialVersion`, `reviewVersion`, `agreementStatus`, `activeAgreementId`, and `acceptedAgreementId`.
  3. **Delete / Email lock bypass:** `remove()` lacks `updatedAt` and `agreementStatus !== ACCEPTED` guards; `manuallySendQuotationEmail(overrideEmail)` mutates `customerEmail` unconditionally.

## 2. Authorization & Customer Isolation (`E1-AUTHORIZATION-001`)

Detailed matrix exported in [agreement-authorization-matrix.json](file:///e:/Thankam-Events/thankam_events/artifacts/phase-2d5-3e1/verification/agreement-authorization-matrix.json):
- **Customer Portal Isolation:** All `/portal/quotations/my/:id/...` endpoints use `CustomerPortalAuthGuard`, normalize 10-digit phone ownership via `getMyPortalQuotationById(phone, id)`, enforce `source: 'CUSTOMER_PORTAL'` and `isDeleted: false`, scope `AgreementRevision` lookups by `{ id, quotationId: id }`, and return `404 NotFoundException` on unauthorized IDs without leaking existence, private notes, or internal paths.
- **Admin vs Staff Scope:** `QuotationsController` (`quotations.controller.ts:29`) enforces `JwtAuthGuard` and `RolesGuard`, but `GET :id/agreement-html` (`line 143`) and `GET :id/agreement-pdf` (`line 127`) omit `@Roles(Role.ADMIN)`, allowing authenticated `Role.STAFF` users to read/download issued agreements. Recommend confirming intended `STAFF` read policy before Checkpoint E.3.
