# Renderer Architecture Comparison

- **Option A (Recommended): Independent Pure HTML + `pdfkit@0.20.2` Renderers** consuming `CustomerQuotationPresentationV1` and sharing `quotation-document-tokens.ts`. Zero new dependencies, pure Node.js (Windows/Linux parity), full `heightOfString` + `bufferPages` pagination control, zero browser/SSRF attack surface.
- **Option B (Rejected): HTML-first PDF (Headless Chrome / Puppeteer / Playwright)**. Requires new Chromium/browser dependency, high RAM, process lifecycle management, SSRF hardening, and faces observed Windows headless Chrome GPU failures.
- **Option C (Rejected): Shared Semantic Layout AST**. Unnecessary abstraction over `CustomerQuotationPresentationV1`, which is already a clean, ordered presentation model.
