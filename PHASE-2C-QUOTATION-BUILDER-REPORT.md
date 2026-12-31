# Thankam Events — Phase 2C Quotation Builder Report

## 1. Executive Summary

The existing three-step builder now provides a searchable category-filtered catalog, saved-menu import, custom group dishes, mixed-section ordering and duplication, explicit zero-rate confirmation, a persistent estimate, unsaved-change warnings, and stale-edit protection. Existing pricing rows and server calculation remain the commercial model. **Implementation is not fully verified:** actual browser workflows, responsive layouts, and several builder interactions lack automated coverage.

## 2. Initial Git State

The workspace contained extensive unstaged and untracked work from earlier phases, including migrations and reports; nothing was staged. It was preserved. No seed, migration, deployment, business-record deletion, catalog restructuring or notification was performed.

## 3. Existing Builder Findings

The builder already represented per-person and fixed groups, independently priced item and service rows, ordered serialization, and customer-request assignments. Catalog selection was limited to 100 results in groups, individual selection used a native menu, and the new builder did not expose saved-menu import or section reorder/duplicate. Admin updates did not submit the editor's read timestamp, so another administrator's intervening edit could be overwritten.

## 4. Final Builder Workflow

Customer/event, food/services and review/save remain separate steps. Saved previews and status actions continue to use the persisted quotation. The financial strip is explicitly labeled an estimate. Unsaved changes prompt on the builder's back action, browser unload, and React Router navigation.

## 5. Per Person Implementation

Groups retain a name, independent guest count, rate and included dishes. New groups default to the event guest count; later event-count edits do not silently update the group. Dishes can be selected using the searchable picker or entered as custom names. No included dish receives an independent charge.

## 6. Per Item Implementation

The catalog picker selects multiple individual items, each saved as an independently priced existing `ITEM` row with quantity, unit and rate. The existing custom line action remains. Rates of zero require explicit confirmation before saving.

## 7. Fixed Group Implementation

The existing fixed mode remains available per group and uses a single group amount. The group editor hides the guest-count field for fixed groups. Dishes remain child rows.

## 8. Independent Service Handling

The existing custom service line remains independent, with name, quantity, unit and rate. No food or curry is automatically added. The existing quotation item model does not store an independent custom-service description; this phase did not add a schema field.

## 9. Dish Search and Selection

`quotation-catalog-picker.tsx` searches the loaded catalog without the former 100-result cap, provides category filtering using hierarchy paths, and preserves selections across filter changes. Group selections are independent across groups and duplicates within one group are blocked. The fallback catalog fetch now loads every reported page and reports load errors. The picker displays empty results and allows custom dishes; UI loading behavior has not been browser-tested.

## 10. Section Management

A section-order panel supports accessible up/down buttons across groups, individual items and services, plus duplication. Group copies receive a new group ID and independent dish objects. Group and line cards use native expandable sections. Removing a group or line requests confirmation. The picker and section controls need browser and keyboard verification.

## 11. Saved-Menu Import

The builder receives menus already loaded by the quotations page, previews their dishes and can import them as individual rows, a new per-person/fixed group, or into an existing compatible group. Dishes retain catalog IDs; no catalog price is imported. Missing menu references block import with a review warning; inactive entries are labeled. Duplicate dishes in a destination group require review rather than being silently skipped. Browser and menu-interaction tests remain outstanding.

## 12. Customer Request Conversion

Existing loaded requested lines and explicit assignment to groups remain. A saved-request items panel and a zero-rate confirmation make review visible. Names and catalog IDs are preserved by the existing serialization. The panel reflects the currently saved quotation rows; there is no separate immutable original-request snapshot. A prior rollback-only test covers conversion, not the new UI.

## 13. Custom Item Handling

Custom individual items and services remain free-text lines. Custom names can now be added to grouped dishes with no catalog ID. They do not create catalog records. Custom descriptions are not independently persisted by the existing row schema.

## 14. Financial Summary and Validation

The existing integer-hundredths estimate and validation remain; the estimate strip shows subtotal, discount, extra, taxable, GST and total. The backend remains authoritative on save. Zero rates must be explicitly acknowledged; the acknowledgment is quotation-wide rather than per individual row. The combined backend fixture remains ₹58,275. UI parity across all decimal edge cases remains unverified.

