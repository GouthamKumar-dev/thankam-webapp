# Phase 2D.5.3A — Snapshot and Revision Audit

## 1. Existing Snapshot Contract (`agreement-snapshot.ts`)
- `makeAgreementSnapshot(quotation, company, agreementId, issuedAt)` (`apps/api/src/modules/quotations/agreement-snapshot.ts:5-7`) produces:
  - `schemaVersion: 1`
  - `agreementId`, `issuedAt`
  - `quotation`: `customerQuotation(quotation)` (`apps/api/src/modules/quotations/customer-projection.ts:10-16`)
  - `company`: `getCompanyBranding()` output
  - `presentation`: `presentQuotation(quotation)`
- **Gap:** `customerQuotation()` preserves `items` (including `sectionId`, `presentationSortOrder`, `serviceDetails`) and `notes`/`terms`, **but omits `quotation.sections`** (`QuotationSection[]`) and `presentationSchemaVersion`, and `presentQuotation()` is the legacy commercial presenter, not `CustomerQuotationPresentationV1`.

## 2. AgreementRevision Model (`apps/api/prisma/schema.prisma:221-234`)
- Primary key: `id` (`UUID` generated in `initiateAgreement()`). No sequential `revisionNumber` column.
- Active revision pointer: `Quotation.activeAgreementId`; accepted revision pointer: `Quotation.acceptedAgreementId`.
- Immutability: **Application-enforced** (no service method updates `AgreementRevision`, and `onDelete: Restrict` prevents deleting a `Quotation` with revisions). **Not DB-enforced against direct SQL `UPDATE`**.
- Historical compatibility: `0` `AgreementRevision` rows exist in the local DB (`starting-inventory.json`), so historical compatibility must be tested with controlled schema-v1 fixtures in Checkpoint E.

## 3. Snapshot Completeness & Proposed Architecture

### Diagram 5 — PROPOSED Structured Agreement Architecture
```mermaid
flowchart TD
    Q["Saved Quotation + Sections + Items + PrivateNotes (excluded)"] -->|"Checkpoint B"| Snap["AgreementSnapshotV2 (schemaVersion: 2)"]
    Snap -->|"Embeds"| Proj["CustomerQuotationPresentationV1"]
    Snap -->|"Freezes"| Brand["Frozen DocumentBranding + Terms + AgreementMeta"]
    Snap -->|"Checkpoint C"| Html["Agreement HTML Renderer"]
    Snap -->|"Checkpoint D"| Pdf["Agreement PDF Renderer"]
    Snap -->|"JSON + SHA-256"| Rev["AgreementRevision (snapshot, html, htmlSha256, pdf, pdfSha256)"]
```

- **Recommended Snapshot Option (Option A — Envelope embedding `CustomerQuotationPresentationV1`):** Define `AgreementSnapshotV2` (`schemaVersion: 2`) containing `{ schemaVersion: 2, agreementId, revisionNumber?, issuedAt, commercialVersion, quotationReference, presentation: CustomerQuotationPresentationV1, branding: DocumentBranding, applicableTerms: { quotationTerms, agreementTerms }, snapshotSha256? }`. Keep `schemaVersion: 1` readable without silent upgrade.
