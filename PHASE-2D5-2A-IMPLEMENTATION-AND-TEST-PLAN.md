# Phase 2D.5.2 — Checkpoint A: Implementation and Verification Plan

**Status:** CHECKPOINT A COMPLETE — READY FOR ARCHITECTURE & DESIGN REVIEW

---

## 1. Checkpoint B Plan — Professional Quotation HTML Renderer (Deferred until approval)

1. Create `quotation-document-tokens.ts` with approved Navy/Gold print palette, typography tokens, `DocumentBranding` interface, Decimal-safe INR string formatting, and date formatting.
2. Create `quotation-structured-html-renderer.ts` exporting `renderStructuredQuotationHtml(projection: CustomerQuotationPresentationV1, branding: DocumentBranding): { html: string }`.
3. Implement strict `escapeHtml()` on every user/admin/company text field; embed logo only from approved local/branding source without external network fonts or scripts.
4. Render header, customer/event card, 2-level `sections[]` + `unsectionedEntries[]`, compact dish lists, package badges (`Package A`/`B`), once-per-package `serviceDetails`, `ITEM`/`SERVICE` `serviceDetails` tables/lists, authoritative `commercialSummary`, and `terms`.
5. Add unit tests verifying HTML escaping (XSS payloads), all 4 pricing fixtures, 20-fixture coverage, and private-marker absence.

## 2. Checkpoint C Plan — Professional Quotation PDF Renderer (Deferred until approval)

1. Create `quotation-structured-pdf-renderer.ts` using `pdfkit@0.20.2` (`size: 'A4'`, `bufferPages: true`).
2. Implement A4 geometry (`595.28 × 841.89 pt`, margins `42/52/36/36 pt`), first-page header with `Thankam_Logo.png`, continuation headers on pages `2..N`, and two-pass `Page X of Y` footers.
3. Implement dynamic `heightOfString()` + `ensureSpace()` pagination with heading keep-with-next, repeated table headers for specification/component/commercial tables, and natural multi-page splitting for long descriptions and 100+ dish menus.
4. Note on `₹` glyph: Either bundle a licensed local `.ttf` font (requires approval) or retain `Rs. ` in PDFKit `Helvetica` (consistent with existing `quotation-pdf.service.ts`).
5. Add internal script `scripts/render-structured-samples.ts` (no public route, `assertDocumentCompatible()` untouched) to generate fictional HTML & PDF samples.

## 3. Checkpoint D Plan — Verification, Parity & Visual QA (Deferred until approval)

1. **HTML/PDF Semantic Parity:** Automated test comparing extracted PDF text/totals against HTML content across all 20 fixtures (reference, customer, event, headings, dishes, package membership, service scope, commercial rows, totals, terms).
2. **Visual Verification:** Convert generated PDFs to page images locally (using headless Chrome/Edge PDF viewer or approved local rasterizer) and inspect for overlaps, clipping, orphan headings, table header repetition, and footer collisions.
3. **Regression & Guard Preservation:** Run full API test suite, verify legacy HTML/PDF renderers unchanged, verify historical agreement artifacts untouched, verify `QUOTATION_PRESENTATION_FOUNDATION` default-off and `assertDocumentCompatible()` intact, verify DB counts/fingerprints unchanged, and produce sanitized `THANKAM-PHASE-2D5-2-REVIEW-PACKAGE.zip`.

## 4. Known Blockers & Required Approvals

- **Existing Blockers (unchanged from Phase 2D.5.1):**
  1. Repo-wide `apps/api` `npx tsc --noEmit` has 7 pre-existing `Item.basePrice` errors in 4 inactive `scripts/*.ts` files (`tsconfig.build.json --noEmit` and `npm run build` pass).
  2. Authenticated desktop/mobile browser QA remains pending; previous headless Chrome GPU failure means server PDF must not rely on headless Chrome.
- **Approvals Requested Before Checkpoint B/C:**
  1. Approval of **Option A** (independent pure HTML + `pdfkit@0.20.2` renderers sharing `quotation-document-tokens.ts`).
  2. Approval of whether PDFKit should keep `Rs. ` with built-in `Helvetica` or bundle a licensed local `.ttf` font for native `₹` (`U+20B9`) rendering in Checkpoint C.
