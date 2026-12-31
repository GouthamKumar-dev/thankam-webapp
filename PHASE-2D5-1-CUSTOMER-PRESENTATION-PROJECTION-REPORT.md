# Phase 2D.5.1 — Customer Presentation Projection Report

**Status:** IMPLEMENTATION-COMPLETE LOCALLY

## 1. Summary

The internal customer presentation projection in `apps/api/src/modules/quotations/quotation-customer-presentation.ts` (`projectCustomerQuotation()`) has been audited, verified against all Phase 2D.5.1 correctness, package representation, legacy compatibility, service-scope, privacy, catalog-independence, deterministic ordering, and performance requirements, and documented with a complete 11-consumer renderer audit.

No customer-facing routes, HTML/PDF renderers, agreement snapshots, feature gates (`QUOTATION_PRESENTATION_FOUNDATION`), or database schemas were altered. `projectCustomerQuotation()` remains strictly internal and pure (synchronous, no database or network I/O, non-mutating).

## 2. Handover Audit & Gaps Closed

- **Projection implementation:** Preserved `quotation-customer-presentation.ts` intact (no defects found in `projectCustomerQuotation()`). Reuses `calculateQuotationTotals()`, `priceQuotationLines()`, `presentQuotation()`, `validatePresentation()`, and `normalizeServiceDetails()`.
- **Correctness & edge cases closed:** Added explicit verification in `quotation-customer-presentation.test.ts` for description-only visible headings, whitespace-only heading omission, child-only roots vs. empty-child roots, root direct entries + children, `Object.freeze` input immutability, and 14 additional malformed-input rejections.
- **Package representation verified:** Verified multiple packages sharing one heading, one package spanning multiple headings, identically named packages (`displayReference` `Package A`/`B`/`C`), unsectioned packages/members, package-level `serviceDetails` appearing once on `commercialPackages` (not duplicated on `PACKAGE` entry or `INCLUDED_DISH` entries), and every chargeable line appearing exactly once in `commercialSummary.rows`.
- **Legacy compatibility verified:** Verified untyped lines (`pricingKind: null`), traditional per-person, independent item, mixed typed/untyped, fixed-price, missing optional metadata, and irregular historical group shapes (orphan `GROUP_DISH`, ambiguous `GROUP_DISH`, `GROUP` with `null` `pricingGroupId`). Legacy mode matches `presentQuotation()` row count and saved totals without imposing structured validation.
- **Service scope & privacy verified:** Verified full `CustomerServiceDetails` preservation on `GROUP`, `ITEM`, and `SERVICE` (including 4,994-char description without truncation and descriptive component quantities not affecting totals), allowlist stripping at quotation/section/line/package levels, and strict rejection of unknown keys at service-details/specification/component levels.
- **PostgreSQL-backed catalog independence:** Added rollback-only PostgreSQL test mutating catalog item `name`, `description`, `categoryId`, `isActive`, and adding an `ItemAlias`, confirming `projectCustomerQuotation()` output is 100% unchanged.
- **Renderer-consumer audit completed:** Documented all 11 customer-facing quotation and agreement paths across 14 criteria in `PHASE-2D5-1-RENDERER-CONSUMER-MAPPING.md`.

## 3. Repository-Wide TypeScript & Build Findings

- `apps/api` `npx tsc -p tsconfig.build.json --noEmit`: **PASS**
- `apps/api` `npm run build` (`prisma generate && nest build`): **PASS**
- `apps/web` `npx tsc -p tsconfig.app.json --noEmit`: **PASS**
- `apps/web` `npm run build` (`tsc -b && vite build`): **PASS**
- `apps/api` repo-wide `npx tsc --noEmit`: **FAIL (7 pre-existing errors)** in 4 inactive one-off scripts (`scripts/normalize-sadya-common-names.ts`, `scripts/seed-category-missing-items.ts`, `scripts/seed-missing-items.ts`, `scripts/seed-sadya-thodukari.ts`) referencing obsolete `Item.basePrice` removed in `20261208000000_remove_catalog_base_price`. None are referenced in `apps/api/package.json`.
  - **Recommended remediation (separate approval):** Remove `basePrice` from `ItemCreateInput` / `ItemUpdateInput` payloads in those 4 scripts or archive/exclude obsolete one-off scripts from `tsconfig.json`.

## 4. Database Preservation & Remaining Blockers

- Starting and final database counts and SHA-256 fingerprints match 100% (`items: 660`, `categories: 50`, `aliases: 10`, `menuItems: 4`, `quotationItems: 14`, `quotations: 4`, `agreements: 0`, `sections: 0`, `privateNotes: 0`). Prisma reports all 11 migrations current.
- **Release blockers (by design / environment):** Phase 2D.5.2 renderer integration, authenticated browser E2E QA, and optional cleanup of obsolete `basePrice` seed scripts.
