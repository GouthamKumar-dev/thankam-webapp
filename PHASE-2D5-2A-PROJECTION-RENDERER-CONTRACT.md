# Phase 2D.5.2 — Checkpoint A: Projection-to-Renderer Contract

**Status:** CHECKPOINT A COMPLETE — CONTRACT VERIFIED AGAINST `quotation-customer-presentation.ts`

---

## 1. Field-by-Field Renderer Readiness Matrix

Source inspected: `apps/api/src/modules/quotations/quotation-customer-presentation.ts` (`CustomerQuotationPresentationV1`).

| Document Field | Actual Projection Path | Required / Optional | Formatting & Missing-Data Behavior | Gap Classification |
|---|---|---|---|---|
| Projection version & mode | `projectionSchemaVersion` (`1`), `presentationMode` (`'STRUCTURED' \| 'LEGACY'`) | Required | Dispatch structured renderer only when `presentationMode === 'STRUCTURED'` | None |
| Quotation reference | `quotation.reference` (`string`) | Required | Display in header & continuation header | None |
| Quotation status | `quotation.status` (`string \| null`) | Optional | Internal/draft badge (`DRAFT` / `FINALIZED`) in internal samples | None |
| Quotation date | `quotation.date` (`string \| null`, ISO) | Optional | Format `DD MMM YYYY`; omit if `null` | None |
| Quotation validity date | *Not in projection or Prisma `Quotation` model* | Optional | Omit when absent; do not invent validity date | **Missing persisted business requirement** (deferred unless business adds `validUntil` column) |
| Customer name | `customer.name` (`string`) | Required | Plain text, escaped in HTML | None |
| Event date, type, venue, guests | `event.date`, `event.type`, `event.venue`, `event.guestCount` | Required | Format `event.date` as `DD MMM YYYY`; omit venue if blank | None |
| Presentation hierarchy | `sections[]` (`id`, `title`, `description`, `sortOrder`, `entries[]`, `children[]`) | Required (may be `[]`) | Render in exact array order; omit empty headings (already filtered by projection) | None |
| Unsectioned entries | `unsectionedEntries[]` (`CustomerPresentationEntry[]`) | Required (may be `[]`) | Render after `sections[]` if non-empty | None |
| Entry identity & kind | `entry.id`, `entry.name`, `entry.kind` (`PACKAGE \| INCLUDED_DISH \| ITEM \| SERVICE \| LEGACY`), `entry.packageId` | Required | Placement only; `INCLUDED_DISH` never shows qty/rate/amount | None |
| Package metadata & scope | `commercialPackages[]` (`id`, `lineId`, `name`, `displayReference`, `pricingMode`, `quantity`, `unit`, `rate`, `amount`, `includedEntryIds`, `sectionId`, `serviceDetails`) | Required (may be `[]`) | Lookup by `entry.packageId === pkg.id`; render `pkg.serviceDetails` **once** per package | None |
| Entry service scope | `entry.serviceDetails` (`schemaVersion`, `description`, `specifications[]`, `components[]`, `inclusions[]`, `exclusions[]`, `customerNotes`) | Optional (`null` on `GROUP` / `GROUP_DISH`) | Render specifications, components (non-chargeable), inclusions, exclusions, customerNotes | None |
| Commercial summary rows | `commercialSummary.rows[]` (`id`, `name`, `kind`, `packageId`, `quantity`, `unit`, `rate`, `amount`) | Required | Authoritative billing table; every chargeable line appears once | None |
| Commercial totals | `commercialSummary.subtotal`, `discount`, `extraCharges`, `taxable`, `gstPercent`, `gst`, `total` | Required | Decimal strings; format with `Intl.NumberFormat('en-IN')` (or Decimal-safe string formatter) without JS float arithmetic | None |
| Terms & notes | `terms.notes`, `terms.terms` (`string \| null`) | Optional | Render if non-empty; omit if `null` | None |
| Review versions | `review.commercialVersion`, `review.reviewVersion` | Optional | Internal footer/metadata only if desired | None |
| Company branding | *Not in projection* (via `QuotationsService.getCompanyBranding()`) | Required for document | Pass as separate `DocumentBranding` parameter | **Available through existing approved branding configuration** |

---

## 2. Consumption Rules

1. **Placement:** `sections[]` and `unsectionedEntries[]` determine where items appear.
2. **Membership & Package Scope:** `commercialPackages[]` determines package identity (`displayReference`, `includedEntryIds`) and package-level `serviceDetails`.
3. **Billing:** `commercialSummary` determines all displayed charges and totals. Renderers must **never** sum `entry` items, price `components[]`, or recalculate `taxable`/`gst`/`total`.

---

## 3. Proposed Source-File Architecture (Checkpoints B & C)

| Proposed File | Purpose | Inputs / Dependencies | Security & Reuse |
|---|---|---|---|
| `apps/api/src/modules/quotations/quotation-document-tokens.ts` | Shared print palette, A4 geometry constants, Decimal-safe INR/date formatting, `DocumentBranding` type | `CustomerQuotationPresentationV1` | Pure helpers; no floating-point total math |
| `apps/api/src/modules/quotations/quotation-structured-html-renderer.ts` | Pure structured HTML renderer (Checkpoint B) | `(projection, branding)` + `quotation-document-tokens.ts` | Strict `escapeHtml()` on all text; zero external requests |
| `apps/api/src/modules/quotations/quotation-structured-pdf-renderer.ts` | Pure structured PDFKit A4 renderer (Checkpoint C) | `(projection, branding)` + `pdfkit` + `quotation-document-tokens.ts` | Local logo path allowlist; dynamic `heightOfString` pagination |
| `apps/api/scripts/render-structured-samples.ts` | Controlled internal fixture generator (no HTTP route) | Existing fixtures + `projectCustomerQuotation()` | Outputs sanitized fictional HTML/PDF samples to `artifacts/phase-2d5-2/` |
| `apps/api/src/modules/quotations/quotation-structured-renderer.test.ts` | HTML/PDF parity, pagination, escaping, and privacy tests (Checkpoints B–D) | Existing fixtures + `pdf-parse` or PDF text/page checks | Verifies all 4 commercial totals & private-marker absence |
