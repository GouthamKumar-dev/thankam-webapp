# Phase 2D.5 — Legacy HTML Escaping Security Follow-Up

**Status:** OPEN — RELEASE-BLOCKING SECURITY REVIEW ITEM (NOT MODIFIED IN CHECKPOINT B)

## 1. Affected Source Files & Functions
- `apps/api/src/modules/quotations/quotations.service.ts`:
  - `renderPrintableHtml()` (lines 591, 604, 615, 618–622, 645–646) — called by `getPrintableHtml()` and `getMyPortalQuotationHtml()`.
  - `renderAgreementHtml()` (legacy template interpolation paths).

## 2. Unescaped Fields & Potential Exposure
In the legacy HTML template of `renderPrintableHtml()`, `quotation.customerName`, `quotation.customerPhone`, `quotation.eventType`, `quotation.venue`, `quotation.notes`, `quotation.terms`, and `quotation.quotationNumber` are interpolated directly into HTML without `escapeHtml()` (whereas `company.*` and `renderCommercialSectionsHtml()` are escaped). If an untrusted or malformed string containing `<script>` or HTML markup were persisted in those legacy fields, rendering the legacy HTML document could cause stored XSS in an unsandboxed browser context.

## 3. Recommended Targeted Correction
- Apply a shared `escapeHtml()` helper to all interpolated quotation fields in `renderPrintableHtml()` and `renderAgreementHtml()` for newly generated legacy HTML responses.
- Add regression tests in `quotation-renderer.test.ts` verifying `<script>` and attribute-breaking payloads in `customerName`, `venue`, `notes`, and `terms` are escaped in legacy HTML output.

## 4. Historical Artifact Protection
- Do **not** regenerate, alter, or re-checksum existing stored `AgreementRevision.html`, `AgreementRevision.pdf`, or `AgreementRevision.snapshot` records.
