# Phase 2D.2 — Structured quotation API contract

Structured draft operations are available only to authenticated administrators when the server process explicitly sets `QUOTATION_PRESENTATION_FOUNDATION=true`. The default is disabled. The existing quotation endpoints and pricing-derived `presentation.sections` response remain in place. Structured quotations cannot currently be finalized, presented in customer documents, issued or accepted; the old frontend also refuses to open them.

## Create

`POST /quotations` uses the existing customer/event, `items`, adjustment and pricing fields plus `presentationSchemaVersion: 1` and optional `presentationSections`. Each section has exactly one temporary `clientId`, `title`, nonnegative integer `sortOrder`, optional `description` and optional `parentId` referencing another section's client ID. Each new item has exactly one `clientId`, the existing required `name`, `quantity`, `unitPrice`, pricing fields and optional `sectionId` referencing a section client ID (or null) and `presentationSortOrder`. Existing GROUP/GROUP_DISH/ITEM/SERVICE validation and Decimal arithmetic remain authoritative. Duplicate catalog `itemId` values are allowed on distinct quotation lines. Menu association is retained when supplied; structured creation does not implicitly import its rows, so submit the intended lines explicitly.

```json
{
  "customerName": "Fictional Customer", "customerPhone": "0000000000",
  "eventDate": "2030-01-01", "eventType": "Event", "venue": "Venue", "guestCount": 100,
  "presentationSchemaVersion": 1,
  "presentationSections": [
    {"clientId":"catering","title":"Catering","sortOrder":0},
    {"clientId":"welcome","parentId":"catering","title":"Welcome Drinks","sortOrder":0}
  ],
  "items": [
    {"clientId":"package","name":"Catering","pricingKind":"GROUP","pricingGroupId":"g1","groupPricingMode":"PER_PERSON","quantity":100,"unit":"person","unitPrice":300,"sectionId":"catering"},
    {"clientId":"dish","name":"Fictional drink","pricingKind":"GROUP_DISH","pricingGroupId":"g1","quantity":0,"unitPrice":0,"sectionId":"welcome"}
  ]
}
```

Create and structured update return the saved quotation and `presentationIdentityMap.sections` / `.items`, mapping temporary client IDs to server UUIDs. These mappings are response metadata, not additional membership records. A root can hold items and children; no third heading level is allowed. Empty structured sections are allowed and a quotation can have no sections. Legacy quotes are never implicitly converted.

## Update

`PATCH /quotations/:id` requires `expectedUpdatedAt` for every structured update. To modify sections, item lines, or remove lines, send `presentationSchemaVersion: 1`. An unrelated partial update can omit presentation fields, but still requires the feature gate and timestamp. A stale timestamp or concurrent serializable conflict returns 409; unsupported clients or invalid graphs return 400.

`presentationSections`, when supplied, is the complete desired section collection: existing sections use their own `id`; new ones use `clientId`; parent references use an existing ID or a client ID included in that same collection. Omitting it preserves sections. An explicit empty collection means remove all sections, but it succeeds only if every surviving item is explicitly unsectioned or removed in the same request. Removing a root requires the remaining desired children to be explicitly reparented or omitted from the complete collection. A missing referenced parent or item placement is rejected, not cascaded.

`items` is a **patch collection**, not a replacement. Every entry has exactly one existing line `id` or new `clientId` and the required full `name`, `quantity` and `unitPrice`; optional pricing fields omitted on an existing line retain their saved values. An omitted `sectionId` or `presentationSortOrder` retains the existing association/order; explicit `sectionId: null` unsections it. To delete lines, submit their server IDs in `removeItemIds`. Omitted lines are retained. A missing, duplicated or foreign line/section identity, conflicting temporary identifier or invalid pricing relationship is rejected. A line can have at most one section. `presentationSortOrder` is independent from commercial `sortOrder`.

## Read, duplicate and lifecycle

Authenticated `GET /quotations/:id` returns existing fields plus `quotationStructure` for version 1: saved sections and explicit item placements, with the original pricing and totals still available in the existing fields. Legacy quotes get `quotationStructure: null`. Duplicate remaps quotation, section, item and pricing-group IDs and preserves pricing, catalog references and placement; acceptance state and agreement revisions are not copied. Presentation changes increment both existing `commercialVersion` and `reviewVersion`; no-op updates leave them intact. Existing finalized/active/accepted agreement protections apply.

Customer-facing structured documents, previews and responses are blocked pending compatible renderers. Previously issued agreement HTML/PDF is served from stored revision content where available. Browser editing, detailed service specifications, image associations and automatic legacy conversion are not included in this phase.