## 15. Draft and Legacy Compatibility

Opening the builder performs no write. Existing legacy-row review and ambiguous-group guard remain. Groups without explicit modes retain the existing per-person default. Admin update accepts an optional `expectedUpdatedAt`, which this builder sends from the loaded record; the service rejects stale edits. The field remains optional for older callers, so it does not add universal stale-editor protection to other admin clients. Accepted/finalized protections remain server-side.

## 16. Responsive Design

The picker uses a stacked layout with a two-column search/category control on larger screens; lists scroll and labels wrap. Desktop, tablet and mobile appearance has not been visually checked.

## 17. Performance Verification

A pure helper test filters 650 catalog rows, including an item beyond the former limit. No browser profiling or 100-selected-dish interaction benchmark was performed. All matching catalog rows are rendered in a scroll container; virtualization is not implemented.

## 18. Combined Quotation Regression Results

Existing backend lifecycle and renderer tests passed with the five-section mixed fixture and ₹58,275 persisted total. The fixture was not constructed using actual builder controls because browser automation was unavailable.

## 19. Automated Tests and Results

- Builder helper tests: 2 passed (650-item search/category filtering and independent group duplication).
- Builder update controller test: 1 passed (read timestamp forwarded separately).
- Existing pricing, state and controller suite: 14 passed.
- Existing lifecycle, concurrency, integrity, HTTP, persistence and renderer suites: 12 passed.
- These tests do not cover all requested section interactions, menu import, frontend unsaved warnings, request conversion UI or actual browser serialization.

## 20. Browser Verification

No browser automation tool was available, and no screenshot or visual verification was performed. Manual checklist: create the combined fixture at 1440px, 768px and 390px; search across categories; select and remove more than 100 dishes; import menus into new/existing groups; duplicate/reorder/collapse sections; confirm complimentary rows; navigate away with unsaved edits; test two concurrent editors; save, reload and compare the server preview. Check keyboard access and horizontal overflow.

## 21. Build and TypeScript Results

API and frontend no-emit TypeScript checks passed. Normal API build failed with Windows `EPERM` writing existing `apps/api/dist` files and `tsconfig.build.tsbuildinfo`; normal frontend build failed writing `tsconfig.app.tsbuildinfo` and `tsconfig.node.tsbuildinfo`. API temporary-output compilation passed, and Vite built successfully to a temporary directory using `--configLoader runner`; Vite reported a large-chunk warning. These are not successful normal builds. `git diff --check` passed with line-ending warnings. Prior Phase 2B.3 browser, full API authorization and visual PDF limitations still apply.

## 22. Files Created and Modified

Frontend: `apps/web/src/pages/admin/quotation-builder.tsx`, `quotation-catalog-picker.tsx`, `quotation-builder-helpers.ts`, `apps/web/quotation-builder-helpers.test.ts`, `apps/web/src/pages/admin/quotations.tsx`, and menu/quotation service types. Backend: update DTO and controller; `quotation-builder-update.test.ts`. This report was added. Existing uncommitted work remains.

## 23. Backend Changes, if Any

The update DTO accepts an optional ISO `expectedUpdatedAt`; the controller passes it to the service's existing optimistic concurrency check. No pricing engine, schema or migration was changed.

## 24. Remaining Blockers

Browser/responsive verification, additional state and interaction tests, normal builds, full HTTP authorization coverage and visual PDF verification remain. Grouped custom items lack separately stored descriptions. Customer-request original details are not stored as a separate immutable snapshot. Menu inactive/missing scenarios and destination selection require browser and integration testing. This phase is **not fully complete or production-ready** until these checks and any defects they reveal are addressed.

## 25. Phase 3A Food Catalog Recommendations

Do not change the Food catalog as part of this phase. Later catalog work can address canonical dish names, aliases, dietary metadata and local categories after the builder and lifecycle verification are complete.

## 26. Final Git Status

Earlier uncommitted work remains; Phase 2C files are additionally modified or untracked. No changes were staged, reset, stashed or discarded. `git status --short` provides the complete current list.
