# PHASE 2D.5.3 — E.4.1: LIFECYCLE CONTRACT AND STATE MODEL

## 1. Current Quotation & Agreement State Model

```mermaid
stateDiagram-v2
    [*] --> NOT_INITIATED: create / duplicate
    NOT_INITIATED --> INITIATED: initiateAgreement (ADMIN) [FINALIZED or PORTAL+CONVERTED]
    INITIATED --> ACCEPTED: acceptMyPortalAgreement (CUSTOMER) [agreementId == activeAgreementId]
    INITIATED --> REJECTED: rejectMyPortalAgreement (CUSTOMER) [no integrity checks]
    REJECTED --> INITIATED: initiateAgreement (ADMIN) [new revision UUID; prior kept]
    ACCEPTED --> [*]: update() blocked, but remove() & manuallySendQuotationEmail() unblocked!
```

## 2. Current vs. Proposed Initiation Sequence

### Current (`QuotationsService.initiateAgreement`)
```mermaid
sequenceDiagram
    participant Admin
    participant Service as QuotationsService
    participant DB as PostgreSQL
    Admin->>Service: POST /quotations/:id/agreement/initiate (optional pdfBase64)
    Service->>DB: findOne(id) [outside tx]
    Service->>Service: assertDocumentCompatible + check customPdfBase64 empty
    Service->>Service: renderAgreementHtml + generateAgreementPdf + makeAgreementSnapshot(V1)
    Note over Service: NO candidate integrity validation!
    Service->>DB: quotation.update(where: id, updatedAt, isDeleted:false) + create AgreementRevision
    Service-->>Admin: { agreementStatus: INITIATED, agreementId }
    Service->>Service: notifyCustomerByEmail(id, AGREEMENT_INITIATED, ..., agreementId) [E.3 EMAIL_PDF]
```

### Proposed E.4.3 Initiation Sequence
```mermaid
sequenceDiagram
    participant Admin
    participant Service as QuotationsService
    participant Int as IntegrityEngine
    participant DB as PostgreSQL
    Admin->>Service: POST /quotations/:id/agreement/initiate
    Service->>DB: RepeatableRead read quotation + full revision inventory + branding
    Service->>Service: Render HTML/PDF + construct snapshot (candidateId, issuedAt, captured CV/RV)
    Service->>Int: evaluateAgreementOperationIntegrity(VERIFY_NEW_ISSUANCE, candidateContext, inv, candidateRev)
    Int-->>Service: permitted === true (else fail closed 409 before tx!)
    Service->>DB: Serializable/RepeatableRead Tx: re-read q & inv, verify unchanged + WHERE id, updatedAt, status, agreementStatus IN (NOT_INITIATED,REJECTED), CV, RV, activeAgreementId, acceptedAgreementId:null
    DB-->>Service: Committed atomically (or rollback)
    Service->>Service: Post-commit notifyCustomerByEmail(..., agreementId) -> E.3 EMAIL_PDF
```

## 3. Current vs. Proposed Acceptance & Rejection Contracts

### Current Contracts
- `POST /api/portal/quotations/my/:id/agreement/accept`: `{ agreementId: string }` (`RespondAgreementDto`)
- `POST /api/portal/quotations/my/:id/agreement/reject`: `{ agreementId: string, reason: string }` (`RejectAgreementDto`)
- `GET /api/portal/quotations/my/:id/agreement-html`: `{ html, agreementId, presentation }`
- Note: Global `ValidationPipe({ forbidNonWhitelisted: true })` blocks unknown fields if a client sends `commercialVersion` prior to E.4.4 DTO updates.

### Proposed E.4.4 Contracts
- Viewed document response (`GET agreement-html`): `{ html, agreementId, commercialVersion, presentation }`
- Acceptance DTO: `{ agreementId: string, commercialVersion: number }`
- Rejection DTO: `{ agreementId: string, commercialVersion: number, reason: string }`
- Transactional boundary: Verify customer ownership (`source: CUSTOMER_PORTAL`, `isDeleted: false`) -> run `ACCEPT_AGREEMENT` / `REJECT_AGREEMENT` (verifying full inventory, V1/V2 snapshot, HTML bytes + SHA-256, PDF bytes + SHA-256) inside `RepeatableRead` / revalidating before conditional `UPDATE` -> commit -> `AGREEMENT_ACCEPTED` email bound to `agreementId`.

## 4. Authorization & Error Precedence
1. Authentication (`401`) -> Role / Phone Ownership + `source: CUSTOMER_PORTAL` + `isDeleted: false` (`403` / `404` BEFORE diagnostics)
2. Request DTO schema validation (`400`) & lifecycle readiness (`400` on draft/non-finalized portal)
3. Integrity & stale-state conflicts (`409` sanitized machine-readable code; never leaks hashes/snapshots/PII)
4. Unexpected database/transaction errors -> `500` (`AGREEMENT_INFRASTRUCTURE_ERROR`, zero raw Prisma/SQL leaks).
