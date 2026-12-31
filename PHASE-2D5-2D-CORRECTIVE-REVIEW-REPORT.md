# Phase 2D.5.2 — Checkpoint D Corrective Review Report

**Status:** COMPLETE LOCALLY — AWAITING INDEPENDENT ARCHITECTURE ACCEPTANCE  
**Scope:** Semantic verification hardening and final evidence completion (`quotation-semantic-parity.ts`, `quotation-semantic-parity.test.ts`, `render-structured-samples.ts`). No renderer redesign; `quotation-structured-pdf-renderer.ts`, `quotation-pdf-layout.ts`, and `quotation-structured-html-renderer.ts` were not modified.

## 1. Corrections Implemented

1. **HTML Structural & Cell-Level Verification (`extractHtmlStructured`)**:
   - Replaced flat text matching with structural HTML parsing: `<div class="meta-item">` pairs, `<h[23] class="(?:root|child)-heading">` headings, `<ul class="dish-grid"><li>` menu occurrences paired with their preceding heading (`menuOccurrenceSections`), balanced-`<div>` `<div class="entry-block">` service-details blocks, `<table class="commercial-table"><tbody>` cell-level rows (`particulars`, `qty`, `unit`, `rate`, `amount`), and `.total-row` / `.grand-total` label-value pairs.
2. **PDF Position-Aware Row & Region Verification (`extractPdfSemanticDetails`, `parsePdfCommercialAndTotals`)**:
   - Replaced broad text-stripping regexes with physical page-region filtering on `y` coordinates: footer runs at `y >= 800` and continuation header runs at `page > 1 && y <= 44` are separated into `scaffoldingRuns` rather than regex-stripping business text.
   - Parsed commercial table rows by `y`-band grouping and `x`-column boundaries (`particulars < 238`, `qty 238..288`, `unit 288..353`, `rate 353..438`, `amount >= 438`), skipping repeated header bands (`PARTICULARS`) and merging multi-line wrapped particulars into the owning row.
   - Located the authoritative totals box via `Subtotal` at `x >= 280` and verified every label/value pair (`Subtotal`, `Discount`, `Additional Charges`, `Taxable Amount`, `GST (<pct>%)`, `Grand Total`).
3. **Contextual Service-Scope, Menu & Section Placement Verification**:
   - Verified service details (`description`, `specifications`, `components`, `inclusions`, `exclusions`, `customerNotes`) inside each owning `<div class="entry-block">` (HTML) and between owning entry headings before `COMMERCIAL SUMMARY` (PDF), enforcing `packageScopeCount` once-per-package scope.
   - Verified exact menu occurrence counts, order, `[displayReference]` tags, and section placement (`menuOccurrenceSections` in HTML; interleaved `orderedSectionAndEntryTokens` in PDF scope region).

## 2. Actual-Output Negative Sensitivity (`quotation-semantic-parity.test.ts`)

All `22/22` controlled actual-output anomalies were rejected (`artifacts/phase-2d5-2d/parity/semantic-negative-tests.json`):
1. `1_missing_menu_occurrence` — rejected
2. `2_unexpected_menu_occurrence` — rejected
3. `3_duplicated_menu_occurrence` — rejected
4. `4_incorrect_package_ref` — rejected
5. `5_incorrect_section_placement` — rejected
6. `6_missing_specification` — rejected
7. `7_specification_wrong_service` — rejected
8. `8_incorrect_component_qty` — rejected
9. `9_duplicated_package_scope` — rejected
10. `10_missing_inclusion` — rejected
11. `11_missing_exclusion` — rejected
12. `12_duplicated_commercial_row` — rejected
13. `13_unexpected_commercial_row` — rejected
14. `14_incorrect_commercial_qty` — rejected
15. `15_incorrect_commercial_unit` — rejected
16. `16_incorrect_commercial_rate` — rejected
17. `17_incorrect_commercial_amount` — rejected
18. `18_reordered_commercial_rows` — rejected
19. `19_incorrect_gst_percent` — rejected
20. `20_incorrect_total_label_assoc` — rejected
21. `21_missing_term` — rejected
22. `22_private_note_leakage` — rejected

## 3. Per-Document Semantic Verification Counts (`artifacts/phase-2d5-2d/parity/semantic-parity-results.json`)

All `12/12` regenerated HTML/PDF pairs passed (`dParityAllPassed: true`):

