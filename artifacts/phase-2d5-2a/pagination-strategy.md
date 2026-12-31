# Pagination Strategy (`pdfkit@0.20.2`)

1. **Dynamic Height Measurement:** Every variable text block, table row, and terms card is measured with `doc.heightOfString(text, { width, lineGap })` before rendering; no fixed-height boxes.
2. **Heading Keep-With-Next:** Root and child headings check `ensureSpace(headingHeight + 28)` so no heading is orphaned at the bottom of a page.
3. **Table Header Repetition:** Specification, included-component, and commercial summary tables invoke `drawTableHeader()` initially and immediately after any page break inside a table loop.
4. **Large Section Continuation:** Long menus and long service descriptions flow line-by-line across pages instead of wrapping entire sections in `ensureSpace()`.
5. **Two-Pass Headers & Footers:** `bufferPages: true` + `doc.bufferedPageRange()` stamps continuation headers (pages `2..N`) and `Page X of Y` footers at `y = 804 pt`.
