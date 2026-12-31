# Phase 2D.5.2 — Checkpoint A: Professional Document Design Specification

**Status:** CHECKPOINT A COMPLETE — DESIGN SPECIFICATION FOR REVIEW

---

## 1. Branding Assets & Configuration Audit (Verified)

| Asset / Field | Source | Format / Value | Availability to Backend | Print Suitability & Fallback |
|---|---|---|---|---|
| Primary Logo | `apps/web/public/assets/img/Thankam_Logo.png` (also referenced via `Setting[key='company'].logoUrl`) | PNG (`1,288,565` bytes) | Filesystem lookup across 5 candidate paths (already in `quotation-pdf.service.ts:178-191`) | High-res PNG suitable for A4 header (`max-height: 44pt / 15mm`). Fallback: text mark (`company.logoName` / `company.name`) |
| Company Identity | PostgreSQL `Setting` (`key = 'company'`) via `QuotationsService.getCompanyBranding()` | `name: "Thankam Events"`, `legalName: "Thankam Events Management"`, `tagline: "Celebrations Crafted"`, `website`, `contact`, `altContact`, `email`, `address`, `gstNumber`, `defaultTerms` | Async DB read in `QuotationsService` passed as `DocumentBranding` | Printed in header & footer; omit empty optional fields (`gstNumber`, `altContact`) |
| Brand Palette (Observed + Proposed Print Tokens) | `apps/web/src/index.css` (`--primary: 43 74% 42%; /* Luxury Gold #B8860B */`) & `quotation-pdf.service.ts:167-172` (`#0F1B3C`, `#B8860B`) | Deep Navy `#0F1B3C`, Luxury Gold `#B8860B`, Slate Ink `#1E293B`, Muted Slate `#64748B`, Warm Ivory `#FBFBF9`, Warm Border `#E2DDD5` | Hardcoded tokens in shared `quotation-document-tokens.ts` | Print-friendly, high-contrast on white A4 paper, fully legible in grayscale |

---

## 2. A4 Page Geometry & Typography

- **Page Size:** A4 Portrait (`210 × 297 mm` = `595.28 × 841.89 pt`).
- **Margins:** Top `42 pt` (`14.8 mm`), Bottom `52 pt` (`18.3 mm`, reserving `28 pt` footer zone), Left `36 pt` (`12.7 mm`), Right `36 pt` (`12.7 mm`).
- **Usable Content Width:** `523.28 pt` (`184.6 mm`).
- **Header Height:** First page `~92 pt` (logo + company details + document title/reference); Continuation pages `26 pt` (`Quotation #REF • Customer Name • Event Date`).
- **Footer Height:** `24 pt` at `y = 804 pt` (hairline rule + company legal/contact line + `Page X of Y`).
- **Typography Scale:**
  - **HTML:** `'Inter', 'Segoe UI', system-ui, -apple-system, sans-serif` (local system stack, zero external network font requests).
  - **PDF:** Built-in `Helvetica` / `Helvetica-Bold` (with `Rs. ` currency prefix) OR bundled licensed `.ttf` (e.g. `Noto Sans` / `Inter` if approved in Checkpoint C for native `₹` glyph support).
  - Document Title: `16 pt` Bold (`#0F1B3C`)
  - Root Section Heading: `11.5 pt` Bold uppercase/title (`#0F1B3C`, bottom gold/border accent)
  - Child Section Heading: `10 pt` Bold (`#1E293B`)
  - Service / Package Name: `9.5 pt` Bold (`#0F1B3C`)
  - Body / Menu Item: `8.5 pt` Regular (`#1E293B`, lineGap `2 pt`)
  - Table Header: `8 pt` Bold (`#FFFFFF` on `#0F1B3C` or `#0F1B3C` on `#FBFBF9` with `#E2DDD5` border)
  - Table Cell: `8 pt` Regular (`#1E293B`, padding `5 pt` vertical × `6 pt` horizontal)
  - Muted / Meta / Footer: `7.5 pt` Regular (`#64748B`)

---

## 3. Document Structure & Presentation Hierarchy

