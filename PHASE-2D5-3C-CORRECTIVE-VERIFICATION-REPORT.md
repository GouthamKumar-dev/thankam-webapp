# Phase 2D.5.3 Checkpoint C+ — Corrective Verification Report

**Status:** COMPLETE LOCALLY — AWAITING INDEPENDENT ACCEPTANCE  
**Scope:** Targeted agreement HTML semantic verification hardening (C-01 through C-07), original fixture reconciliation, B+ closure inclusion, browser/print QA, compiled smoke test, and evidence closure. No live issuance, acceptance, schema, or PDF renderer changes.

---

## 1. C-01 through C-07 Resolution & Actual Source Changes

| Finding | Resolution in `agreement-html-semantic-verification.ts` & Tests |
|---|---|
| **C-01 (Complete service-scope verification)** | Extracted `<p class="service-desc">` and component table `<thead><th>` headers so every `<td>` cell (`Component`, `Quantity & Unit`, `Description`, `Notes`) is verified by column header rather than `row.includes(...)`. Preserves `'0'` vs missing values and rejects unexpected quantity/unit columns. Added 8 negative + 1 positive test. |
| **C-02 (Stable section & service ownership)** | Replaced flat heading/description regexes with a balanced `<section>` stack parser extracting `data-section-id`, `parentSectionId`, `data-entry-id`, `data-package-fallback`, and per-section descriptions. Replaced partial `act.title.includes(exp.ownerName)` with exact `act.title === exp.expectedTitle`. Added 7 negative tests (identical section names, wrong parent, swapped descriptions, longer owner prefix, wrong `data-entry-id`, unexpected unsectioned placement). |
| **C-03 (Frozen branding verification)** | Verified `branding.name`, `legalName` (including omission when equal to `name`), `tagline`, full `contactLine` (including `altContact` & `GSTIN`), and SHA-256 digest of decoded base64 bytes of `<img class="brand-logo">`, plus zero `<img>` tags when `logoDataUri === null`. Added 6 negative tests. |
| **C-04 (Applicable terms authorization)** | Removed global `bodyText` rejection of `50% ADVANCE` / `Balance Due`; now checks unauthorized payment-schedule wording strictly **outside** the verified `data-terms-source` box. Added positive `EXPLICIT_APPROVED_TERMS` (with payment wording) and `EXPLICIT_NONE` tests plus 1 negative test. |
| **C-05 (Unexpected substantive content)** | Verified `<main class="document-sheet">` and `<section class="terms-section">` contain zero unexpected remainder tags/text outside recognized regions, exact counts (`1` header, `1` identity card, `1` event card, `1` commercial summary, `1` commercial table, `1` footer), exact `metaPairs.length`, and exact `footerMeta`. Added 3 negative tests (including extra transportation charge paragraph). |
| **C-06 (Security verification hardening)** | Hardened narrowly scoped tag/CSS scanner to reject `<script>`, `<iframe>`, `<object>`, `<embed>`, `<form>`, `<input>`, `<button>`, `<textarea>`, `<select>`, `<base>`, `<link>`, `<meta http-equiv>`, inline `on*=` attributes, `<body>` `<style>` tags, CSS `@import`/`url(...)`, unsafe URL schemes (`https:`, `javascript:`, `vbscript:`, non-PNG/JPEG `data:`), and hidden substantive content (`display:none`, `visibility:hidden`, `opacity:0`, `hidden`). Preserves escaped text and plain-text website/email metadata. Added 7 negative tests. |
| **C-07 (Verification evidence integrity)** | All `counts` derive strictly from `extractAgreementHtmlStructured(html)`. Exported distinct `expectedManifest` and `actualExtraction` per sample in `agreement-html-samples-verification.json`. |

**Renderer output unchanged:** `agreement-structured-html-renderer.ts` was not modified; all 14 HTML sample SHA-256 digests remain identical to Checkpoint C.

---

## 2. Semantic Verification Limitations (C-06)

- No third-party HTML DOM parser (`cheerio`, `jsdom`, `parse5`) is installed in `apps/api/package.json`.
- `agreement-html-semantic-verification.ts` uses a narrowly scoped balanced-`<section>` / balanced-`<div>` scanner plus regex tag/CSS-token checks. It assumes valid HTML emitted by `renderStructuredAgreementHtml` and does not implement a full WHATWG HTML5 error-recovery parser.

---

## 3. Original Fixture Reconciliation (Fixtures A–E)

