# Phase 2D.5.2 — Checkpoint D: Pagination & Hardening Corrections (C-01 through C-08)

| ID | Finding | Original Behavior | Corrective Implementation |
|---|---|---|---|
| **C-01** | Conservative paragraph pagination | `drawWrappedText()` jumped to a new page whenever `fullH <= fullContinuationHeight` even if substantial space remained | Removed full-page jump; splits via `splitVisualLines()`, renders meaningful first fragment (`>= 2` lines) on current page with widow control, and continues seamlessly |
| **C-02** | Incomplete heading keep-with-next | `drawHeadingWithKeep()` used estimated `28–32 pt` heights | Added `measureHeading()`, `measureTableMinHeight()`, `measureEntryFirstHeight()`, `measureSectionFirstHeight()`, and `measureServiceDetailsFirstHeight()` for exact chained reservations |
| **C-03** | Orphaned table headers | `drawMeasuredTable()` reserved hardcoded `headerH + 24` | Measures actual `firstRowH` (or `lineStep + padY * 2` for oversized first rows) before drawing table header |
| **C-04** | Disconnected commercial totals | Totals block jumped alone to Page 3 in complete-event sample | Added `keepFinalRowWithHeight` in `drawMeasuredTable()` so final commercial row + totals move together with repeated table header |
| **C-05** | Unmeasured continuation headers/footers | Fixed `y = 34` / `804` positions and single-line clipping | Measured `contHeaderBottomY` and `footerH` dynamically before `PdfLayoutEngine` construction; wrapped long branding/refs safely |
| **C-06** | Arbitrary `fontDir` option | `StructuredPdfRenderOptions.fontDir` allowed arbitrary directories | Removed `fontDir` from `StructuredPdfRenderOptions`; `resolveApprovedNotoSansFonts()` resolves exclusively from approved roots; tests use internal `resolveNotoSansFromDirectory()` |
| **C-07** | Unicode fragmentation & glyph policy | Code-point `Array.from()` splitting; silent missing glyphs | Used `Intl.Segmenter(..., { granularity: 'grapheme' })` + `assertSupportedPdfGlyphs()` fail-closed `BadRequestException` |
| **C-08** | Grand-total typography mismatch | Hardcoded `13 pt` | Applied `DOCUMENT_TYPOGRAPHY.grandTotalPt` (`16 pt`) with dynamically measured banner height |

## Before-and-After Page Counts (`artifacts/phase-2d5-2d/diagnostics/pagination-before-after.json`)
All 12 PDFs retain exact readable typography (`2, 1, 3, 2, 2, 1, 7, 1, 1, 5, 6, 4` = `35` total pages), with `Simple Catering` keeping `NOTES & TERMS` attached to terms on Page 2 (`headingPageBreaks: 1`), `Complete Event` pairing the final commercial row + totals with repeated table header on Page 3 (`tableContinuations: 1`), and `Oversized Stress` flowing descriptions across available space (`oversizedTextFragments: 7`, `oversizedTableRows: 1`, `tableContinuations: 1`).
