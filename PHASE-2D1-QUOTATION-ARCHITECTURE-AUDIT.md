# Phase 2D.1 — Universal event quotation architecture audit

Status: **read-only audit and proposal**. No proposed feature is implemented by this report. Source, database and migrations were not modified. The working tree already contained substantial uncommitted changes from prior phases and was preserved. The specific old quotation Q-2026-0011 was not inspected; the reported customer-facing issue is treated as a business observation, not a verified finding about that record. Existing local catalog counts and ten aliases are reported by Phase 3B.2, not re-queried during this audit.

## Current architecture

```mermaid
flowchart LR
  C[Category tree] --> I[Catalog Item and aliases]
  I --> M[Saved Menu and MenuItem]
  I --> B[Quotation builder / customer request]
  M --> B
  B --> Q[Quotation and QuotationItem rows]
  Q --> P[Pricing engine: group, included dish, item, service]
  Q --> V[Commercial presentation projection]
  V --> H[HTML, PDF, customer and admin views]
  Q --> A[AgreementRevision: snapshot, HTML, PDF and hashes]
```

The naming of `presentation.sections` in `quotation-presentation.ts:20` is misleading for the new requirement: these are commercial charge rows and their included dishes, not independent saved event sections. `pricingGroupId` links the charge to included items, not to display headings. There is no persisted independently editable heading model.

## Repository findings and capability audit

| Capability | Assessment | Evidence and limitation |
|---|---|---|
| Create/rename custom headings | Partially implemented | `apps/web/src/pages/admin/quotation-builder.tsx:11`, `:147`: editable GROUP name, but it is a chargeable pricing group, not a presentation heading. |
| Subsections | Not implemented | No section model or section association in `apps/api/prisma/schema.prisma:169`, `:247`. |
| Reorder sections | Partially implemented | Builder around `:144` reorders groups and independent lines; no presentation-only sections. |
| Move items between sections | Not implemented | Builder `:145` assigns an individual item to a pricing group and explicitly removes its individual charge. This is a commercial operation, not a neutral move. |
| Reorder items | Partially implemented | Top-level charge rows reorder; included dish selection is a list without an equivalent independent presentation-order control. Server stores `sortOrder` (`schema.prisma:259`). |
| Catalog/custom dishes | Fully implemented for current pricing model | Builder `:83–91`, `:146` supports catalog selections and custom included dishes, plus individual lines. End-to-end browser verification remains outstanding. |
| Catalog/custom services | Partially implemented | SERVICE rows and editable names/rates exist (`quotation-builder.tsx:12`, `:147`); detailed reusable specifications, images and independent headings do not. Verify catalog service picker behavior interactively. |
| Saved menu import | Partially implemented | `quotation-builder.tsx:83–91` imports into new/existing priced group or individual lines; no heading assignment. Menu stores item IDs and sort order (`schema.prisma:143–166`). |
| Duplicate section | Partially implemented | `quotation-builder-helpers.ts:10` clones a pricing group and its dishes; there are no display-only sections. |
| Save/reload hierarchy | Not implemented | Builder reloads pricing groups and lines (`quotation-builder.tsx:53–64`); independent sections have nowhere to persist. |
| Duplicate quotation | Partially implemented | `quotations.service.ts:474–504` copies current fields and item pricing; there is no section tree/specification to copy. |

## Database and commercial behavior

`schema.prisma:95–166` defines hierarchical Category, Item (description, unit, image URL, active flag), normalized ItemAlias, Menu and MenuItem. `Quotation` (`:169–217`) has customer/event details, customer-visible `notes` and `terms`, totals, status, commercial/review versions, menu reference and agreement identifiers. `QuotationItem` (`:247–266`) persists its own name, optional catalog reference, pricing group/kind/mode, quantity, unit, rate, amount and order; it has no quotation-specific description, notes, specification, section, image or internal note. `AgreementRevision` (`:219–231`) stores snapshot, HTML, PDF bytes, hashes and issued time. `Media` is a separate gallery/social model (`:268`). Pricing additions are in `20261208010000_quotation_pricing_groups` and `20261210000000_add_group_pricing_mode`; agreement protection is in `20261211000000_commercial_integrity`; alias migration is `20261212000000_item_aliases`. These migrations are existing artifacts, not proposed changes.

