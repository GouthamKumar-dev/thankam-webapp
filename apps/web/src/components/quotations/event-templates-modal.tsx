import { useCallback, useEffect, useState } from 'react';
import { toast } from 'sonner';
import {
  quotationsService,
  type EventQuotationTemplateRow,
} from '@/features/quotations/quotations.service';
import { formatInr } from '@/utils/currency';
import { AuthorizedImage } from './authorized-image';

type Props = {
  open: boolean;
  onClose: () => void;
  onAppliedQuotation: (result: { quotation: any; catalogWarnings?: any[] }) => void;
};

export function EventTemplatesModal({ open, onClose, onAppliedQuotation }: Props) {
  const [templates, setTemplates] = useState<EventQuotationTemplateRow[]>([]);
  const [search, setSearch] = useState('');
  const [includeArchived, setIncludeArchived] = useState(false);
  const [loading, setLoading] = useState(false);
  const [selected, setSelected] = useState<EventQuotationTemplateRow | null>(null);
  const [editMode, setEditMode] = useState(false);
  const [editName, setEditName] = useState('');
  const [editDescription, setEditDescription] = useState('');
  const [editEventType, setEditEventType] = useState('');
  const [editPaymentTerms, setEditPaymentTerms] = useState('');
  const [applyOpen, setApplyOpen] = useState(false);
  const [busy, setBusy] = useState(false);

  const [applyForm, setApplyForm] = useState({
    customerName: '',
    customerPhone: '',
    customerEmail: '',
    eventDate: '',
    eventType: '',
    venue: '',
    guestCount: 100,
    scalePerPersonToGuestCount: true,
  });

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const rows = await quotationsService.listEventTemplates(search.trim() || undefined, includeArchived);
      setTemplates(rows);
      setSelected((prev) => (prev ? rows.find((r) => r.id === prev.id) ?? rows[0] ?? null : rows[0] ?? null));
    } catch (e: any) {
      toast.error(e?.response?.data?.message ?? 'Could not load event quotation templates');
    } finally {
      setLoading(false);
    }
  }, [search, includeArchived]);

  useEffect(() => {
    if (open) void load();
  }, [open, load]);

  if (!open) return null;

  const startEdit = (tpl: EventQuotationTemplateRow) => {
    setEditName(tpl.name);
    setEditDescription(tpl.description ?? '');
    setEditEventType(tpl.eventType ?? '');
    setEditPaymentTerms(tpl.paymentTerms ?? '');
    setEditMode(true);
  };

  const openApply = (tpl: EventQuotationTemplateRow) => {
    setApplyForm({
      customerName: '',
      customerPhone: '',
      customerEmail: '',
      eventDate: new Date(Date.now() + 14 * 86400000).toISOString().slice(0, 10),
      eventType: tpl.eventType ?? 'Wedding',
      venue: '',
      guestCount: tpl.defaultGuestCount ?? 100,
      scalePerPersonToGuestCount: true,
    });
    setApplyOpen(true);
  };

  const handleSaveEdit = async () => {
    if (!selected) return;
    setBusy(true);
    try {
      const updated = await quotationsService.updateEventTemplate(selected.id, {
        name: editName.trim(),
        description: editDescription.trim() || null,
        eventType: editEventType.trim() || null,
        paymentTerms: editPaymentTerms.trim() || null,
      });
      setSelected(updated);
      setEditMode(false);
      toast.success('Template updated without affecting existing quotations');
      await load();
    } catch (e: any) {
      toast.error(e?.response?.data?.message ?? 'Could not update template');
    } finally {
      setBusy(false);
    }
  };

  const handleApply = async () => {
    if (!selected) return;
    if (!applyForm.customerName.trim() || !applyForm.customerPhone.trim() || !applyForm.eventDate || !applyForm.venue.trim()) {
      toast.error('Enter customer name, phone, event date, and venue');
      return;
    }
    setBusy(true);
    try {
      const res = await quotationsService.applyEventTemplate(selected.id, {
        customerName: applyForm.customerName.trim(),
        customerPhone: applyForm.customerPhone.trim(),
        customerEmail: applyForm.customerEmail.trim() || undefined,
        eventDate: new Date(applyForm.eventDate).toISOString(),
        eventType: applyForm.eventType.trim() || undefined,
        venue: applyForm.venue.trim(),
        guestCount: Number(applyForm.guestCount),
        scalePerPersonToGuestCount: applyForm.scalePerPersonToGuestCount,
      });
      if (res.catalogWarnings && res.catalogWarnings.length > 0) {
        toast.warning(`${res.catalogWarnings.length} catalog compatibility warning(s) flagged for review`);
      } else {
        toast.success(`New editable draft created from "${selected.name}" — review pricing and payment terms before finalizing`);
      }
      setApplyOpen(false);
      onAppliedQuotation(res);
    } catch (e: any) {
      toast.error(e?.response?.data?.message ?? 'Could not apply template');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Reusable Event Quotation Templates"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4"
    >
      <div className="flex max-h-[90vh] w-full max-w-5xl flex-col overflow-hidden rounded-2xl bg-white shadow-2xl">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b px-5 py-4">
          <div>
            <h2 className="text-lg font-bold text-slate-900">Reusable Event Quotation Templates</h2>
            <p className="text-xs text-slate-500">
              Independent event structures (headings, packages, services, specs &amp; visual concepts) — never stores customer PII or private notes.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg border border-slate-300 px-3 py-1.5 text-sm font-semibold hover:bg-slate-50"
          >
            Close
          </button>
        </div>

        <div className="grid min-h-0 flex-1 overflow-hidden md:grid-cols-[280px_minmax(0,1fr)]">
          <aside className="space-y-3 overflow-y-auto border-r bg-slate-50 p-4">
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search wedding, reception, corporate…"
              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs"
            />
            <label className="flex items-center gap-1.5 text-xs font-medium text-slate-600">
              <input
                type="checkbox"
                checked={includeArchived}
                onChange={(e) => setIncludeArchived(e.target.checked)}
              />
              Show archived templates
            </label>
            {loading ? (
              <p className="text-xs text-slate-500">Loading templates…</p>
            ) : templates.length === 0 ? (
              <p className="text-xs text-slate-500">
                No saved templates yet. Open any structured quotation and click “Save as Template”.
              </p>
            ) : (
              <div className="space-y-1.5">
                {templates.map((tpl) => (
                  <button
                    key={tpl.id}
                    type="button"
                    onClick={() => {
                      setSelected(tpl);
                      setEditMode(false);
                      setApplyOpen(false);
                    }}
                    className={`w-full rounded-lg border p-2.5 text-left text-xs transition ${
                      selected?.id === tpl.id
                        ? 'border-slate-900 bg-slate-900 text-white'
                        : 'border-slate-200 bg-white text-slate-800 hover:bg-slate-100'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-1 font-bold">
                      <span className="truncate">{tpl.name}</span>
                      {tpl.isArchived && (
                        <span className="rounded bg-amber-500/20 px-1.5 py-0.5 text-[10px]">
                          Archived
                        </span>
                      )}
                    </div>
                    <div className="mt-0.5 opacity-80">
                      {tpl.eventType || 'Custom Event'} · {tpl.sections.length} headings · {tpl.items.length} lines
                    </div>
                  </button>
                ))}
              </div>
            )}
          </aside>

          <main className="overflow-y-auto p-5">
            {!selected ? (
              <p className="text-sm text-slate-500">Select a template to preview, edit, duplicate, or apply.</p>
            ) : (
              <div className="space-y-4">
                <div className="flex flex-wrap items-start justify-between gap-2 border-b pb-3">
                  <div>
                    <h3 className="text-lg font-bold text-slate-900">{selected.name}</h3>
                    {selected.description && (
                      <p className="mt-0.5 text-xs text-slate-600">{selected.description}</p>
                    )}
                    <p className="mt-1 text-xs text-slate-500">
                      {selected.eventType || 'Custom Event'} · Suggested Guests:{' '}
                      {selected.defaultGuestCount ?? 'Flexible'} · GST {selected.suggestedGstPercent}%
                    </p>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {!selected.isArchived && (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => openApply(selected)}
                        className="rounded-lg bg-amber-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-amber-700 disabled:opacity-50"
                      >
                        Apply Template
                      </button>
                    )}
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => startEdit(selected)}
                      className="rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs font-semibold hover:bg-slate-50"
                    >
                      Edit
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => {
                        setBusy(true);
                        void quotationsService
                          .duplicateEventTemplate(selected.id)
                          .then(async () => {
                            toast.success('Template duplicated');
                            await load();
                          })
                          .catch((e: any) => toast.error(e?.response?.data?.message ?? 'Could not duplicate template'))
                          .finally(() => setBusy(false));
                      }}
                      className="rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs font-semibold hover:bg-slate-50"
                    >
                      Duplicate
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => {
                        setBusy(true);
                        void quotationsService
                          .updateEventTemplate(selected.id, { isArchived: !selected.isArchived })
                          .then(async () => {
                            toast.success(selected.isArchived ? 'Template restored' : 'Template archived');
                            await load();
                          })
                          .finally(() => setBusy(false));
                      }}
                      className="rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs font-semibold hover:bg-slate-50"
                    >
                      {selected.isArchived ? 'Unarchive' : 'Archive'}
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => {
                        if (!window.confirm(`Delete template "${selected.name}"? Existing quotations and issued agreements remain untouched.`)) return;
                        setBusy(true);
                        void quotationsService
                          .deleteEventTemplate(selected.id)
                          .then(async () => {
                            toast.success('Template deleted');
                            setSelected(null);
                            await load();
                          })
                          .catch((e: any) => toast.error(e?.response?.data?.message ?? 'Could not delete template'))
                          .finally(() => setBusy(false));
                      }}
                      className="rounded-lg border border-rose-200 px-2.5 py-1.5 text-xs font-semibold text-rose-700 hover:bg-rose-50"
                    >
                      Delete
                    </button>
                  </div>
                </div>

                {selected.catalogWarnings.length > 0 && (
                  <div className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-xs text-amber-900">
                    <strong>Catalog compatibility notices:</strong>
                    <ul className="ml-4 mt-1 list-disc space-y-0.5">
                      {selected.catalogWarnings.map((w) => (
                        <li key={w.templateItemId}>{w.message}</li>
                      ))}
                    </ul>
                  </div>
                )}

                {editMode && (
                  <div className="space-y-2 rounded-xl border border-slate-200 bg-slate-50 p-3 text-xs">
                    <div className="font-bold text-slate-800">Edit Template Metadata</div>
                    <input
                      value={editName}
                      onChange={(e) => setEditName(e.target.value)}
                      placeholder="Template name"
                      className="w-full rounded border border-slate-300 bg-white px-2.5 py-1.5"
                    />
                    <input
                      value={editEventType}
                      onChange={(e) => setEditEventType(e.target.value)}
                      placeholder="Event type (e.g. Hindu Wedding, Corporate Event)"
                      className="w-full rounded border border-slate-300 bg-white px-2.5 py-1.5"
                    />
                    <textarea
                      value={editDescription}
                      onChange={(e) => setEditDescription(e.target.value)}
                      placeholder="Template description"
                      className="w-full rounded border border-slate-300 bg-white px-2.5 py-1.5"
                    />
                    <textarea
                      value={editPaymentTerms}
                      onChange={(e) => setEditPaymentTerms(e.target.value)}
                      placeholder="Optional configured payment/agreement terms"
                      className="w-full rounded border border-slate-300 bg-white px-2.5 py-1.5"
                    />
                    <div className="flex gap-2">
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void handleSaveEdit()}
                        className="rounded bg-slate-900 px-3 py-1.5 font-semibold text-white"
                      >
                        Save Template
                      </button>
                      <button
                        type="button"
                        onClick={() => setEditMode(false)}
                        className="rounded border border-slate-300 bg-white px-3 py-1.5 font-semibold"
                      >
                        Cancel
                      </button>
                    </div>
                  </div>
                )}

                {applyOpen && (
                  <div className="space-y-3 rounded-xl border border-amber-300 bg-amber-50/70 p-4 text-xs">
                    <div className="font-bold text-slate-900">
                      Create New Editable Quotation from “{selected.name}”
                    </div>
                    <div className="grid gap-2 sm:grid-cols-2">
                      <input
                        value={applyForm.customerName}
                        onChange={(e) => setApplyForm((f) => ({ ...f, customerName: e.target.value }))}
                        placeholder="Customer Name *"
                        className="rounded border border-slate-300 bg-white px-2.5 py-1.5"
                      />
                      <input
                        value={applyForm.customerPhone}
                        onChange={(e) => setApplyForm((f) => ({ ...f, customerPhone: e.target.value }))}
                        placeholder="Customer Phone *"
                        className="rounded border border-slate-300 bg-white px-2.5 py-1.5"
                      />
                      <input
                        value={applyForm.customerEmail}
                        onChange={(e) => setApplyForm((f) => ({ ...f, customerEmail: e.target.value }))}
                        placeholder="Customer Email (optional)"
                        className="rounded border border-slate-300 bg-white px-2.5 py-1.5"
                      />
                      <input
                        type="date"
                        value={applyForm.eventDate}
                        onChange={(e) => setApplyForm((f) => ({ ...f, eventDate: e.target.value }))}
                        className="rounded border border-slate-300 bg-white px-2.5 py-1.5"
                      />
                      <input
                        value={applyForm.eventType}
                        onChange={(e) => setApplyForm((f) => ({ ...f, eventType: e.target.value }))}
                        placeholder="Event Type"
                        className="rounded border border-slate-300 bg-white px-2.5 py-1.5"
                      />
                      <input
                        value={applyForm.venue}
                        onChange={(e) => setApplyForm((f) => ({ ...f, venue: e.target.value }))}
                        placeholder="Event Venue *"
                        className="rounded border border-slate-300 bg-white px-2.5 py-1.5"
                      />
                      <input
                        type="number"
                        min={1}
                        value={applyForm.guestCount}
                        onChange={(e) => setApplyForm((f) => ({ ...f, guestCount: Number(e.target.value) }))}
                        placeholder="Guest count"
                        className="rounded border border-slate-300 bg-white px-2.5 py-1.5"
                      />
                      <label className="flex items-center gap-1.5 font-medium text-slate-700">
                        <input
                          type="checkbox"
                          checked={applyForm.scalePerPersonToGuestCount}
                          onChange={(e) => setApplyForm((f) => ({ ...f, scalePerPersonToGuestCount: e.target.checked }))}
                        />
                        Scale per-person packages to guest count
                      </label>
                    </div>
                    <div className="flex gap-2">
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void handleApply()}
                        className="rounded-lg bg-slate-900 px-3 py-1.5 font-bold text-white disabled:opacity-50"
                      >
                        {busy ? 'Creating Draft…' : 'Create New Draft Quotation'}
                      </button>
                      <button
                        type="button"
                        onClick={() => setApplyOpen(false)}
                        className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 font-semibold"
                      >
                        Cancel
                      </button>
                    </div>
                  </div>
                )}

                <div className="space-y-2 text-xs">
                  <h4 className="font-bold text-slate-800">Template Structure Preview</h4>
                  {selected.sections.map((sec) => (
                    <div key={sec.id} className="rounded-lg border border-slate-200 p-2.5">
                      <div className="font-bold text-slate-900">{sec.title}</div>
                      {sec.description && <div className="text-slate-600">{sec.description}</div>}
                      <ul className="mt-1.5 space-y-1">
                        {selected.items
                          .filter((it) => it.sectionId === sec.id)
                          .map((it) => (
                            <li key={it.id} className="flex items-center justify-between text-slate-700">
                              <span>
                                • {it.name} ({it.pricingKind})
                                {it.catalogItemActive === false ? ' [Archived catalog item]' : ''}
                              </span>
                              <span className="font-mono">
                                {it.pricingKind === 'GROUP_DISH' ? 'Included' : `${it.quantity} × ${formatInr(it.unitPrice)}`}
                              </span>
                            </li>
                          ))}
                      </ul>
                    </div>
                  ))}
                  {selected.images.length > 0 && (
                    <div className="space-y-1.5 pt-2">
                      <div className="font-bold text-slate-800">
                        Template Reference Images ({selected.images.length})
                      </div>
                      <div className="grid gap-2 sm:grid-cols-3">
                        {selected.images.map((img) => (
                          <div key={img.id} className="rounded border bg-slate-50 p-2">
                            <AuthorizedImage
                              apiPath={`/quotations/event-templates/${selected.id}/images/${img.id}/content`}
                              alt={img.caption || selected.name}
                              className="h-24 w-full object-contain"
                            />
                            <div className="mt-1 truncate text-[11px] text-slate-600">
                              {img.caption || (img.isCustomerVisible ? 'Customer visible' : 'Internal only')}
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              </div>
            )}
          </main>
        </div>
      </div>
    </div>
  );
}
