# HTML and PDF Security Audit

- **Plain-Text Enforcement:** All quotation headings, descriptions, dish names, specifications, components, inclusions, exclusions, customer notes, terms, and company metadata are treated as plain text.
- **HTML Escaping:** Every interpolated string in the new HTML renderer must pass through `escapeHtml()` (`&`, `<`, `>`, `"`, `'`). (Existing legacy `renderPrintableHtml()` has unescaped `customerName`/`notes`/`terms` in its legacy template and should remain isolated to legacy mode or be escaped only if explicitly approved.)
- **No External Network Requests or Arbitrary URLs:** No external CSS, web fonts, or arbitrary image URLs (`referenceImages` deferred). Local logo loaded only from validated `Thankam_Logo.png` path.
- **Private Operational Notes:** Excluded by construction in `CustomerQuotationPresentationV1` (`projectCustomerQuotation()`).
- **Route & Issuance Guards:** `QUOTATION_PRESENTATION_FOUNDATION` remains default-off; `assertDocumentCompatible()` continues to block structured customer issuance/downloads.
