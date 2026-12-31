# Phase 2D.5.1 — Complete Renderer & Consumer Audit

All customer-facing quotation and agreement consumers remain on their existing implementations during Phase 2D.5.1. `projectCustomerQuotation()` is an internal pure projection and is not connected to any public route, HTML/PDF renderer, agreement snapshot, or customer notification.

---

## 1. Admin customer-style quotation preview

1. **Exact source file and function:** `apps/api/src/modules/quotations/quotations.controller.ts` (`GET /quotations/:id/html`, `previewHtml`) -> `apps/api/src/modules/quotations/quotations.service.ts` (`getPrintableHtml`, `renderPrintableHtml`).
2. **Current data source:** `this.findOne(id)` (`Quotation`, `items` with `item.category`, `sections`) + `getCompanyBranding()`.
3. **Current grouping logic:** When `items.some(item => item.pricingKind)`, delegates to `renderCommercialSectionsHtml(presentQuotation(quotation))` (commercial pricing groups). Otherwise renders a flat table of `quotation.items`, prefixing `GROUP_DISH` names with group name.
4. **Current ordering logic:** `presentQuotation()` sorts by `sortOrder ?? index`; legacy flat table uses `quotation.items` order (`sortOrder asc`).
5. **Catalog dependencies:** `presentQuotation()` reads `line.item?.description` when `pricingKind === 'SERVICE'`; legacy flat table does not consult live catalog categories.
6. **Commercial calculation behavior:** Uses saved `subTotal`, `discountAmount`, `extraChargesAmount`, `gstPercent`, `gstAmount`, `grandTotal` (no recalculation); `presentQuotation()` computes `taxable`.
7. **Customer-visible service-details behavior:** Not rendered in current HTML preview (`serviceDetails` is ignored by `renderPrintableHtml`).
8. **Private-information protection:** `findOne()` loads `Quotation` and `QuotationItem` without `QuotationItemPrivateNote` (`privateOperationalNotes` is stored in a separate table and never attached in `findOne()`).
9. **Legacy compatibility:** Preserves flat table for untyped lines (`pricingKind == null`) and commercial section table for mixed/typed legacy lines.
10. **Existing feature gates:** `QUOTATION_PRESENTATION_FOUNDATION` gates structured draft creation/editing; `assertDocumentCompatible(quotation)` rejects `presentationSchemaVersion != null`.
11. **Existing issuance safeguards:** Admin JWT + `@Roles(Role.ADMIN)` guard; `assertDocumentCompatible()` blocks `presentationSchemaVersion != null`.
12. **Future projection integration requirements:** When `presentationSchemaVersion === 1`, pass `projectCustomerQuotation(quotation)` into a new structured HTML renderer (sections, unsectioned entries, `commercialPackages`, `commercialSummary`, `serviceDetails`); retain legacy path when `presentationSchemaVersion == null`.
13. **Relevant tests:** `quotation-renderer.test.ts`, `quotation-presentation-controller.test.ts`, `quotation-structured-http.test.ts`.
14. **Known limitations:** Does not render `QuotationSection` hierarchy or `serviceDetails`; `assertDocumentCompatible` intentionally blocks structured quotations.

---

## 2. Quotation HTML generation

