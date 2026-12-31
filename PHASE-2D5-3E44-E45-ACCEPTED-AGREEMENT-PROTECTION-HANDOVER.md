# Phase 2D.5.3 E.4.4 -> E.4.5 Handover Notes (Accepted Agreement Protection)

**From:** Checkpoint E.4.4 (Protected Agreement Acceptance and Rejection — Complete Locally)  
**To:** Checkpoint E.4.5 (Accepted Agreement Protection)

---

## 1. Established Guarantees Entering E.4.5

- Customer agreement acceptance and rejection execute atomically inside `Serializable` transactions bound to exact viewed `agreementId` (UUID) and `commercialVersion` (positive integer).
- Accepted quotations carry verified `acceptedAgreementId`, `acceptedCommercialVersion`, `acceptedByPhone`, `acceptedDocumentSha256` (exact original HTML SHA-256), `agreementAcceptedAt`, and immutable `AgreementRevision` records whose V1/V2 snapshots, HTML, and PDF hashes remain intact.
- Protected retrieval (`RETRIEVE_HTML`, `RETRIEVE_PDF`, `EMAIL_PDF`) and protected initiation (`VERIFY_NEW_ISSUANCE`) are verified preserved alongside the 29-file regression suite (`121/121` passing).

## 2. Explicit Scope Deferred to E.4.5 / E.4.6

- **Quotation soft-deletion blocking (`E41-DELETION-001` / `E-BP-04`):** `QuotationsService.remove(id)` does not yet guard against deleting `ACCEPTED` quotations inside a transaction.
- **Email destination & custom PDF restrictions (`E41-NOTIFICATION-001` / `E-BP-05`):** `QuotationsService.manuallySendQuotationEmail` still updates `customerEmail` unconditionally and allows unverified `customPdfBase64`.
- **Admin request-status & review-version locking (`E41-CONCURRENCY-001` / `E4-BC-05`):** `updateCustomerRequestStatus` and cross-lifecycle `setStatus` / commercial update guards remain deferred to E.4.5 / E.4.6.
- **Structured presentation & production restrictions:** `QUOTATION_PRESENTATION_FOUNDATION` remains default-off, historical recovery (`E-BP-06`) remains excluded, and production deployment remains prohibited.
