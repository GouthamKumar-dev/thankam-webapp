# Phase 2D.5.3 Checkpoint D — Pagination & Continuation Report

## 1. Layout Engine & Measured Pagination

Reuses `PdfLayoutEngine` (`apps/api/src/modules/quotations/quotation-pdf-layout.ts`) without modifying quotation rendering behavior:
- **Reserved Continuation & Footer Bounds:** `measureContinuationHeaderHeight()` reserves space for both the standard top bar (`Company Name` | `Agreement <Ref> · Continued`) and a `14 pt` service/section continuation slot (`<Owner Name> — continued`). `finalizeFooters()` measures wrapped footer text and renders `Page X of Y` across all buffered pages with zero trailing blank pages.
- **Paragraph Fragmentation:** `drawWrappedText()` splits oversized paragraphs using `Intl.Segmenter` grapheme-aware line wrapping (`splitVisualLines()`), using remaining page space cleanly without infinite loops or text loss.
- **Heading Continuity:** `drawHeadingWithKeep()` keeps section, entry, specification, component, inclusion, exclusion, commercial, and terms headings with their measured first content block.
- **Service-Owner & Section Continuation:** `agreement-structured-pdf-renderer.ts` sets `activeContextLabel` to `${ownerName} — continued` while rendering `serviceDetails` (and `${sectionTitle} — continued` for long dish batches, `Applicable Terms & Conditions — continued` for long terms), rendered in muted Gold below the continuation divider.
- **Table Continuation & Oversized Rows:** `drawMeasuredTable()` measures header + first row before placing a table, repeats `<thead>` on continuation pages, splits oversized rows line-by-line with `(cont.)` markers, and coordinates the final commercial row with `totalsH` via `keepFinalRowWithHeight`.

## 2. Actual Sample Page Counts

| Sample | Pages | Sample | Pages |
|---|---:|---|---:|
| `agreement-structured-56175.pdf` | 2 | `agreement-large-menu-100.pdf` | 3 |
| `agreement-complete-event-244125.pdf` | 3 | `agreement-missing-optional-fields.pdf` | 1 |
| `agreement-multiple-packages-61000.pdf` | 2 | `agreement-explicit-none-terms.pdf` | 1 |
| `agreement-premium-wedding-431550.pdf` | 6 | `agreement-explicit-alternative-terms.pdf` | 1 |
| `agreement-simple-catering.pdf` | 1 | `agreement-security-escaped-content.pdf` | 1 |
| `agreement-old-kerala-thattukada.pdf` | 2 | `agreement-oversized-service-scope.pdf` | 5 |
| `agreement-stage-and-decoration.pdf` | 2 | `agreement-commercial-stress.pdf` | 2 |

Additional stress sample `agreement-multipage-stress.pdf` rendered cleanly across **4 pages** with multi-page service description fragmentation, oversized specification/component rows, and long terms continuation.

## 3. Known Limitations

- `quotation-semantic-parity.ts`'s `extractPdfSemanticDetails()` uses `/(\d+)\s+0\s+obj\b([\s\S]*?)endobj/g` over `latin1` PDF bytes; while all 14 samples and the stress sample parsed cleanly, an arbitrary compressed zlib stream that happens to contain the ASCII byte sequence `endobj` can truncate that object's extraction (observed once during negative testing with `SECRET_OP_NOTE`).
