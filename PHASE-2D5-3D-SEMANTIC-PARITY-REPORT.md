# Phase 2D.5.3 Checkpoint D — Semantic Parity Report

## 1. Verification Architecture (`agreement-pdf-semantic-verification.ts`)

- **Independent Expected Manifest:** Reuses `buildExpectedAgreementManifest(agreement)` derived strictly from `AgreementPresentationV1`.
- **Actual PDF Extraction:** Uses `extractPdfSemanticDetails(pdf)` (`zlib.inflateSync` + ToUnicode CMap decoding + `(x, y)` coordinates + font weights resolved from `/BaseFont` object references) plus raw PDF structural/security inspection (`/Catalog`, `/Subtype /Image`, `/BaseFont`, disallowed `/JS`/`/JavaScript`/`/Launch`/`/OpenAction`/`/AA`/`/EmbeddedFiles`/`/AcroForm`, `Info` metadata).
- **Continuation & Footer Filtering:** Excludes only `Page X of Y` / footer band (`y >= 800`) and continuation header band (`page >= 2 && y <= 55`).
- **Coordinate & Font-Aware Verification:**
  - Verifies `AGREEMENT` title, frozen branding (`name`, `legalName`, `tagline`, `contactLine`), and identity/event metadata pairs by column coordinates.
  - Distinguishes root (`13 pt` Bold) vs child (`11 pt` Bold) headings, entry titles (`11 pt` SemiBold), menu items (`10 pt` Regular `• ...`), specifications (`x < 201` vs `x >= 201`), included components (column `x` ranges mapped from `<thead>`), inclusions/exclusions, customer notes, commercial rows (5 `x` bands), totals, and applicable terms (checking unauthorized payment wording strictly outside `Applicable Terms & Conditions`).
  - Checks privacy markers in both body text and `Info` metadata.

## 2. Outcomes & Honest Limitation

- **No-Logo Sample (`agreement-missing-optional-fields.pdf`):** `VERIFIED` (`0` failures, `0` unverified).
- **13 Logo-Bearing Samples + Stress Sample:** `0` failures (`pdfFailures: []`, `parityFailures: []`), status `PARTIAL_UNVERIFIED` solely due to the documented limitation:
  - `Embedded PDF logo pixel-level equality`: PDFKit recompresses PNG/JPEG streams into PDF XObjects; XObject presence is verified programmatically and visual equivalence is verified via page rasterization.
- **Three-Way Parity:** All `14` accepted C+ HTML files and snapshot payload SHA-256 digests remained byte-identical; `parityFailures` was `[]` across all `14` samples.

## 3. Positive Edge Cases & Isolated PDF-Only Negative Scenarios

- **Positive Edge Cases (`agreement-structured-pdf-renderer.test.ts`):** Passed for repeated identical section titles, repeated dish names, dish name matching inclusion text, `'0'` vs `null` component quantity, missing logo, `guestCount: 0`, `EXPLICIT_APPROVED_TERMS` with `50% ADVANCE` / `Balance Due`, and `EXPLICIT_NONE`.
- **46 Isolated PDF-Only Negative Scenarios (`agreement-pdf-negative-tests.json`):** `46/46` modified PDFs differed from `basePdf`, failed `verifyAgreementPdfSemantics()` with `FAILED`, and produced the exact intended failure category and message.
