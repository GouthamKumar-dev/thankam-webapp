# Phase 2D.5.3A — Agreement Architecture & Consumer Audit

**Status:** PHASE 2D.5.3 CHECKPOINT A — AGREEMENT ARCHITECTURE AND COMMERCIAL INTEGRITY AUDIT COMPLETE. IMPLEMENTATION NOT STARTED. AWAITING ARCHITECTURE REVIEW.  
**Mode:** Strictly read-only application and database audit (zero application source, schema, or DB writes).

## 1. Executive Summary

Thankam Events stores agreement lifecycle state on `Quotation` (`agreementStatus`, `activeAgreementId`, `acceptedAgreementId`, `acceptedCommercialVersion`, `acceptedByPhone`, `acceptedDocumentSha256`, `agreementAcceptedAt`, `agreementRejectReason`, `agreementUpdatedAt`) and stores immutable issued revisions in `AgreementRevision` (`id`, `quotationId`, `commercialVersion`, `snapshot`, `html`, `htmlSha256`, `pdf`, `pdfSha256`, `issuedAt`). Structured quotations (`presentationSchemaVersion != null`) and custom PDF attachments are currently blocked by `assertDocumentCompatible()` (`quotations.service.ts:1965-1973`) and `initiateAgreement()` (`quotations.service.ts:1292`).

## 2. Database & Backend/Frontend Inventory

- **Database Models (`apps/api/prisma/schema.prisma`):**
  - `Quotation` (`169-219`): holds `status`, `agreementStatus`, `commercialVersion`, `reviewVersion`, `activeAgreementId`, `acceptedAgreementId`, `acceptedCommercialVersion`, `acceptedByPhone`, `acceptedDocumentSha256`, `presentationSchemaVersion`.
  - `AgreementRevision` (`221-234`): child of `Quotation` (`onDelete: Restrict`), stores `snapshot` (`Json`), `html` (`@db.Text`), `htmlSha256`, `pdf` (`Bytes`), `pdfSha256`, `issuedAt`.
  - `QuotationSection` (`249-263`), `QuotationItem` (`265-290`), `QuotationItemPrivateNote` (`292-296`), `Setting` (`key: 'company'`).
- **Backend Endpoints:**
  - Admin (`quotations.controller.ts`): `GET :id/agreement-html`, `GET :id/agreement-pdf`, `POST :id/agreement/initiate`, `POST :id/send-email`.
  - Customer Portal (`quotations-public.controller.ts`): `GET quotations/my/:id/agreement-html`, `GET quotations/my/:id/agreement-pdf`, `POST quotations/my/:id/agreement/accept`, `POST quotations/my/:id/agreement/reject`.
- **Frontend Consumers:**
  - `apps/web/src/pages/customer/agreement.tsx` + `apps/web/src/features/customer-portal/customer-portal.service.ts` (`myAgreementHtml`, `acceptAgreement`, `rejectAgreement`, `downloadMyAgreementPdf`).
  - `apps/web/src/pages/admin/quotations.tsx` + `apps/web/src/features/quotations/quotations.service.ts` (`getAgreementHtml`, `initiateAgreement`, `downloadAgreementPdf`).

## 3. Diagrams

### Diagram 1 — CURRENT Existing Agreement Lifecycle
```mermaid
stateDiagram-v2
    [*] --> NOT_INITIATED
    NOT_INITIATED --> INITIATED: "initiateAgreement() [FINALIZED or CONVERTED]"
    INITIATED --> ACCEPTED: "acceptMyPortalAgreement() [activeAgreementId + commercialVersion match]"
    INITIATED --> REJECTED: "rejectMyPortalAgreement() [activeAgreementId + reason]"
    REJECTED --> INITIATED: "initiateAgreement() [creates new AgreementRevision]"
    ACCEPTED --> [*]
```

### Diagram 2 — CURRENT Issuance Sequence
```mermaid
sequenceDiagram
    participant Admin
    participant Service as QuotationsService
    participant DB as PostgreSQL
    Admin->>Service: initiateAgreement(id)
    Service->>DB: findOne(id)
    Service->>Service: assertDocumentCompatible() + guard checks
    Service->>Service: renderAgreementHtml() + generateAgreementPdf() + makeAgreementSnapshot()
    Service->>Service: SHA-256(html), SHA-256(pdf)
    Service->>DB: quotation.update(where updatedAt) + agreementRevisions.create
    Service-->>Admin: Updated quotation
    Service->>Service: notifyCustomerByEmail(pdf) [async]
```

### Diagram 3 — CURRENT Agreement Data Relationships
```mermaid
erDiagram
    Quotation ||--o{ AgreementRevision : "has revisions (Restrict)"
    Quotation ||--o{ QuotationSection : "has sections (Cascade)"
    Quotation ||--o{ QuotationItem : "has items (Cascade)"
    QuotationItem ||--o| QuotationItemPrivateNote : "has privateNote (Cascade)"
```

### Diagram 4 — CURRENT Agreement Access Paths
```mermaid
flowchart LR
    AdminUI["Admin UI (quotations.tsx)"] -->|JWT + ADMIN| AdminCtrl["quotations.controller.ts"]
    PortalUI["Customer Portal (agreement.tsx)"] -->|OTP Portal JWT + Phone| PubCtrl["quotations-public.controller.ts"]
    AdminCtrl --> Svc["QuotationsService"]
    PubCtrl --> Svc
    Svc -->|"activeAgreementId != null"| Rev["AgreementRevision (html / pdf / snapshot)"]
    Svc -->|"Admin preview & activeAgreementId == null"| LegacyGen["renderAgreementHtml / generateAgreementPdf (blocks structured)"]
```

## 4. Confirmed Protections & Gaps

- **Confirmed existing protections:** `AgreementRevision` `onDelete: Restrict`; optimistic concurrency (`where: { id, updatedAt, activeAgreementId, commercialVersion, status: FINALIZED, agreementStatus: INITIATED }`) on acceptance/rejection; `assertDocumentCompatible()` blocks structured issuance; `customerQuotation()` allowlists fields and excludes `QuotationItemPrivateNote`.
- **Confirmed gaps:** No `snapshotSha256` column; stored `htmlSha256`/`pdfSha256` are not re-verified on download or acceptance; `AgreementRevision` has no DB-level `UPDATE` trigger or `revisionNumber` column; `makeAgreementSnapshot()` (`schemaVersion: 1`) omits `QuotationSection` hierarchy and `serviceDetails` when `presentationSchemaVersion: 1`.
