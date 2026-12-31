# Customer Presentation Projection Contract (`CustomerQuotationPresentationV1`)

## 1. Purpose & Boundary

`projectCustomerQuotation(q: CustomerPresentationInput): CustomerQuotationPresentationV1` in `apps/api/src/modules/quotations/quotation-customer-presentation.ts` is a synchronous, pure, internal projection of persisted quotation, section, and line records. It performs no database or network I/O, does not mutate its input, and is not exposed on any public route.

- `projectionSchemaVersion: 1` versions the projection contract independently of `presentationSchemaVersion`, `serviceDetails.schemaVersion`, `commercialVersion`, and `reviewVersion`.
- `presentationSchemaVersion === null`: selects `presentationMode: 'LEGACY'` (permissive adapter preserving orphan/ambiguous `GROUP_DISH` lines as `LEGACY` entries and rows, matching `presentQuotation()`).
- `presentationSchemaVersion === 1`: selects `presentationMode: 'STRUCTURED'` (fail-closed validation via `validatePresentation()`, `priceQuotationLines()`, `calculateQuotationTotals()`, and `normalizeServiceDetails()`).
- Any other `presentationSchemaVersion` throws `BadRequestException('Unsupported quotation presentation version')`.

## 2. Package Representation Contract

Packages are represented across three distinct structures so future renderers never conflate placement, scope, and billing:

1. **Presentation entries (`sections[].entries[]` and `unsectionedEntries[]`):**
   - `kind: 'PACKAGE'` (`packageId: pricingGroupId`, `serviceDetails: null`): determines **where** the package header appears in the presentation tree.
   - `kind: 'INCLUDED_DISH'` (`packageId: pricingGroupId`, `serviceDetails: null`): determines **where** each included dish appears; carries no price fields.
2. **Commercial package objects (`commercialPackages[]`):**
   - Keyed by `pricingGroupId` (`id`), ordered deterministically in `commercialOrder` with synthetic `displayReference` (`Package A`, `Package B`, ...).
   - Holds `includedEntryIds` (sorted by `lineOrder`), `pricingMode` (`PER_PERSON` | `FIXED`), `sectionId`, and package-level `serviceDetails` **once** (never duplicated under every `INCLUDED_DISH` or `PACKAGE` entry).
3. **Commercial summary (`commercialSummary.rows[]` and totals):**
   - Authoritative charge presentation. Every chargeable line (`GROUP`, `ITEM`, `SERVICE`, or unresolved `LEGACY` line) appears **exactly once**; resolved `INCLUDED_DISH` lines are excluded.
   - A package referenced in multiple presentation contexts (e.g., dishes in multiple sections) produces only one `commercialPackages` entry and one `commercialSummary.rows` charge.

## 3. Deterministic Ordering & Tie-Breakers

- **Sections (`sectionOrder`):** `sortOrder` ascending, tie-broken by UTF-16 code unit comparison `compareId(a.id, b.id)` (`a < b ? -1 : a > b ? 1 : 0`).
- **Presentation entries (`lineOrder`):** `(presentationSortOrder ?? sortOrder)` ascending, tie-broken by `compareId(a.id, b.id)`.
- **Commercial rows & packages (`commercialOrder`):** `sortOrder` ascending, tie-broken by `compareId(a.id, b.id)`.
- **Relative placement:** Direct root entries (`section.entries[]`) are placed in a separate array before child sections (`section.children[]`), matching frontend `orderedReview()` in `apps/web/src/pages/admin/structured-builder-model.ts` (which also uses `a.key < b.key ? -1 : a.key > b.key ? 1 : 0` and `[root, ...children]`).
- **Heading visibility:** Empty headings are omitted unless they have visible entries, non-whitespace `description`, or visible child headings.

## 4. Field Allowlists & Catalog Independence

- All levels (`quotation`, `customer`, `event`, `sections`, `entries`, `commercialPackages`, `commercialSummary`, `terms`, `review`) are constructed via explicit property allowlists; no unrestricted database object is spread into output.
- `normalizeServiceDetails()` enforces `schemaVersion === 1`, max 50 KB, max 50 items per collection, and rejects unknown keys on `serviceDetails`, `specifications[]`, and `components[]`.
- `projectCustomerQuotation()` never reads live catalog `Item`, `Category`, or `ItemAlias` tables; saved line names and `serviceDetails` are authoritative.
