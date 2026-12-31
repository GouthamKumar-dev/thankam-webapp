import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { galleryService, type MediaRow } from '@/features/gallery/gallery.service';
import {
  quotationsService,
  type QuotationReferenceImageRow,
} from '@/features/quotations/quotations.service';
import { AuthorizedImage } from './authorized-image';

type Props = {
  quotationId: string | null;
  targetType: 'SECTION' | 'ITEM';
  targetId: string;
  targetSaved: boolean;
  targetLabel: string;
  images: QuotationReferenceImageRow[];
  disabled: boolean;
  onChanged: () => Promise<void>;
};

export function ReferenceImagesPanel({
  quotationId,
  targetType,
  targetId,
  targetSaved,
  targetLabel,
  images,
  disabled,
  onChanged,
}: Props) {
  const [busy, setBusy] = useState(false);
  const [captionDrafts, setCaptionDrafts] = useState<Record<string, string>>({});
  const [galleryOpen, setGalleryOpen] = useState(false);
  const [galleryItems, setGalleryItems] = useState<MediaRow[]>([]);
  const [gallerySelectedId, setGallerySelectedId] = useState('');
  const [newCaption, setNewCaption] = useState('');
  const [newCustomerVisible, setNewCustomerVisible] = useState(false);

  const targetImages = images
    .filter((img) =>
      targetType === 'SECTION' ? img.sectionId === targetId : img.quotationItemId === targetId,
    )
    .sort((a, b) => a.sortOrder - b.sortOrder || a.id.localeCompare(b.id));

  useEffect(() => {
    setCaptionDrafts((prev) => {
      const next = { ...prev };
      for (const img of targetImages) {
        if (next[img.id] === undefined) {
          next[img.id] = img.caption ?? '';
        }
      }
      return next;
    });
  }, [images, targetId, targetType]);

  const loadGallery = async () => {
    try {
      const rows = await galleryService.list();
      setGalleryItems(rows.filter((r) => r.type === 'IMAGE'));
      setGalleryOpen(true);
    } catch {
      toast.error('Could not load gallery images');
    }
  };

  if (!quotationId || !targetSaved) {
    return (
      <div className="rounded-lg border border-dashed border-slate-200 bg-slate-50/70 px-3 py-2 text-xs text-slate-500">
        Save draft first to attach reference images to <strong>{targetLabel}</strong>.
      </div>
    );
  }

  const runAction = async (fn: () => Promise<void>) => {
    setBusy(true);
    try {
      await fn();
      await onChanged();
    } catch (e: any) {
      toast.error(e?.response?.data?.message ?? e?.message ?? 'Image operation failed');
    } finally {
      setBusy(false);
    }
  };

  const handleUploadFiles = (files: FileList | null) => {
    if (!files || files.length === 0) return;
    const list = Array.from(files);
    void runAction(async () => {
      await quotationsService.uploadReferenceImages(
        quotationId,
        targetType,
        targetId,
        list,
        newCaption.trim() || undefined,
        newCustomerVisible,
      );
      setNewCaption('');
      setNewCustomerVisible(false);
      toast.success(
        `${list.length} reference image${list.length > 1 ? 's' : ''} attached (${newCustomerVisible ? 'Customer visible' : 'Internal only'})`,
      );
    });
  };

  const handleAttachGallery = () => {
    if (!gallerySelectedId) return;
    void runAction(async () => {
      await quotationsService.attachReferenceFromMedia(
        quotationId,
        gallerySelectedId,
        targetType,
        targetId,
        newCaption.trim() || undefined,
        newCustomerVisible,
      );
      setGallerySelectedId('');
      setGalleryOpen(false);
      setNewCaption('');
      setNewCustomerVisible(false);
      toast.success('Gallery reference image attached');
    });
  };

  const handleReorder = (idx: number, direction: -1 | 1) => {
    const swapIdx = idx + direction;
    if (swapIdx < 0 || swapIdx >= targetImages.length) return;
    const reordered = [...targetImages];
    [reordered[idx], reordered[swapIdx]] = [reordered[swapIdx], reordered[idx]];
    void runAction(async () => {
      await quotationsService.reorderReferenceImages(
        quotationId,
        targetType,
        targetId,
        reordered.map((r) => r.id),
      );
      toast.success('Reference image order updated');
    });
  };

  return (
    <div className="space-y-2 rounded-lg border border-slate-200 bg-slate-50/60 p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-xs font-bold text-slate-700">
          Reference Images ({targetImages.length})
        </span>
        {!disabled && (
          <div className="flex flex-wrap items-center gap-2">
            <label className="inline-flex cursor-pointer items-center gap-1.5 rounded border border-slate-300 bg-white px-2.5 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-50">
              <span>Upload PNG/JPG</span>
              <input
                type="file"
                accept="image/png,image/jpeg"
                multiple
                disabled={busy}
                className="sr-only"
                onChange={(e) => {
                  handleUploadFiles(e.target.files);
                  e.target.value = '';
                }}
              />
            </label>
            <button
              type="button"
              disabled={busy}
              onClick={() => void (galleryOpen ? setGalleryOpen(false) : loadGallery())}
              className="rounded border border-slate-300 bg-white px-2.5 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
            >
              {galleryOpen ? 'Close gallery' : 'From gallery'}
            </button>
          </div>
        )}
      </div>

      {!disabled && (
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <input
            type="text"
            maxLength={300}
            value={newCaption}
            disabled={busy}
            onChange={(e) => setNewCaption(e.target.value)}
            placeholder="Optional caption for next upload…"
            className="min-w-[180px] flex-1 rounded border border-slate-300 bg-white px-2 py-1 text-xs"
          />
          <label className="inline-flex items-center gap-1.5 font-medium text-slate-700">
            <input
              type="checkbox"
              checked={newCustomerVisible}
              disabled={busy}
              onChange={(e) => setNewCustomerVisible(e.target.checked)}
            />
            Show to customer on upload (default: Internal only)
          </label>
        </div>
      )}

      {galleryOpen && !disabled && (
        <div className="space-y-2 rounded border border-amber-200 bg-white p-2 text-xs">
          <div className="flex flex-wrap items-center gap-2">
            <select
              value={gallerySelectedId}
              onChange={(e) => setGallerySelectedId(e.target.value)}
              className="flex-1 rounded border border-slate-300 bg-white px-2 py-1 text-xs"
            >
              <option value="">Choose authorized gallery image…</option>
              {galleryItems.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.title || m.url}
                </option>
              ))}
            </select>
            <button
              type="button"
              disabled={!gallerySelectedId || busy}
              onClick={handleAttachGallery}
              className="rounded bg-slate-900 px-2.5 py-1 text-xs font-semibold text-white disabled:opacity-50"
            >
              Attach
            </button>
          </div>
        </div>
      )}

      {targetImages.length > 0 && (
        <div className="grid gap-2 sm:grid-cols-2">
          {targetImages.map((img, idx) => (
            <div
              key={img.id}
              className="space-y-2 rounded-lg border border-slate-200 bg-white p-2 text-xs"
            >
              <div className="relative flex h-28 items-center justify-center overflow-hidden rounded bg-slate-100">
                <AuthorizedImage
                  apiPath={`/quotations/${quotationId}/reference-images/${img.id}/content`}
                  alt={img.caption || targetLabel}
                  className="max-h-28 w-auto object-contain"
                />
                <span
                  className={`absolute left-1.5 top-1.5 rounded px-1.5 py-0.5 text-[10px] font-bold ${
                    img.isCustomerVisible
                      ? 'bg-emerald-600 text-white'
                      : 'bg-slate-800/85 text-white'
                  }`}
                >
                  {img.isCustomerVisible ? 'Customer visible' : 'Internal only'}
                </span>
              </div>

              <div className="text-[11px] text-slate-500">
                {img.width}×{img.height} · {img.mimeType === 'image/png' ? 'PNG' : 'JPEG'} ·{' '}
                {img.byteSize ? `${Math.max(1, Math.round(img.byteSize / 1024))} KB` : ''}
              </div>

              <div className="flex gap-1">
                <input
                  type="text"
                  maxLength={300}
                  disabled={disabled || busy}
                  value={captionDrafts[img.id] ?? img.caption ?? ''}
                  onChange={(e) =>
                    setCaptionDrafts((prev) => ({ ...prev, [img.id]: e.target.value }))
                  }
                  placeholder="Caption (optional)"
                  className="min-w-0 flex-1 rounded border border-slate-300 px-2 py-1 text-xs"
                />
                {!disabled && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() =>
                      void runAction(async () => {
                        await quotationsService.updateReferenceImage(quotationId, img.id, {
                          caption: (captionDrafts[img.id] ?? '').trim() || null,
                        });
                        toast.success('Caption saved');
                      })
                    }
                    className="rounded border border-slate-300 px-2 py-1 text-xs font-semibold hover:bg-slate-50"
                  >
                    Save
                  </button>
                )}
              </div>

              {!disabled && (
                <div className="flex flex-wrap items-center justify-between gap-1 pt-0.5">
                  <label className="inline-flex items-center gap-1 font-medium text-slate-700">
                    <input
                      type="checkbox"
                      checked={img.isCustomerVisible}
                      disabled={busy}
                      onChange={(e) =>
                        void runAction(async () => {
                          await quotationsService.updateReferenceImage(quotationId, img.id, {
                            isCustomerVisible: e.target.checked,
                          });
                          toast.success(
                            e.target.checked
                              ? 'Image marked customer-visible'
                              : 'Image set to internal only',
                          );
                        })
                      }
                    />
                    Customer visible
                  </label>
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      disabled={busy || idx === 0}
                      onClick={() => handleReorder(idx, -1)}
                      className="rounded border border-slate-200 px-1.5 py-0.5 hover:bg-slate-50 disabled:opacity-40"
                    >
                      ↑
                    </button>
                    <button
                      type="button"
                      disabled={busy || idx === targetImages.length - 1}
                      onClick={() => handleReorder(idx, 1)}
                      className="rounded border border-slate-200 px-1.5 py-0.5 hover:bg-slate-50 disabled:opacity-40"
                    >
                      ↓
                    </button>
                    <label className="cursor-pointer rounded border border-slate-200 px-1.5 py-0.5 font-medium hover:bg-slate-50">
                      Replace
                      <input
                        type="file"
                        accept="image/png,image/jpeg"
                        disabled={busy}
                        className="sr-only"
                        onChange={(e) => {
                          const file = e.target.files?.[0];
                          e.target.value = '';
                          if (!file) return;
                          void runAction(async () => {
                            await quotationsService.replaceReferenceImage(quotationId, img.id, file);
                            toast.success('Reference image replaced');
                          });
                        }}
                      />
                    </label>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() =>
                        void runAction(async () => {
                          await quotationsService.deleteReferenceImage(quotationId, img.id);
                          toast.success('Reference image removed');
                        })
                      }
                      className="rounded border border-rose-200 px-1.5 py-0.5 text-rose-700 hover:bg-rose-50"
                    >
                      Remove
                    </button>
                  </div>
                </div>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
