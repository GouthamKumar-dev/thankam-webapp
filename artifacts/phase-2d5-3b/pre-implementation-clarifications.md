# Phase 2D.5.3B — Pre-Implementation Source Clarifications

1. **Clarification 1 — Version 1 `serviceDetails`:**
   - `customerQuotation()` (`apps/api/src/modules/quotations/customer-projection.ts:5-15`) **does** allowlist and store item-level `serviceDetails` (`schemaVersion: 1`, `description`, `customerNotes`, `specifications`, `components`, `inclusions`, `exclusions`) on `snapshot.quotation.items[]` when `row.serviceDetails !== undefined`.
   - However, `makeAgreementSnapshot()` (`agreement-snapshot.ts:5-7`) omits `quotation.sections` (`QuotationSection[]` hierarchy), and `presentQuotation()` + legacy `renderAgreementHtml()` / `generateAgreementPdf()` do **not** render `serviceDetails` or `QuotationSection` headings.
2. **Clarification 2 — Converted customer requests:**
   - `initiateAgreement()` (`quotations.service.ts:1296-1311`) allows `FINALIZED` quotations OR `source === 'CUSTOMER_PORTAL'` with `requestStatus === 'CONVERTED'`, and sets `status: QuotationStatus.FINALIZED` in the `quotation.update()` (`1325`).
   - `acceptMyPortalAgreement()` (`1851-1855`) and `rejectMyPortalAgreement()` (`1907-1911`) require `quotation.status === QuotationStatus.FINALIZED` and `quotation.agreementStatus === AgreementStatus.INITIATED`. Thus, by the time acceptance/rejection runs, `initiateAgreement()` has already transitioned `CONVERTED` portal quotations to `FINALIZED`. Lifecycle is preserved untouched.
3. **Clarification 3 — Version 1 reader behavior:**
   - Discriminator: `snapshot.schemaVersion === 1` (`agreement-snapshot.ts:6`).
   - Required v1 fields: `schemaVersion: 1`, `agreementId`, `issuedAt`, `quotation`, `company`, `presentation`.
   - Existing consumers (`getMyPortalAgreementHtml` `1835-1836`) read `(revision.snapshot as { presentation?: unknown }).presentation` permissively without runtime schema validation or checksum verification.
4. **Clarification 4 — Existing checksum semantics:**
   - Algorithm: `SHA-256` lowercase hex (`createHash('sha256')`).
   - HTML checksum (`1317`): `createHash('sha256').update(html, 'utf8').digest('hex')` stored in `AgreementRevision.htmlSha256`.
   - PDF checksum (`1319`): `createHash('sha256').update(pdf).digest('hex')` (raw PDF binary bytes) stored in `AgreementRevision.pdfSha256`.
   - `acceptedDocumentSha256` (`1872`): stores `revision.htmlSha256` on `Quotation` at acceptance.
   - No `snapshotSha256` exists in v1, and existing download/acceptance paths do **not** re-verify `htmlSha256` or `pdfSha256` on read.
5. **Clarification 5 — Applicable terms sources:**
   - Saved `quotation.terms` (`schema.prisma:199`); `Setting` (`key: 'company'`) has no `defaultTerms` column in `normalizeCompanySetting()`.
   - Legacy `renderAgreementHtml()` (`752-772`) uses `quotation.terms` if non-empty, else 10 hardcoded `defaultTerms` `<li>` items, plus `advanceAmount = 0`.
   - Legacy `generateAgreementPdf()` (`quotation-pdf.service.ts:983-1002`) hardcodes a `50% ADVANCE` / `50% FINAL BALANCE` schedule.
   - Version 2 eliminates invented payment obligations and requires explicit `AgreementApplicableTermsV1` (`SAVED_QUOTATION_TERMS` | `EXPLICIT_APPROVED_TERMS` | `EXPLICIT_NONE`) without auto-appending default terms.
