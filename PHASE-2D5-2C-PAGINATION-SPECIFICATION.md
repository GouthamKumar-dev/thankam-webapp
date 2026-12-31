# Phase 2D.5.2 — Checkpoint C: Pagination Specification

## 1. A4 Page Geometry
- **Page:** A4 Portrait (`595.28 × 841.89 pt`).
- **Margins:** Top `42 pt`, Bottom `52 pt`, Left `36 pt`, Right `36 pt`.
- **Usable Content Width:** `523.28 pt`.
- **Continuation Page Bounds:** Continuation header occupies `y = 20..34 pt`; body resumes at `PDF_CONT_TOP_Y = 48 pt` down to `PDF_BODY_BOTTOM_Y = 789.89 pt` (`741.89 pt` usable height).
- **Footer Zone:** Hairline rule at `y = 804 pt`, text at `y = 810 pt` (`lineBreak: false` to prevent PDFKit auto-pagination).

## 2. Ordinary vs. Oversized Content Continuation
- **Ordinary Blocks:** `ensureSpace(height)` advances to a new page if `y + height > PDF_BODY_BOTTOM_Y`.
- **Heading Keep-With-Next:** `drawHeadingWithKeep()` requires `spaceBefore + titleH + spaceAfter + keepWithNextHeight` before drawing, preventing orphaned headings.
- **Oversized Text (`drawWrappedText`):** When `heightOfString()` exceeds `fullContinuationHeight`, `splitVisualLines()` splits by paragraph (`\n`), word tokens, and Unicode code points (`Array.from()` — never splitting surrogate pairs). Each fragment is measured to fill `remainingHeight` with a defensive progress invariant.
- **Oversized Table Rows (`drawMeasuredTable`):**
  - Ordinary rows (`rowH <= fullContinuationHeight - headerH - 4`) stay intact; on page break, `drawHeader()` repeats the column headers.
  - Oversized rows (`rowH > fullContinuationHeight - headerH - 4`) split cell-by-cell into visual line slices across pages, repeating table headers on every continuation page and marking continuation slices in column 0 (`(cont.)`) without duplicating commercial amounts.
- **Two-Pass Page Numbering (`finalizeFooters`):** Uses `bufferPages: true` and `doc.bufferedPageRange()` after all content is laid out to stamp `Page X of Y` with `margins.bottom = 0` so zero trailing blank pages are created.