1. **Exact source file and function:** `apps/api/src/modules/quotations/quotations.service.ts` (`getPrintableHtml`, `renderPrintableHtml`, `getMyPortalQuotationHtml`) and `apps/api/src/modules/quotations/quotation-commercial-renderer.ts` (`renderCommercialSectionsHtml`, `renderCommercialTotalsHtml`).
2. **Current data source:** `findOne(id)` or `getMyPortalQuotationById(phone, id)` + `presentQuotation(quotation)` + `getCompanyBranding()`.
3. **Current grouping logic:** Commercial pricing groups (`GROUP` + `includedDishes`) via `renderCommercialSectionsHtml` when `pricingKind` is present; flat table otherwise.
4. **Current ordering logic:** `sortOrder` via `presentQuotation()`.
5. **Catalog dependencies:** `presentQuotation()` reads `line.item?.description` for `SERVICE` lines.
6. **Commercial calculation behavior:** Uses saved line amounts and quotation totals; `presentQuotation()` computes `taxable`.
7. **Customer-visible service-details behavior:** Not rendered.
8. **Private-information protection:** Private notes are in `QuotationItemPrivateNote` and not included in `findOne()` or `getMyPortalQuotationById()`. HTML escaping via `this.escapeHtml()`.
9. **Legacy compatibility:** Retains flat table for untyped lines and `renderCommercialSectionsHtml` for legacy typed lines.
10. **Existing feature gates:** `assertDocumentCompatible()` rejects `presentationSchemaVersion != null`.
11. **Existing issuance safeguards:** `assertDocumentCompatible()` blocks structured quotations on both admin HTML and portal HTML routes.
12. **Future projection integration requirements:** Render `CustomerQuotationPresentationV1` sections (2-level hierarchy), `commercialPackages` scope once, `ITEM`/`SERVICE` scope, and `commercialSummary` without live catalog lookups.
13. **Relevant tests:** `quotation-renderer.test.ts` (HTML escaping, mixed/untyped/structured-pricing-kind fixtures).
14. **Known limitations:** `getPrintableHtml` / `renderPrintableHtml` interpolates `quotation.customerName`, `quotation.notes`, `quotation.terms` directly without `escapeHtml` in legacy template blocks (note for future Phase 2D.5.2 HTML renderer: escape all text fields).

---

## 3. Quotation PDF generation

1. **Exact source file and function:** `apps/api/src/modules/quotations/quotation-pdf.service.ts` (`generateQuotationPdf`), called by `quotations.service.ts` (`generatePdfStream`, `generatePortalPdfStream`, `notifyCustomerByEmail`).
2. **Current data source:** `quotation` (with `items` and `item.category`) + `company` branding; calls `presentQuotation(quotation)` when `hasStructuredPricing` is true.
3. **Current grouping logic:** When `rawItems.some(item => item.pricingKind)`, draws commercial sections via `drawCommercialSections(doc, presentQuotation(quotation), ...)`. Otherwise classifies items into food vs. service using `isServiceItem(name, category)` and groups by `item.category?.name` or `'Event Services'` / `'Individual items'`.
4. **Current ordering logic:** `presentQuotation()` sorts by `sortOrder` for typed lines; legacy mode iterates `rawItems` and groups by category insertion order.
5. **Catalog dependencies:** Legacy path reads `it.item?.category?.name` and `it.item?.description`; `presentQuotation()` reads `line.item?.description` for `SERVICE`.
6. **Commercial calculation behavior:** Displays saved `subTotal`, `discountAmount`, `extraChargesAmount`, `gstPercent`, `gstAmount`, `grandTotal` and `presentQuotation(quotation).taxable`.
7. **Customer-visible service-details behavior:** Not rendered in PDF.
8. **Private-information protection:** `QuotationItemPrivateNote` is not loaded in `findOne()` or `notifyCustomerByEmail()`.
9. **Legacy compatibility:** Preserves legacy category-grouped PDF layout for untyped quotations.
10. **Existing feature gates:** `assertDocumentCompatible()` blocks `presentationSchemaVersion != null` in `generatePdfStream`, `generatePortalPdfStream`, and `notifyCustomerByEmail`.
11. **Existing issuance safeguards:** Portal route enforces `CustomerPortalAuthGuard` + phone ownership; admin route enforces JWT + role guard; `assertDocumentCompatible()` blocks structured drafts.
12. **Future projection integration requirements:** Consume `CustomerQuotationPresentationV1` for `presentationMode === 'STRUCTURED'`, adding pagination tests for large `serviceDetails` and multi-section menus.
13. **Relevant tests:** `quotation-renderer.test.ts` (multi-page PDF, mixed/untyped/complimentary rows).
14. **Known limitations:** No `serviceDetails` or `QuotationSection` rendering; pagination of long service descriptions/tables not yet implemented.

---

## 4. Public quotation detail APIs

