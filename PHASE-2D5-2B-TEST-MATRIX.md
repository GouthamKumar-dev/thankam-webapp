# Phase 2D.5.2 — Checkpoint B: Test Matrix

## 1. Summary
- **Unique Automated Tests Executed:** `73` passed, `0` failed, `0` skipped across `20` test files (`node -r ts-node/register --test`).
- **New Structured HTML Renderer Tests:** `9` passed in `apps/api/src/modules/quotations/quotation-structured-renderer.test.ts`.
- **Generated Fictional HTML Samples:** `10` files under `artifacts/phase-2d5-2b/html/` (including `quotation-premium-wedding-full-menu.html`) + legacy ₹58,275 evidence in `artifacts/phase-2d5-2b/commercial-fixture-results.json`.
- **Visual Browser Inspection:** Pending (headless Edge `--screenshot` exited without producing an image file).
- **PDF Generation & Parity:** Deferred to Checkpoints C & D.

## 2. 20-Scenario Fixture & Verification Matrix

| # | Scenario | Test File / Harness | Result |
|---:|---|---|---|
| 1 | Fixture A — ₹58,275 mixed pricing (legacy path) | `quotation-structured-renderer.test.ts`, `quotation-persistence.test.ts`, `render-structured-samples.ts` | PASS |
| 2 | Fixture B — ₹56,175 structured quotation | `quotation-structured-renderer.test.ts`, `phase-2d3-frontend-contract.test.ts`, `quotation-structured-56175.html` | PASS |
| 3 | Fixture C — ₹244,125 complete event quotation | `quotation-structured-renderer.test.ts`, `service-details-persistence.test.ts`, `quotation-complete-event-244125.html` | PASS |
| 4 | Fixture D — ₹61,000 multiple commercial packages | `quotation-structured-renderer.test.ts`, `quotation-customer-presentation.test.ts`, `quotation-multiple-packages-61000.html` | PASS |
| 5–6 | Simple short catering & Traditional Kerala Sadya | `render-structured-samples.ts` (`quotation-simple-catering.html`) | PASS |
| 7 | Old Kerala Style Thattukada (package + counter setup) | `quotation-structured-renderer.test.ts`, `quotation-old-kerala-thattukada.html` | PASS |
| 8 | Stage-only quotation | `render-structured-samples.ts` (`quotation-stage-only.html`) | PASS |
| 9 | Identically named commercial packages | `quotation-structured-renderer.test.ts` (`Gold Package [Package A]` / `[Package B]`) | PASS |
| 10 | Duplicate presentation heading names | `quotation-structured-renderer.test.ts` (two `Catering` root sections) | PASS |
| 11 | Unsectioned commercial entries & package scope | `quotation-structured-renderer.test.ts` (root, child, unsectioned, fallback) | PASS |
| 12 | Zero-priced independent item (`₹0.00`) | `quotation-structured-renderer.test.ts` (`Complimentary Mint Water`) | PASS |
| 13 | Long customer & venue names | `quotation-structured-renderer.test.ts` (`overflow-wrap: anywhere`) | PASS |
| 14–17 | 100+ dishes, 50 specs, 50 components, long descriptions & summary | `quotation-structured-renderer.test.ts`, `quotation-large-content.html` | PASS |
| 18 | Missing optional fields & zero guestCount | `quotation-structured-renderer.test.ts`, `quotation-missing-optional-fields.html` | PASS |
| 19 | Special characters & HTML/XSS payloads across all fields | `quotation-structured-renderer.test.ts`, `quotation-security-escaped-content.html` | PASS |
| 20 | Fictional private-note leakage marker | `quotation-structured-renderer.test.ts` (`PRIVATE_OPERATIONAL_SECRET_MARKER` absent) | PASS |
