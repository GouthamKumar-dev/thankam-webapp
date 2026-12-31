import { requiresNewPresentation } from '@/features/quotations/presentation-compatibility';
import { CommercialBreakdown } from '@/features/quotations/commercial-breakdown';
import {
  ArrowRight,
  Edit3,
  Eye,
  FileText,
  MessageCircle,
  PartyPopper,
  Phone,
  Plus,
  ThumbsDown,
  ThumbsUp,
  UtensilsCrossed,
  X,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, Navigate, useNavigate, useSearchParams } from 'react-router-dom';
import { CustomerEmpty, CustomerFooter, CustomerHeader, CustomerIntro } from './customer-layout';
import { customerWorkflowEvents, useCustomerAccount } from './customer-account';
import { CustomerEventFacts, CustomerRecordPicker, CustomerRecordProgress, CustomerRecordStatus, formatCustomerEventDate, type RecordTone } from './customer-records';
import { toast } from 'sonner';
import { CardListSkeleton } from '@/components/common/skeleton';
import { Textarea } from '@/components/ui/textarea';
import { CategoryNode } from '@/features/categories/categories.service';
import { customerPortalService } from '@/features/customer-portal/customer-portal.service';
import type { WorkflowEventPayload } from '@/features/quotations/workflow-socket';
import { formatInr } from '@/utils/currency';
import { toMediaUrl } from '@/utils/media-url';
import { QuotationPreviewModal } from '@/components/quotations/quotation-preview-modal';
import { toUiRequestStatus } from '@/utils/request-status';
import { isVegDish } from '@/utils/dietary';
import {
  isEventServiceItem,
  getServiceDepartmentGroup,
  formatServiceLineTitle,
} from '@/features/quotations/event-services.catalog';

const WHATSAPP_PHONE = '919745684766';

type Quotation = {
  id: string;
  quotationNumber: string;
  customerName: string;
  customerPhone: string;
  eventDate: string;
  eventType: string;
  venue: string;
  guestCount: number;
  grandTotal: string;
  status?: string | null;
  requestStatus?: string | null;
  createdAt: string;
  notes?: string | null;
  terms?: string | null;
  paymentPolicyMode?: string | null;
  applicableTerms?: {
    schemaVersion?: 1;
    source: 'SAVED_QUOTATION_TERMS' | 'EXPLICIT_APPROVED_TERMS' | 'EXPLICIT_NONE';
    content: string;
  } | null;
  instructions?: string | null;
  agreementStatus?: string | null;
  reviewVersion: number;
  items?: any[];
};

type ItemCategoryLookup = { byItemId: Record<string, string>; byName: Record<string, string> };

/* ─── Status helpers ─────────────────────────────────────────── */
type UiStatus = 'REQUESTED' | 'UNDER_REVIEW' | 'QUOTED' | 'ACCEPTED' | 'DECLINED';

function uiStatus(raw?: string | null): UiStatus {
  return toUiRequestStatus(raw);
}

function parseRejectionHistory(notes?: string | null): Array<{ date: string; reason: string }> {
  if (!notes) return [];
  return notes
    .split('\n')
    .filter((l) => l.includes('[CUSTOMER_DECLINE]'))
    .map((l) => {
      const m = l.match(/\[CUSTOMER_DECLINE\]\s+(\S+)\s*-\s*(.+)/);
      return m ? { date: m[1], reason: m[2].trim() } : null;
    })
    .filter((x): x is { date: string; reason: string } => x !== null);
}

const STATUS_CONFIG: Record<UiStatus, { label: string; tone: RecordTone; title: string; description: string }> = {
  REQUESTED: {
    label: 'Submitted', tone: 'neutral', title: 'Request received',
    description: 'Our catering team will review your menu and prepare a quotation.',
  },
  UNDER_REVIEW: {
    label: 'Under review', tone: 'waiting', title: 'We’re preparing your quote',
    description: 'The catering team is reviewing your event details and menu.',
  },
  QUOTED: {
    label: 'Quote ready', tone: 'ready', title: 'Your quotation is ready',
    description: 'Your menu and pricing are available to review.',
  },
  ACCEPTED: {
    label: 'Accepted', tone: 'ready', title: 'Quotation accepted',
    description: 'You can follow your catering agreement in My agreements.',
  },
  DECLINED: {
    label: 'Declined', tone: 'closed', title: 'Quotation closed',
    description: 'You can submit a new menu or contact the catering team for help.',
  },
};

const quoteProgress: { key: UiStatus; label: string }[] = [
  { key: 'REQUESTED', label: 'Submitted' },
  { key: 'UNDER_REVIEW', label: 'In review' },
  { key: 'QUOTED', label: 'Quote ready' },
  { key: 'ACCEPTED', label: 'Accepted' },
];


/* ─── Veg / Non-Veg Detection & Badge ────────────────────────── */

function VegNonVegIcon({ isVeg, size = 14 }: { isVeg: boolean; size?: number }) {
  if (isVeg) {
    return (
      <div
        className="inline-flex shrink-0 items-center justify-center rounded-[4px] border-[1.5px] border-emerald-600 p-[2px] bg-white shadow-2xs"
        style={{ width: size + 2, height: size + 2 }}
        title="Pure Vegetarian"
      >
        <span
          className="rounded-full bg-emerald-600 shrink-0"
          style={{ width: size - 6, height: size - 6 }}
        />
      </div>
    );
  }
  return (
    <div
      className="inline-flex shrink-0 items-center justify-center rounded-[4px] border-[1.5px] border-rose-600 p-[2px] bg-white shadow-2xs"
      style={{ width: size + 2, height: size + 2 }}
      title="Non-Vegetarian"
    >
      <span
        className="rounded-full bg-rose-600 shrink-0"
        style={{ width: size - 6, height: size - 6 }}
      />
    </div>
  );
}

