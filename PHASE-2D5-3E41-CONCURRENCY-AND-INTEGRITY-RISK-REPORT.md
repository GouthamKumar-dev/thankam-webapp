# PHASE 2D.5.3 — E.4.1: CONCURRENCY AND INTEGRITY RISK REPORT

## 1. Current Transaction Boundaries
- **Protected Retrieval (`agreement-revision-retrieval.ts`):** Uses `RepeatableRead` snapshot transactions for PostgreSQL runtime reads (`E.3/E.3+`).
- **Initiation (`initiateAgreement`):** Unwrapped `findOne()` -> external rendering -> single `prisma.quotation.update` (`updatedAt` optimistic check only; lacks `agreementStatus`, `commercialVersion`, `reviewVersion`, and `acceptedAgreementId: null` predicates).
- **Acceptance & Rejection (`acceptMyPortalAgreement` / `rejectMyPortalAgreement`):** Unwrapped `getMyPortalQuotationById` -> partial `agreementRevision.findFirst` -> single conditional `prisma.quotation.update` (`updatedAt + activeAgreementId + commercialVersion + status + agreementStatus + isDeleted`). Lacks transactional revalidation of snapshot/HTML/PDF hashes and revision inventory.
- **Soft Deletion (`remove`):** Unwrapped `findOne` -> `prisma.quotation.update({ where: { id }, data: { isDeleted: true } })` with zero `ACCEPTED` or `updatedAt` protection.
- **Manual Email (`manuallySendQuotationEmail`):** Non-atomic `findOne` -> `findUnique` -> `update customerEmail` -> `notifyCustomerByEmail` without accepted-state protection.

## 2. Race Condition Analysis Summary (`RACE-01` .. `RACE-18`)
Full scenario table stored in [E41-concurrency-risk-matrix.json](file:///e:/Thankam-Events/thankam_events/artifacts/phase-2d5-3e41/verification/E41-concurrency-risk-matrix.json):
- **Confirmed High/Critical Source Gaps:** `RACE-04` (initiation vs `remove()`), `RACE-09` (acceptance vs `remove()`), `RACE-16` (alternate email overwriting `customerEmail` on accepted agreement), `RACE-17` (`E2-OBS-08` incomplete inventory on candidate verification).
- **Source-Derived Concerns:** `RACE-01`, `RACE-02`, `RACE-03`, `RACE-08`, `RACE-12`, `RACE-13` (omission of full `WHERE` predicates in initiation and lack of inventory/artifact revalidation inside acceptance/rejection transactions).
- **Mitigated by Existing Controls:** `RACE-05`, `RACE-06`, `RACE-07`, `RACE-10`, `RACE-11` (guarded by `Quotation` conditional `WHERE` & `quotation-concurrency.test.ts`, requiring E.4.4 integrity integration), `RACE-15`, `RACE-18` (protected by E.3/E.3+ `RepeatableRead` retrieval & `EMAIL_PDF`).

## 3. Recommended E.4.3 & E.4.4 Transaction Architecture
1. **Candidate Issuance (E.4.3):** Read quotation + complete inventory (`isComplete: true`) + branding under `RepeatableRead`; render candidate HTML/PDF and verify `VERIFY_NEW_ISSUANCE` outside the write lock; then open a `RepeatableRead` (or `Serializable`) write transaction that re-reads quotation + inventory counts, asserts `updatedAt`, `commercialVersion`, `reviewVersion`, `agreementStatus`, and `activeAgreementId` match captured values, and commits revision + quotation transition atomically.
2. **Acceptance & Rejection (E.4.4):** Run `ACCEPT_AGREEMENT` / `REJECT_AGREEMENT` verification + transactional revalidation **inside the same `RepeatableRead` interactive transaction** that issues the conditional `Quotation` update (`WHERE id, updatedAt, activeAgreementId, commercialVersion, status: FINALIZED, agreementStatus: INITIATED, isDeleted: false`), eliminating any TOCTOU window between hash verification and status persistence.
