# Phase 2D.5.3 Checkpoint E.1 — Historical Agreement & Lifecycle Architecture Audit

**Execution Mode:** Strictly read-only repository, source, and local PostgreSQL inspection  
**Repository:** `E:\Thankam-Events\thankam_events` (`branch: main`, `commit: b63c87017d40070e66e0070278cc9729cec6ef62`)  
**Database Target:** Local PostgreSQL `thankam_events` (`schema: public`, `port: 5432`)

---

## 1. Executive Summary & Audit Metrics

The E.1 source and database audit confirms that while **Phase 2D.5.3 B/B+/C/C+/D/D+** delivered verified V2 snapshots (`AgreementSnapshotEnvelopeV2`), canonicalization (`CANONICAL_JSON_V1`), dual-version reading (`readAgreementSnapshot`), artifact checksum helpers (`verifyHtmlArtifactIntegrity`, `verifyPdfArtifactIntegrity`), and semantic HTML/PDF renderers, **none of those verification boundaries are wired into runtime `QuotationsService` routes or lifecycle transitions yet**:

- **Relevant Application & Test Files Inspected:** `24` primary source/schema/migration/frontend modules + `31` test files (`25` active test files containing `95` tests at D+ baseline; `0` executed in E.1).
- **Agreement-Specific HTTP Routes Identified:** `7` routes across [quotations.controller.ts](file:///e:/Thankam-Events/thankam_events/apps/api/src/modules/quotations/quotations.controller.ts) (`/quotations/...`) and [quotations-public.controller.ts](file:///e:/Thankam-Events/thankam_events/apps/api/src/modules/quotations/quotations-public.controller.ts) (`/portal/quotations/my/...`).
- **AgreementRevision Runtime Write Paths Identified:** `1` (`QuotationsService.initiateAgreement`, `create`-only); `0` runtime `update` or `delete` paths on `AgreementRevision`.
- **Historical Local Database Records:** `0` `AgreementRevision` rows (`4` `Quotation` rows, all `agreementStatus = NOT_INITIATED`). Historical V1/V2 runtime behavior cannot be empirically demonstrated against pre-existing database rows in E.1 and relies on source inspection and fixture evidence until E.5 rollback tests.
- **Findings Register ([audit-findings-register.json](file:///e:/Thankam-Events/thankam_events/artifacts/phase-2d5-3e1/verification/audit-findings-register.json)):** `0` `CRITICAL`, `8` `HIGH`, `4` `MEDIUM`, `1` `LOW`, `1` `INFORMATIONAL` (`14` total).

---

## 2. Architecture Diagrams

### 2.1 Current Agreement Storage Relationships (`CURRENT IMPLEMENTATION`)

```mermaid
erDiagram
    Quotation ||--o{ AgreementRevision : "quotationId (ON DELETE RESTRICT)"
    Quotation {
        string id PK
        string agreementStatus
        string activeAgreementId "No DB FK"
        string acceptedAgreementId "No DB FK"
        int acceptedCommercialVersion
        string acceptedByPhone
        string acceptedDocumentSha256 "Stores htmlSha256"
        datetime agreementAcceptedAt
        int commercialVersion
        int reviewVersion
        boolean isDeleted
    }
    AgreementRevision {
        string id PK
        string quotationId FK
        int commercialVersion
        jsonb snapshot "Currently V1 makeAgreementSnapshot"
        text html
        text htmlSha256
        bytea pdf
        text pdfSha256
        datetime issuedAt
    }
```

### 2.2 Current Agreement Initiation Sequence (`CURRENT IMPLEMENTATION`)

```mermaid
sequenceDiagram
    participant Admin
    participant Ctrl as QuotationsController
    participant Svc as QuotationsService
    participant DB as PostgreSQL
    Admin->>Ctrl: POST /quotations/:id/agreement/initiate (JWT + ADMIN)
    Ctrl->>Svc: initiateAgreement(id)
    Svc->>DB: findOne(id) [non-transactional]
    Svc->>Svc: assertDocumentCompatible() + legacy HTML/PDF + SHA-256 + V1 makeAgreementSnapshot
    Svc->>DB: quotation.update(where: id, updatedAt, isDeleted:false) + agreementRevisions.create
    Svc-->>Admin: { agreementStatus: INITIATED, agreementId }
    Svc--)Admin: void notifyCustomerByEmail(id, AGREEMENT_INITIATED, pdf)
```

### 2.3 Current Admin & Customer Document Retrieval (`CURRENT IMPLEMENTATION`)

```mermaid
flowchart TD
    A["GET /quotations/:id/agreement-{html,pdf}"] --> B{activeAgreementId?}
    B -- yes --> C["Fetch AgreementRevision (NO SHA-256 or snapshot check)"]
    B -- no --> D["Live renderAgreementHtml / generateAgreementPdf (UNSAFE if historical!)"]
    E["GET /portal/quotations/my/:id/agreement-{html,pdf}"] --> F{activeAgreementId?}
    F -- yes --> G["Fetch AgreementRevision (NO SHA-256 or snapshot check)"]
    F -- no --> H["409 ConflictException"]
```

### 2.4 Current Acceptance & Rejection Lifecycle (`CURRENT IMPLEMENTATION`)

```mermaid
stateDiagram-v2
    [*] --> NOT_INITIATED
    NOT_INITIATED --> INITIATED : initiateAgreement() [creates AgreementRevision]
    INITIATED --> ACCEPTED : acceptMyPortalAgreement() [copies htmlSha256 unchecked]
    INITIATED --> REJECTED : rejectMyPortalAgreement() [keeps activeAgreementId]
    REJECTED --> INITIATED : initiateAgreement() [creates new UUID, prior kept]
```

### 2.5 Current Transaction Boundaries (`CURRENT IMPLEMENTATION`)

```mermaid
flowchart LR
    R1["Outside Tx: findOne / getMyPortalQuotationById + agreementRevision.findFirst"] --> T1["Single Prisma quotation.update (conditional WHERE)"]
    T1 --> E1["Post-commit async: WebSocket + notifyCustomerByEmail"]
    style R1 fill:#fff3cd
    style T1 fill:#d1fae5
```

### 2.6 Proposed Integrity Verification Boundary (`PROPOSED IMPLEMENTATION — E.2`)

```mermaid
flowchart TD
    IN["AgreementRevision Row + ExpectedRevisionContext"] --> S["readAgreementSnapshot(snapshot, context)"]
    S -->|V1| V1["LEGACY_SNAPSHOT_WITHOUT_CHECKSUM + available context"]
    S -->|V2| V2["verifyAgreementSnapshotV2: CANONICAL_JSON_V1 SHA-256 + 4-field context"]
    V1 --> H["verifyHtmlArtifactIntegrity(html, htmlSha256)"]
    V2 --> H
    H --> P["verifyPdfArtifactIntegrity(pdf, pdfSha256)"]
    P -->|Any failure| FAIL["Fail closed (AgreementIntegrityError)"]
    P -->|All pass| OK["Verified original snapshot, html, pdf"]
```

### 2.7 Proposed Historical Retrieval Classification (`PROPOSED IMPLEMENTATION — E.3`)

```mermaid
flowchart TD
    Q["Load Quotation + AgreementRevision Count"] --> C{agreementStatus == NOT_INITIATED AND revisions == 0 AND no accepted/updated markers?}
    C -- yes --> DRAFT["GENUINE_DRAFT_PREVIEW -> Admin draft render allowed"]
    C -- no --> REV{Resolve target revision: acceptedAgreementId if ACCEPTED else activeAgreementId}
    REV -- missing/mismatch --> ERR["Fail closed: MISSING_HISTORICAL_ORIGINAL / INCONSISTENT_AGREEMENT_STATE"]
    REV -- found --> E2["Run E.2 Snapshot + HTML + PDF Integrity Boundary"]
    E2 -- verified --> SERVE["Return original bytes verbatim"]
```

### 2.8 Proposed Acceptance Transaction Binding (`PROPOSED IMPLEMENTATION — E.4`)

```mermaid
sequenceDiagram
    participant Cust
    participant Svc as QuotationsService
    participant TX as PostgreSQL $transaction
    Cust->>Svc: POST /portal/quotations/my/:id/agreement/accept { agreementId }
    Svc->>TX: Begin interactive transaction
    TX->>TX: Load Quotation + activeAgreementId revision
    TX->>TX: Verify snapshot V1/V2 + 4-field context + HTML SHA-256 + PDF SHA-256
    TX->>TX: Conditional update (id, updatedAt, activeAgreementId, commercialVersion, status=FINALIZED, agreementStatus=INITIATED)
    TX-->>Svc: Commit
    Svc--)Cust: Post-commit verified notifyCustomerByEmail(id, AGREEMENT_ACCEPTED)
```

### 2.9 Checkpoint E.2–E.5 Dependency Structure (`APPROVED TARGET ARCHITECTURE`)

```mermaid
flowchart LR
    E1["E.1 Read-Only Audit (Complete)"] --> E2["E.2 Integrity Boundary"]
    E2 --> E3["E.3 Retrieval & Draft/Historical Classification"]
    E2 --> E4["E.4 Acceptance Binding & Locking"]
    E3 --> E5["E.5 Controlled Rollback Regression"]
    E4 --> E5
```

---

## 3. Summary of Findings by Severity

| ID | Severity | Classification | Title | Target |
|---|---|---|---|---|
| `E1-ARTIFACT-001` | HIGH | Confirmed missing protection | HTML/PDF checksum helpers unused at runtime | E.2–E.4 |
| `E1-RETRIEVAL-001` | HIGH | Confirmed missing protection | HTML/PDF retrieval skips checksum & snapshot verification | E.2 / E.3 |
| `E1-RETRIEVAL-002` | HIGH | Confirmed defect | Admin fallback regenerates live agreement whenever `activeAgreementId` is null | E.3 |
| `E1-SNAPSHOT-001` | HIGH | Confirmed missing protection | `readAgreementSnapshot` & V2 verification disconnected from `quotations.service.ts` | E.2–E.4 |
| `E1-ACCEPTANCE-001` | HIGH | Confirmed missing protection | `acceptMyPortalAgreement` blindly copies `htmlSha256` without verifying HTML/PDF/snapshot | E.4 |
| `E1-INITIATION-001` | HIGH | Potential risk | `initiateAgreement` WHERE lacks `agreementStatus`/`activeAgreementId`/`commercialVersion`/`reviewVersion` | E.4 |
| `E1-NOTIFICATION-001` | HIGH | Confirmed defect | Emails attach unverified PDFs; `manuallySendQuotationEmail` overrides `customerEmail` on `ACCEPTED` quotes | E.3 / E.4 |
| `E1-FRONTEND-001` | HIGH | Confirmed defect | Admin `quotations.tsx` regenerates client-side; customer `agreement.tsx` omits `commercialVersion` & PDF binding | 2D.5.4 |
| `E1-RETRIEVAL-003` | MEDIUM | Confirmed missing protection | Retrieval queries `activeAgreementId` rather than explicit `acceptedAgreementId` | E.3 |
| `E1-STORAGE-001` | MEDIUM | Confirmed defect | `remove()` soft-deletes `ACCEPTED` quotes; DB lacks FKs on `active`/`acceptedAgreementId` & triggers | E.4 / DDL |
| `E1-CONCURRENCY-001` | MEDIUM | Potential risk | Revision read outside interactive tx creates TOCTOU risk for future verification | E.4 |
| `E1-AUTHORIZATION-001` | MEDIUM | Potential risk | Admin `GET agreement-html`/`agreement-pdf` allow `Role.STAFF` (no `@Roles(Role.ADMIN)`) | Decision |
| `E1-REJECTION-001` | LOW | Confirmed missing protection | Customer rejection runs without integrity check or email notification | E.4 |
| `E1-ACCEPTANCE-002` | INFO | Approved limitation | `acceptedDocumentSha256` is HTML-only SHA-256; portal routes use `/portal/quotations/my/...` | Preserved |

---

## 4. Supporting Audit Reports Index

- [E1-AGREEMENT-STORAGE-AND-SNAPSHOT-AUDIT.md](file:///e:/Thankam-Events/thankam_events/E1-AGREEMENT-STORAGE-AND-SNAPSHOT-AUDIT.md)
- [E1-ARTIFACT-INTEGRITY-AND-RETRIEVAL-AUDIT.md](file:///e:/Thankam-Events/thankam_events/E1-ARTIFACT-INTEGRITY-AND-RETRIEVAL-AUDIT.md)
- [E1-INITIATION-ACCEPTANCE-AND-LIFECYCLE-AUDIT.md](file:///e:/Thankam-Events/thankam_events/E1-INITIATION-ACCEPTANCE-AND-LIFECYCLE-AUDIT.md)
- [E1-CONCURRENCY-AND-AUTHORIZATION-AUDIT.md](file:///e:/Thankam-Events/thankam_events/E1-CONCURRENCY-AND-AUTHORIZATION-AUDIT.md)
- [E1-HISTORICAL-COMPATIBILITY-MATRIX.md](file:///e:/Thankam-Events/thankam_events/E1-HISTORICAL-COMPATIBILITY-MATRIX.md)
- [E1-TEST-COVERAGE-AND-REGRESSION-PLAN.md](file:///e:/Thankam-Events/thankam_events/E1-TEST-COVERAGE-AND-REGRESSION-PLAN.md)
- [E1-E2-TO-E5-IMPLEMENTATION-ROADMAP.md](file:///e:/Thankam-Events/thankam_events/E1-E2-TO-E5-IMPLEMENTATION-ROADMAP.md)
- [E1-READ-ONLY-PRESERVATION-REPORT.md](file:///e:/Thankam-Events/thankam_events/E1-READ-ONLY-PRESERVATION-REPORT.md)
