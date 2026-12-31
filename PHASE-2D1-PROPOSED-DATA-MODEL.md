# Phase 2D.1 — Proposed data model

This is a recommendation for review, not an implemented schema or migration. It preserves the existing pricing engine and historical agreement artifacts.

## Proposed architecture

```mermaid
flowchart TD
  CAT[Catalog category and item] -->|select, copy visible values| QI[Quotation item or service line]
  MENU[Saved menu] -->|import selections| QI
  Q[Quotation] --> S[Optional event divisions and custom sections]
  S -->|presentation placement only| QI
  Q --> PG[Existing GROUP charge lines]
  PG -->|pricingGroupId, independent of placement| QI
  QI --> PROJ[Versioned customer-safe presentation]
  S --> PROJ
  PROJ --> DOC[Quotation views and documents]
  PROJ --> REV[Issued immutable agreement snapshot / HTML / PDF / hashes]
```

## Recommendation and alternatives

Use a dedicated `QuotationSection` with nullable parent and a maximum depth of two, plus an optional `sectionId` on `QuotationItem`. A top-level section can represent a division; a child is a custom section. Sections may also hold items directly, and unsectioned rows remain valid, allowing simple quotations. Two levels satisfy the stated examples without unlimited nesting. Validate same-quotation ownership, no self/cycles, parent must be a root, and allow no third level. Division and child are roles defined by position, not hardcoded names. Alternative separate Division and Section tables make depth explicit but add tables and migration complexity; a free-form JSON tree is easy to prototype but harder to enforce cross-quotation integrity, ordering, access and row associations. Embedding presentation in pricing groups fails the requirement that one charge spans multiple headings.

## Proposed additive fields (illustrative, not final Prisma syntax)

| Entity | Proposal | Purpose |
|---|---|---|
| QuotationSection | `id`, `quotationId`, nullable `parentId`, `title`, `sortOrder` | Ordered two-level quotation-specific headings. |
| QuotationSection | nullable `description`, `inclusions`, `exclusions` | Explicit customer-visible snapshot text, not catalog-driven. |
| QuotationItem | nullable `sectionId` | Place each charge line or included child independently. `pricingGroupId` remains solely commercial. |
| QuotationItem | nullable `description`, customer-visible `specifications` (validated structured list or versioned JSON), `inclusions`, `exclusions` | Stable custom/service details. Preserve the selected value at quotation edit time rather than reading live Item fields. |
| Quotation / section / item | separately protected internal note fields, only where justified | Staff-only content; excluded by explicit public response/snapshot allowlists. A separate internal-notes relation is an alternative if access policies differ. |
| QuotationAttachment (optional, when images approved) | id, quotationId, exactly one optional section/item association, immutable storage reference, content hash, MIME, order, visibility, caption | Selected reference images, with scoped access and snapshot retention. Section and item IDs must belong to the same quotation. |
| Quotation | presentation schema/version marker if needed for client compatibility | Distinguish older no-section records from intentionally empty structured presentations; avoid treating omission as deletion. |

Reuse item `name`, `itemId`, quantity, unit, unitPrice, amount, sortOrder, pricingKind, pricingGroupId and groupPricingMode; reuse `Quotation.notes` and `terms` only for existing customer-visible behavior. New section sort order and item placement order must be deterministic with stable tie breakers. Section and item IDs need duplication remapping and stable update semantics. Item/Category names and images remain catalog data, not live sources of truth for issued content.

## Commercial-to-presentation mapping

