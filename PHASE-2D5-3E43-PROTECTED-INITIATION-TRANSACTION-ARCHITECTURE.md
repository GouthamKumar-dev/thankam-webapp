# PHASE 2D.5.3 — PROTECTED INITIATION TRANSACTION ARCHITECTURE

## 1. End-to-End Call Graph (Actual Implementation)
```text
POST /quotations/:id/agreement/initiate [ADMIN JWT + ValidationPipe(forbidNonWhitelisted)]
  -> QuotationsController.initiateAgreement(id, InitiateAgreementDto)
    -> QuotationsService.initiateAgreement(id, customPdfBase64)
      1. validateCustomAgreementPdfRejected(customPdfBase64)               [fail-fast 400]
      2. captureAuthoritativeInitiationState()                             [RepeatableRead TX]
         ├─ Load Quotation (isDeleted: false + sections/items/menu/user; no privateNotes)
         ├─ Load full unpaginated AgreementRevision inventory -> isComplete: true
         ├─ assertInitiationEligibility() (classifyAgreementLifecycle + assertDocumentCompatible + status checks)
         ├─ Load Setting('company') + normalizeCompanySetting()
         └─ Detach render objects + build CapturedInitiationStateToken -> close RepeatableRead TX
      3. prepareAndVerifyCandidateAgreement()                              [No open DB TX]
         ├─ Generate server randomUUID() + server issuedAt
         ├─ Build trusted 4-field candidateContext
         ├─ Render HTML & PDF + cloneOwnedCandidatePdf() + makeAgreementSnapshot()
         ├─ Compute exact htmlSha256 & pdfSha256
         └─ evaluateAgreementOperationIntegrity('VERIFY_NEW_ISSUANCE') -> require candidateArtifactVerified === true
      4. persistProtectedInitiation()                                      [Serializable TX]
         ├─ Reload Quotation + full unpaginated AgreementRevision inventory
         ├─ assertCapturedStateUnchanged(capturedToken, reloaded)
         ├─ assertHistoricalInventoryUnchanged(capturedInv, reloadedInv, agreementId)
         ├─ assertInitiationEligibility()
         ├─ Re-run evaluateAgreementOperationIntegrity('VERIFY_NEW_ISSUANCE') on exact candidate bytes
         ├─ tx.quotation.update(where: buildExplicitInitiationWherePredicate(capturedToken), data: { ..., agreementRevisions: { create } })
         └─ mapInitiationPersistenceError() (P2025/P2034 -> 409 STALE_REVIEW, P2002 -> 409 IDENTITY_MISMATCH, unknown -> 500 INFRASTRUCTURE_ERROR)
      5. Post-Commit Workflow & Notification Dispatch                      [After commit only]
         ├─ workflowGateway.emitQuotationStatusUpdated / emitAgreementInitiated
         └─ Promise.resolve(notifyCustomerByEmail(id, 'AGREEMENT_INITIATED', undefined, undefined, persisted.agreementId)).catch(...)
              └─ retrieveProtectedAgreementEmailPdf(prisma, id, persisted.agreementId) [E.3 protected EMAIL_PDF]
```

## 2. Transaction Boundaries & Isolation Guarantees
- **Capture boundary (`runConsistentRead`):** Uses `Prisma.TransactionIsolationLevel.RepeatableRead` on root `PrismaClient` (or direct caller `TransactionClient` inside rollback-only test transactions), preventing read skew between `Quotation` fields, historical `AgreementRevision` rows, and `Setting('company')`.
- **Detached rendering window:** All PDFKit & HTML rendering executes outside database locks using detached deep-copied plain/Date/Decimal values so slow PDF generation cannot hold row or predicate locks.
- **Persistence boundary (`runSerializableWrite`):** Uses `Prisma.TransactionIsolationLevel.Serializable` on `PrismaClient`, closing read-modify-write and inventory-insert windows across concurrent transactions (`RACE-E43-01`..`05`), backed by explicit nullable `AND` predicates (`activeAgreementId`, `acceptedAgreementId`, `acceptedCommercialVersion`, `requestStatus`, `presentationSchemaVersion`, `updatedAt`, `commercialVersion`, `reviewVersion`, `status`, `agreementStatus`, `source`, `isDeleted: false`) and atomic nested `agreementRevisions.create`.

## 3. Error Classification Boundary
- `BadRequestException` (`400`): Ineligible business state, custom `pdfBase64` submission, non-whitelisted request properties, structured presentation restriction.
- `NotFoundException` (`404`): Missing or already soft-deleted quotation on initial capture.
- `AgreementIntegrityConflictException` / `ConflictException` (`409`): Contradictory lifecycle state, missing historical original, incomplete/tampered candidate, stale capture state/inventory on reload, `P2025`, `P2034`, `P2002` (all sanitized without SQL/stack/bytes).
- `AgreementInfrastructureErrorException` (`500`): Database/inventory query failures and unexpected persistence exceptions (`AGREEMENT_INFRASTRUCTURE_ERROR`).

## 4. Remaining Limitations
- Acceptance/rejection paths (`acceptMyPortalAgreement`, `rejectMyPortalAgreement`) do not yet invoke E.2 integrity or `RepeatableRead`/`Serializable` transactions (`E.4.4`).
- `emailService.send` remains external/best-effort post-commit without an outbox table.
- Authenticated real browser execution of `customer-requests.tsx` remains deferred to browser QA.
