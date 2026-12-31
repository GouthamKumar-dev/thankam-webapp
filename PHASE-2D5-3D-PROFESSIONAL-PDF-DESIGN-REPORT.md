# Phase 2D.5.3 Checkpoint D — Professional Agreement PDF Design Report

## 1. Visual Identity & Typography

- **Color Tokens (`DOCUMENT_COLORS`):** Deep Navy `#0F1B3C`, Luxury Gold `#B8860B`, Slate Ink `#1E293B`, Muted Slate `#64748B`, Warm Ivory `#FBFBF9`, Warm Border `#E2DDD5`, Gold Highlight `#F3CA52`, Subtle Border `#CBD5E1`.
- **Typography (`Noto Sans` static TTFs, SIL OFL 1.1):** `NotoSans-Regular.ttf`, `NotoSans-Medium.ttf`, `NotoSans-SemiBold.ttf`, `NotoSans-Bold.ttf` from `apps/api/assets/document-fonts/noto-sans/`, supporting native `₹` rendering, `×`, `—`, `•`, and accented Latin characters. Unsupported glyphs (e.g., emojis) throw a controlled `BadRequestException`.
- **A4 Geometry:** `595.28 × 841.89 pt` portrait (`523.28 pt` content width; margins `42 pt` top, `52 pt` bottom, `36 pt` left/right).

## 2. Document Regions

1. **Frozen Branding Header:** Optional `logoDataUri` (`84 × 54 pt` fit; throws `BadRequestException` if undecodable; text-only header when `null`), `branding.name` (`15 pt` Bold), `legalName` (`9 pt`, omitted when identical to `name`), `tagline` (`9 pt` Luxury Gold), and `contactLine` (`address · contact · altContact · email · website · GSTIN`). Right column: `AGREEMENT` (`20 pt` Bold), `quotationReference`, and UTC `Issued` timestamp (`YYYY-MM-DD HH:mm:ss UTC`), separated by a `2 pt` Gold rule.
2. **Agreement Identity & Event Cards:** Warm Ivory `#FBFBF9` cards with `#0F1B3C` `3 pt` left accent displaying `Agreement ID` (full UUID, wrapped safely), `Quotation Reference`, `Commercial Version` (`v<N>`), `Issued At`, `Customer`, `Event Type`, optional `Event Date`, optional `Venue`, and `Guest Count` (preserving `0`).
3. **Event Scope, Menus & Service Details:** Root (`13 pt` Bold + Gold underline) and child (`11 pt` Bold) presentation headings in saved order, measured 1- or 2-column row-major dish grids with `[Package Ref]` badges, and `11 pt` SemiBold package/service entries with descriptions, 2-column `SPECIFICATIONS` tables, dynamic `INCLUDED COMPONENTS` tables (`Component`, `Quantity & Unit`, `Description`, `Notes` preserving `'0'`), `INCLUSIONS`, `EXCLUSIONS`, and `CUSTOMER NOTES`.
4. **Commercial Summary:** 5-column table (`Particulars`, `Qty`, `Unit`, `Rate`, `Amount`), conditional totals (`Subtotal`, `Discount`, `Additional Charges`, `Taxable Amount`, `GST (<N>%)`), and `AGREEMENT TOTAL` (`16 pt` Bold `#F3CA52` on `#0F1B3C`).
5. **Notes & Applicable Terms:** `Customer Notes` (`presentation.terms.notes`) and `Applicable Terms & Conditions` (`SAVED_QUOTATION_TERMS` / `EXPLICIT_APPROVED_TERMS`; omitted completely for `EXPLICIT_NONE`), with zero signature/acceptance blocks or invented payment schedules.
6. **Footer & Deterministic Metadata:** Frozen footer text + `Page X of Y`; PDF `Info` sets `CreationDate` and `ModDate` to `new Date(identity.issuedAt)`.

## 3. Visual Inspection Summary

All `14` primary PDFs (`32` total pages) and `1` multipage stress PDF (`4` pages) were rasterized via `Windows.Data.Pdf.PdfDocument` and inspected via contact sheets and full-resolution page captures (`artifacts/phase-2d5-3d/visual-evidence/`). Confirmed clean `₹` rendering, legible tables, wrapped UUIDs, text-only missing-logo fallback (`agreement-missing-optional-fields.pdf`), zero footer collisions, and zero clipped text.