1. **Exact source file and function:** `apps/api/src/modules/quotations/quotations-public.controller.ts` (`myQuotations`, `myQuotationById`).
2. **Current data source:** `quotationsService.getMyPortalQuotations(phone)` and `getMyPortalQuotationById(phone, id)` -> wrapped with `customerQuotation(quotation)` and `presentQuotation(quotation)`.
3. **Current grouping logic:** `presentQuotation(quotation)` groups `GROUP_DISH` under `GROUP` by `pricingGroupId`.
4. **Current ordering logic:** `sortOrder` via `presentQuotation()`; `customerQuotation()` preserves `quotation.items` order.
5. **Catalog dependencies:** `customerQuotation()` includes allowlisted `item` and `item.category` fields if loaded; `presentQuotation()` reads `line.item?.description` for `SERVICE`.
6. **Commercial calculation behavior:** Returns saved totals and `presentQuotation()` breakdown without recalculation.
7. **Customer-visible service-details behavior:** `customerQuotation()` allowlists `serviceDetails` (`schemaVersion === 1`, `description`, `customerNotes`, `specifications`, `components`, `inclusions`, `exclusions`) on `items[]`, though structured quotations (`presentationSchemaVersion != null`) are currently filtered out / rejected.
8. **Private-information protection:** `customerQuotation()` uses explicit field allowlists (`quotationFields`, `lineFields`, `customerServiceDetails`) and never includes `privateOperationalNotes`.
9. **Legacy compatibility:** `myQuotations` filters `quotation.presentationSchemaVersion == null`; `myQuotationById` throws `BadRequestException` if `presentationSchemaVersion != null`.
10. **Existing feature gates:** `presentationSchemaVersion != null` blocked from public portal endpoints.
11. **Existing issuance safeguards:** `CustomerPortalAuthGuard` JWT + `@CurrentCustomerPhone()` ownership check.
12. **Future projection integration requirements:** Expose `customerPresentation: projectCustomerQuotation(quotation)` only after Phase 2D.5.2 renderer integration is approved; keep `customerQuotation()` allowlist for top-level metadata.
13. **Relevant tests:** `quotation-http.test.ts`, `quotation-presentation-controller.test.ts`, `service-details.test.ts`.
14. **Known limitations:** Structured quotations cannot be viewed by customers via portal APIs yet (by design).

---

## 5. Customer quotation tracking

1. **Exact source file and function:** `apps/web/src/pages/customer/track.tsx` (`CustomerTrackPage`), backed by `quotations-public.controller.ts` (`myQuotations`, `myQuotationById`).
2. **Current data source:** `customerPortalService.myQuotations` / `myQuotationById` response (`customerQuotation` + `presentation`).
3. **Current grouping logic:** When `requiresNewPresentation(selected.items)` is true, renders `<CommercialBreakdown presentation={selected.presentation} />`. Otherwise uses legacy client-side grouping (`foodItems`, `serviceItems`, `perPerson`).
4. **Current ordering logic:** Iterates `presentation.sections` in server order (`sortOrder`).
5. **Catalog dependencies:** Legacy client path reads `item.category?.name`; `CommercialBreakdown` uses server `presentation` only.
6. **Commercial calculation behavior:** `CommercialBreakdown` displays server `presentation` amounts without recalculating; legacy path reads saved totals.
7. **Customer-visible service-details behavior:** Not rendered by `CommercialBreakdown` or `track.tsx`.
8. **Private-information protection:** Receives only `customerQuotation()` + `presentQuotation()` from API.
9. **Legacy compatibility:** Preserves legacy tracking layout for untyped quotations and `CommercialBreakdown` for typed legacy quotations.
10. **Existing feature gates:** `myQuotations` / `myQuotationById` exclude `presentationSchemaVersion != null`.
11. **Existing issuance safeguards:** Customer portal JWT authentication required.
12. **Future projection integration requirements:** Render `CustomerQuotationPresentationV1` (`sections`, `unsectionedEntries`, `commercialPackages`, `commercialSummary`, `serviceDetails`) when `presentationMode === 'STRUCTURED'`.
13. **Relevant tests:** `quotation-presentation-controller.test.ts`, `apps/web` TypeScript/Vite build; no authenticated browser E2E test yet.
14. **Known limitations:** No UI for 2-level presentation headings or `serviceDetails`.