| Fixture | Total (INR) | Reconciliation Classification & Notes |
|---|---:|---|
| **A (Legacy V1)** | 58,275 | Tested via `combinedQuotationFixture()` in `agreement-snapshot-v2.test.ts` (`LEGACY_SNAPSHOT_WITHOUT_CHECKSUM`). Excluded from the 14 structured HTML samples because `renderStructuredAgreementHtml` only accepts `STRUCTURED` V1 presentations. |
| **B (`agreement-structured-56175.html`)** | 56,175 | **Commercial breakdown preserved** (`30000` + `2000` + `15000` + `5000` + `2000` = `54000`, discount `1000`, extra `500`, taxable `53500`, GST `2675`, total `56175`). Presentation uses `8` sections and `6` dishes (reconstructed presentation around the restored commercial breakdown). |
| **C (`agreement-complete-event-244125.html`)** | 244,125 | **Commercial breakdown preserved + simplified reconstructed scope** (`235500` subtotal, `5000` discount, `2000` extra, `11625` GST, `244125` total; `3` sections, `1` dish; `tht` omits `serviceDetails` that existed in `render-structured-samples.ts`). |
| **D (`agreement-multiple-packages-61000.html`)** | 61,000 | **Exact structural & commercial preservation** (`3` packages, `2` identically titled `Catering` sections, unsectioned `Fixed Snacks`, `3` dishes, `6` commercial rows, `61000` total). |
| **E (`agreement-premium-wedding-431550.html`)** | 431,550 | **Exact original fixture reuse (`42` dishes, `9` sections, `2` packages, `5` services, `431550` total).** Investigation of `apps/api/scripts/render-structured-samples.ts` (lines 465–484) confirmed `4 + 6 + 12 + 6 + 6 + 5 + 3 = 42` `GROUP_DISH` items; the earlier mention of `41` in `PHASE-2D5-2B-CORRECTIVE-REVIEW-REPORT.md` line 22 was a prose typo (whereas `PHASE-2D5-2D-CORRECTIVE-REVIEW-REPORT.md` and `PHASE-2D5-3B-CORRECTIVE-IMPLEMENTATION-REPORT.md` both recorded `42`). |

---

## 4. B+ Final Closure Status

`PHASE-2D5-3B-FINAL-CLOSURE-REPORT.md` is present at the repository root and included in `THANKAM-PHASE-2D5-3C-CORRECTED-HTML-REVIEW-PACKAGE.zip`. It documents package association validation, negative taxable amount rejection, authoritative pricing-rule consistency, valid-checksum negative tests, original fixture comparison, and the `8 MiB` `MAX_AGREEMENT_ENVELOPE_BYTES` capacity constraint as a pre-issuance integration consideration.

---

## 5. Positive, Negative, Regression, Build & Compiled Smoke Results

- **14 Agreement HTML Samples:** `14/14` `VERIFIED` (`allVerified: true`, `0` failures, `0` unverified) with identical `htmlSha256` and `payloadSha256` digests to Checkpoint C, plus exported `expectedManifest` and `actualExtraction` in `artifacts/phase-2d5-3c/verification/agreement-html-samples-verification.json`.
- **Agreement HTML Tests (`agreement-structured-html-renderer.test.ts`):** `4/4` passed (`0` failed):
  - Deterministic rendering, `AGREEMENT` title, UTC timestamp, XSS escaping, missing-logo fallback.
  - `38/38` original isolated negative scenarios (`agreement-html-negative-tests.json`).
  - C-01 & C-04 positive test (`EXPLICIT_APPROVED_TERMS` with payment wording, `EXPLICIT_NONE`, zero component quantity).
  - `32/32` new corrective negative scenarios (`agreement-html-corrective-negative-tests.json`).
- **Full 24-File Sequential Regression Suite (`--test-concurrency=1`):** `90/90` passed (`0` failed, `0` cancelled, `0` skipped).
- **Normal Builds:** `apps/api` (`npx tsc -p tsconfig.build.json --noEmit` + `npm run build`) and `apps/web` (`npx tsc -p tsconfig.app.json --noEmit` + `npm run build`) exited `0`.
- **Compiled Renderer Smoke Test (`dist/modules/quotations/agreement-structured-html-renderer.js`):** Passed (`status: "VERIFIED"`, `htmlSha256: "8bb5459e62789026d4d2776c2530e84d19476cd84f084e4c81ac5b5de390a860"`, `htmlBytes: 1729635`) in `artifacts/phase-2d5-3c/verification/compiled-smoke-test.json`.

---

## 6. Browser & Print Verification (Headless Chrome)

Executed `C:\Program Files\Google\Chrome\Application\chrome.exe` (`--headless=new --disable-gpu --no-sandbox`) across the 5 prioritized samples (`agreement-structured-56175.html`, `agreement-premium-wedding-431550.html`, `agreement-oversized-service-scope.html`, `agreement-commercial-stress.html`, `agreement-missing-optional-fields.html`):
- `5/5` desktop screenshots (`1280×900`), `5/5` mobile screenshots (`390×844`), and `5/5` A4 `--print-to-pdf` outputs generated (`artifacts/phase-2d5-3c/browser-qa/`, recorded in `browser-qa-results.json`).
- Visual inspection of `agreement-premium-wedding-431550-desktop.png` and `agreement-missing-optional-fields-mobile.png` confirmed clean UUID wrapping, legible tables, missing-logo wordmark fallback, `Guest Count: 0` preservation, and zero horizontal clipping of the document sheet.

---

## 7. Database & Feature-Gate Preservation

- Read-only PostgreSQL verification (`thankam_events`, `public`, port `5432`) confirmed `targetMatch: true`, `countMatch: true` (all 11 counts), `fingerprintMatch: true` (all 9 SHA-256 fingerprints), `preserved: true`.
- `QUOTATION_PRESENTATION_FOUNDATION` remains default-off; `assertDocumentCompatible()` remains active; no migrations, catalog changes, live issuance, customer routes, or agreement PDF rendering were introduced.
