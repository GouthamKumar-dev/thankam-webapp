# E1 Supporting Audit — Artifact Integrity & Retrieval Architecture

## 1. Stored Artifact Integrity Helpers (`E1-ARTIFACT-001`)

Defined in [agreement-snapshot-integrity.ts](file:///e:/Thankam-Events/thankam_events/apps/api/src/modules/quotations/agreement-snapshot-integrity.ts):
- `calculateHtmlSha256(html)` (`lines 139–144`): SHA-256 over UTF-8 text (`64`-char lowercase hex).
- `calculatePdfSha256(pdf)` (`lines 146–151`): SHA-256 over raw `Uint8Array` / `Buffer` bytes.
- `verifyHtmlArtifactIntegrity(html, expectedSha256)` (`lines 167–183`) & `verifyPdfArtifactIntegrity(pdf, expectedSha256)` (`lines 185–201`) return explicit statuses: `VERIFIED`, `ARTIFACT_MISSING`, `CHECKSUM_MISSING`, `CHECKSUM_MALFORMED`, `CHECKSUM_MISMATCH`.
- **Finding:** Neither helper has a single runtime caller in `QuotationsService`, controllers, or notification paths.

## 2. Retrieval Endpoint Inventory (`E1-RETRIEVAL-001`, `E1-RETRIEVAL-002`, `E1-RETRIEVAL-003`)

| Route | Controller & Service | Auth | Revision Lookup | Checksum Verified | Fallback Behavior |
|---|---|---|---|---|---|
| `GET /quotations/:id/agreement-html` | `QuotationsController.agreementHtml` -> `getAgreementHtml:654–669` | JWT (`ADMIN` & `STAFF`) | `activeAgreementId` | **No** | Live `renderAgreementHtml()` whenever `activeAgreementId == null` & `FINALIZED` |
| `GET /quotations/:id/agreement-pdf` | `QuotationsController.downloadAgreementPdf` -> `generatePdfStream:2280–2295` | JWT (`ADMIN` & `STAFF`) | `activeAgreementId` | **No** (`pdfSha256` unselected) | Live `pdfService.generateAgreementPdf()` whenever `activeAgreementId == null` |
| `GET /portal/quotations/my/:id/agreement-html` | `QuotationsPublicController.myQuotationAgreementHtml` -> `getMyPortalAgreementHtml:1822–1837` | Customer OTP JWT + phone | `activeAgreementId` | **No** | Throws `409 LEGACY_AGREEMENT` |
| `GET /portal/quotations/my/:id/agreement-pdf` | `QuotationsPublicController.downloadMyQuotationAgreementPdf` -> `generatePortalPdfStream:2297–2311` | Customer OTP JWT + phone | `activeAgreementId` | **No** (`pdfSha256` unselected) | Throws `409 ConflictException` |

## 3. Draft Preview vs Historical Issued Distinction

- Checking `if (quotation.activeAgreementId)` alone cannot distinguish a never-issued draft from a historical issued/accepted quotation whose `activeAgreementId` is `null`.
- Future E.3 classification must inspect `agreementStatus`, `acceptedAgreementId`, `agreementAcceptedAt`, `agreementUpdatedAt`, and `AgreementRevision` count (`count > 0` or non-`NOT_INITIATED` or accepted/updated timestamps => historical, never regenerate; `NOT_INITIATED` with zero revisions and null acceptance/update timestamps => `GENUINE_DRAFT_PREVIEW`).
- When `agreementStatus === ACCEPTED`, retrieval must resolve `acceptedAgreementId` (not only `activeAgreementId`) and fail closed if `acceptedAgreementId` is missing or inconsistent.

## 4. Notification Artifact Audit (`E1-NOTIFICATION-001`)

- `AGREEMENT_INITIATED` (`quotations.service.ts:1357–1362`): Passes in-memory `pdf` buffer to `notifyCustomerByEmail()` post-commit (`void`).
- `AGREEMENT_ACCEPTED` (`1890, 2419–2429`): Calls unverified `generatePdfStream(id, 'AGREEMENT')` and skips when `assertDocumentCompatible()` throws on structured quotations (caught silently in `try/catch` at line `2618`).
- `manuallySendQuotationEmail(id, overrideEmail, ...)` (`2628–2656`): Mutates `quotation.customerEmail` directly without checking `agreementStatus === 'ACCEPTED'`, and sends `QUOTATION_UPDATED` with unverified optional `customPdfBase64`.