1. Every priced `GROUP`, `ITEM` or `SERVICE` row contributes its stored amount exactly once through the existing engine; each `GROUP_DISH` remains zero amount with exactly one valid pricing parent.
2. Multiple included rows with the same `pricingGroupId` may reference different sections. A section may contain rows from multiple groups and independent lines. Neither section ID nor sort order changes the pricing relationship.
3. Render a chargeable GROUP **once**, preferably in an explicit commercial summary and optionally in one designated display location without duplicating the total. Render its included children in their own sections with an accessible association to the package, and omit redundant zeroes and repeated guest counts. Display meaningful quantities, exclusions and separately priced services.
4. Moving rows or sections changes only placement/order, increments the customer-visible commercial version, and leaves price inputs/totals byte-equivalent. Reassignment to another group or converting between included and independently charged is a separate explicit action with a price-impact confirmation.
5. Reject orphan groups/children and duplicate group IDs through existing validation. Delete a nonempty section only after explicit reassignment to another section or an unsectioned area; never cascade-delete priced rows. Removing a pricing parent requires explicit child reassignment or removal and price-impact review. Distinguish duplicate occurrences of the same catalog item by quotation-line identity; do not deduplicate legitimate charges based on catalog ID or name.
6. Current validator requires at least one GROUP_DISH per GROUP and represents included children as zero quantity/rate. A fixed service package must include a representable component or receive an explicitly designed, tested narrow extension for service inclusions/empty packages. Do not quietly permit hidden charges or claim arbitrary per-child quantities are supported today.

## API contract recommendation

Extend authenticated create/read/update/duplicate with a versioned `presentation` payload containing ordered sections and each line's stable client/server ID, optional `sectionId`, and copied visible details; retain existing pricing fields unaltered. Validate entire object atomically: section ownership, unique IDs, acyclic depth ≤2, exact row membership, bounded text/specification/image counts, attachment ownership, pricing validity and no totals supplied by the client as authority. Distinguish omitted presentation (preserve for partial update) from explicit replace/clear. Use existing optimistic concurrency (`updatedAt` and version) with a transaction encompassing sections, items, totals and versions. Do not let the existing `deleteMany/create` path (`quotations.service.ts:382`) silently discard section links; use stable-ID reconciliation or an explicit complete client-ID-to-new-ID mapping within the same transaction. Duplication copies section content and maps all section IDs, line IDs, group IDs and attachment ownership to the new quotation.

For customers expose a whitelisted, versioned projection with headings, visible specification, selected image descriptors, charge summary, inclusions/exclusions and saved totals; never return internal notes or unrestricted model spreads. Keep existing response shape or explicit legacy fallback for older clients; avoid breaking legacy request submission. Endpoints should reject stale/unsupported presentation versions rather than flattening and erasing information. Keep admin, customer phone ownership and document-download authorization under explicit tests.

## Snapshots, images and migration

Add nullable tables/columns and indexes with no backfill; existing records continue through existing legacy renderers and issued revisions return their stored bytes. New content uses a new projector, with flags preventing fallback to live category for sectioned items. Never automatically regroup or rewrite Q-2026-0011 or historical agreements. Any optional conversion must be a separately approved explicit draft edit, with a before/after preview and version bump. Roll out readers before writers, version snapshot schemas, then migrate new draft writes; verify compatibility with old clients and safe rollback. A downgrade cannot discard new structures silently: disable writes, export/retain data and define a forward-compatible rollback first.

Images: use current upload infrastructure only after fixing reference-aware deletion, access controls, file validation and fail-closed retention. Snapshot selected image content or store immutable content-addressed derivatives with checksums before issuing; HTML and PDF must use the same selected asset. A URL without immutable bytes is not sufficient. Block issuance when required images are unavailable; define customer-visible alt text and an omission policy. Maintain stored issued HTML/PDF and their hashes unchanged.

## Validation and unresolved decisions

Require nonblank headings, bounded nesting/order/text and safe rich-text escaping, same-quotation associations, deterministic ordering, no price-side effect on layout change, and no internal notes in public APIs or issued customer artifacts. Specify maximum headings/items/images, image visibility and retention, allowed structured specification types, and whether empty headings may be saved. Business decisions: exact display of package pricing across headings; whether a division may directly contain items; duplicate display of one priced line (default prohibit, use separate explicit occurrences); custom service inclusion semantics; whether image absence blocks issuance; whether existing drafts should be converted individually; and future reusable templates. All are proposals pending approval.
