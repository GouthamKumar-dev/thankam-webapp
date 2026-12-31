# Phase 2D.5.2 — Checkpoint C: Test Matrix

## 1. Regression Summary
- **Unique Automated Tests Executed:** `78` passed, `0` failed, `0` skipped, `0` cancelled across `21` test files (`node -r ts-node/register --test`).
- **New Structured PDF Renderer Tests:** `5` passed in `apps/api/src/modules/quotations/quotation-structured-pdf-renderer.test.ts`.
- **Generated PDFs:** `10` quotation PDFs (`artifacts/phase-2d5-2c/pdf/`) + `2` stress PDFs (`artifacts/phase-2d5-2c/stress-pdf/`), all verified with `%PDF-`, `%%EOF`, `/FontFile2`, ToUnicode CMap extraction (`₹` U+20B9), and `Page X of Y` numbering.

## 2. Scenario Coverage

| Scenario Group | Test / Sample Evidence | Result |
|---|---|---|
| Font resolution, embedding, & native `₹` glyph | `quotation-structured-pdf-renderer.test.ts`, `font-verification.json` | PASS |
| Boundary rejection (legacy, version, invalid logo, missing font) | `quotation-structured-pdf-renderer.test.ts` | PASS |
| Missing logo fallback & missing optional fields | `quotation-structured-pdf-renderer.test.ts`, `quotation-missing-optional-fields.pdf` | PASS |
| Fixture A (₹58,275 legacy) rejected by structured PDF renderer | `quotation-structured-pdf-renderer.test.ts`, `commercial-fixture-results.json` | PASS |
| Fixtures B (₹56,175), C (₹2,44,125), D (₹61,000) | `quotation-structured-pdf-renderer.test.ts`, `pdf-sample-manifest.json` | PASS |
| Oversized text, oversized table rows, repeated headers, `Page X of Y` | `quotation-structured-pdf-renderer.test.ts`, `stress-pdf/*.pdf`, `pagination-verification.json` | PASS |
| Preliminary HTML/PDF semantic parity (all 10 samples) | `semantic-parity-results.json` | PASS |
| Private-note exclusion & XSS plain-text rendering | `quotation-structured-pdf-renderer.test.ts`, `privacy-verification.json`, `quotation-security-escaped-content.pdf` | PASS |
| Compiled `dist/` execution & font resolution | `node -e "require('./dist/modules/quotations/quotation-structured-pdf-renderer')..."` | PASS |
| Live desktop PDF viewer visual inspection | `visual-verification.md`, `manual-visual-checklist.md` | PENDING |
