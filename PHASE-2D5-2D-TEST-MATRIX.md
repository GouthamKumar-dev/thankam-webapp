# Phase 2D.5.2 — Checkpoint D: Test Matrix

- **Unique Automated Tests Executed:** `81` passed, `0` failed, `0` skipped, `0` cancelled across `22` test files (`node -r ts-node/register --test --test-concurrency=1`).
- **Semantic Parity & Negative Tests (`quotation-semantic-parity.test.ts`):** `2/2` passed (covering complete-event, multi-package with repeated `Appam`, 100-dish/50-spec/50-component completeness, frozen input immutability, and all `22` controlled actual-output negative scenarios).
- **Hardened PDF Renderer Tests (`quotation-structured-pdf-renderer.test.ts`):** `6/6` passed (font roots, missing font, boundary/logo/Malayalam glyph rejection, ₹56,175 / ₹2,44,125 / ₹61,000, multipage oversized text/table rows/repeated headers/`Page X of Y`, grapheme-safe fragmentation + long headers/footers + 16pt grand total, missing optional fields + zero `guestCount`).
- **HTML Renderer Tests (`quotation-structured-renderer.test.ts`):** `9/9` passed.
- **Existing Quotation & Alias Regression Tests (19 files):** `64/64` passed.
