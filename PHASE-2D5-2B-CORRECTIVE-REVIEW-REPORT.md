# Phase 2D.5.2 — Checkpoint B Corrective Review Report

**Status:** CORRECTIVE CHECKPOINT IMPLEMENTATION-COMPLETE LOCALLY — VISUAL VERIFICATION PENDING

## 1. Identified Issues & Corrections Applied

1. **Decimal-safe monetary formatting (`formatInrString`) in `apps/api/src/modules/quotations/quotation-document-tokens.ts`:**
   - **Issue:** Previously used `(fracRaw + '00').slice(0, 2)`, which silently truncated values with more than two fractional digits (e.g. `"1234.567"` -> `₹1,234.56`).
   - **Correction:** Enforced the authoritative 2-decimal-place precision contract (`/^(-)?(\d+)(?:\.(\d{1,2}))?$/`) and normalized `-0.00` to `₹0.00`, rejecting >2 fractional digits with `BadRequestException`.
2. **Local logo asset resolution (`prepareLocalLogoDataUri`) in `quotation-document-tokens.ts`:**
   - **Issue:** Previously accepted an unrestricted `explicitPath?: string` override.
   - **Correction:** Removed `explicitPath` from `prepareLocalLogoDataUri()` so it resolves only `Thankam_Logo.png` from approved repository/deployment asset roots. Added `loadApprovedLogoFromRoot(candidatePath, approvedRootDir)` with `fs.realpathSync()` containment and exact filename (`Thankam_Logo.png`) checks to prevent traversal and symlink escapes.
3. **Logo data URI validation (`assertValidLogoDataUri`) in `quotation-document-tokens.ts`:**
   - **Issue:** Previously checked only a loose regex.
   - **Correction:** Added pre-decode base64 length guard (`MAX_LOGO_BASE64_CHARS`), strict base64 grammar check, decoded size `1..2 MiB`, PNG `IHDR` + `IEND` structural checks, and JPEG `FFD8FF` + `FFD9` checks (documenting clearly that this is dependency-free signature/structural validation, not full pixel decoding).
4. **Deterministic calendar-date validation (`formatDocumentDate`) in `quotation-document-tokens.ts`:**
   - **Issue:** Previously accepted broad month/day ranges (`2026-02-29`, `2026-04-31`, malformed suffixes).
   - **Correction:** Enforced exact `YYYY-MM-DD` and ISO-8601 timestamp regexes plus `Date.UTC` round-trip calendar validation and `hour/minute/second` bounds, returning `null` for impossible dates or malformed suffixes without timezone day shifts.
5. **Structured boundary validation (`assertStructuredProjection`) in `quotation-document-tokens.ts`:**
   - **Correction:** Verified presence and types of `quotation.reference`, `customer.name`, `event`, `terms`, and all 7 `commercialSummary` string fields in addition to `projectionSchemaVersion === 1`, `presentationMode === 'STRUCTURED'`, entry kinds, and resolvable `packageId`s.
6. **Additional realistic wedding sample (`apps/api/scripts/render-structured-samples.ts`):**
   - Generated `artifacts/phase-2d5-2b/html/quotation-premium-wedding-full-menu.html` with 41 fictional catering dishes across all 7 required sub-headings plus 5 detailed event services (Stage & Decoration, Entrance Decoration, Sound & Lighting, Furniture & Seating, Thattukada Counter Setup).
7. **Branding & Logo Size Documentation:**
   - Sample harness uses sanitized fictional `DocumentBranding` (`+91 00000 00000`) with the actual `Thankam_Logo.png` (`1,288,565` bytes -> `~1.73 MB` HTML due to base64 embedding; document-specific optimized logo deferred). Live runtime `getCompanyBranding()` integration remains deferred to route integration.

## 2. Verification Summary
- **Tests:** `quotation-structured-renderer.test.ts` (`9/9` passed) + full 20-file regression suite (`73/73` passed, `0` failed, `0` skipped).
- **Builds:** `apps/api` (`tsc -p tsconfig.build.json --noEmit`, `npm run build`) and `apps/web` (`tsc -p tsconfig.app.json --noEmit`, `npm run build`) passed.
- **Database:** Starting and ending counts and all 9 SHA-256 fingerprints match 100% in `artifacts/phase-2d5-2b/inventory-verification.json`.
- **Visual Inspection:** Still pending live browser inspection (headless Edge `--screenshot` exited without producing a PNG).
