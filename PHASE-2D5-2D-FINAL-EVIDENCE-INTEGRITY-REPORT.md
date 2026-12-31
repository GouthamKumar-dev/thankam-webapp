# Phase 2D.5.2 — Checkpoint D Final Evidence-Integrity Report

**Status:** COMPLETE LOCALLY — AWAITING INDEPENDENT ARCHITECTURE ACCEPTANCE  
**Scope:** Semantic verification accuracy and evidence integrity only (`quotation-semantic-parity.ts`, `quotation-semantic-parity.test.ts`). Renderers (`quotation-structured-pdf-renderer.ts`, `quotation-pdf-layout.ts`, `quotation-structured-html-renderer.ts`) were not modified.

## 1. Expected-as-Actual Assignments Removed

All four expected-as-actual assignments in `verifySemanticParity()` were removed:
- `headings.pdfActual`: now independently extracted from `pdfScope.headings.length` (via `parsePdfScopeRegion`).
- `packageScopeOccurrences.htmlActual`: now independently extracted from `htmlPackageScopeBlocks.length` (`.entry-block.entry-package` or `Package Scope Details` blocks with `.service-details`).
- `packageScopeOccurrences.pdfActual`: now independently extracted from `pdfScope.scopeBlocks.filter(b => b.isPackageScope).length`.
- `serviceDetailsBlocks.pdfActual`: now independently extracted from `pdfScope.scopeBlocks.length`.

## 2. Independent HTML & PDF Extraction

- **PDF Headings:** `extractPdfSemanticDetails` now records `fontSize` on every `PdfTextRun`. `parsePdfScopeRegion` merges multi-line headings at `x <= 40`: `13pt` (`rootHeadingPt`) headings (excluding `PACKAGE SCOPE DETAILS`) are extracted as level-1 root headings, and `11pt` (`childHeadingPt`) headings not classified as `PACKAGE` entries (`(Fixed Package)` / `(Per-Person Package)`), fallback package entries, service-details-bearing entries, or commercial row particulars are extracted as level-2 child headings.
- **PDF Menu Occurrences:** Extracted strictly by `fontSize === 10` (`menuEntryPt`) `'•  '` runs (with wrapped continuation line merging at matching `x`), completely eliminating global subtraction against `incExcSet` (Inclusions/Exclusions use `fontSize === 9.5` at `x = 44`). Verified with a dedicated test where a legitimate menu item (`Installation`) has the exact same text as a service inclusion (`Installation`).
- **Package & Service Scope:** Independently extracted for both HTML and PDF with owning entry title, section association, specification/component/inclusion/exclusion/note verification, and `refGuideHasScope === false` enforcement.

## 3. Isolated Format-Specific Negative Tests (`artifacts/phase-2d5-2d/parity/semantic-negative-tests.json`)

- **HTML-only (`11/11` failed HTML, passed PDF, intended reason matched):** `html_1_incorrect_package_ref` through `html_11_private_note_leakage`.
- **PDF-only (`14/14` failed PDF, passed HTML, intended reason matched using real mutated PDF bytes):**
  1. `pdf_1_duplicated_commercial_row`
  2. `pdf_2_unexpected_commercial_row`
  3. `pdf_3_incorrect_quantity`
  4. `pdf_4_incorrect_unit`
  5. `pdf_5_incorrect_rate`
  6. `pdf_6_incorrect_amount`
  7. `pdf_7_incorrect_gst_percent`
  8. `pdf_8_incorrect_total_label_assoc`
  9. `pdf_9_duplicated_package_scope`
  10. `pdf_10_unexpected_menu_occurrence`
  11. `pdf_11_missing_menu_occurrence`
  12. `pdf_12_incorrect_package_ref`
  13. `pdf_13_unexpected_heading`
  14. `pdf_14_private_note_leakage`

## 4. Per-Document Results, Regression, Builds & DB Preservation

- **12/12 HTML/PDF Pairs (`artifacts/phase-2d5-2d/parity/semantic-parity-results.json`):** `dParityAllPassed: true`, `status: "VERIFIED"`, `htmlPassed: true`, `pdfPassed: true`, `unverifiedConditions: []` for all 12 documents.
- **Automated Tests:** `81` passed, `0` failed, `0` skipped, `0` cancelled across `22` test files (`node -r ts-node/register --test --test-concurrency=1`).
- **Builds:** `apps/api` (`npx tsc -p tsconfig.build.json --noEmit`, `npm run build`) and `apps/web` (`npx tsc -p tsconfig.app.json --noEmit`, `npm run build`) exited `0`.
- **Database Preservation:** `countsMatch: true` and all `9` SHA-256 `fingerprintsMatch: true` in `artifacts/phase-2d5-2d/verification/inventory-verification.json`.

## 5. Remaining Unverified Guarantees & Limitations

- Automated extraction inspects HTML DOM/cells and PDFKit content-stream coordinates/fonts, not visual pixel overlap, clipping, or aesthetic spacing (manual/independent visual inspection remains separate).
- In PDF, `childHeadingPt` (`11pt`) and `serviceNamePt` (`11pt`) share `NotoSemiBold` at `x = 36`; an empty `ITEM`/`SERVICE` without service details is distinguished from a child section heading by checking whether its title appears in `pdfComm.rows` (a theoretical collision if a child heading ever had the exact same name as an empty commercial `ITEM`/`SERVICE` is not disambiguated by font alone).
