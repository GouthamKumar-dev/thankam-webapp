# Phase 2D.5.2 — Checkpoint A: Renderer Architecture Audit

**Status:** CHECKPOINT A COMPLETE — READY FOR DESIGN REVIEW  
**Scope:** Repository inspection, renderer architecture audit, dependency evaluation, security & compatibility review. No production renderers implemented; no dependencies installed.

---

## 1. Existing Renderer Inventory (Verified Repository Findings)

| Consumer / Module | Source File & Function | Input Contract | Rendering Tech | Current Grouping & Pricing | Security & Gates |
|---|---|---|---|---|---|
| Admin & Portal Quotation HTML | `apps/api/src/modules/quotations/quotations.service.ts` (`getPrintableHtml`, `renderPrintableHtml`, `getMyPortalQuotationHtml`) + `quotation-commercial-renderer.ts` (`renderCommercialSectionsHtml`, `renderCommercialTotalsHtml`) | `findOne(id)` + `presentQuotation()` + `getCompanyBranding()` | String-interpolated HTML5 | Commercial groups via `presentQuotation()` when `pricingKind` present; flat table otherwise. Reads `item.description` for `SERVICE` | `assertDocumentCompatible()` blocks `presentationSchemaVersion != null`. `renderPrintableHtml` escapes `company` and `renderCommercialSectionsHtml` escapes presentation, but legacy HTML block interpolates `customerName`/`notes`/`terms` unescaped |
| Backend Quotation PDF | `apps/api/src/modules/quotations/quotation-pdf.service.ts` (`generateQuotationPdf`) | `quotation` + `company` + `presentQuotation()` | `pdfkit@0.20.2` (`size: 'A4'`, `bufferPages: true`) | `drawCommercialSections()` when `pricingKind` present; legacy `isServiceItem()` + `item.category?.name` otherwise | `assertDocumentCompatible()` blocks `presentationSchemaVersion != null` in `generatePdfStream`, `generatePortalPdfStream`, `notifyCustomerByEmail` |
| Backend Agreement HTML & PDF | `quotations.service.ts` (`getAgreementHtml`, `renderAgreementHtml`, `initiateAgreement`) + `quotation-pdf.service.ts` (`generateAgreementPdf`) | Stored `AgreementRevision` (`html`, `pdf`, `snapshot`) when `activeAgreementId` set; else `findOne()` + `presentQuotation()` | String HTML5 + `pdfkit@0.20.2` | Serves immutable stored bytes for issued revisions; `assertDocumentCompatible()` blocks structured drafts | Historical artifacts frozen; SHA-256 checksums (`htmlSha256`, `pdfSha256`) |
| Frontend Customer Previews | `apps/web/src/features/quotations/commercial-breakdown.tsx` (`CommercialBreakdown`), `apps/web/src/pages/customer/track.tsx`, `agreement.tsx` | `CommercialPresentation` (`presentQuotation()`) + `customerQuotation()` | React 19.1.0 + Tailwind; `jspdf@4.2.1`, `html2pdf.js@0.14.0`, `html2canvas@1.4.1` for legacy client PDF | Renders `presentation.sections` in server order; legacy client PDF disabled when `requiresNewPresentation()` is true | `myQuotations` / `myQuotationById` filter/reject `presentationSchemaVersion != null` |

### Key Existing Renderer Limitations (Observed)
1. **No `QuotationSection` 2-level hierarchy:** Neither `renderPrintableHtml` nor `generateQuotationPdf` consumes `CustomerQuotationPresentationV1` or `sections`.
2. **No `serviceDetails` rendering:** Service descriptions, specifications, included components, inclusions, exclusions, and customer notes are ignored.
3. **Hardcoded strings in `quotation-pdf.service.ts`:** `generateQuotationPdf()` hardcodes footer address (`Chinnakkada, Kollam`), `defaultTerms`, and `'Thankam Events Management'` in places instead of reading `getCompanyBranding()` and saved `terms`.
4. **Fixed-height container risk:** `generateQuotationPdf()` draws a fixed `40pt` rounded rectangle for terms (`quotation-pdf.service.ts:797`), which clips long text.
5. **Font glyph limitation:** Built-in PDFKit `Helvetica` / `Helvetica-Bold` uses WinAnsiEncoding and cannot render `₹` (`U+20B9`), forcing `fmtInr()` to output `'Rs. '` while HTML outputs `'₹'`.
6. **Unescaped legacy HTML fields:** `renderPrintableHtml()` interpolates `quotation.customerName`, `quotation.notes`, and `quotation.terms` without `escapeHtml()`.

---

## 2. Rendering Dependency Audit (Verified)

- **Backend (`apps/api/package.json`):** `pdfkit: ^0.20.2` (installed `0.20.2`), `@types/pdfkit: ^0.17.7`. No Puppeteer, Playwright, Chromium, wkhtmltopdf, or WeasyPrint installed.
- **Frontend (`apps/web/package.json`):** `jspdf: ^4.2.1`, `html2pdf.js: ^0.14.0`, `html2canvas: ^1.4.1` (client-side only).
- **Local Visual Inspection Tools:** `pdftoppm`, `gs`, `gswin64c`, and `soffice` are **not** on PATH. Google Chrome (`C:\Program Files\Google\Chrome\Application\chrome.exe`) and Microsoft Edge (`C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe`) are installed locally (note: prior Phase 2D.5.1 report documented a headless Chrome GPU failure in this environment).

