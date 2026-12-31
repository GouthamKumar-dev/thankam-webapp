import { ConflictException } from '@nestjs/common';
import type {
  CustomerQuotationPresentationV1,
  CustomerReferenceImage,
} from './quotation-customer-presentation';
import {
  cleanOptionalText,
  DOCUMENT_COLORS,
  escapeHtml,
} from './quotation-document-tokens';
import {
  assertSupportedPdfGlyphs,
  type PdfLayoutEngine,
} from './quotation-pdf-layout';
import { readVerifiedReferenceAssetBytes } from './quotation-reference-images';

export interface ResolvedReferenceAssetData {
  buffer: Buffer;
  mimeType: 'image/png' | 'image/jpeg';
  width: number;
  height: number;
}

export function collectCustomerReferenceImages(
  projection: CustomerQuotationPresentationV1,
): CustomerReferenceImage[] {
  const collected: CustomerReferenceImage[] = [];
  const collectSection = (sec: CustomerQuotationPresentationV1['sections'][number]) => {
    if (Array.isArray(sec.referenceImages)) collected.push(...sec.referenceImages);
    for (const e of sec.entries) {
      if (Array.isArray(e.referenceImages)) collected.push(...e.referenceImages);
    }
    for (const child of sec.children) collectSection(child);
  };
  for (const s of projection.sections) collectSection(s);
  for (const e of projection.unsectionedEntries) {
    if (Array.isArray(e.referenceImages)) collected.push(...e.referenceImages);
  }
  for (const pkg of projection.commercialPackages) {
    if (Array.isArray(pkg.referenceImages)) collected.push(...pkg.referenceImages);
  }
  return collected;
}

/**
 * Loads and SHA-256 verifies all customer-visible reference images declared in a CustomerQuotationPresentationV1.
 * Fails closed if any declared image is missing or corrupted on disk.
 */
export function loadVerifiedProjectionImages(
  projection: CustomerQuotationPresentationV1,
  preloadedBySha256?: ReadonlyMap<string, ResolvedReferenceAssetData>,
): Map<string, ResolvedReferenceAssetData> {
  const result = new Map<string, ResolvedReferenceAssetData>();
  const images = collectCustomerReferenceImages(projection);
  for (const img of images) {
    if (result.has(img.sha256)) continue;
    const pre = preloadedBySha256?.get(img.sha256);
    if (pre) {
      result.set(img.sha256, pre);
      continue;
    }
    const ext = img.mimeType === 'image/png' ? 'png' : 'jpg';
    const buffer = readVerifiedReferenceAssetBytes({
      id: img.assetId ?? img.id,
      sha256: img.sha256,
      mimeType: img.mimeType,
      storageKey: `${img.sha256}.${ext}`,
      caption: img.caption,
    });
    result.set(img.sha256, {
      buffer,
      mimeType: img.mimeType,
      width: img.width,
      height: img.height,
    });
  }
  return result;
}

