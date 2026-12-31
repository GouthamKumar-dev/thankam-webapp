# Phase 2D.1 — Proposed implementation roadmap

This roadmap is for architecture approval. None of the proposed implementation phases has been started under this audit. Preserve the current customer request workflow, pricing engine, Food catalog, aliases, historical records and uncommitted work.

## Phase 1: Resolve architecture and acceptance decisions

Approve maximum two levels of custom headings, direct/unsectioned items, commercial summary placement, pricing-package labeling, service-package inclusions, visibility of staff notes, attachment retention and draft conversion policy. Review example quotation displays and the ₹56,175 fixture in the audit. Decide the no-data-loss behavior for older clients and whether any current draft is to be converted; do not automatically alter historic Q-2026-0011.

## Phase 2: Compatibility and data foundation

Add only approved nullable schema and indexes, with no historical backfill; make readers tolerant before enabling writes. Extend create/update/duplicate DTOs and services to save sections and placements transactionally while retaining pricing group semantics and server-authoritative totals. Replace or safely adapt the existing line `deleteMany/create` update to avoid losing section associations or row identity. Handle omitted vs explicit empty payloads; implement optimistic concurrency and atomic rollback. Copy/remap tree, item and pricing group IDs on duplication. Add dedicated staff-only notes with public whitelisting. Keep old quotation and issued agreement output unchanged. Provide a feature gate and safe forward rollback that does not drop newly saved data.

## Phase 3: Shared customer-safe projection and documents

Introduce a versioned presentation projection independent of catalog categories and price calculation. Compact included foods under custom headings; show independently priced rows in a quantity/rate/amount table; show service packages with specifications, inclusions, exclusions and approved reference images. Show one charge for each chargeable row, even when included dishes cross headings. Update `quotation-presentation.ts`, `quotation-commercial-renderer.ts`, `quotation-pdf.service.ts`, `quotations.service.ts` and `commercial-breakdown.tsx`, then admin preview, public tracking/portal, quotation/agreement HTML/PDF, download and acceptance paths. For no-section historical records preserve existing fallback. For issued agreements return stored snapshot/HTML/PDF, never regenerate. Treat visible wording, placement, selected images and specifications as commercial changes; ensure snapshot and checksum coverage. Review HTML escaping and non-food labels.

## Phase 4: Builder and import workflow

Provide a simple optional hierarchy editor: add/rename/reorder divisions and sections, move rows using accessible controls, edit details and choose a layout; keep a visible unassigned area. Keep pricing controls separate, making price-changing conversion explicit. Enable adding catalog and custom dishes/services, and import existing saved menus into a selected section or unassigned area without auto-converting prices. Display a persistent pricing summary and change impact. Support Thattukada as an editable experience with food and separately chargeable counter setup, without adding permanent catalog records. Ensure editing, reload, duplication, category search and request conversion preserve all assignments. Reusable event templates are a separate future option and must not replace existing food menus.

## Phase 5: Images and operational hardening

Assess existing local upload store, access paths, retention and delete reference logic before adding quotation references. Add content validation, per-quotation authorization and immutable captured bytes/hash at issuance; prevent arbitrary remote fetching and public leakage. Verify rendering with missing and large images, snapshot readability after source deletion and backup/restore. Resolve Windows EPERM by inspecting file attributes, ACLs and process handles and testing an isolated build path; apply only a targeted, reversible remedy after identifying the cause. Never run broad permission resets as a speculative fix.

## Required automated test matrix

| Area | Required tests |
|---|---|
| Schema/validation | Root/child/direct/unsectioned, two-level enforcement, cross-quotation rejection, cycles, invalid order, missing/deleted sections, bounded specifications, duplicate IDs, attachment ownership, escaping. |
| Pricing independence | One per-person group across five headings; multiple groups; fixed food and service package; individual food and service; move/rename/reorder without changed pricing inputs or totals; explicit conversion with price impact; orphans, section deletion and duplicate-charge protection. |
| Persistence | Create, patch with omitted fields, explicit clear, reload, duplicate and remap IDs, legacy records, menu import, request conversion, concurrency/version conflict, mid-transaction rollback and unsupported-version protection. |
| Integrity | Visible heading/spec/image/placement changes increment commercial and review versions and invalidate stale acceptance; staff-only note changes never leak; existing issued snapshot/HTML/PDF and hashes are byte-identical after catalog and draft changes; old clients cannot destroy new content. |
| Renderers | Shared projection consistency across admin, customer, HTML and PDF; compact included dishes; service specs and image; no accidental repeat charges; meaningful quantities and exclusions; legacy fallback and ambiguous/orphan visibility. |
| Images/security | Authorized upload and retrieval, MIME/content/size, SSRF prevention, reference-aware deletion, immutable snapshot after source changes, missing image handling; role guards, phone ownership and internal-note exclusion across every public endpoint and document. |
| Regression | Preserve existing ₹58,275 mixed quotation fixture and verify the proposed ₹56,175 fixture. Exercise existing price, lifecycle, renderer, agreement, alias and request suites; no persistent test customer data or real notifications. |

## Required browser and visual checks

On desktop and mobile, create a quotation with Catering → Welcome Drinks, Starters, Main Course, Old Kerala Style Thattukada, Desserts; and event services for Stage & Decoration, Entrance Decoration, and Sound & Lighting. Assign one package across headings, add a separate food item, fixed stage package, quantity-based sound and counter setup. Move and rename headings, verify total unchanged and version changed, save/reload/duplicate, import a saved menu and convert a customer request. Verify keyboard access, focus, long names, validation and unsaved-state handling. Review admin preview, customer tracking and acceptance, quotation and agreement HTML/PDF, download authorization, old quotations and existing issued agreement bytes. Inspect multi-page documents visually for wrapped text, heading-with-content, repeated table headers, images, no clipped content, duplicated charges or private notes. Where no issued local agreement exists, disclose that limitation and use controlled fixtures without fabricating history.

## Rollout and exit gates

Require all automated tests, API and web type checks, Prisma validation and migration status, `git diff --check`, and normal production builds to pass after identified permissions are resolved. Compare current and prior quotation totals and immutable agreement hashes using authorized test data. Verify all role/ownership boundaries and perform browser plus visual PDF QA. Release behind a compatible feature gate, monitor version conflicts and document rendering, and have a tested forward recovery/rollback plan preserving section data. Production deployment requires a separate authorized change. Catalog duplicate reconciliation, category restructuring, additional names and live-counter catalog work remain out of scope.