---

## 6. Customer commercial breakdown

1. **Exact source file and function:** `apps/web/src/features/quotations/commercial-breakdown.tsx` (`CommercialBreakdown`), used in `apps/web/src/pages/customer/track.tsx` and `apps/web/src/pages/customer/agreement.tsx`.
2. **Current data source:** `CommercialPresentation` prop (produced by server `presentQuotation()`).
3. **Current grouping logic:** Renders each `presentation.sections[]` entry with its `includedDishes[]` list.
4. **Current ordering logic:** Renders `presentation.sections` in server-provided order.
5. **Catalog dependencies:** None in the React component.
6. **Commercial calculation behavior:** Displays `section.amount`, `subtotal`, `discount`, `extraCharges`, `taxable`, `gstPercent`, `gst`, `total` directly from server strings (`formatInr(Number(...))`).
7. **Customer-visible service-details behavior:** Not supported in `CommercialBreakdown` props.
8. **Private-information protection:** Only accepts `CommercialPresentation` fields; no private fields in type or DOM.
9. **Legacy compatibility:** Handles `PER_PERSON`, `FIXED`, `ITEM`, `SERVICE`, and `LEGACY` basis labels.
10. **Existing feature gates:** Used only for typed non-structured quotations (`presentationSchemaVersion == null` with `pricingKind != null`).
11. **Existing issuance safeguards:** Read-only display component.
12. **Future projection integration requirements:** Either extend/replace with a structured presentation viewer consuming `CustomerQuotationPresentationV1` (`sections` + `commercialSummary` + `commercialPackages`) while keeping `CommercialBreakdown` for legacy typed quotations.
13. **Relevant tests:** Verified via `apps/web` `tsc -p tsconfig.app.json --noEmit` and Vite build.
14. **Known limitations:** Does not display `QuotationSection` hierarchy or `serviceDetails`.

---

## 7. Agreement HTML generation

1. **Exact source file and function:** `apps/api/src/modules/quotations/quotations.service.ts` (`getAgreementHtml`, `renderAgreementHtml`, `getMyPortalAgreementHtml`).
2. **Current data source:** If `quotation.activeAgreementId` is set, returns stored `AgreementRevision.html` verbatim. Otherwise (admin draft/finalized preview before issuance), uses `findOne(id)` + `getCompanyBranding()` + `presentQuotation(quotation)`.
3. **Current grouping logic:** When `items.some(item => item.pricingKind)`, uses `renderCommercialSectionsHtml(presentation)`. Otherwise groups by `pricingGroupNames` or `line.item?.category?.name` or `'Services'` / `'Individual items'`.
4. **Current ordering logic:** `sortOrder` via `presentQuotation()`; legacy `categoryMap` insertion order.
5. **Catalog dependencies:** Legacy path reads `line.item?.category?.name`.
6. **Commercial calculation behavior:** Uses saved line amounts and totals (`presentQuotation()` computes `taxable`).
7. **Customer-visible service-details behavior:** Not rendered in agreement HTML.
8. **Private-information protection:** Private notes are not loaded in `findOne()` or stored in `AgreementRevision`.
9. **Legacy compatibility:** Historical issued agreements always return preserved `AgreementRevision.html`; legacy unissued agreements use `categoryMap` or `renderCommercialSectionsHtml`.
10. **Existing feature gates:** `assertDocumentCompatible()` blocks `presentationSchemaVersion != null` for unissued agreement HTML generation.
11. **Existing issuance safeguards:** `getAgreementHtml` requires `FINALIZED` status when not yet issued; `getMyPortalAgreementHtml` requires `FINALIZED`, `agreementStatus !== NOT_INITIATED`, and `activeAgreementId`.
12. **Future projection integration requirements:** New structured agreement issuance must freeze `projectCustomerQuotation()` output into HTML at issuance time; **never** regenerate historical `AgreementRevision.html`.
13. **Relevant tests:** `quotation-integrity.test.ts`, `quotation-lifecycle.test.ts`, `quotation-renderer.test.ts`.
14. **Known limitations:** Does not render `QuotationSection` hierarchy or `serviceDetails`.