export function renderReferenceImagesHtml(
  images: readonly CustomerReferenceImage[] | undefined,
  resolvedBySha256: ReadonlyMap<string, ResolvedReferenceAssetData>,
  contextLabel = 'Reference Concept Gallery',
): string {
  if (!images || images.length === 0) return '';
  const ordered = [...images].sort((a, b) => a.sortOrder - b.sortOrder || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  const cards = ordered
    .map((img) => {
      const asset = resolvedBySha256.get(img.sha256);
      if (!asset) {
        throw new ConflictException({
          statusCode: 409,
          code: 'REFERENCE_IMAGE_MISSING',
          message: `Selected customer-visible reference image (${img.caption ?? img.id}) could not be resolved for rendering.`,
        });
      }
      const dataUri = `data:${asset.mimeType};base64,${asset.buffer.toString('base64')}`;
      const caption = cleanOptionalText(img.caption);
      const captionHtml = caption ? `<figcaption class="ref-caption">${escapeHtml(caption)}</figcaption>` : '';
      return `<figure class="ref-card"><div class="ref-media"><img src="${dataUri}" alt="${escapeHtml(caption ?? 'Reference visual')}" /></div>${captionHtml}</figure>`;
    })
    .join('');

  const gridClass = ordered.length === 1 ? 'ref-grid ref-grid-single' : 'ref-grid';
  return `<div class="ref-gallery"><div class="scope-label">${escapeHtml(contextLabel)}</div><div class="${gridClass}">${cards}</div></div>`;
}

export const REFERENCE_IMAGE_HTML_CSS = `
.ref-gallery { margin: 6pt 0 10pt; break-inside: avoid-page; }
.ref-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8pt; margin-top: 4pt; }
.ref-grid-single { grid-template-columns: minmax(0, 260pt); }
.ref-card {
  margin: 0;
  padding: 5pt;
  border: 0.75pt solid ${DOCUMENT_COLORS.borderWarm};
  background: ${DOCUMENT_COLORS.surfaceWarm};
  border-radius: 3pt;
  break-inside: avoid;
}
.ref-media {
  width: 100%;
  height: 128pt;
  display: flex;
  align-items: center;
  justify-content: center;
  background: #FFFFFF;
  border-radius: 2pt;
  overflow: hidden;
}
.ref-media img {
  max-width: 100%;
  max-height: 128pt;
  width: auto;
  height: auto;
  object-fit: contain;
  display: block;
}
.ref-caption {
  margin-top: 4pt;
  font-size: 8.5pt;
  color: ${DOCUMENT_COLORS.inkDark};
  line-height: 1.3;
  overflow-wrap: anywhere;
}
@media (max-width: 640px) {
  .ref-grid { grid-template-columns: 1fr; }
}
`;

export function measureReferenceImagesFirstHeight(
  layout: PdfLayoutEngine,
  images: readonly CustomerReferenceImage[] | undefined,
  indent = 0,
): number {
  if (!images || images.length === 0) return 0;
  const sorted = [...images].sort((a, b) => a.sortOrder - b.sortOrder || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  const firstCaption = cleanOptionalText(sorted[0].caption);
  const capH = firstCaption ? layout.measureText(firstCaption, 'NotoRegular', 8, (layout.contentWidth - indent) / 2 - 16, 1.5) + 4 : 0;
  return 16 + 118 + capH + 10;
}

export function renderReferenceImagesPdf(
  layout: PdfLayoutEngine,
  images: readonly CustomerReferenceImage[] | undefined,
  resolvedBySha256: ReadonlyMap<string, ResolvedReferenceAssetData>,
  indent = 0,
): void {
  if (!images || images.length === 0) return;
  const ordered = [...images].sort((a, b) => a.sortOrder - b.sortOrder || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));

  const xBase = layout.marginLeft + indent;
  const totalW = layout.contentWidth - indent;
  const gap = 10;
  const colW = ordered.length === 1 ? Math.min(250, totalW) : (totalW - gap) / 2;
  const maxBoxH = 112;
  const pad = 5;

  const firstCaption = cleanOptionalText(ordered[0].caption);
  const firstCapH = firstCaption
    ? layout.measureText(firstCaption, 'NotoRegular', 8, colW - pad * 2, 1.5) + 4
    : 0;
  layout.drawHeadingWithKeep('VISUAL REFERENCES', {
    font: 'NotoSemiBold',
    size: 8.5,
    color: DOCUMENT_COLORS.inkMuted,
    spaceBefore: 4,
    spaceAfter: 3,
    keepWithNextHeight: maxBoxH + pad * 2 + firstCapH + 6,
  });

  for (let i = 0; i < ordered.length; i += 2) {
    const rowItems = ordered.slice(i, i + 2);
    let maxImgRowH = 72;
    let maxCapRowH = 0;

    const prepared = rowItems.map((img) => {
      const asset = resolvedBySha256.get(img.sha256);
      if (!asset) {
        throw new ConflictException({
          statusCode: 409,
          code: 'REFERENCE_IMAGE_MISSING',
          message: `Selected customer-visible reference image (${img.caption ?? img.id}) could not be resolved for PDF rendering.`,
        });
      }
      const innerW = colW - pad * 2;
      const ratio = asset.height / Math.max(1, asset.width);
      const fitH = Math.max(48, Math.min(maxBoxH, innerW * ratio));
      if (fitH > maxImgRowH) maxImgRowH = fitH;

      const caption = cleanOptionalText(img.caption);
      let capH = 0;
      if (caption) {
        assertSupportedPdfGlyphs(layout.doc, caption, 'NotoRegular');
        capH = layout.measureText(caption, 'NotoRegular', 8, innerW, 1.5) + 4;
        if (capH > maxCapRowH) maxCapRowH = capH;
      }
      return { img, asset, caption, fitH };
    });

    const cardH = Math.min(maxBoxH, maxImgRowH) + pad * 2 + maxCapRowH;
    if (layout.remainingHeight < cardH + 6) {
      layout.nextPage();
    }

    const rowY = layout.y;
    for (let colIdx = 0; colIdx < prepared.length; colIdx++) {
      const item = prepared[colIdx];
      const cardX = xBase + colIdx * (colW + gap);
      const boxH = Math.min(maxBoxH, maxImgRowH);

      layout.doc
        .save()
        .rect(cardX, rowY, colW, cardH)
        .fillAndStroke(DOCUMENT_COLORS.surfaceWarm, DOCUMENT_COLORS.borderWarm)
        .restore();

      layout.doc.image(item.asset.buffer, cardX + pad, rowY + pad, {
        fit: [colW - pad * 2, boxH],
        align: 'center',
        valign: 'center',
      });

      if (item.caption) {
        layout.doc
          .font('NotoRegular')
          .fontSize(8)
          .fillColor(DOCUMENT_COLORS.inkDark)
          .text(item.caption, cardX + pad, rowY + pad + boxH + 4, {
            width: colW - pad * 2,
            lineGap: 1.5,
          });
      }
    }

    layout.y = rowY + cardH + 8;
  }
}
