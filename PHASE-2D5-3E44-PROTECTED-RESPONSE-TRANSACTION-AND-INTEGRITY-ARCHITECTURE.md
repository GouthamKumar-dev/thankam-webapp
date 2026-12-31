# Phase 2D.5.3 E.4.4 — Protected Response Transaction and Integrity Architecture

**Module:** [agreement-protected-response.ts](file:///E:/Thankam-Events/thankam_events/apps/api/src/modules/quotations/agreement-protected-response.ts)

---

## 1. Execution Flow & Lock Ordering

Both `persistProtectedAcceptance` and `persistProtectedRejection` share one unified transactional pipeline (`persistProtectedResponseProduction` -> `executeProtectedResponseInsideTransaction`) inside `Prisma.TransactionIsolationLevel.Serializable`:

1. **Transaction Capability Guard:** Fail closed with `AgreementInfrastructureErrorException` (HTTP `500`) whenever `prisma.$transaction` is absent; direct unisolated writes never execute.
2. **Pre-Diagnostic Ownership Check:** Verify normalized 10-digit portal phone (`normalizePortalPhone`) and `CUSTOMER_PORTAL` + `isDeleted: false` ownership via `buildAuthoritativeQuotationWhere` before revealing DTO or integrity state (`404 NotFoundException` on unauthorized/deleted/admin quotations).
3. **Synchronous Locally Owned Input Validation (`establishOwnedValidatedResponseInput`):** Validate plain-object prototype, 36-char strict UUID `agreementId`, finite positive integer `commercialVersion` (`1..2147483647`), and trimmed non-blank `reason` (`>= 3` chars for rejection).
4. **Deterministic Row Lock Acquisition:** Acquire `FOR UPDATE` on `Quotation` first, reload `rawQuotation`, run `assertDocumentCompatible`, load complete `AgreementRevision` inventory, then acquire `FOR UPDATE` on the selected `AgreementRevision` before reading payload bytes (`Quotation -> AgreementRevision` fixed lock order prevents AB-BA deadlocks).
5. **Integrity Evaluation:** Validate inventory consistency (`validateInventoryRecordConsistency`), clone owned PDF bytes, and invoke `evaluateAgreementOperationIntegrity` (`ACCEPT_AGREEMENT` or `REJECT_AGREEMENT`) verifying lifecycle state, `submittedContext` (`agreementId` + `commercialVersion`), applicable historical V1 / revision-bound V2 snapshot, and **both** original HTML and PDF SHA-256 digests.
6. **Optimistic Transactional Write & Conflict Mapping:** Execute `tx.quotation.update` with `updatedAt`, `commercialVersion`, `activeAgreementId`, `status: FINALIZED`, `agreementStatus: INITIATED`, `isDeleted: false`, and explicit `null` `AND` predicates on acceptance evidence columns. `P2025`, `P2034`, and PostgreSQL `40001` map to sanitized HTTP `409 STALE_AGREEMENT`; `AgreementRevision` rows remain completely immutable.
7. **Post-Commit Isolated Notifications:** Gateway events (`emitAgreementFeedback`) and acceptance confirmation emails (`notifyCustomerByEmail(..., 'AGREEMENT_ACCEPTED', ..., committedAgreementId)`) run post-commit inside independent `try/catch` + `.catch()` wrappers so channel failures never trigger rollbacks or mask each other.
