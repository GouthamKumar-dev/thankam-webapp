# Phase 2D.5.3 Checkpoint C — Test Matrix

## 1. Agreement HTML Unit & Security Tests (`agreement-structured-html-renderer.test.ts`)

| Test Case | Coverage | Result |
|---|---|---|
| Deterministic rendering, `AGREEMENT` title, UTC timestamp, XSS escaping, missing-logo fallback, `EXPLICIT_NONE` terms, `HTML SHA-256` | `renderStructuredAgreementHtml` + `calculateHtmlSha256` | Passed |
| Isolated HTML negative sensitivity (38 scenarios) | `verifyAgreementHtmlSemantics` | Passed (38/38 failed as intended) |

### 38 Isolated Negative Scenarios (`agreement-html-negative-tests.json`)
- **Identity (4):** Wrong Agreement UUID, wrong quotation ref, wrong commercial version, wrong issued timestamp.
- **Metadata (2):** Wrong customer name, wrong venue.
- **Hierarchy (3):** Extra root heading, missing child heading, child heading changed to root `h2`.
- **Menu (5):** Missing dish, duplicated dish, dish moved to wrong section, dish wrong package ref, wrong menu order.
- **Package Scope (3):** Duplicated package scope, missing package scope, missing-entry package fallback omitted.
- **Service Scope (7):** Missing specification, spec value swapped, missing component, component quantity altered, missing inclusion, missing exclusion, missing customer note.
- **Commercial Rows (7):** Missing row, duplicated row, extra row, wrong quantity, wrong unit, wrong rate, wrong amount.
- **Totals & Terms (4):** Wrong subtotal, wrong GST %, wrong Agreement Total, missing/modified terms, unauthorized payment schedule wording (`50% advance`).
- **Privacy & Security (3):** Private operational note marker leaked, unescaped `<script>` tag injected, remote `<img src="https://...">` injected.

## 2. 14 Fictional Agreement HTML Samples (`render-structured-agreement-samples.ts`)

| Sample File | Total (INR) | Headings (Exp/Act) | Menus (Exp/Act) | Pkg Scope (Exp/Act) | Service Blocks (Exp/Act) | Commercial Rows (Exp/Act) | Totals (Exp/Act) | Status |
|---|---:|---:|---:|---:|---:|---:|---:|---|
| `agreement-structured-56175.html` | 56,175 | 8/8 | 6/6 | 0/0 | 0/0 | 5/5 | 6/6 | VERIFIED |
| `agreement-complete-event-244125.html` | 244,125 | 3/3 | 1/1 | 0/0 | 1/1 | 6/6 | 6/6 | VERIFIED |
| `agreement-multiple-packages-61000.html` | 61,000 | 3/3 | 3/3 | 1/1 | 1/1 | 6/6 | 2/2 | VERIFIED |
| `agreement-premium-wedding-431550.html` | 431,550 | 9/9 | 42/42 | 1/1 | 6/6 | 7/7 | 6/6 | VERIFIED |
| `agreement-simple-catering.html` | 36,750 | 1/1 | 5/5 | 0/0 | 0/0 | 1/1 | 3/3 | VERIFIED |
| `agreement-old-kerala-thattukada.html` | 25,000 | 1/1 | 4/4 | 0/0 | 1/1 | 2/2 | 2/2 | VERIFIED |
| `agreement-stage-and-decoration.html` | 45,000 | 1/1 | 0/0 | 0/0 | 1/1 | 1/1 | 2/2 | VERIFIED |
| `agreement-large-menu-100.html` | 250,000 | 1/1 | 100/100 | 0/0 | 0/0 | 1/1 | 2/2 | VERIFIED |
| `agreement-missing-optional-fields.html` | 5,000 | 0/0 | 0/0 | 0/0 | 0/0 | 1/1 | 2/2 | VERIFIED |
| `agreement-explicit-none-terms.html` | 15,000 | 0/0 | 0/0 | 0/0 | 0/0 | 1/1 | 2/2 | VERIFIED |
| `agreement-explicit-alternative-terms.html` | 30,000 | 0/0 | 0/0 | 0/0 | 0/0 | 1/1 | 2/2 | VERIFIED |
| `agreement-security-escaped-content.html` | 2,500 | 1/1 | 0/0 | 0/0 | 0/0 | 1/1 | 2/2 | VERIFIED |
| `agreement-oversized-service-scope.html` | 90,000 | 1/1 | 0/0 | 0/0 | 1/1 | 1/1 | 2/2 | VERIFIED |
| `agreement-commercial-stress.html` | 34,650 | 1/1 | 2/2 | 0/0 | 0/0 | 4/4 | 6/6 | VERIFIED |

## 3. Full Sequential Regression Suite

- **Command:** `node -r ts-node/register --test --test-concurrency=1` across 24 test files (`agreement-structured-html-renderer.test.ts`, `agreement-snapshot-v2.test.ts`, plus all 22 Phase 2D.5.2 / item / quotation test files).
- **Result:** `88` tests run, `88` passed, `0` failed, `0` cancelled, `0` skipped.