### PDFKit `0.20.2` Capability Assessment
- **A4 & Margins:** Native `size: 'A4'` (`595.28 × 841.89 pt` = `210 × 297 mm`), configurable `margins`.
- **Text Wrapping & Multiline Measurement:** Native `doc.text(str, x, y, { width, lineGap })` and `doc.heightOfString(str, { width, lineGap })` for dynamic height calculation before drawing.
- **Unicode & `₹` Symbol:** Built-in `Helvetica` lacks `₹` (`U+20B9`). PDFKit supports `doc.registerFont(name, path)` for TrueType (`.ttf`) embedding, which enables `₹` and Unicode punctuation if a licensed local TTF font is bundled (or `Rs.` fallback if using `Helvetica`).
- **Local Logo Assets:** Native `doc.image(pathOrBuffer, x, y, { fit })` for PNG/JPEG (`Thankam_Logo.png` already loaded from filesystem).
- **Tables & Repeated Headers:** PDFKit has no built-in auto-paginating table widget; tables are drawn explicitly with `rect()`/`text()` and `ensureSpace(rowHeight)` + `drawTableHeader()` on page break — giving full deterministic control over repeated headers, row wrapping, and page breaks.
- **Page Numbering & Continuation:** `bufferPages: true` + `doc.bufferedPageRange()` + `doc.switchToPage(i)` (already proven in `quotation-pdf.service.ts:835-866`) reliably stamps `Page X of Y` and continuation headers across all pages.
- **Memory & Performance:** Pure Node.js stream/buffer generation (~10–50 ms, low memory footprint, zero external process spawning).

---

## 3. Rendering Architecture Alternatives Evaluated

| Criterion | Option A: Independent HTML & PDF (`pdfkit` + pure HTML) consuming `CustomerQuotationPresentationV1` | Option B: HTML-first PDF (Headless Chrome / Puppeteer / Playwright) | Option C: Shared semantic layout AST + separate HTML/PDF renderers |
|---|---|---|---|
| Existing dependency reuse | **High** (`pdfkit@0.20.2` already installed & proven) | **Low** (requires installing Puppeteer/Playwright + Chromium) | **High** (`pdfkit@0.20.2`), adds extra AST layer |
| Development effort | **Low–Medium** (direct mapping from `CustomerQuotationPresentationV1`) | **Medium–High** (browser lifecycle, print CSS quirks, sandbox/GPU flags) | **Medium–High** (extra intermediate model + types to maintain) |
| Visual fidelity | **High** (crisp vector PDFKit + clean print CSS HTML) | **Very High** (identical CSS) | **High** |
| A4 pagination quality | **High** (explicit `heightOfString` + `ensureSpace` + `bufferPages`) | **Medium** (`break-inside: avoid` & `thead` quirks across Chromium versions) | **High** |
| HTML/PDF parity | **High** (both consume `CustomerQuotationPresentationV1` + shared tokens/formatters) | **Exact** (same HTML) | **High** |
| Operational reliability & OS parity | **Very High** (pure JS, identical on Windows & Linux) | **Low** (prior headless Chrome GPU failure; high RAM; zombie processes) | **Very High** |
| Security | **Very High** (strict escaping, zero browser SSRF/file:// surface) | **Medium** (requires strict network/file interception in headless browser) | **Very High** |
| Legacy & agreement protection | **High** (clean dispatch on `presentationMode`, zero impact on legacy/agreements) | **High** | **High** |

### Recommendation: **Option A — Independent Pure HTML & PDFKit Renderers Consuming `CustomerQuotationPresentationV1` with Shared Design Tokens & Formatting Helpers**
- **Why Option A:** Reuses `pdfkit@0.20.2` with zero new dependencies, avoids headless browser memory/GPU/OS-parity/SSRF risks (especially given the observed Windows headless Chrome GPU failure), and avoids Option C's unnecessary intermediate layout AST (since `CustomerQuotationPresentationV1` is already a clean, ordered presentation model).
- **Shared helpers:** Both renderers share `quotation-document-tokens.ts` (colors, spacing, typography scale, formatting helpers for INR, dates, and optional-field omission) while remaining strictly pure functions over `(projection: CustomerQuotationPresentationV1, branding: DocumentBranding)`.

---

## 4. Security, Legacy Compatibility & Historical Agreement Protection

- **HTML & PDF Security:** Every user/admin string (`title`, `description`, `name`, `specifications`, `components`, `inclusions`, `exclusions`, `customerNotes`, `notes`, `terms`, `company.*`) must be treated as plain text:
  - HTML renderer escapes all interpolated strings via `escapeHtml()`.
  - No `<iframe>`, `<script>`, inline event handlers, external CSS/font requests, or arbitrary image URLs (`referenceImages` deferred).
  - PDFKit renders text strings directly without HTML/CSS interpretation; local logo loaded only from validated filesystem path (`Thankam_Logo.png`) or controlled `uploads/` path.
  - Private operational notes are absent from `CustomerQuotationPresentationV1` by construction.
- **Legacy Compatibility:**
  - `presentationSchemaVersion == null`: Existing `renderPrintableHtml`, `generateQuotationPdf`, `renderAgreementHtml`, `generateAgreementPdf` remain untouched.
  - `presentationSchemaVersion === 1`: Routed to the new structured renderers in Checkpoints B & C (initially via internal pure functions & test harnesses only; `assertDocumentCompatible()` remains active).
  - Unsupported `presentationSchemaVersion` or malformed structured data: Fail closed (`BadRequestException`), never fall back to legacy renderer.
- **Historical Agreement Protection:** Issued `AgreementRevision` rows continue serving stored `html`, `pdf`, `snapshot`, `htmlSha256`, and `pdfSha256` verbatim. Agreement rendering is deferred to Phase 2D.5.3.
