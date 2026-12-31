# Phase 2D.5.2 — Checkpoint B: Structured HTML Renderer Contract

## 1. Exported Function Signature

```ts
// apps/api/src/modules/quotations/quotation-structured-html-renderer.ts
export function renderStructuredQuotationHtml(
  projection: CustomerQuotationPresentationV1,
  branding: DocumentBranding,
  options?: StructuredHtmlRenderOptions, // { sampleNotice?: string }
): { html: string }
```

## 2. Validation & Boundary Rules
- **Accepted Projection:** `projectionSchemaVersion === 1` and `presentationMode === 'STRUCTURED'`. Throws `BadRequestException` for `LEGACY` mode, unsupported versions, missing collections, unsupported entry kinds (`LEGACY`), or unresolvable `packageId` references.
- **Branding Contract (`DocumentBranding`):** Narrow explicit object (`name`, `legalName`, `tagline`, `website`, `contact`, `altContact`, `email`, `address`, `gstNumber`, `logoDataUri`). Never receives raw `Setting` rows or Prisma entities.
- **Logo Preparation Boundary:** `prepareLocalLogoDataUri()` takes no arguments and resolves only `Thankam_Logo.png` from approved repository/deployment directories via `loadApprovedLogoFromRoot()` (`fs.realpathSync` containment + exact filename check). `assertValidLogoDataUri()` enforces MIME/signature match, strict base64 encoding, `<= 2 MiB` decoded size (with pre-decode length guard), and PNG `IHDR`/`IEND` or JPEG `FFD8FF`/`FFD9` structural markers (not full pixel decoding).
- **Entry Kinds:** Supports `PACKAGE`, `INCLUDED_DISH`, `ITEM`, `SERVICE`.
- **Ordering & Determinism:** Renders `sections[]` (2 levels) and `unsectionedEntries[]` in exact projection order without re-sorting; pure function with no random IDs, no current timestamps, no DB/network I/O, and no input mutation.
- **Package Scope Placement:** Renders `commercialPackages[].serviceDetails` once at the `PACKAGE` entry (root, child, or unsectioned), falling back to `Package Scope Details` only if no `PACKAGE` entry exists.
- **Commercial Summary:** Consumes `commercialSummary` directly via Decimal-safe `formatInrString()`; never recalculates totals or prices descriptive components.
- **Security Boundary:** Every dynamic text field passes through `escapeHtml()`. Standalone HTML includes `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline';" />` with zero scripts, iframes, or external requests.
- **Reusable Helpers for Checkpoint C:** `DOCUMENT_COLORS`, `A4_GEOMETRY`, `DOCUMENT_TYPOGRAPHY`, `DocumentBranding`, `formatInrString`, `formatDocumentDate`, `cleanOptionalText`, `assertStructuredProjection`.