`quotation-pricing.ts` validates unique GROUP IDs, GROUP_DISH children with zero quantity and price, at least one child per group, fixed groups at quantity one, per-person groups with positive integer guests, and positive quantities for ITEM/SERVICE. It rounds chargeable lines and totals half-up. Thus one pricing group can conceptually span presentation sections with a separate display association; multiple groups, individual items and mixed charging already work. A fixed event package can be represented by GROUP plus at least one GROUP_DISH, but `GROUP_DISH` has food-centric naming and cannot carry separate quantity/specifications; treating included services as such needs explicit review or a narrowly scoped extension. Do not assume an empty fixed service package is currently valid. No pricing recalculation should result from section movement.

`quotations.service.ts:310–399` compares commercial fields and item tuples, increments versions, then **deletes and recreates quotation items** when lines change. A section foreign key and stable row identity must be incorporated into this replacement or, preferably, the update must reconcile IDs transactionally; otherwise placement and links disappear. `:474–504` duplicate must copy and remap section and group identities. Pricing parents and children need separate placement semantics: a GROUP charge is displayed exactly once in a pricing summary or designated section, and its included children may appear under several sections. Never sum presentation rows.

## Current presentation paths

| Surface | Current behavior and evidence |
|---|---|
| Admin builder review | `quotation-builder.tsx:149` renders pricing groups and lines. Legacy admin UI groups by category (`quotations.tsx:1635–1641`, `:2969`); preview entry `:3649`. Verify which branch each record uses. |
| Customer quotation | Public controller `quotations-public.controller.ts:71–81` supplies `presentQuotation`; `commercial-breakdown.tsx:27` displays pricing-derived sections. Customer portal/tracking have compatibility paths and need browser verification. |
| Quotation HTML | `quotations.service.ts:531–611`: typed lines use commercial sections; untyped legacy uses table. |
| Quotation PDF | `quotation-pdf.service.ts:214–252`, `:450–456`: typed pricing uses commercial sections; legacy food table groups by catalog category. |
| Agreement HTML | `quotations.service.ts:638–676`: typed pricing uses commercial projection; legacy category map uses `item.category.name`. |
| Agreement PDF | `quotation-pdf.service.ts:879`, `:1014–1036`: typed pricing uses commercial sections; legacy logic applies category/service heuristics. |
| Issued/customer agreement | `agreement-snapshot.ts:4`, `quotations.service.ts:624`, `:1282–1285` and public download endpoints preserve issued material; `customer/agreement.tsx:192` also contains legacy category grouping. Review actual active branches for each state. |

`presentQuotation` obtains SERVICE descriptions from the **current** related catalog item (`quotation-presentation.ts:35`), so changing a catalog description can alter a subsequently rendered draft even though line names are copied. Legacy category fallback can likewise drift with catalog changes. Do not claim every existing path already presents catalog-independent historical data. Existing issued agreement bytes and snapshots remain the authoritative historical artifact. The current PDF layout calls `ensureSpace` for sections and individual dishes (`quotation-pdf.service.ts:102–120`); multi-page visual checks must verify heading keep-with-next, wrapped items, orphan headings and repeat table headers.

## Requirements fit: Thattukada and event services

The proposed section can have a custom title, description, inclusion/exclusion text and optional references; line rows represent chosen or custom food and services. Food included in an overall package retains the same pricingGroupId across headings. A separate per-person or fixed experience uses another GROUP; individually priced dishes are ITEM; counter setup can be SERVICE with its own charge even when food is included elsewhere. No particular dish list is assumed. Stage, floral, backdrop, entrance, furniture, sound, lighting, LED, infrastructure, hospitality and coordination are represented by catalog or custom SERVICE rows. Dimensions, materials and theme belong in validated reusable specification entries, not bespoke database columns per attribute.

