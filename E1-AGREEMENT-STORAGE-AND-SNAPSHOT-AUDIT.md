# E1 Supporting Audit — Agreement Storage & Snapshot Architecture

## 1. Database Schema & Migrations

- **Prisma Schema:** [schema.prisma](file:///e:/Thankam-Events/thankam_events/apps/api/prisma/schema.prisma) (`enum AgreementStatus` lines `34–39`; `model Quotation` lines `169–219`; `model AgreementRevision` lines `221–233`).
- **Migrations:** [20260509144443_agreement_workflow](file:///e:/Thankam-Events/thankam_events/apps/api/prisma/migrations/20260509144443_agreement_workflow/migration.sql) and [20261211000000_commercial_integrity](file:///e:/Thankam-Events/thankam_events/apps/api/prisma/migrations/20261211000000_commercial_integrity/migration.sql).

### AgreementRevision Immutability & Constraints (`E1-STORAGE-001`)
- `AgreementRevision.quotationId` has `FOREIGN KEY ("quotationId") REFERENCES "Quotation"("id") ON DELETE RESTRICT ON UPDATE CASCADE` + index `AgreementRevision_quotationId_idx`.
- Runtime application code has **1** `CREATE` path (`initiateAgreement`, nested `agreementRevisions: { create }`) and **0** `UPDATE`/`DELETE` paths on `AgreementRevision`.
- **Gaps:** No DB-level immutability trigger (`BEFORE UPDATE OR DELETE`) on `AgreementRevision`, no FK constraint from `Quotation.activeAgreementId` / `acceptedAgreementId` -> `AgreementRevision(id)`, and `QuotationsService.remove()` (`quotations.service.ts:1951–1963`) allows soft-deleting (`isDeleted: true`) an `ACCEPTED` quotation without guard.

## 2. Read-Only Local Database Historical Inventory

Executed inside PostgreSQL `SET TRANSACTION READ ONLY` against `thankam_events` (`public`, `5432`):
- **Quotations:** `4` total (`4` active, `0` soft-deleted, all `4` `agreementStatus = NOT_INITIATED`).
- **AgreementRevisions:** `0` total (`0` V1, `0` V2, `0` missing/corrupted).
- **Historical Evidence Limitation:** Because local DB holds `0` `AgreementRevision` rows, empirical backward compatibility against pre-existing stored rows cannot be demonstrated in E.1.

## 3. Dual-Version Snapshot Architecture (`E1-SNAPSHOT-001`)

- **V1 Creator ([agreement-snapshot.ts](file:///e:/Thankam-Events/thankam_events/apps/api/src/modules/quotations/agreement-snapshot.ts)):** Captures `{ schemaVersion: 1, agreementId, issuedAt, quotation: customerQuotation(q), company, presentation: presentQuotation(q) }`. No payload checksum, no structured sections/serviceDetails, optional legacy `quotation.id` / `commercialVersion`.
- **V2 Contract ([agreement-snapshot-v2.ts](file:///e:/Thankam-Events/thankam_events/apps/api/src/modules/quotations/agreement-snapshot-v2.ts)):** `createAgreementSnapshotV2`, `verifyAgreementSnapshotV2`, `projectAgreementPresentation`. Enforces canonical `CANONICAL_JSON_V1` SHA-256 over exact stored payload prior to reconstruction, strict allowlists, frozen branding & PNG/JPEG `logoDataUri` checks, `applicableTerms`, 8 MiB limit (`8,388,608` bytes), and 4-field `AgreementRevisionContext` (`NOT_CHECKED` / `PARTIALLY_VERIFIED` / `VERIFIED` / mismatch throws).
- **Dual-Version Reader ([agreement-snapshot-reader.ts](file:///e:/Thankam-Events/thankam_events/apps/api/src/modules/quotations/agreement-snapshot-reader.ts)):** `readAgreementSnapshot()` dispatches `schemaVersion === 1` (`LEGACY_SNAPSHOT_WITHOUT_CHECKSUM`, `UNAVAILABLE_HISTORICAL` for missing legacy `quotationId`/`commercialVersion`) vs `schemaVersion === 2` (`verifyAgreementSnapshotV2`). Blocks malformed V2 payloads from falling back to V1 (`if ('payload' in raw || 'integrity' in raw)`).
- **Confirmed Gap:** `QuotationsService` (`quotations.service.ts:36`) does not import `readAgreementSnapshot` or `verifyAgreementSnapshotV2`; `getMyPortalAgreementHtml` reads `(revision.snapshot as { presentation?: unknown }).presentation` raw.
