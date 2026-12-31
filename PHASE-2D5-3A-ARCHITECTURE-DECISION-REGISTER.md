# Phase 2D.5.3A — Architecture Decision Register

All 15 Phase 2D.5.3 architectural principles are approved; the 18 implementation-level decisions below require explicit architecture/business sign-off before or during Checkpoints B–E:

| ID | Title | Current State | Recommended Option | Checkpoint |
|---|---|---|---|---|
| `DEC-01` | Future snapshot schema version | `schemaVersion: 1` in `agreement-snapshot.ts` | Additive `schemaVersion: 2` (`AgreementSnapshotV2`) | Checkpoint B |
| `DEC-02` | Embedded projection vs dedicated model | `makeAgreementSnapshot` embeds `presentQuotation` | Embed `CustomerQuotationPresentationV1` inside `AgreementSnapshotV2` (Option A) | Checkpoint B |
| `DEC-03` | Frozen branding representation | Raw `getCompanyBranding()` stored in `company` | Freeze explicit `DocumentBranding` allowlist inside `AgreementSnapshotV2` | Checkpoint B |
| `DEC-04` | Agreement-specific metadata | `agreementId`, `issuedAt`, `commercialVersion` | Include `agreementId`, `quotationReference`, `commercialVersion`, `issuedAt`, optional `revisionNumber` | Checkpoint B |
| `DEC-05` | Agreement reference & revision display | `quotationNumber` displayed as Agreement No. | Display `quotationReference` + `Agreement Revision` (`agreementId` short/seq) | Checkpoint C/D |
| `DEC-06` | Applicable terms precedence | `renderAgreementHtml` uses `quotation.terms` or 10 hardcoded defaults; PDF uses 50/50 clauses | Freeze explicit `applicableTerms` in snapshot; require business approval before changing default terms | Checkpoint B |
| `DEC-07` | Snapshot serialization | `JSON.parse(JSON.stringify(...))` | Deterministic sorted-key canonical JSON for `AgreementSnapshotV2` + `snapshotSha256` | Checkpoint B |
| `DEC-08` | Historical snapshot reader strategy | Only `schemaVersion: 1` exists (`0` DB rows) | Dual reader (`v1` legacy + `v2` structured); never silently upgrade `v1` | Checkpoint B/E |
| `DEC-09` | Issued artifact preservation | `html` (`@db.Text`) + `pdf` (`Bytes`) in `AgreementRevision` | Keep PostgreSQL `AgreementRevision` storage (no R2/object-store migration) | Checkpoint B |
| `DEC-10` | Acceptance evidence representation | Stored on `Quotation` (`acceptedAgreementId`, `acceptedDocumentSha256`, etc.) | Keep existing fields; add checksum verification before acceptance | Checkpoint E |
| `DEC-11` | Acceptance receipt / accepted artifact | Portal displays signed status; issued bytes untouched | Option A (preserve issued bytes untouched; portal displays acceptance state) | Checkpoint C/D |
| `DEC-12` | Revision supersession | `activeAgreementId` overwritten on re-initiation after `REJECTED`; old `AgreementRevision` retained | Keep prior `AgreementRevision` rows; clarify whether admin revision history UI is needed | Checkpoint E |
| `DEC-13` | Accepted agreement amendment | Blocked (`update` & `setStatus(DRAFT)` reject `ACCEPTED`) | Preserve strict lock on `ACCEPTED` quotations | Checkpoint E |
| `DEC-14` | Custom PDF compatibility | Blocked in `initiateAgreement()` (`quotations.service.ts:1292`) | Keep custom PDF issuance blocked until separate integrity policy is approved | Checkpoint B–E |
| `DEC-15` | Issuance transaction boundary | Render before `quotation.update` with `updatedAt` lock | Keep render-outside-TX + strengthen `where` with `status`/`agreementStatus` predicates | Checkpoint E |
| `DEC-16` | Renderer component reuse | Legacy `renderAgreementHtml` + `Helvetica` PDF | Reuse `quotation-document-tokens.ts` + `PdfLayoutEngine` + Noto Sans | Checkpoint C/D |
| `DEC-17` | Agreement semantic verification | None for agreements | Adapt `quotation-semantic-parity.ts` for Agreement HTML/PDF vs `AgreementSnapshotV2` | Checkpoint E |
| `DEC-18` | Historical document access | Serves stored `revision.html`/`pdf` when `activeAgreementId` set | Keep serving stored bytes + verify `htmlSha256`/`pdfSha256` on retrieval | Checkpoint E |
