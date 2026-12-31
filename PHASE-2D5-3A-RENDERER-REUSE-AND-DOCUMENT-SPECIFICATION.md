# Phase 2D.5.3A — Renderer Reuse and Document Specification

## 1. Existing Agreement Renderers
- **HTML (`renderAgreementHtml`, `quotations.service.ts:672-1283`):** Uses `presentQuotation()` (legacy commercial renderer), external Google Fonts `@import`, `advanceAmount = 0`, and 10 hardcoded fallback `defaultTerms`. Escapes customer/company/item fields with `this.escapeHtml()`, but hardcodes Email as `—`.
- **PDF (`generateAgreementPdf`, `quotation-pdf.service.ts:879-1180`):** Uses PDFKit with `Helvetica`/`Helvetica-Bold` (no native `₹`), `isServiceItem()` heuristics, and hardcoded `50% ADVANCE` / `50% FINAL BALANCE` schedule (inconsistent with `renderAgreementHtml`).

## 2. Quotation Renderer Reuse Matrix
- **Reusable without modification:** `DOCUMENT_COLORS`, `DOCUMENT_TYPOGRAPHY`, `A4_GEOMETRY`, `formatInrString`, `formatDocumentDate`, `prepareLocalLogoDataUri`, `assertValidLogoDataUri`, `DocumentBranding` (`quotation-document-tokens.ts`), `PdfLayoutEngine` (`quotation-pdf-layout.ts`), Noto Sans font assets (`apps/api/assets/document-fonts/noto-sans/`).
- **Reusable with small adaptation:** Section/menu/service-details/commercial-summary/totals layout helpers from `quotation-structured-html-renderer.ts` and `quotation-structured-pdf-renderer.ts` (replacing `"QUOTATION"` header/labels with `"SERVICE AGREEMENT"` + agreement identity/revision/applicable terms).
- **Semantic verification reuse:** `extractHtmlStructured`, `extractPdfSemanticDetails`, `parsePdfCommercialAndTotals`, `parsePdfScopeRegion`, and `verifySemanticParity` patterns from `quotation-semantic-parity.ts` can be adapted for agreement HTML/PDF parity.

## 3. Acceptance Artifact Alternatives
- **Option A (Recommended):** Preserve issued `AgreementRevision` bytes (`html`/`pdf`) untouched; store acceptance evidence (`acceptedAgreementId`, `acceptedCommercialVersion`, `acceptedByPhone`, `acceptedDocumentSha256`, `agreementAcceptedAt`) on `Quotation` / portal UI.
- **Option B:** Separate immutable acceptance receipt artifact generated post-acceptance.
- **Option C:** New accepted-agreement artifact referencing original revision.
- **Why Option A:** Matches existing `Quotation` acceptance fields and `AgreementRevision` immutability without mutating issued PDF/HTML bytes.
