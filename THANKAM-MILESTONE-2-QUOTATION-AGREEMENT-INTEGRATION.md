# THANKAM EVENTS — MILESTONE 2: QUOTATION & AGREEMENT INTEGRATION

## 1. Executive Summary

Milestone 2 integrates the structured quotation builder, shared customer presentation projection (`CustomerQuotationPresentationV1`), native professional HTML and PDFKit quotation/agreement renderers, immutable V2 agreement snapshots, protected lifecycle mutations, and release-blocker fixes into one complete end-to-end admin and customer portal workflow under the server feature gate `QUOTATION_PRESENTATION_FOUNDATION === 'true'`.

All implementation, end-to-end database rollback tests, live Chrome DevTools desktop/mobile QA, PDF visual inspections, full builds, and preservation checks succeeded locally with zero residual database changes.

---

## 2. Modified and Added Source Files

### Backend (`apps/api/src/modules/quotations/`)
1. [agreement-snapshot-v2.ts](file:///e:/Thankam-Events/thankam_events/apps/api/src/modules/quotations/agreement-snapshot-v2.ts)
   - Added `resolveApplicableAgreementTerms(quotation, company, options)` establishing one authoritative terms hierarchy: saved `quotation.terms` (`SAVED_QUOTATION_TERMS`) -> approved `company.defaultTerms` (`EXPLICIT_APPROVED_TERMS`) -> `EXPLICIT_NONE` or HTTP `400 BadRequestException` when `failClosedOnMissing: true`.
2. [agreement-protected-initiation.ts](file:///e:/Thankam-Events/thankam_events/apps/api/src/modules/quotations/agreement-protected-initiation.ts)
   - Updated `prepareAndVerifyCandidateAgreement` so `renderHtml` and `renderPdf` callbacks receive the authoritative `candidateContext` (`agreementId`, `quotationId`, `commercialVersion`, `issuedAt`), enabling deterministic V2 snapshot/HTML/PDF generation sharing one exact identity.
3. [agreement-protected-response.ts](file:///e:/Thankam-Events/thankam_events/apps/api/src/modules/quotations/agreement-protected-response.ts)
   - Updated `wherePredicate` inside `executeProtectedResponseInsideTransaction` to bind `presentationSchemaVersion: rawQuotation.presentationSchemaVersion ?? null` instead of hardcoded `null`, allowing optimistic transactional acceptance and rejection for both historical (`null`) and structured (`1`) quotations while failing closed through `assertDocumentCompatible`.
4. [structured-quotation.ts](file:///e:/Thankam-Events/thankam_events/apps/api/src/modules/quotations/structured-quotation.ts)
   - Updated structured draft edit guards so quotations whose agreements were `REJECTED` (carrying the prior `activeAgreementId` revision reference) can be returned to `DRAFT`, revised (incrementing `commercialVersion`), and re-finalized for V2 re-issuance, while strictly blocking edits on `FINALIZED`, `INITIATED`, `ACCEPTED`, or accepted-evidence records.
5. [quotation-pdf.service.ts](file:///e:/Thankam-Events/thankam_events/apps/api/src/modules/quotations/quotation-pdf.service.ts)
   - Removed contradicting hardcoded `50% ADVANCE (CONFIRMATION)` / `50% FINAL BALANCE (PRE-DEPLOYMENT)` schedules from `generateAgreementPdf` and hardcoded `50% advance payment` default text from `generateQuotationPdf`; aligned both to `resolveApplicableAgreementTerms`.
6. [quotations.service.ts](file:///e:/Thankam-Events/thankam_events/apps/api/src/modules/quotations/quotations.service.ts)
   - Connected `CustomerQuotationPresentationV1`, `renderStructuredQuotationHtml`, and `renderStructuredQuotationPdf` across `getPrintableHtml`, `renderPrintableHtml`, `generatePdfStream`, `generatePortalPdfStream`, `getPdfData`, and `notifyCustomerByEmail` (`QUOTATION_CREATED` / `QUOTATION_UPDATED`) when `QUOTATION_PRESENTATION_FOUNDATION === 'true'` and `presentationSchemaVersion === 1`.
   - Connected `createAgreementSnapshotV2`, `verifyAgreementSnapshotV2`, `projectAgreementPresentation`, `renderStructuredAgreementHtml`, and `renderStructuredAgreementPdf` into `initiateAgreement` and genuine draft agreement preview (`getAgreementHtml`, `generatePdfStream('AGREEMENT')`).
   - Preserved `defaultTerms` inside `normalizeCompanySetting`, tightened `resolveCompanyAssetUrl` and `resolveCompanyAppUrl` against non-HTTP(S) URL schemes (`javascript:`, `data:text/html`, `vbscript:`, protocol-relative `//`), escaped all interpolated quotation/customer/item/email fields in `renderPrintableHtml`, `renderAgreementHtml`, and `notifyCustomerByEmail`, allowlisted `templateStyle`, and removed invented `Advance Paid: ₹0.00` / `Balance Due` / hardcoded 3-bullet & 10-bullet payment clauses from `renderAgreementHtml`.
   - Added `sections` ordering include on `getMyPortalQuotations`, `getMyPortalQuotationById`, and `notifyCustomerByEmail`.
7. [quotations-public.controller.ts](file:///e:/Thankam-Events/thankam_events/apps/api/src/modules/quotations/quotations-public.controller.ts)
   - Gated customer portal support cleanly on `QUOTATION_PRESENTATION_FOUNDATION === 'true'`, returning `structuredPresentation` (`projectCustomerQuotation`) alongside `presentation` for `presentationSchemaVersion === 1` while keeping unsupported versions and disabled-gate requests blocked (`BadRequestException`).

### Frontend (`apps/web/src/`)
1. [commercial-breakdown.tsx](file:///e:/Thankam-Events/thankam_events/apps/web/src/features/quotations/commercial-breakdown.tsx)
   - Extended `CommercialBreakdown` to render both legacy `CommercialPresentation` (`presentQuotation` / V1 snapshots) and `CustomerQuotationPresentationV1` (`projectionSchemaVersion === 1`, from structured quotations and V2 agreement snapshots) including custom section hierarchy, packages, specifications, components, inclusions/exclusions, customer notes, and authoritative commercial totals.
2. [structured-quotation-builder.tsx](file:///e:/Thankam-Events/thankam_events/apps/web/src/pages/admin/structured-quotation-builder.tsx)
   - Added saved document actions (`Preview Quotation` in `sandbox=""` iframe, `Download Quotation PDF`, `Email Quotation / Agreement` with optional recipient override, `Finalize Quotation` / `Move to Draft`, `Preview Agreement`, `Download Agreement PDF`, `Initiate Agreement` / `Re-issue Agreement`), rejected-reason callout, accepted-agreement lock banner with `acceptedAgreementId`, `acceptedCommercialVersion`, `acceptedDocumentSha256`, and read-only enforcement while `FINALIZED`, `INITIATED`, or `ACCEPTED`.
3. [customer-requests.tsx](file:///e:/Thankam-Events/thankam_events/apps/web/src/pages/admin/customer-requests.tsx)
   - Enabled server-authoritative `getPrintHtml`, `downloadPdf`, `getAgreementHtml`, `downloadAgreementPdf`, and alternate email delivery (`sendEmail`) for structured quotations and enforced `sandbox=""` on agreement preview iframes.
4. [quotations.tsx](file:///e:/Thankam-Events/thankam_events/apps/web/src/pages/admin/quotations.tsx)
   - Restricted legacy agreement preview iframe to `sandbox=""`.
5. [track.tsx](file:///e:/Thankam-Events/thankam_events/apps/web/src/pages/customer/track.tsx)
   - Added structured quotation PDF download action alongside HTML preview modal and routed `structuredPresentation` into `CommercialBreakdown`.
6. [agreement.tsx](file:///e:/Thankam-Events/thankam_events/apps/web/src/pages/customer/agreement.tsx)
   - Added `sandbox=""` to agreement preview iframe and structured fallback rendering via `CommercialBreakdown`.

### Verification Suites (`apps/api/src/modules/quotations/`)
1. [agreement-milestone2-integration.test.ts](file:///e:/Thankam-Events/thankam_events/apps/api/src/modules/quotations/agreement-milestone2-integration.test.ts) (New — 3 comprehensive end-to-end PostgreSQL rollback test scenarios covering Workflows A–D, all 5 commercial regression totals, multipage PDF rendering, private operational note isolation, V2 snapshot/artifact SHA-256 verification, empty-terms fail-closed behavior, and feature-gate isolation).
2. [quotation-renderer.test.ts](file:///e:/Thankam-Events/thankam_events/apps/api/src/modules/quotations/quotation-renderer.test.ts) — Added Section 6A payment wording consistency test and Section 6B HTML XSS escaping / URL protocol sanitization test.
3. [quotation-structured-persistence.test.ts](file:///e:/Thankam-Events/thankam_events/apps/api/src/modules/quotations/quotation-structured-persistence.test.ts) — Preserved default-off gate assertions when `QUOTATION_PRESENTATION_FOUNDATION` is unset while verifying structured document preview/PDF generation when `QUOTATION_PRESENTATION_FOUNDATION='true'`.

---

## 3. Release Blockers Resolved

### 6A. Payment Wording Contradiction
- **Root Cause:** Legacy HTML agreements rendered `Advance Paid: ₹0.00`, `Balance Due`, and hardcoded generic bullets while legacy PDF agreements and quotation PDFs hardcoded `50% ADVANCE (CONFIRMATION)` / `50% FINAL BALANCE (PRE-DEPLOYMENT)`, contradicting both PostgreSQL `Setting('company').defaultTerms` (`"50% advance on confirmation, 40% on event date morning, 10% upon event completion."`) and saved `quotation.terms`.
- **Resolution:** Unified payment term resolution via `resolveApplicableAgreementTerms` across structured V2 snapshots/renderers and legacy quotation/agreement HTML & PDF paths, preserved `defaultTerms` in `normalizeCompanySetting`, eliminated invented advance/balance calculations, and failed closed (`400 BadRequestException`) when creating structured V2 agreements or draft previews without saved or approved company terms.

### 6B. Legacy Quotation HTML Security
- **Root Cause:** `renderPrintableHtml` interpolated `quotationNumber`, `customerName`, `customerPhone`, `eventType`, `venue`, `guestCount`, line fields, totals, `notes`, `terms`, and `templateStyle` without HTML escaping or allowlist validation, and `resolveCompanyAssetUrl` permitted unsafe URL protocols.
- **Resolution:** Escaped every interpolated text and attribute value via `escapeHtml`, allowlisted `templateStyle`, hardened `resolveCompanyAssetUrl` / `resolveCompanyAppUrl` to permit only safe `http:` / `https:` URLs (and relative `/` paths anchored to a valid HTTP(S) origin), added restrictive `<meta http-equiv="Content-Security-Policy" ... />` headers to legacy print/agreement HTML documents, escaped email HTML template fields in `notifyCustomerByEmail`, and tightened admin/customer preview iframes to `sandbox=""`.

### 6C. Historical V1 & V2 Coexistence
- Historical V1 snapshots and existing V1/V2 issued `AgreementRevision` records are never mutated, migrated, or regenerated on retrieval; `retrieveProtectedAdminAgreementHtml`, `retrieveProtectedPortalAgreementHtml`, `retrieveProtectedAgreementEmailPdf`, `retrieveProtectedAdminAgreementPdf`, and `retrieveProtectedPortalAgreementPdf` continue returning verified stored HTML/PDF bytes verbatim even if company settings change or `QUOTATION_PRESENTATION_FOUNDATION` is disabled.

---

## 4. Verification Results

### Backend Automated Suite
- Command: Sequential `node -r ts-node/register --test <file>` across all **30 active `.test.ts` files** in `apps/api/src`.
- Result: **30/30 files**, **129/129 tests passed**, **0 failed**, **0 skipped**.
- Includes all **5 approved commercial regression totals** rendered through structured persistence, HTML, and native PDFKit:
  - `₹58,275.00` (Combined Catering)
  - `₹56,175.00` (Structured Mixed)
  - `₹2,44,125.00` (Complete Event Management)
  - `₹61,000.00` (Fixed + Per-Person + Service)
  - `₹4,31,550.00` (Premium Wedding — verified multi-page native PDF)

### Frontend Automated Suite & Monorepo Builds
- `apps/web` tests (`approved-naming-search.test.ts`, `quotation-builder-helpers.test.ts`, `structured-builder-model.test.ts`): **14/14 passed**, **0 failed**.
- `apps/web` typecheck & build (`npx tsc -b --noEmit` & `npm run build` / `vite build`): **Exit 0**.
- `apps/api` typecheck & build (`npx tsc -p tsconfig.build.json --noEmit` & `npm run build`): **Exit 0**.

### Live Chrome DevTools QA (Desktop `1440×900` & Mobile `390×844`) & Visual PDF Inspection
- Executed against live Vite (`http://localhost:5173`) + NestJS (`http://localhost:4000/api` with `QUOTATION_PRESENTATION_FOUNDATION=true`) on controlled fictional quotation `Q-2026-0005` (`₹2,44,125.00`):
  - Admin builder stages 1–4, quotation preview (`₹2,44,125.00`), quotation finalization, draft agreement preview (`DRAFT PREVIEW — NOT YET ISSUED`), and V2 agreement initiation succeeded cleanly.
  - Zero horizontal overflow at `1440×900` and `390×844` on Admin Builder, `/customer/track`, and `/customer/agreement`.
  - Private operational notes (`QA_SECRET_KITCHEN_MARGIN_DO_NOT_LEAK`, `QA_SECRET_DECOR_VENDOR_COST`) visible only in Admin Stage 4; verified absent (`false`) in Admin Quotation Preview, Draft Agreement Preview, Customer Track DOM/HTML, and Customer Agreement Document.
  - Customer Review & Signing on `/customer/agreement` persisted `ACCEPTED` (`Agreement ID: 6a0cb35f-acd3-4da7-aadc-b2ca1002fd77`, `Commercial v1`, SHA-256 `00309fcb50c7808a49620ec748d00489266521049e50b526032f2c67d873617e`) and locked Admin builder editing.
  - Visually inspected all pages of both the generated 3-page Structured Quotation PDF and the generated 3-page Structured V2 Agreement PDF (`Noto Sans` ₹ glyphs, embedded Thankam logo, continuation headers `Royal Sadya Package — continued`, repeated Commercial Summary table headers, Page `X of 3` footers).

### Database, Schema & Artifact Preservation
- Target: `localhost/thankam_events`
- Applied migrations: **11 migrations unchanged** (0 schema edits, 0 migrations added, main seed not run).
- All **9 PostgreSQL table row counts and SHA-256 fingerprints** identical before and after testing (`User: 3`, `Category: 50`, `Item: 660`, `Menu: 1`, `Quotation: 4`, `QuotationItem: 14`, `QuotationSection: 0`, `AgreementRevision: 0`, `Setting: 1`).
- Protected Phase 2D.5.3 C/D artifacts: **152/152 files unchanged** (`artifactInventoryHash: 58333103176ed70345db5fd538c59f194dc5761099bb6bd70f1bc18087301031`).

---

## 5. Feature Gate & Rollout Guidance

- `QUOTATION_PRESENTATION_FOUNDATION` remains **default-off** when unset. Production environments retain legacy behavior until `QUOTATION_PRESENTATION_FOUNDATION=true` is intentionally configured in the backend environment.
- No production deployment, schema migration, or live customer notification dispatch was executed.
