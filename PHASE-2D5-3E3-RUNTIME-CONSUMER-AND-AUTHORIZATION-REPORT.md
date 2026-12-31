# PHASE 2D.5.3 — CHECKPOINT E.3: RUNTIME CONSUMER & AUTHORIZATION REPORT

## 1. Admin Route Authorization (`E-BP-03`)

Both administrative agreement retrieval routes on [quotations.controller.ts](file:///e:/Thankam-Events/thankam_events/apps/api/src/modules/quotations/quotations.controller.ts) are protected by class-level `JwtAuthGuard` and `RolesGuard` plus method-level `@Roles(Role.ADMIN)`:

- `GET /quotations/:id/agreement-pdf`
- `GET /quotations/:id/agreement-html`

Verified in [agreement-revision-retrieval.test.ts](file:///e:/Thankam-Events/thankam_events/apps/api/src/modules/quotations/agreement-revision-retrieval.test.ts) against Nest `Test.createTestingModule` with real `RolesGuard` and `Reflector`:
- Unauthenticated requests receive HTTP `401`.
- Authenticated non-admin (`Role.STAFF`) requests receive HTTP `403`.
- Missing quotation IDs receive HTTP `404`.

## 2. Customer Portal Ownership Precedence (`E-BP-04`)

In `getMyPortalAgreementHtml` and `generatePortalPdfStream(..., 'AGREEMENT')` inside [quotations.service.ts](file:///e:/Thankam-Events/thankam_events/apps/api/src/modules/quotations/quotations.service.ts):
1. `normalizePhone(phone)` must match `/^\d{10}$/`. Invalid phones immediately reject with `404 NotFoundException('Quotation not found')` so empty suffix SQL queries never execute.
2. `retrieveProtectedPortalAgreementHtml` / `retrieveProtectedPortalAgreementPdf` query the quotation with `{ id: quotationId, ...phoneWhere }` **first**, returning `404` for unauthorized/foreign quotations before loading revision inventory or evaluating integrity diagnostics (verified on foreign corrupted-HTML, corrupted-PDF, and contradictory-state fixtures).
3. Validated `+91` / 10-digit normalized phones match consistently.

## 3. Sanitized HTTP `409 Conflict` & Safe Header Filenames (`E-BP-01`)

`AgreementIntegrityConflictException` and `mapIntegrityFailureToHttpConflict` return deterministic machine-readable `409 Conflict` bodies:

```json
{
  "statusCode": 409,
  "code": "<PRIMARY_FAILURE_CODE>",
  "codes": ["<FAILURE_CODE_LIST>"],
  "message": "<SANITIZED_NON_SENSITIVE_MESSAGE>",
  "operation": "RETRIEVE_HTML | RETRIEVE_PDF | EMAIL_PDF",
  "classification": "ISSUED_REVISION_PRESENT | MISSING_HISTORICAL_ORIGINAL | INCONSISTENT_AGREEMENT_STATE",
  "verificationContext": "PERSISTED_REVISION"
}
```

- Verified free of 64-char SHA-256 hashes, snapshot JSON payloads, private operational notes, customer contact details, filesystem paths, and stack traces.
- `sanitizeAgreementPdfFilename` strips unsafe header characters (`[^A-Za-z0-9._-]`) and `..` sequences (e.g., `Q-2030/01"\r\n..` -> `Agreement-Q-2030_01____.pdf`) in `Content-Disposition`.

## 4. Protected Agreement Email Delivery (`E-BP-05`)

- `initiateAgreement` and `acceptMyPortalAgreement` pass explicit `agreementId` as `intendedAgreementId` to `notifyCustomerByEmail`.
- For `AGREEMENT_INITIATED` and `AGREEMENT_ACCEPTED`, `notifyCustomerByEmail` retrieves the exact PDF byte copy via `retrieveProtectedAgreementEmailPdf(this.prisma, quotation.id, intendedAgreementId)`, ignoring unverified caller-supplied buffers and never falling back to `activeAgreementId`.
- If `intendedAgreementId` is missing, stale (superseded by a newer revision), or fails `EMAIL_PDF` integrity checks, delivery fails closed and `emailService.send` is never called.
- `manuallySendQuotationEmail()` remains untouched and deferred to Checkpoint E.4.