---

## 8. Agreement PDF generation

1. **Exact source file and function:** `apps/api/src/modules/quotations/quotation-pdf.service.ts` (`generateAgreementPdf`), called by `quotations.service.ts` (`initiateAgreement`, `generatePdfStream`, `generatePortalPdfStream`).
2. **Current data source:** Stored `AgreementRevision.pdf` when `activeAgreementId` is present; otherwise `quotation` + `company` + `presentQuotation(quotation)`.
3. **Current grouping logic:** `drawCommercialSections(doc, presentQuotation(quotation), ...)` when `items.some(item => item.pricingKind)`; legacy category grouping otherwise.
4. **Current ordering logic:** `sortOrder` via `presentQuotation()`.
5. **Catalog dependencies:** Legacy path uses `item.category?.name`; `presentQuotation()` uses `item?.description` for `SERVICE`.
6. **Commercial calculation behavior:** Uses saved quotation totals and `presentQuotation().taxable`.
7. **Customer-visible service-details behavior:** Not rendered in agreement PDF.
8. **Private-information protection:** Private notes are never passed to `generateAgreementPdf` or stored in `AgreementRevision.pdf`.
9. **Legacy compatibility:** Preserves stored PDF bytes for issued agreements and legacy PDF layout for untyped quotations.
10. **Existing feature gates:** `assertDocumentCompatible()` blocks `presentationSchemaVersion != null`.
11. **Existing issuance safeguards:** Portal download requires `activeAgreementId`; admin download serves stored `AgreementRevision.pdf` when issued.
12. **Future projection integration requirements:** Future structured agreement issuance must render PDF from `CustomerQuotationPresentationV1` and store immutable bytes + SHA-256 checksum; historical revisions must continue serving stored `AgreementRevision.pdf`.
13. **Relevant tests:** `quotation-integrity.test.ts`, `quotation-lifecycle.test.ts`, `quotation-renderer.test.ts`.
14. **Known limitations:** Local database currently has `0` `AgreementRevision` records; integrity tests verify immutability in rollback-only PostgreSQL transactions.

---

## 9. Agreement snapshot creation

1. **Exact source file and function:** `apps/api/src/modules/quotations/agreement-snapshot.ts` (`makeAgreementSnapshot`), called in `quotations.service.ts` (`initiateAgreement` line 1320).
2. **Current data source:** `quotation` (from `findOne(id)`), `company`, `agreementId`, `issuedAt`.
3. **Current grouping logic:** Embeds `presentation: presentQuotation(quotation)` and `quotation: customerQuotation(quotation)` with `schemaVersion: 1`.
4. **Current ordering logic:** Preserves `quotation.items` and `presentQuotation()` `sortOrder`.
5. **Catalog dependencies:** `customerQuotation()` allowlists `item` and `item.category` if present on `quotation.items`.
6. **Commercial calculation behavior:** Preserves saved amounts and `presentQuotation()` summary.
7. **Customer-visible service-details behavior:** `customerQuotation()` allowlists `serviceDetails` on items if present.
8. **Private-information protection:** `customerQuotation()` explicitly allowlists fields and strips `privateOperationalNotes` and any unknown nested properties.
9. **Legacy compatibility:** Snapshot `schemaVersion: 1` format is frozen and unchanged for all historical and legacy agreements.
10. **Existing feature gates:** `initiateAgreement()` calls `this.assertDocumentCompatible(quotation)`, blocking `presentationSchemaVersion != null`.
11. **Existing issuance safeguards:** Enforces `FINALIZED` / `CONVERTED` status, rejects re-initiation when `INITIATED`/`ACCEPTED`, stores `htmlSha256` and `pdfSha256` with `commercialVersion`.
12. **Future projection integration requirements:** Future structured agreement issuance will require a new snapshot version (e.g. `schemaVersion: 2`) storing the frozen `CustomerQuotationPresentationV1` without altering `schemaVersion: 1` historical snapshots.
13. **Relevant tests:** `quotation-integrity.test.ts`, `service-details.test.ts`, `service-details-persistence.test.ts`.
14. **Known limitations:** Deferred by design in Phase 2D.5.1.

