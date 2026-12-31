# Phase 2D.5.3A — Commercial Integrity and Security Audit

## 1. Eligibility & Versioning (`quotations.service.ts`, `structured-quotation.ts`)
- **Initiation eligibility (`initiateAgreement`, lines 1285-1311):** Rejects `presentationSchemaVersion != null` (`assertDocumentCompatible`), rejects `customPdfBase64`, rejects `INITIATED`/`ACCEPTED`, requires `FINALIZED` (or `CUSTOMER_PORTAL` + `CONVERTED`).
- **Commercial versioning:** Both `update()` (`368-382`) and `writeStructured()` (`78-86`) increment `commercialVersion` and `reviewVersion` together on any customer-visible/section/item/serviceDetails change, and leave both unchanged on no-op or private-note-only edits (`privateNotes` stored in `QuotationItemPrivateNote`).
- **Locking:** Updates and `setStatus(DRAFT)` are blocked while `status === FINALIZED` or `agreementStatus === INITIATED | ACCEPTED`.

## 2. Issuance, Acceptance, Concurrency & Checksums

### Diagram 6 — PROPOSED Acceptance Integrity Boundary
```mermaid
sequenceDiagram
    participant Customer
    participant Portal as QuotationsService
    participant DB as PostgreSQL
    Customer->>Portal: acceptMyPortalAgreement(phone, id, agreementId)
    Portal->>DB: Load quotation + AgreementRevision(id=agreementId, commercialVersion)
    Portal->>Portal: Verify SHA-256(revision.html) == revision.htmlSha256 & SHA-256(revision.pdf) == revision.pdfSha256
    Portal->>DB: Conditional update(where id, updatedAt, activeAgreementId, commercialVersion, FINALIZED, INITIATED)
    Portal-->>Customer: ACCEPTED + acceptedDocumentSha256
```

- **Confirmed Protections:**
  - `AGR-INT-001` (Informational): `acceptMyPortalAgreement` (`1845-1894`) and `rejectMyPortalAgreement` (`1896-1945`) require exact `agreementId === quotation.activeAgreementId`, `commercialVersion` match, `FINALIZED` + `INITIATED`, and `updatedAt` optimistic lock (`P2025` -> `ConflictException`).
  - `AGR-PRV-001` (Informational): `customerQuotation()` and `projectCustomerQuotation()` exclude `QuotationItemPrivateNote` at all nested levels.
- **Confirmed Gaps / Risks:**
  - `AGR-CHK-001` (**High**, resolve during Checkpoint B/E): `htmlSha256` and `pdfSha256` are stored at issuance, but never re-verified on `getAgreementHtml`, `getMyPortalAgreementHtml`, `generatePdfStream`, `generatePortalPdfStream`, or `acceptMyPortalAgreement`; `snapshot` has no stored `snapshotSha256`.
  - `AGR-TXN-001` (**Medium**, resolve during Checkpoint B/E): `initiateAgreement` renders HTML/PDF before `prisma.quotation.update`, relying on `updatedAt` optimistic lock; if `Quotation` is concurrently modified, rendering work is discarded cleanly (no partial DB write), which is safe, though an explicit `status`/`agreementStatus` predicate in `where` strengthens it.
  - `AGR-PDF-001` (**High**, resolve before Phase 2D.5.4): Legacy `generateAgreementPdf` (`quotation-pdf.service.ts:983-1002`) hardcodes a 50%/50% payment schedule that contradicts `renderAgreementHtml` (`advanceAmount = 0`, lines 748-749) and uses `Helvetica` (no native `₹`).
  - `AGR-HTML-001` (**Low**, Informational): `renderAgreementHtml` escapes customer/company/item fields with `this.escapeHtml(...)`, unlike legacy `renderPrintableHtml` (`<title>`).