| Sample | Headings (Exp/HTML/PDF) | Menus (Exp/HTML/PDF) | Pkg Scope (Exp/HTML/PDF) | Service Blocks (Exp/HTML/PDF) | Comm Rows (Exp/HTML/PDF) | Totals Rows (Exp/HTML/PDF) |
|---|---:|---:|---:|---:|---:|---:|
| `quotation-simple-catering.pdf` | 2 / 2 / 2 | 11 / 11 / 11 | 0 / 0 / 0 | 0 / 0 / 0 | 1 / 1 / 1 | 4 / 4 / 4 |
| `quotation-structured-56175.pdf` | 2 / 2 / 2 | 1 / 1 / 1 | 0 / 0 / 0 | 0 / 0 / 0 | 3 / 3 / 3 | 6 / 6 / 6 |
| `quotation-complete-event-244125.pdf` | 3 / 3 / 3 | 1 / 1 / 1 | 0 / 0 / 0 | 2 / 2 / 2 | 6 / 6 / 6 | 6 / 6 / 6 |
| `quotation-multiple-packages-61000.pdf` | 4 / 4 / 4 | 3 / 3 / 3 | 0 / 0 / 0 | 0 / 0 / 0 | 6 / 6 / 6 | 2 / 2 / 2 |
| `quotation-old-kerala-thattukada.pdf` | 1 / 1 / 1 | 4 / 4 / 4 | 0 / 0 / 0 | 1 / 1 / 1 | 2 / 2 / 2 | 2 / 2 / 2 |
| `quotation-stage-only.pdf` | 1 / 1 / 1 | 0 / 0 / 0 | 0 / 0 / 0 | 1 / 1 / 1 | 1 / 1 / 1 | 2 / 2 / 2 |
| `quotation-large-content.pdf` | 2 / 2 / 2 | 100 / 100 / 100 | 0 / 0 / 0 | 1 / 1 / 1 | 2 / 2 / 2 | 2 / 2 / 2 |
| `quotation-missing-optional-fields.pdf` | 0 / 0 / 0 | 0 / 0 / 0 | 0 / 0 / 0 | 0 / 0 / 0 | 1 / 1 / 1 | 2 / 2 / 2 |
| `quotation-security-escaped-content.pdf` | 1 / 1 / 1 | 0 / 0 / 0 | 0 / 0 / 0 | 0 / 0 / 0 | 1 / 1 / 1 | 2 / 2 / 2 |
| `quotation-premium-wedding-full-menu.pdf` | 9 / 9 / 9 | 42 / 42 / 42 | 1 / 1 / 1 | 6 / 6 / 6 | 7 / 7 / 7 | 6 / 6 / 6 |
| `stress-oversized-spec-and-component.pdf` | 1 / 1 / 1 | 0 / 0 / 0 | 0 / 0 / 0 | 1 / 1 / 1 | 1 / 1 / 1 | 2 / 2 / 2 |
| `stress-multipage-commercial-table.pdf` | 1 / 1 / 1 | 0 / 0 / 0 | 0 / 0 / 0 | 0 / 0 / 0 | 45 / 45 / 45 | 2 / 2 / 2 |

## 4. Regression, Builds, Database Preservation & Remaining Limitations

- **Regression Suite:** `81` passed, `0` failed, `0` skipped, `0` cancelled across `22` test files (`node -r ts-node/register --test --test-concurrency=1`).
- **Commercial Fixtures:** Legacy `₹58,275` (`58275`, preserved on legacy path), Structured `₹56,175.00`, Complete Event `₹2,44,125.00`, Multiple Packages `₹61,000.00`, Fictional Premium Wedding `₹4,31,550.00`.
- **Builds:** `apps/api` (`npx tsc -p tsconfig.build.json --noEmit`, `npm run build`, compiled `dist/` HTML `9,109` chars / PDF `16,676` bytes `%PDF-`) and `apps/web` (`npx tsc -p tsconfig.app.json --noEmit`, `npm run build`) passed.
- **Database Preservation:** `countsMatch: true` and all `9` SHA-256 `fingerprintsMatch` are `true` against `starting-inventory.json` (`artifacts/phase-2d5-2d/verification/inventory-verification.json`).
- **Remaining Limitations:** PDF text extraction verifies content, coordinates, cell/row structure, and order from actual PDFKit streams, not visual pixel overlap/aesthetics (manual/independent visual acceptance remains separate). PDF heading count is verified via ordered case-insensitive section/entry token sequence rather than PDF font-size tag extraction.