---

## 10. Historical agreement downloads & customer view

1. **Exact source file and function:** `apps/api/src/modules/quotations/quotations.service.ts` (`getAgreementHtml`, `getMyPortalAgreementHtml`, `generatePdfStream`, `generatePortalPdfStream`), `apps/api/src/modules/quotations/quotations-public.controller.ts` (`downloadMyQuotationAgreementPdf`, `myAgreementHtml`), and `apps/web/src/pages/customer/agreement.tsx`.
2. **Current data source:** `AgreementRevision` (`html`, `pdf`, `snapshot`, `htmlSha256`, `pdfSha256`) looked up by `activeAgreementId` + `quotationId`.
3. **Current grouping logic:** Serves stored artifact directly; `agreement.tsx` displays `CommercialBreakdown` from `snapshot.presentation` when `requiresNewPresentation` is true.
4. **Current ordering logic:** Frozen in stored `AgreementRevision`.
5. **Catalog dependencies:** None at download time.
6. **Commercial calculation behavior:** Frozen in stored `AgreementRevision`.
7. **Customer-visible service-details behavior:** Frozen in stored `AgreementRevision` (not rendered in `schemaVersion: 1` HTML/PDF).
8. **Private-information protection:** Private notes were never written to `AgreementRevision`.
9. **Legacy compatibility:** Historical agreements without `activeAgreementId` return `LEGACY_AGREEMENT` conflict message as designed; issued revisions return stored bytes verbatim.
10. **Existing feature gates:** Portal routes enforce `CustomerPortalAuthGuard` + phone match.
11. **Existing issuance safeguards:** Acceptance (`acceptMyPortalAgreement`) verifies `agreementId === quotation.activeAgreementId` and `revision.commercialVersion === quotation.commercialVersion`.
12. **Future projection integration requirements:** Must never regenerate historical `AgreementRevision` HTML, PDF, snapshot, or checksums.
13. **Relevant tests:** `quotation-integrity.test.ts`, `quotation-lifecycle.test.ts`.
14. **Known limitations:** No historical `AgreementRevision` rows exist in the local DB; verified via rollback-only PostgreSQL tests.

---

## 11. Customer notifications containing quotation scope or pricing

1. **Exact source file and function:** `apps/api/src/modules/quotations/quotations.service.ts` (`notifyCustomerByEmail`, `manuallySendQuotationEmail`).
2. **Current data source:** `prisma.quotation.findUnique({ where: { id: quotationId }, include: { items: true, menu: true } })` + `getCompanyBranding()` + `pdfService.generateQuotationPdf()` or `generatePdfStream(id, 'AGREEMENT')`.
3. **Current grouping logic:** Email body shows `quotationNumber`, `eventDateStr`, `grandTotalStr`, and portal link; attached PDF uses `generateQuotationPdf` or stored `AgreementRevision.pdf`.
4. **Current ordering logic:** Delegated to PDF service or stored `AgreementRevision`.
5. **Catalog dependencies:** None in email HTML; PDF service uses `item.category` for legacy quotations.
6. **Commercial calculation behavior:** Formats `Number(quotation.grandTotal || 0)` in INR for email summary; PDF uses saved totals.
7. **Customer-visible service-details behavior:** Not included in email HTML or attached PDF.
8. **Private-information protection:** `QuotationItemPrivateNote` is not included in `notifyCustomerByEmail` query.
9. **Legacy compatibility:** Works for legacy and typed non-structured quotations.
10. **Existing feature gates:** `notifyCustomerByEmail` calls `this.assertDocumentCompatible(quotation)` at line 2357, blocking notifications for `presentationSchemaVersion != null`.
11. **Existing issuance safeguards:** `assertDocumentCompatible()` prevents sending structured drafts to customers.
12. **Future projection integration requirements:** When structured issuance is enabled in a later phase, attachments must use the frozen `CustomerQuotationPresentationV1`-rendered PDF without private fields.
13. **Relevant tests:** `quotation-lifecycle.test.ts` (verifies mocked flows without sending live notifications).
14. **Known limitations:** Live SMTP/MSG91 delivery is not exercised in automated tests.