1. **First-Page Header:** Left: Approved `Thankam_Logo.png` (`max-height: 42 pt`) + `company.legalName` + `company.tagline` + `company.address` / `contact` / `email` / `website` / `gstNumber` (omitting blanks). Right: `QUOTATION` title + `quotation.reference` + `quotation.date` (formatted `DD MMM YYYY`).
2. **Customer & Event Details Card:** Two-column warm ivory (`#FBFBF9`) card with `Prepared For` (`customer.name`), `Event Type` (`event.type`), `Event Date` (`event.date`), `Venue` (`event.venue`), `Guests` (`event.guestCount`). Omit missing optional fields cleanly — never print `null`, `undefined`, `NaN`, or empty rows.
3. **Event Scope (from `sections[]` + `unsectionedEntries[]`):**
   - Renders `sections[]` in exact projection order (2-level hierarchy: Root heading -> direct `entries[]` -> `children[]` -> child `entries[]`), followed by `unsectionedEntries[]` (under a subtle `Additional Items` heading only if non-empty and `sections[]` is non-empty, or directly if `sections[]` is empty).
   - **Saved Section Descriptions:** Rendered in muted italic/regular directly beneath the heading; description-only headings remain visible.
   - **Compact Catering Menu Layout (Default):** Two-column balanced flow for short dish names (`INCLUDED_DISH`) within a section/package group when names are `<= 32` chars, falling back to single-column bulleted list when any dish name is longer; **never** reorders dishes alphabetically (preserves exact array order, reading left-to-right then top-to-bottom or top-to-bottom per column) and **never** displays `0` qty/rate/amount columns for included dishes.
   - **Commercial Package Identification:**
     - Single-package quotation: Omit repetitive `[Package A]` tags on every dish when unambiguous.
     - Multi-package quotation: Display compact non-color-only badge `[Package A]` / `[Pkg A]` (matching `commercialPackages[].displayReference`) beside `PACKAGE` entries and `INCLUDED_DISH` entries (especially when packages share or span headings, or share identical names), plus a compact package legend if helpful. Printable in grayscale.
   - **Package-Level Service Specifications:** Rendered **once** per package (under its `PACKAGE` presentation entry if present, or in a dedicated `Package Scope` block before the Commercial Summary if the `PACKAGE` line is unsectioned/absent), never duplicated under every `INCLUDED_DISH`.
   - **Detailed Service Presentation (`ITEM` / `SERVICE` / `PACKAGE` `serviceDetails`):**
     - Service Name + Description paragraph.
     - **Specifications:** Clean 2-column key-value table (`Label | Value`) with `#FBFBF9` alternating rows.
     - **Included Components:** Compact 4-column table (`Component | Qty & Unit | Description | Notes`), omitting empty columns if none of the components have descriptions/notes. Descriptive quantities (`quantity` + `unit`) never generate commercial charges.
     - **Inclusions & Exclusions:** Side-by-side (or stacked if narrow/long) bullet lists.
     - **Customer Notes:** Subtle callout block.
4. **Authoritative Commercial Summary:**
   - Consumes `commercialSummary` directly (no recalculation): `Particulars | Qty | Unit | Rate | Amount` (right-aligned numbers, Indian grouping `1,27,500.00`).
   - `GROUP` fixed packages show `Fixed` or `1 set`; per-person packages show `150 person × 850.00`. Zero-priced `ITEM`s show `0.00` (or `Complimentary (0.00)`).
   - Totals block: `Subtotal`, `Discount` (shown if `> 0`), `Additional Charges` (shown if `> 0`), `Taxable Amount`, `GST (X%)` (shown if `> 0`), and highlighted **Grand Total** banner (`#0F1B3C` with `#B8860B` left accent).
5. **Customer-Visible Terms & Notes:** Renders `terms.notes` (if present) and `terms.terms` (if present) in dynamically sized blocks (never fixed height).
6. **Footer:** Repeated on every page with `company.legalName`, `company.website`, `quotation.reference`, and `Page X of Y`.

---

## 4. Pagination & Continuation Rules

- **Heading Keep-With-Next:** A root or child heading requires at least `48 pt` remaining space (heading + first line of content) before drawing; otherwise `doc.addPage()`.
- **Small Block Keep-Together:** Individual table rows, specification rows, and small cards (`< 80 pt`) stay together via `ensureSpace(rowHeight)`.
- **Large Section Continuation:** Long menus, long service descriptions, and multi-row component/specification/commercial tables **must** split across pages naturally, repeating table column headers at the top of the continuation page.
- **No Silent Truncation & No Fixed-Height Boxes:** All text heights are measured dynamically with `doc.heightOfString()`.
- **Continuation Header:** Pages `2..N` draw a compact `26 pt` header bar (`Quotation #REF | Customer Name | Continued`) before content starts at `y = 48 pt`.
