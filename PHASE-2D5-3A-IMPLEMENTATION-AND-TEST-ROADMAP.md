# Phase 2D.5.3A — Implementation and Test Roadmap

## 1. Recommended Checkpoint Scopes
- **Checkpoint B — Versioned Agreement Snapshot & Presentation Contract:**
  - Preserve `agreement-snapshot.ts` `v1` path for legacy quotations; add `AgreementSnapshotV2` (`schemaVersion: 2`) embedding `CustomerQuotationPresentationV1`, frozen `DocumentBranding`, `applicableTerms`, and canonical serialization/validation. No DB migration required (`AgreementRevision.snapshot` is `Json`). Keep `assertDocumentCompatible()` and `QUOTATION_PRESENTATION_FOUNDATION` guards active.
- **Checkpoint C — Professional Agreement HTML Renderer:**
  - Pure `renderStructuredAgreementHtml(snapshotV2)` reusing `quotation-document-tokens.ts` and structured scope/commercial/totals sections from `quotation-structured-html-renderer.ts`, with agreement header, revision metadata, and strict `escapeHtml()` (no external Google Fonts). Internal sample generation only.
- **Checkpoint D — Professional Agreement PDF Renderer:**
  - Pure `renderStructuredAgreementPdf(snapshotV2)` reusing `PdfLayoutEngine`, `quotation-document-tokens.ts`, and bundled Noto Sans (`₹` support), matching `AgreementSnapshotV2` terms (no hardcoded 50/50 split). Internal sample generation only.
- **Checkpoint E — Historical Compatibility & Integrity Verification:**
  - Verify `v1` + `v2` snapshot coexistence, checksum verification (`htmlSha256`, `pdfSha256`, `snapshotSha256`), immutability after quotation/catalog/branding/private-note edits, tamper detection, concurrency, and agreement HTML/PDF semantic parity. Public customer activation remains deferred to Phase 2D.5.4.

## 2. Regression Fixtures & Future Test Plans
- **Regression Fixtures:** Reuse Fixture A (`₹58,275` legacy), Fixture B (`₹56,175` structured), Fixture C (`₹2,44,125` complete event), Fixture D (`₹61,000` multiple packages), and Fixture E (`₹4,31,550` fictional premium wedding).
- **Historical Compatibility:** Since local DB has `0` `AgreementRevision` rows, verify `v1` snapshot reading and byte-identical `v1` HTML/PDF preservation using controlled test fixtures.
- **Immutability / Tamper / Concurrency:** Plan controlled tests for catalog/quote/branding/terms/private-note mutations post-issuance, corrupted HTML/PDF/checksums, and competing issuance/acceptance/rejection/amendment transactions.
- **Existing Unrelated Blockers:** 7 obsolete `Item.basePrice` errors in 4 inactive scripts; legacy quotation HTML `<title>` escaping follow-up; `QUOTATION_PRESENTATION_FOUNDATION` default-off gate.