/* ─── Billing Calculation ────────────────────────────────────── */
function computeBilling(d: any) {
  const subRaw =
    Number(d?.subTotal ?? 0) ||
    (d?.items ?? []).reduce((s: number, i: any) => s + Number(i.amount || 0), 0) ||
    Number(d?.grandTotal ?? 0);
  const disc = Number(d?.discountAmount ?? 0);
  const extra = Number(d?.extraChargesAmount ?? 0);
  const rawGstPct = Number(d?.gstPercent ?? 0);
  const hasGst = rawGstPct > 0;
  const gstPct = hasGst ? rawGstPct : 0;
  const taxable = Math.max(subRaw - disc + extra, 0);
  const gst = hasGst
    ? (d?.gstAmount !== undefined && d?.gstAmount !== null
        ? Number(d.gstAmount)
        : Number(((taxable * gstPct) / 100).toFixed(2)))
    : 0;
  const grand = Number(d?.grandTotal ?? 0) || Number((taxable + gst).toFixed(2));
  return { subTotal: subRaw, disc, extra, taxable, gstPct, gst, grand };
}

function isPerPerson(item: any) {
  const n = (item.name || '').toLowerCase();
  return (
    n.includes('per person') ||
    n.includes('per head') ||
    n.includes('per pax') ||
    n.includes('per guest') ||
    n.includes('package') ||
    item.unit === 'person' ||
    item.unit === 'guest' ||
    item.unit === 'pax'
  );
}

function splitItems(rawItems: any[]) {
  if (requiresNewPresentation(rawItems)) return { regular: [], foodItems: [], serviceItems: [], perPerson: null, isPP: false };
  const foodItems: any[] = [];
  const serviceItems: any[] = [];
  let perPerson: { rate: number; guests: number; total: number } | null = null;
  let isPP = false;

  for (const item of rawItems) {
    if (isPerPerson(item) && !perPerson) {
      isPP = true;
      const rate = Number(item.unitPrice ?? 0);
      const guests = Number(item.quantity ?? 1);
      const total = Number(item.amount ?? 0) || Number((rate * guests).toFixed(2));
      perPerson = { rate, guests, total };
    }
  }

  for (const item of rawItems) {
    if (isPerPerson(item)) continue;
    if (isPP) {
      if (isEventServiceItem(item) || Number(item.amount || 0) > 0 || Number(item.unitPrice || 0) > 0) {
        serviceItems.push(item);
      } else {
        foodItems.push(item);
      }
    } else {
      if (isEventServiceItem(item)) {
        serviceItems.push(item);
      } else {
        foodItems.push(item);
      }
    }
  }

  return { regular: foodItems, foodItems, serviceItems, perPerson, isPP };
}

function buildCategoryLookup(tree: CategoryNode[]): ItemCategoryLookup {
  const byItemId: Record<string, string> = {};
  const byName: Record<string, string> = {};

  const traverse = (node: CategoryNode) => {
    for (const item of node.items ?? []) {
      if (item?.id) byItemId[item.id] = node.name;
      if (item?.name) byName[item.name.toLowerCase().trim()] = node.name;
    }
    for (const child of node.children ?? []) {
      traverse(child);
    }
  };

  for (const root of tree) traverse(root);
  return { byItemId, byName };
}

function groupItems(regularItems: any[], lookup: ItemCategoryLookup) {
  const map = new Map<string, any[]>();
  let serial = 1;

  for (const item of regularItems) {
    const rawCat =
      item?.categoryName ||
      item?.category?.name ||
      lookup.byItemId[item.itemId] ||
      lookup.byName[(item.name || '').toLowerCase().trim()] ||
      'Dishes';

    const cat = String(rawCat).trim() || 'Dishes';
    if (!map.has(cat)) map.set(cat, []);
    map.get(cat)!.push({ ...item, serial: serial++ });
  }

  return Array.from(map.entries()).map(([cat, items]) => ({ cat, items }));
}

