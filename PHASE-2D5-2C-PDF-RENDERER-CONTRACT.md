# Phase 2D.5.2 — Checkpoint C: Structured PDF Renderer Contract

## 1. Exported Function Signature
```ts
// apps/api/src/modules/quotations/quotation-structured-pdf-renderer.ts
export type StructuredPdfRenderOptions = {
  sampleNotice?: string;
  fontDir?: string;
  diagnosticsOut?: PdfLayoutDiagnostics;
};

export async function renderStructuredQuotationPdf(
  projection: CustomerQuotationPresentationV1,
  branding: DocumentBranding,
  options?: StructuredPdfRenderOptions,
): Promise<Buffer>
```

## 2. Input, Asset & Validation Boundaries
- **Projection Boundary:** Reuses `assertStructuredProjection(projection)`; accepts only `projectionSchemaVersion === 1` and `presentationMode === 'STRUCTURED'`. Rejects `LEGACY` mode, unsupported versions, missing fields, unknown entry kinds, and unresolvable `packageId`s.
- **Branding & Logo Boundary:** Reuses `DocumentBranding` and `assertValidLogoDataUri()`; decodes validated PNG/JPEG bytes (`<= 2 MiB`) and falls back to `company.legalName` when absent.
- **Font Resolution Boundary:** `resolveApprovedNotoSansFonts()` resolves static `NotoSans-{Regular,Medium,SemiBold,Bold}.ttf` from controlled application-relative asset directories (works in both `ts-node` dev and compiled `dist/`) with `fs.realpathSync` containment and TTF/OTF signature checks.
- **PDF Metadata:** Controlled `Title`, `Author`, `Subject`, and `CreationDate: new Date(0)` — never includes private notes, raw projection JSON, or local paths.
- **Pure Execution:** No DB queries, no network requests, no input mutation, and fail-closed Promise rejection on PDFKit stream errors.
