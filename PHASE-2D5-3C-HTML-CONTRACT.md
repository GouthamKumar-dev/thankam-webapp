# Phase 2D.5.3 Checkpoint C — Agreement HTML Renderer Contract

## 1. Entry Point & Types

**Module:** `apps/api/src/modules/quotations/agreement-structured-html-renderer.ts`

```ts
export interface StructuredAgreementHtmlOptions {
  /** Development/sample-harness banner only; never used for business data overrides. */
  sampleNotice?: string;
}

export interface StructuredAgreementHtmlResult {
  html: string;
}

export function renderStructuredAgreementHtml(
  agreement: AgreementPresentationV1,
  options?: StructuredAgreementHtmlOptions,
): StructuredAgreementHtmlResult;
```

- `options.sampleNotice` is strictly a development/sample-harness banner (`<div class="sample-notice">`). Live agreement issuance must omit `sampleNotice` so development notices cannot become uncontrolled live issuance content.

## 2. Boundary Guarantees vs Upstream Snapshot Verification

### Upstream Snapshot Verification (`verifyAgreementSnapshotV2` in `agreement-snapshot-v2.ts`)
- Verifies SHA-256 payload integrity (`AgreementSnapshotEnvelopeV2`), canonical JSON round-trip, revision context (`agreementId`, `quotationId`, `commercialVersion`, `issuedAt`), structured commercial semantics (`validateStructuredCommercialSemantics`), and `applicableTerms` source/content consistency.

### Renderer Boundary (`assertValidAgreementPresentation` in `agreement-structured-html-renderer.ts`)
- Validates `agreement.schemaVersion === 1`, `agreement.documentType === 'AGREEMENT'`, non-empty `identity.agreementId`, `identity.quotationReference`, positive integer `identity.commercialVersion`, valid `identity.issuedAt` timestamp, `assertStructuredProjection(agreement.presentation)`, non-empty `branding.name`, `assertValidLogoDataUri(branding.logoDataUri)` when non-null, and `applicableTerms` (`schemaVersion: 1`, valid `source`, empty `content` for `EXPLICIT_NONE`).
- Missing optional fields (`eventDate`, `venue`, `tagline`, `email`, `contact`, `altContact`, `address`, `gstNumber`, `logoDataUri`, etc.) are omitted cleanly without rendering `"null"`, `"undefined"`, `"NaN"`, or `"Invalid Date"`. Numeric `guestCount === 0` is preserved and rendered as `0`.

## 3. Document Structure & Rendering Policies

- **Header:** Frozen company logo (`<img class="brand-logo">`, omitted when `logoDataUri === null`), company name (`<h1 class="company-name">`), legal name (`<p class="company-legal">`, omitted when null or identical to `branding.name`), tagline (`<p class="company-tagline">`), contact/GSTIN line (`<p class="company-meta">`), and `AGREEMENT` badge with `quotationReference` and deterministic UTC timestamp (`YYYY-MM-DD HH:mm:ss UTC`).
- **Agreement Identity Grid:** `Agreement ID`, `Quotation Reference`, `Commercial Version` (`v<N>`), and `Issued At` (`YYYY-MM-DD HH:mm:ss UTC`).
- **Customer & Event Metadata:** `Customer`, `Event Type`, optional `Event Date`, optional `Venue`, and `Guest Count`.
- **Event Scope & Menus:** Root (`h2`) and child (`h3`) presentation headings in saved order (`data-section-id`), unsectioned entries (`Additional Items & Services` when sections also exist), menu dish grids with `[Pkg]` badges, and exactly-once package/service scope blocks (`data-entry-id` or `data-package-fallback`) for specifications, included components, inclusions, exclusions, and customer-visible notes.
- **Commercial Summary & Conditional Totals Policy:**
  - `Subtotal`: always rendered.
  - `Discount`: rendered only when `Number(summary.discount) > 0`.
  - `Additional Charges`: rendered only when `Number(summary.extraCharges) > 0`.
  - `Taxable Amount`: rendered only when `hasDiscount || hasExtra`.
  - `GST (<N>%)`: rendered only when `Number(summary.gst) > 0 || Number(summary.gstPercent) > 0`.
  - `Agreement Total`: always rendered.
- **Applicable Terms:**
  - `EXPLICIT_NONE`: **omits** the `Applicable Terms & Conditions` box completely (and omits the entire `Notes & Applicable Agreement Terms` section if `presentation.terms.notes` is also empty).
  - `SAVED_QUOTATION_TERMS` / `EXPLICIT_APPROVED_TERMS`: renders escaped verbatim text inside `<div class="terms-box" data-terms-source="...">` with zero invented payment schedules.

## 4. Security & Determinism Guarantees

- All dynamic strings pass through `escapeHtml()`.
- No `<script>`, `<iframe>`, `<object>`, `<embed>`, `<form>`, `<link>`, inline event handlers (`on*=`), or external asset URLs (`http://`/`https://`) are emitted.
- Repeated calls with the same `AgreementPresentationV1` produce byte-identical HTML and identical `calculateHtmlSha256(html)` digests.