/* ─── Main Customer Track Page ───────────────────────────────── */
export function CustomerTrackPage() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const requestedQuotationId = searchParams.get('quotation');
  const { token, socket } = useCustomerAccount();

  const [rows, setRows] = useState<Quotation[]>([]);
  const [selected, setSelected] = useState<any | null>(null);
  const selectedRef = useRef(selected);
  selectedRef.current = selected;
  const [loading, setLoading] = useState(true);
  const [company, setCompany] = useState<any>(null);
  const [lookup, setLookup] = useState<ItemCategoryLookup>({ byItemId: {}, byName: {} });

  /* Customer Response Modal */
  const [respOpen, setRespOpen] = useState(false);
  const [responseReviewVersion, setResponseReviewVersion] = useState<number | null>(null);
  const [quotationPreviewOpen, setQuotationPreviewOpen] = useState(false);
  const [savedQuotationHtml, setSavedQuotationHtml] = useState<string | null>(null);
  const [respAction, setRespAction] = useState<'ACCEPT' | 'DECLINE' | 'INTERESTED'>('ACCEPT');
  const [respReason, setRespReason] = useState('');
  const [respLoading, setRespLoading] = useState(false);
  const [adminContact, setAdminContact] = useState<{ name?: string; phone?: string; email?: string } | null>(null);


  /* Load Company & Categories */
  useEffect(() => {
    void customerPortalService
      .websiteContent()
      .then((c) => setCompany(c?.company ?? null))
      .catch(() => null);

    void customerPortalService
      .catalog()
      .then((tree) => setLookup(buildCategoryLookup(tree)))
      .catch(() => null);
  }, []);

  /* Load Quotations */
  const load = async (preferredId?: string | null) => {
    if (!token) return;
    try {
      setLoading(true);
      const data = await customerPortalService.myQuotations(token);
      setRows(data);
      if (data.length > 0) {
        const preferred = data.find((row: Quotation) => row.id === preferredId);
        const current = data.find((row: Quotation) => row.id === selected?.id);
        const targetId = (preferred ?? current ?? data[0]).id;
        if (selected?.id !== targetId) await onOpen(targetId);
      } else {
        setSelected(null);
      }
    } catch (e: any) {
      toast.error(e?.response?.data?.message ?? 'Failed to load quotations');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load(requestedQuotationId);
  }, [token, requestedQuotationId]);

  /* Real-Time WebSocket updates & live sync */
  useEffect(() => {
    if (!token || !socket) return;

    const onWorkflowEvent = (payload?: WorkflowEventPayload) => {
      // Re-fetch all quotations list to pick up any new quote or status change
      void customerPortalService
        .myQuotations(token)
        .then((data) => {
          setRows(data);
        })
        .catch(() => {});

      // If active quote is updated, re-fetch detail immediately
      const currentSelectedId = selectedRef.current?.id;
      const targetId = payload?.quotationId || currentSelectedId;
      if (currentSelectedId && targetId === currentSelectedId) {
        void customerPortalService
          .myQuotationById(token, currentSelectedId)
          .then((fresh) => {
            setSelected(fresh);
          })
          .catch(() => {});
      }
    };

    let debounceTimer: ReturnType<typeof setTimeout> | null = null;
    const debouncedWorkflowEvent = (payload?: WorkflowEventPayload) => {
      if (debounceTimer) clearTimeout(debounceTimer);
      debounceTimer = setTimeout(() => {
        onWorkflowEvent(payload);
      }, 300);
    };

    for (const event of customerWorkflowEvents) socket.on(event, debouncedWorkflowEvent);

    return () => {
      if (debounceTimer) clearTimeout(debounceTimer);
      for (const event of customerWorkflowEvents) socket.off(event, debouncedWorkflowEvent);
    };
  }, [token, socket]);

  /* Open Quotation Detail */
  const onOpen = async (id: string) => {
    if (!token) return;
    try {
      const detail = await customerPortalService.myQuotationById(token, id);
      setSelected(detail);
      // Mark viewed in customer read notifications so badge clears
      try {
        const raw = localStorage.getItem('customer_read_notification_ids');
        const set = new Set(raw ? JSON.parse(raw) : []);
        if (detail) {
          const key = `${detail.id}_${detail.status || ''}_${detail.requestStatus || ''}_${detail.agreementStatus || ''}`;
          set.add(key);
          localStorage.setItem('customer_read_notification_ids', JSON.stringify(Array.from(set)));
        }
      } catch {
        /* silent */
      }
    } catch (e: any) {
      toast.error(e?.response?.data?.message ?? 'Failed to load quotation detail');
    }
  };

  /* Customer Response Submit */
  const onRespond = async () => {
    if (!token || !selected) return;
    if (respAction === 'DECLINE' && !respReason.trim()) {
      toast.error('Please provide a reason for declining');
      return;
    }
    try {
      setRespLoading(true);
      const res = await customerPortalService.respondToMyQuotation(
        token,
        selected.id,
        respAction,
        respReason.trim() || undefined,
        responseReviewVersion ?? undefined,
      );
      toast.success(res.message);
      if (res.adminContact) setAdminContact(res.adminContact);
      setRespOpen(false);
      setRespReason('');
      await load();
      await onOpen(selected.id);
    } catch (e: any) {
      if (e?.response?.status === 409) {
        setRespOpen(false);
        toast.error('This quotation has been updated. Please review the latest details before responding.');
        await load();
        await onOpen(selected.id);
        return;
      }
      toast.error(e?.response?.data?.message ?? 'Failed to submit response');
    } finally {
      setRespLoading(false);
    }
  };

  const openQuotationPreview = async () => {
    if (!token || !selected) return;
    if (!requiresNewPresentation(selected.items ?? [])) { setQuotationPreviewOpen(true); return; }
    try {
      const document = await customerPortalService.myQuotationHtml(token, selected.id);
      setSavedQuotationHtml(document.html);
    } catch (e: any) { toast.error(e?.response?.data?.message ?? 'Could not open quotation'); }
  };

  const billing = selected ? computeBilling(selected) : null;
  const items = selected ? splitItems(selected.items ?? []) : { regular: [], foodItems: [], serviceItems: [], perPerson: null, isPP: false };
  const presentationUnavailable = requiresNewPresentation(selected?.items ?? []);
  const grouped = useMemo(() => groupItems(items.regular, lookup), [items.regular, lookup]);

  const st = uiStatus(selected?.requestStatus);
  const isFinalized = selected?.status?.toUpperCase() === 'FINALIZED';
  const hasQuotedPricing = isFinalized || st === 'QUOTED' || st === 'ACCEPTED' || st === 'DECLINED';
  const agreementStatus = selected?.agreementStatus?.toUpperCase();
  const rejectionHistory = parseRejectionHistory(selected?.notes);

  const customerPdfInput: any = useMemo(() => {
    if (!selected || !billing) return null;
    if (requiresNewPresentation(selected.items ?? [])) return null;
    const ppLine = (selected.items ?? []).find((i: any) => isPerPerson(i));
    const isPP = Boolean(ppLine && Number(ppLine?.unitPrice || 0) > 0);
    return {
      quotationNumber: selected.quotationNumber,
      createdAt: selected.createdAt,
      customerName: selected.customerName,
      customerPhone: selected.customerPhone,
      eventType: selected.eventType,
      eventDate: selected.eventDate,
      venue: selected.venue,
      guestCount: selected.guestCount,
      isPerPerson: isPP,
      perPersonRate: isPP ? Number(ppLine?.unitPrice) : undefined,
      perPersonGuests: isPP ? selected.guestCount : undefined,
      lines: [
        ...items.regular.map((l: any) => ({
          name: l.name,
          category: lookup.byItemId[l.itemId] || lookup.byName[l.name] || undefined,
          quantity: Number(l.quantity || 1),
          unit: l.unit,
          unitPrice: !isPP ? Number(l.unitPrice ?? 0) || undefined : undefined,
          amount: !isPP ? Number(l.amount ?? 0) || undefined : undefined,
        })),
        ...items.serviceItems.map((s: any) => ({
          name: s.name,
          category: s.category || 'Decor, Production & Event Rentals',
          quantity: Number(s.quantity || 1),
          unit: s.unit || 'setup',
          unitPrice: Number(s.unitPrice ?? 0) || undefined,
          amount: Number(s.amount ?? 0) || Number((Number(s.unitPrice ?? 0) * Number(s.quantity || 1)).toFixed(2)) || undefined,
        })),
      ],
      subTotal: billing.subTotal,
      discountAmount: billing.disc || undefined,
      extraChargesAmount: billing.extra || undefined,
      gstPercent: billing.gstPct > 0 ? billing.gstPct : 0,
      gstAmount: billing.gst > 0 ? billing.gst : 0,
      grandTotal: billing.grand,
      rejectionHistory: rejectionHistory.length > 0 ? rejectionHistory : undefined,
      companyName: company?.name,
      companyTagline: company?.tagline,
      companyLogoUrl: company?.logoUrl ? toMediaUrl(company.logoUrl) : '/assets/img/Thankam_Logo.png',
      applicableTerms: selected.applicableTerms ?? null,
    };
  }, [selected, billing, items, lookup, rejectionHistory, company]);

  const quoteStatus = STATUS_CONFIG[st];
  const currentStep = quoteProgress.findIndex((step) => step.key === st);

  /* WhatsApp Link */
  const whatsappUrl = selected
    ? `https://wa.me/${WHATSAPP_PHONE}?text=${encodeURIComponent(
        `Hi Thankam Events, I am inquiring about my quotation ${selected.quotationNumber} for ${selected.eventType} on ${selected.eventDate}.`,
      )}`
    : `https://wa.me/${WHATSAPP_PHONE}`;


  if (!token) return <Navigate to="/customer/login?next=quotation" replace />;

  return (
    <div className="customer-page">
      <CustomerHeader companyName={company?.name} logoUrl={company?.logoUrl ? toMediaUrl(company.logoUrl) : undefined} showCart />
      <main className="customer-container customer-main customer-record-main">
        <CustomerIntro icon={FileText} title="My quotations" description="Track your catering requests and review pricing for each event.">
          <Link className="customer-button customer-button-primary" to="/customer/portal">
            <Plus size={15} aria-hidden="true" /> New request
          </Link>
        </CustomerIntro>
        {loading ? (
          <CardListSkeleton count={3} />
        ) : rows.length === 0 ? (
          <CustomerEmpty icon={FileText} title="No quotations yet" description="Choose your dishes and send a catering request. You can follow its progress here.">
            <Link className="customer-button customer-button-primary" to="/customer/portal">Browse the menu</Link>
          </CustomerEmpty>
        ) : (
          <div className="customer-record-layout">
            {rows.length > 1 && (
              <CustomerRecordPicker
                label="Your quotations"
                records={rows.map((row) => {
                  const status = STATUS_CONFIG[uiStatus(row.requestStatus)];
                  return {
                    id: row.id,
                    number: row.quotationNumber,
                    title: row.eventType || 'Catering event',
                    date: row.eventDate,
                    status: status.label,
                    tone: status.tone,
                  };
                })}
                selectedId={selected?.id}
                onSelect={(id) => void onOpen(id)}
              />
            )}

            {/* ── Active Quotation Details ── */}
            {selected && (
              <div className="customer-record-content space-y-4">
                <section className="customer-record-panel customer-record-overview" aria-label="Quotation status">
                  <div className="customer-record-overview-top">
                    <div>
                      <div className="customer-record-reference">
                        <span>{selected.quotationNumber}</span>
                        <CustomerRecordStatus label={quoteStatus.label} tone={quoteStatus.tone} />
                      </div>
                      <h2 className="customer-record-title">{quoteStatus.title}</h2>
                      <p className="customer-record-description">{quoteStatus.description}</p>
                    </div>
                    {selected.createdAt && (
                      <span className="customer-record-date">Requested {formatCustomerEventDate(selected.createdAt)}</span>
                    )}
                  </div>
                  {st !== 'DECLINED' && (
                    <CustomerRecordProgress
                      label="Quotation progress"
                      steps={quoteProgress.map((step, index) => ({
                        label: step.label,
                        state: st === 'ACCEPTED' || index < currentStep ? 'complete' : index === currentStep ? 'current' : 'pending',
                      }))}
                    />
                  )}
                </section>

                {st === 'QUOTED' && billing && billing.grand > 0 && (
                  <section className="customer-record-action" aria-label="Quotation actions">
                    <div className="customer-record-action-top">
                      <div>
                        <h3 className="customer-record-section-title">Review your quotation</h3>
                        <p className="customer-record-description">Check the proposal and confirm when you’re ready.</p>
                      </div>
                      <div className="customer-record-total">
                        <span>Quotation total</span>
                        <strong>{formatInr(billing.grand)}</strong>
                        {billing.gstPct > 0 && <span>Includes {billing.gstPct}% GST</span>}
                      </div>
                    </div>
                    <div className="customer-record-actions">
                      <button type="button" className="customer-button customer-button-primary" onClick={() => void openQuotationPreview()}>
                        <Eye size={15} aria-hidden="true" /> Preview quotation
                      </button>
                      {presentationUnavailable && (
                        <button
                          type="button"
                          className="customer-button customer-button-secondary"
                          onClick={() => void customerPortalService.downloadMyPdf(token, selected.id, `Quotation-${selected.quotationNumber}.pdf`)}
                        >
                          Download PDF
                        </button>
                      )}
                      <button
                        type="button"
                        className="customer-button customer-button-secondary"
                        onClick={() => {
                          setRespAction('ACCEPT');
                          setResponseReviewVersion(selected.reviewVersion);
                          setRespReason('');
                          setRespOpen(true);
                        }}
                      >
                        <ThumbsUp size={15} aria-hidden="true" /> Accept quotation
                      </button>
                      <button
                        type="button"
                        className="customer-button customer-button-secondary customer-record-decline"
                        onClick={() => {
                          setRespAction('DECLINE');
                          setResponseReviewVersion(selected.reviewVersion);
                          setRespReason('');
                          setRespOpen(true);
                        }}
                      >
                        <ThumbsDown size={14} aria-hidden="true" /> Decline
                      </button>
                    </div>
                  </section>
                )}

                {/* ── 4. EVENT & VENUE DETAILS (Thankam Delivery Details Style) ── */}
                <div className="customer-record-panel p-5 sm:p-6 space-y-4">
                  <div className="customer-record-section-header">
                    <h3 className="customer-record-section-title">Event details</h3>
                    <div className="customer-record-actions">
                      {st !== 'QUOTED' && hasQuotedPricing && billing && billing.grand > 0 && (
                        <>
                          <button type="button" className="customer-button customer-button-secondary" onClick={() => void openQuotationPreview()}>
                            <Eye size={14} aria-hidden="true" /> Preview quotation
                          </button>
                          {presentationUnavailable && (
                            <button
                              type="button"
                              className="customer-button customer-button-secondary"
                              onClick={() => void customerPortalService.downloadMyPdf(token, selected.id, `Quotation-${selected.quotationNumber}.pdf`)}
                            >
                              Download PDF
                            </button>
                          )}
                        </>
                      )}
                      {st === 'REQUESTED' && (
                        <button type="button" className="customer-button customer-button-secondary" onClick={() => navigate('/customer/portal?edit=' + encodeURIComponent(selected.id))}>
                          <Edit3 size={14} aria-hidden="true" /> Modify menu
                        </button>
                      )}
                    </div>
                  </div>
                  <CustomerEventFacts eventType={selected.eventType} eventDate={selected.eventDate} guests={selected.guestCount} venue={selected.venue} />

                  {/* Special Requests (if any) */}
                  {(selected.instructions || selected.notes) && (
                    <div className="rounded-xl bg-neutral-50 border border-neutral-100 p-3 text-xs text-neutral-600 space-y-1">
                      <span className="font-bold text-neutral-700">Special Catering Requests:</span>
                      <p className="text-neutral-600 leading-relaxed">
                        {selected.instructions ||
                          selected.notes?.split('\n').filter((l: string) => !l.startsWith('[CUSTOMER_DECLINE]')).join(', ')}
                      </p>
                    </div>
                  )}
                </div>

                {/* ── 5. FOOD MENU (Thankam Itemized Receipt Style) ── */}
                {presentationUnavailable && (((selected as any)?.structuredPresentation || (selected as any)?.presentation) ? <CommercialBreakdown presentation={(selected as any).structuredPresentation ?? (selected as any).presentation} quotationId={selected.id} /> : <p role="status" className="customer-record-panel p-4">The detailed quotation breakdown is not available here yet. Please contact the catering desk.</p>)}
                {items.regular.length > 0 && (
                  <div className="customer-record-panel p-5 sm:p-6 space-y-3">
                    <div className="flex items-center justify-between border-b border-neutral-100 pb-3">
                      <div className="flex items-center gap-2">
                        <UtensilsCrossed size={15} className="text-neutral-700" />
                        <h3 className="customer-record-section-title">
                          Food Menu
                        </h3>
                      </div>
                      <span className="rounded-full bg-neutral-100 px-2.5 py-0.5 text-xs font-semibold text-neutral-600">
                        {items.regular.length} Items Selected
                      </span>
                    </div>

                    {/* Notice when quote is in progress */}
                    {!hasQuotedPricing && (
                      <div className="rounded-xl bg-amber-50 border border-amber-200/60 p-3 text-xs text-amber-900 leading-relaxed">
                        <span className="font-bold">Pricing Under Review:</span> You have selected these{' '}
                        <span className="font-bold">{items.regular.length} dishes</span> for your{' '}
                        <span className="font-bold">{selected.guestCount || 100} guests</span>. Our team is calculating your final per-plate quote. You will see the total price here once ready.
                      </div>
                    )}

                    {/* Clean Items List */}
                    <div className="divide-y divide-neutral-100">
                      {grouped.map(({ cat, items: catItems }) => (
                        <div key={cat} className="py-2.5 first:pt-0 last:pb-0">
                          <p className="text-[11px] font-bold uppercase tracking-wider text-neutral-400 mb-2">
                            {cat} ({catItems.length})
                          </p>

                          <div className="space-y-2">
                            {catItems.map((item: any) => {
                              const isVeg = isVegDish(item.name, cat);
                              const up = Number(item.unitPrice ?? 0);
                              const qty = Number(item.quantity ?? 1);
                              const amt = Number(item.amount ?? 0) || Number((qty * up).toFixed(2));

                              return (
                                <div
                                  key={item.id ?? item.serial}
                                  className="flex items-center justify-between gap-3 text-xs py-1"
                                >
                                  <div className="flex items-center gap-2.5 min-w-0">
                                    <VegNonVegIcon isVeg={isVeg} size={14} />
                                    <span className="font-medium text-neutral-900 truncate">
                                      {item.name}
                                    </span>
                                  </div>

                                  {/* Right side: If quoted itemized, show rate; otherwise simple course pill */}
                                  {hasQuotedPricing && !items.isPP ? (
                                    <div className="text-right shrink-0 tabular-nums">
                                      {amt > 0 ? (
                                        <span className="font-bold text-neutral-900">{formatInr(amt)}</span>
                                      ) : (
                                        <span className="text-neutral-400">—</span>
                                      )}
                                    </div>
                                  ) : (
                                    <span className="shrink-0 rounded-md bg-neutral-50 px-2 py-0.5 text-[10px] font-semibold text-neutral-500 border border-neutral-100">
                                      {cat}
                                    </span>
                                  )}
                                </div>
                              );
                            })}
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {/* ── 5b. Decor, Production & Event Rentals ── */}
                {!presentationUnavailable && <div className="customer-record-panel p-5 sm:p-6 space-y-4">
                  <div className="flex items-center justify-between border-b border-neutral-100 pb-3">
                    <div className="flex items-center gap-2">
                      <PartyPopper size={16} className="text-[#D4AF37]" />
                      <h3 className="customer-record-section-title">
                        Decor, Production &amp; Event Rentals
                      </h3>
                    </div>
                    {items.serviceItems && items.serviceItems.length > 0 && (
                      <span className="rounded-full bg-amber-50 text-[#B8860B] border border-amber-200 px-2.5 py-0.5 text-xs font-bold">
                        {items.serviceItems.length} Services Booked
                      </span>
                    )}
                  </div>

                  {items.serviceItems && items.serviceItems.length > 0 ? (
                    <div className="space-y-3">
                      {Object.entries(
                        items.serviceItems.reduce((acc: Record<string, { icon: string; badgeClass: string; items: any[] }>, svc: any) => {
                          const meta = getServiceDepartmentGroup(svc.name, svc.category);
                          if (!acc[meta.group]) {
                            acc[meta.group] = { icon: meta.icon, badgeClass: meta.badgeClass, items: [] };
                          }
                          acc[meta.group].items.push(svc);
                          return acc;
                        }, {})
                      ).map(([groupName, { icon, badgeClass, items: grpItems }]) => (
                        <div key={groupName} className="rounded-xl border border-neutral-100 bg-neutral-50/60 p-3 space-y-2">
                          <div className="flex items-center justify-between">
                            <span className="flex items-center gap-1.5 text-[11px] font-bold text-neutral-800">
                              <span>{icon}</span> {groupName}
                            </span>
                            <span className={`rounded-md border px-1.5 py-0.5 text-[9px] font-black uppercase ${badgeClass}`}>
                              {grpItems.length} {grpItems.length === 1 ? 'item' : 'items'}
                            </span>
                          </div>

                          <div className="divide-y divide-neutral-200/60">
                            {grpItems.map((svc: any, idx: number) => {
                              const qty = Number(svc.quantity || 1);
                              const rate = Number(svc.unitPrice || 0);
                              const amt = Number(svc.amount || 0) || Number((qty * rate).toFixed(2));
                              const parsed = formatServiceLineTitle(svc.name);
                              return (
                                <div key={svc.id ?? idx} className="flex items-center justify-between py-1.5 text-xs">
                                  <div className="pr-3">
                                    <span className="font-semibold text-neutral-900 block">{parsed.title}</span>
                                    {parsed.subtitle && (
                                      <span className="text-[11px] text-neutral-600 font-normal italic block mt-0.5 leading-snug">
                                        {parsed.subtitle}
                                      </span>
                                    )}
                                  </div>
                                  {hasQuotedPricing ? (
                                    <span className="font-bold tabular-nums text-neutral-900 shrink-0">
                                      {amt > 0 ? formatInr(amt) : '—'}
                                    </span>
                                  ) : (
                                    <span className="text-[10px] text-amber-700 bg-amber-50 px-2 py-0.5 rounded-md font-semibold shrink-0">
                                      Quotation Review
                                    </span>
                                  )}
                                </div>
                              );
                            })}
                          </div>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <div className="rounded-xl border border-dashed border-amber-200/80 bg-amber-50/30 p-3.5 text-center">
                      <p className="text-xs font-semibold text-neutral-700">Looking to add Stage Floral Decor, Sound, Lighting, or Furniture?</p>
                      <p className="text-[11px] text-neutral-500 mt-1">
                        Thankam provides complete event decor, JBL line arrays, low-fog couple entry, and buffet counters.
                      </p>
                    </div>
                  )}
                </div>

                }
                {/* ── 6. BILL DETAILS (Thankam Style Receipt Card) ── */}
                {!presentationUnavailable && hasQuotedPricing && billing && billing.grand > 0 && (
                  <div className="customer-record-panel p-5 sm:p-6 space-y-3">
                    <h3 className="text-xs font-bold uppercase tracking-wider text-neutral-800 border-b border-neutral-100 pb-2.5">
                      Bill Details
                    </h3>

                    {/* Per-Person rate strip if applicable */}
                    {items.isPP && items.perPerson && (
                      <div className="flex items-center justify-between text-xs py-1">
                        <span className="text-neutral-600">
                          Price per Guest ({items.perPerson.guests} Guests &times; {formatInr(items.perPerson.rate)})
                        </span>
                        <span className="font-bold text-neutral-900 tabular-nums">
                          {formatInr(items.perPerson.total)}
                        </span>
                      </div>
                    )}

                    <div className="space-y-2 text-xs text-neutral-600">
                      {[
                        { label: 'Item Total', val: billing.subTotal },
                        { label: 'Special Discount', val: -billing.disc, isGreen: true, prefix: '−' },
                        { label: 'Extra Services / Setup', val: billing.extra },
                        { label: `Taxes & GST (${billing.gstPct.toFixed(1)}%)`, val: billing.gst },
                      ]
                        .filter((r) => r.val !== 0)
                        .map((r) => (
                          <div key={r.label} className="flex items-center justify-between">
                            <span>{r.label}</span>
                            <span
                              className={`tabular-nums font-semibold ${
                                (r as any).isGreen ? 'text-amber-700' : 'text-neutral-800'
                              }`}
                            >
                              {(r as any).prefix ?? ''}
                              {formatInr(Math.abs(r.val))}
                            </span>
                          </div>
                        ))}
                    </div>

                    {/* Total To Pay (Thankam Receipt Divider) */}
                    <div className="border-t border-dashed border-neutral-200 pt-3 flex items-center justify-between">
                      <div>
                        <span className="text-[10px] font-bold uppercase tracking-wider text-neutral-400">
                          Total Amount
                        </span>
                        <p className="text-sm font-bold text-neutral-900">To Pay</p>
                      </div>
                      <p className="text-xl font-black tabular-nums text-neutral-900">
                        {formatInr(billing.grand)}
                      </p>
                    </div>

                    <div className="rounded-xl bg-neutral-50 border border-neutral-100 p-2.5 text-center text-[11px] text-neutral-500 font-medium">
                      ✓ Final quote with {billing.gstPct.toFixed(1).replace(/\.0$/, '')}% GST included. No hidden charges.
                    </div>
                  </div>
                )}

                {!presentationUnavailable && selected.applicableTerms && (
                  <div className="customer-record-panel p-5 sm:p-6 space-y-2.5">
                    <h3 className="text-xs font-bold uppercase tracking-wider text-neutral-800 border-b border-neutral-100 pb-2">
                      Applicable Payment &amp; Agreement Terms
                    </h3>
                    {selected.applicableTerms.source === 'EXPLICIT_NONE' || !selected.applicableTerms.content.trim() ? (
                      <p className="text-xs text-amber-800 bg-amber-50/70 border border-amber-200 rounded-lg px-3 py-2">
                        Payment schedule is pending final confirmation before agreement issuance.
                      </p>
                    ) : (
                      <div className="text-xs text-neutral-700 whitespace-pre-line leading-relaxed">
                        {selected.applicableTerms.content}
                      </div>
                    )}
                  </div>
                )}

                {isFinalized && agreementStatus && agreementStatus !== 'NOT_INITIATED' && (
                  <section className="customer-record-action">
                    <div className="customer-record-section-header">
                      <div>
                        <h3 className="customer-record-section-title">Catering agreement</h3>
                        <p className="customer-record-description">
                          {agreementStatus === 'ACCEPTED' ? 'Signed and confirmed.' : agreementStatus === 'REJECTED' ? 'Changes requested.' : 'Ready for your review.'}
                        </p>
                      </div>
                      <Link
                        to={{ pathname: '/customer/agreement', search: new URLSearchParams({ quotation: selected.id }).toString() }}
                        className="customer-button customer-button-secondary"
                      >
                        View agreement <ArrowRight size={15} aria-hidden="true" />
                      </Link>
                    </div>
                  </section>
                )}

                {/* ── 8. NEED HELP / CONCIERGE STRIP ── */}
                <div className="customer-record-panel p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 shadow-2xs">
                  <div>
                    <h4 className="text-xs font-bold text-neutral-900">
                      Need any changes or food tasting?
                    </h4>
                    <p className="text-[11px] text-neutral-500">
                      We can help adjust your dishes, spice levels, or guest count. Call or WhatsApp us anytime.
                    </p>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <a
                      href={whatsappUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1.5 rounded-xl border border-amber-300 bg-amber-50 px-3 py-1.5 text-xs font-bold text-amber-800 hover:bg-amber-100 transition-colors"
                    >
                      <MessageCircle size={13} />
                      <span>WhatsApp</span>
                    </a>
                    <a
                      href={`tel:+${WHATSAPP_PHONE}`}
                      className="inline-flex items-center gap-1.5 rounded-xl border border-neutral-200 bg-neutral-50 px-3 py-1.5 text-xs font-bold text-neutral-700 hover:bg-white transition-colors"
                    >
                      <Phone size={13} />
                      <span>Call Us</span>
                    </a>
                  </div>
                </div>
              </div>
            )}
          </div>
        )}
      </main>
      <CustomerFooter companyName={company?.name} />

      {/* ═════════════════════════════════════════════════════════
          CUSTOMER RESPONSE DIALOG (Accept / Decline / Inquire)
      ══════════════════════════════════════════════════════════ */}
      {respOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-xs p-4 animate-fade-in">
          <div className="w-full max-w-md rounded-2xl border border-neutral-200 bg-white p-6 shadow-2xl">
            <div className="mb-4 flex items-center justify-between">
              <div className="flex items-center gap-3">
                <div
                  className={`grid h-10 w-10 place-items-center rounded-xl ${
                    respAction === 'ACCEPT'
                      ? 'bg-amber-100 text-amber-700'
                      : respAction === 'DECLINE'
                        ? 'bg-rose-100 text-rose-700'
                        : 'bg-amber-100 text-amber-800'
                  }`}
                >
                  {respAction === 'ACCEPT' ? (
                    <ThumbsUp size={18} />
                  ) : respAction === 'DECLINE' ? (
                    <ThumbsDown size={18} />
                  ) : (
                    <MessageCircle size={18} />
                  )}
                </div>
                <div>
                  <h3 className="text-base font-bold text-neutral-900">
                    {respAction === 'ACCEPT'
                      ? 'Accept Quotation'
                      : respAction === 'DECLINE'
                        ? 'Decline Quotation'
                        : 'Request Adjustments'}
                  </h3>
                  <p className="text-xs tabular-nums text-neutral-400">{selected?.quotationNumber}</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => {
                  setRespOpen(false);
                  setRespReason('');
                }}
                className="rounded-lg p-1 text-neutral-400 hover:bg-neutral-100 hover:text-neutral-600"
              >
                <X size={18} />
              </button>
            </div>

            <p className="mb-3 text-xs text-neutral-600 leading-relaxed">
              {respAction === 'ACCEPT'
                ? 'By accepting, we will prepare your event agreement with the final schedule and payment terms.'
                : respAction === 'DECLINE'
                  ? 'Please let us know why you are declining so our catering team can assist or offer alternatives.'
                  : 'Tell us what you would like to change (items, guest count, or price).'}
            </p>

            <Textarea
              rows={3}
              value={respReason}
              onChange={(e) => setRespReason(e.target.value)}
              placeholder={
                respAction === 'DECLINE'
                  ? 'Reason for declining (required)…'
                  : respAction === 'ACCEPT'
                    ? 'Any special requests or instructions? (optional)'
                    : 'What would you like adjusted or discussed? (optional)'
              }
              className="text-sm rounded-xl border-neutral-200 bg-neutral-50 focus:border-amber-600 focus:bg-white"
            />

            <div className="mt-5 grid grid-cols-2 gap-3">
              <button
                type="button"
                onClick={() => {
                  setRespOpen(false);
                  setRespReason('');
                }}
                className="rounded-xl border border-neutral-200 py-2.5 text-xs font-bold text-neutral-700 hover:bg-neutral-50 transition-colors"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => void onRespond()}
                disabled={respLoading || (respAction === 'DECLINE' && !respReason.trim())}
                className={`flex items-center justify-center gap-2 rounded-xl py-2.5 text-xs font-bold uppercase tracking-wider transition-all disabled:opacity-50 ${
                  respAction === 'ACCEPT'
                    ? 'bg-[color:var(--customer-gold)] text-[color:var(--customer-ink)] hover:bg-[color:var(--customer-gold-hover)]'
                    : respAction === 'DECLINE'
                      ? 'bg-rose-600 text-white hover:bg-rose-700'
                      : 'bg-neutral-900 hover:bg-black text-white'
                }`}
              >
                {respLoading && (
                  <span className="h-4 w-4 animate-spin rounded-full border-2 border-current border-t-transparent" />
                )}
                <span>
                  {respLoading
                    ? 'Submitting…'
                    : respAction === 'ACCEPT'
                      ? 'Confirm Accept'
                      : respAction === 'DECLINE'
                        ? 'Confirm Decline'
                        : 'Send Message'}
                </span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ── QUOTATION PREVIEW MODAL ── */}
      {savedQuotationHtml && selected && <div role="dialog" aria-modal="true" aria-label="Saved quotation" className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4"><div className="flex h-[90vh] w-full max-w-5xl flex-col rounded-xl bg-white"><div className="flex items-center justify-between gap-3 border-b p-4"><strong>Saved quotation</strong><div className="flex gap-2"><button type="button" onClick={() => void customerPortalService.downloadMyPdf(token, selected.id)} className="customer-button customer-button-secondary">Download PDF</button><button type="button" onClick={() => setSavedQuotationHtml(null)} className="customer-button customer-button-secondary">Close</button></div></div><iframe title="Saved quotation" sandbox="" srcDoc={savedQuotationHtml} className="w-full flex-1" /></div></div>}
      {selected && (
        <QuotationPreviewModal
          isOpen={quotationPreviewOpen}
          onClose={() => setQuotationPreviewOpen(false)}
          pdfInput={customerPdfInput}
          quotationId={selected.id}
          quotationNumber={selected.quotationNumber}
          customerPhone={selected.customerPhone}
          customerName={selected.customerName}
          isCustomerPortal={true}
        />
      )}
    </div>
  );
}
