# Phase 2D.5.3 Checkpoint D.1 — Agreement PDF Architecture & Reuse Audit

## 1. Existing PDFKit Foundation & Dependencies

- **PDFKit version:** `pdfkit: ^0.20.2` (`@types/pdfkit`) in `apps/api/package.json`. No HTML-to-PDF browser dependency (Chromium/Puppeteer/Playwright) is used for native PDF generation.
- **Controlled Font Assets:** `apps/api/assets/document-fonts/noto-sans/` containing four unhinted static TrueType fonts (`NotoSans-Regular.ttf`, `NotoSans-Medium.ttf`, `NotoSans-SemiBold.ttf`, `NotoSans-Bold.ttf`) licensed under SIL Open Font License 1.1 (`OFL.txt`) with SHA-256 digests recorded in `FONT-ASSET-MANIFEST.md`.
- **Reusable Shared Modules:**
  - `quotation-document-tokens.ts`: `DOCUMENT_COLORS`, `DOCUMENT_TYPOGRAPHY`, `A4_GEOMETRY` (`595.28 × 841.89 pt`, margins `42/52/36/36 pt`, `523.28 pt` content width), `cleanOptionalText()`, `formatDocumentDate()`, `formatInrString()`, `assertStructuredProjection()`, `assertValidLogoDataUri()`.
  - `quotation-pdf-layout.ts`: `resolveApprovedNotoSansFonts()`, `assertSupportedPdfGlyphs()`, `PdfLayoutEngine` (`drawWrappedText()` with grapheme-safe fragmentation, `drawHeadingWithKeep()`, `drawMeasuredTable()` with repeated headers and oversized row splitting, `finalizeFooters()` two-pass `Page X of Y`).
  - `agreement-snapshot-integrity.ts`: `calculatePdfSha256()` / `verifyPdfArtifactIntegrity()`.
  - `quotation-semantic-parity.ts`: pure TypeScript PDF content-stream + `zlib.inflateSync` + ToUnicode CMap extractor (`extractPdfSemanticDetails()`).

## 2. Agreement PDF Renderer Contract & Architecture

- **Proposed Module:** `apps/api/src/modules/quotations/agreement-structured-pdf-renderer.ts`
- **Exported Signature:**
  ```ts
  export interface StructuredAgreementPdfOptions {
    /** Development/sample-harness banner only; never used for business data overrides. */
    sampleNotice?: string;
    diagnosticsOut?: PdfLayoutDiagnostics;
  }

  export async function renderStructuredAgreementPdf(
    agreement: AgreementPresentationV1,
    options?: StructuredAgreementPdfOptions,
  ): Promise<Buffer>;
  ```
- **Sole Business Input:** `AgreementPresentationV1` (projected from `verifyAgreementSnapshotV2()` -> `projectAgreementPresentation()`). Zero database queries, catalog lookups, company-settings lookups, or network requests.
- **No Shared Layout Modifications Needed:** `PdfLayoutEngine` in `quotation-pdf-layout.ts` already supports custom `onContinuationHeader` callbacks, `drawHeadingWithKeep()`, `drawWrappedText()`, `drawMeasuredTable(..., { keepFinalRowWithHeight })`, and `finalizeFooters()`. Existing quotation PDF rendering remains completely untouched.

## 3. Agreement-Specific Layout & Security Responsibilities

1. **Identity & Metadata:** Primary title `AGREEMENT`, `Agreement ID` (full UUID), `Quotation Reference`, `Commercial Version` (`v<N>`), and deterministic UTC `Issued At` (`YYYY-MM-DD HH:mm:ss UTC`).
2. **Frozen Branding & Controlled Logo:** Uses `agreement.branding` only. Validates `logoDataUri` via `assertValidLogoDataUri()`. If `doc.image(...)` fails to decode a non-null logo, throws a controlled `BadRequestException` instead of silently falling back; if `logoDataUri === null`, renders a clean text-only header.
3. **Service-Owner Continuation Context:** When a package or service scope spans pages, renders a restrained navigational continuation label (`<Owner Name> — continued`) clearly distinct from original headings and excluded from semantic scope counts.
4. **Commercial Summary & Totals:** Exactly one row per authoritative `commercialRow`, conditional totals matching the accepted HTML policy, and final label `Agreement Total`.
5. **Authoritative Applicable Terms:** Renders `applicableTerms` (`SAVED_QUOTATION_TERMS`, `EXPLICIT_APPROVED_TERMS`, or omits box for `EXPLICIT_NONE`) with zero invented payment schedules or acceptance/signature blocks.
6. **Determinism & Metadata:** Sets `CreationDate` and `ModDate` to `new Date(identity.issuedAt)` (never `new Date()`) and `Title`, `Author`, `Subject`, `Creator` from frozen identity/branding. Repeated renders are tested for exact byte & SHA-256 determinism.
7. **Historical Compatibility Boundary:** Targets `AgreementPresentationV1` (`STRUCTURED` mode) only; historical V1 snapshots and historical retrieval remain unchanged for Checkpoint E.