`upload.module.ts:13–44` uses configurable local disk storage and accepts image/video MIME types; `upload.service.ts:14–30` returns `/uploads/` URLs. Its reference check (`:39–64`) covers Media, Item, Category and WebsiteReview, not quotation attachments, and fails open on lookup errors. A mutable URL alone cannot guarantee future agreement reproduction. Extend reference/retention checks and validate content/access; embed the selected image's immutable bytes or immutable content-addressed copy and hash in the issued rendering process. Do not allow arbitrary server-side URL fetches; control SSRF, MIME, size and permissions. Actual visual presentation and retention policies need approval.

## Customer requests and reusable templates

Saved menus are ordered catalog selections, not event-presentation templates (`menus.service.ts:15–22`, `:61–67`). The builder imports menu items into pricing choices; customer request creation and conversion use `quotations.service.ts:142–194`, `:1948–1963` and customer/admin request pages. Keep submission and conversion intact: assign imported items to an optional destination heading or a visible unassigned area after import, without changing pricing. A future reusable quotation template, if justified, should be a separate draft blueprint for divisions/sections/specifications and optional price defaults; it must not replace or duplicate saved food menus. Verify request conversion and custom-item preservation with regression tests before rollout.

## Integrity, access and legacy risks

`commercialVersion` and `reviewVersion` currently change on commercial field/line updates (`quotations.service.ts:349–362`); customer-visible heading, order, placement, specification, inclusions, exclusions and image changes must also invalidate the reviewed version even if totals do not change. Keep issued snapshots/HTML/PDF/hash unchanged. Propose separate internal notes that never enter public DTOs, presentation, snapshots, PDFs or customer endpoints; do not reuse `Quotation.notes`, which appears in customer documents (`:348`, `:611`). Include image bytes/content hashes in snapshot or immutable artifact references. Preserve old no-section records through the existing presentation fallback without mass rewriting them. New-section records must fail closed if the current client cannot faithfully display them. Schema downgrade after new content exists needs an explicit export/rollback plan, not blind column removal.

## Conceptual regression fixture (not persisted)

One catering GROUP: 100 people × ₹300 = ₹30,000. Its zero-charge children appear under Welcome Drinks, Starters, Main Course, Old Kerala Style Thattukada and Desserts. One independent food ITEM: 50 × ₹40 = ₹2,000. Fixed Stage & Decoration GROUP: ₹15,000, with an included stage component. Sound & Lighting SERVICE: 2 × ₹2,500 = ₹5,000. Thattukada counter setup SERVICE: 1 × ₹2,000 = ₹2,000. Entrance Decoration may be an included stage component or a separately priced row only when explicitly configured. Subtotal ₹54,000; discount ₹1,000; extra ₹500; taxable ₹53,500; GST 5% ₹2,675; grand total **₹56,175**. Renaming or moving a heading must leave every group association, row amount and total unchanged while incrementing the commercial presentation version. Keep the existing independent ₹58,275 combined fixture unchanged.

## Known blockers and verification plan

The Phase 3B.2 report recorded normal Windows builds failing TS5033/EPERM on `apps/api/dist`, `apps/api/tsconfig.build.tsbuildinfo`, and `apps/web/tsconfig.app.tsbuildinfo` / `tsconfig.node.tsbuildinfo`; no new build was run in this read-only audit. Likely causes include output file ACL/ownership, read-only attributes, another process or security tooling; exact cause is unverified. Safely inspect ACLs and attributes, running processes and locks, compare effective user permissions, and test a fresh isolated output path before choosing a targeted owner-approved fix. Do not recursively reset permissions or delete build output. Earlier no-emit checks and temporary-output builds do not establish normal-build success. Browser verification, visual PDF inspection, comprehensive endpoint authorization coverage, and an existing issued local agreement for historical verification remain outstanding. Agreement fixtures provide controlled evidence only.

See the accompanying proposed data model and implementation roadmap for alternatives, API contracts, validation, migration, test plan and unresolved business decisions. Stop here for architecture approval.
