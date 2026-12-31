import { requiresNewPresentation } from '@/features/quotations/presentation-compatibility';
import { CommercialBreakdown, type CommercialPresentation } from '@/features/quotations/commercial-breakdown';
import {
  Check,
  CheckCircle2,
  Clock,
  Download,
  FileCheck2,
  MessageSquare,
  PartyPopper,
  Phone,
  Plus,
  RotateCcw,
  Share2,
  UtensilsCrossed,
  X,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, Navigate, useSearchParams } from 'react-router-dom';
import { CustomerEmpty, CustomerFooter, CustomerHeader, CustomerIntro } from './customer-layout';
import { customerWorkflowEvents, useCustomerAccount } from './customer-account';
import { CustomerEventFacts, CustomerRecordPicker, CustomerRecordProgress, CustomerRecordStatus, formatCustomerEventDate, type RecordTone } from './customer-records';
import { toast } from 'sonner';
import { Textarea } from '@/components/ui/textarea';
import {
  buildAgreementAcceptSubmission,
  buildAgreementRejectSubmission,
  createViewedAgreementSnapshot,
  handleAgreementResponseConflict,
  isCurrentSelectionResponse,
  type ViewedAgreementSnapshot,
} from '@/features/customer-portal/agreement-response-state';
import { customerPortalService } from '@/features/customer-portal/customer-portal.service';
import { formatInr } from '@/utils/currency';
import { CardListSkeleton } from '@/components/common/skeleton';
import { isVegDish } from '@/utils/dietary';
import { AgreementInput } from '@/utils/agreement-pdf';
import { toMediaUrl } from '@/utils/media-url';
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
  grandTotal?: string;
  subTotal?: string;
  discountAmount?: string;
  extraChargesAmount?: string;
  gstPercent?: string;
  gstAmount?: string;
  status?: string | null;
  agreementStatus?: string | null;
  agreementRejectReason?: string | null;
  agreementAcceptedAt?: string | null;
  notes?: string | null;
  instructions?: string | null;
  items?: any[];
  createdAt: string;
};

type AgStep = 'not_initiated' | 'initiated' | 'rejected' | 'accepted';

function parseStep(s?: string | null): AgStep {
  switch ((s ?? '').toUpperCase()) {
    case 'INITIATED':
      return 'initiated';
    case 'REJECTED':
      return 'rejected';
    case 'ACCEPTED':
      return 'accepted';
    default:
      return 'not_initiated';
  }
}

const STEP_META: Record<AgStep, { label: string; tone: RecordTone }> = {
  not_initiated: { label: 'Preparing document', tone: 'neutral' },
  initiated: { label: 'Ready to sign', tone: 'waiting' },
  rejected: { label: 'Changes requested', tone: 'waiting' },
  accepted: { label: 'Signed', tone: 'ready' },
};

/* ── Veg / Non-Veg Indicator ── */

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

/* ── Billing Calculation Helper ── */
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
  const n = (item.name || item.item?.name || '').toLowerCase();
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

function groupItems(items: any[]) {
  const groups: Record<string, any[]> = {};
  for (const it of items) {
    const cat = it.item?.category?.name || it.category || 'Food Dishes';
    if (!groups[cat]) groups[cat] = [];
    groups[cat].push(it);
  }
  return Object.entries(groups).map(([cat, items]) => ({ cat, items }));
}

export function CustomerAgreementPage() {
  const [searchParams] = useSearchParams();
  const requestedQuotationId = searchParams.get('quotation');
  const { token, socket } = useCustomerAccount();

  const [rows, setRows] = useState<Quotation[]>([]);
  const [selected, setSelected] = useState<Quotation | null>(null);
  const [selectedDetail, setSelectedDetail] = useState<any | null>(null);
  const [issuedPresentation, setIssuedPresentation] = useState<{ quotationId: string; presentation: CommercialPresentation } | null>(null);
  const [loading, setLoading] = useState(true);
  const [company, setCompany] = useState<any>(null);

  /* Viewer */
  const [viewOpen, setViewOpen] = useState(false);
  const [viewHtml, setViewHtml] = useState('');
  const [reviewedAgreement, setReviewedAgreement] = useState<ViewedAgreementSnapshot | null>(null);
  const [viewLoading, setViewLoading] = useState(false);
  const iframeRef = useRef<HTMLIFrameElement>(null);
  const selectSeqRef = useRef(0);
  const viewSeqRef = useRef(0);
  const activeQuotationIdRef = useRef<string | null>(null);

  /* Correction */
  const [corrOpen, setCorrOpen] = useState(false);
  const [corrReason, setCorrReason] = useState('');
  const [corrLoading, setCorrLoading] = useState(false);

  /* Accept */
  const [acptOpen, setAcptOpen] = useState(false);
  const [acptLoading, setAcptLoading] = useState(false);

  const finalized = useMemo(
    () => rows.filter((r) => r.status?.toUpperCase() === 'FINALIZED'),
    [rows],
  );

  /* Select quotation */
  const onSelect = async (id: string, list?: Quotation[]) => {
    const seq = ++selectSeqRef.current;
    const switchedQuotation = activeQuotationIdRef.current !== id;
    activeQuotationIdRef.current = id;
    if (switchedQuotation) {
      viewSeqRef.current += 1;
      setReviewedAgreement(null);
      setViewOpen(false);
      setViewHtml('');
      setAcptOpen(false);
      setCorrOpen(false);
      setIssuedPresentation(null);
      setSelectedDetail(null);
    }
    const pool = list && list.length > 0 ? list : rows;
    const q = pool.find((r) => r.id === id) ?? null;
    if (q) {
      setSelected(q);
    }
    if (!token || !id) return;
    try {
      const detail = await customerPortalService.myQuotationById(token, id);
      if (!isCurrentSelectionResponse(seq, selectSeqRef.current, id, activeQuotationIdRef.current)) {
        return;
      }
      setSelectedDetail(detail);
      setSelected((prev) => ({ ...(prev ?? {}), ...detail }));
      if (detail.agreementStatus && detail.agreementStatus !== 'NOT_INITIATED') {
        const issued = await customerPortalService.myAgreementHtml(token, id);
        if (!isCurrentSelectionResponse(seq, selectSeqRef.current, id, activeQuotationIdRef.current)) {
          return;
        }
        const snapshot = createViewedAgreementSnapshot(id, issued);
        if (snapshot?.presentation) {
          setIssuedPresentation({ quotationId: id, presentation: snapshot.presentation });
        } else if (issued.presentation) {
          setIssuedPresentation({ quotationId: id, presentation: issued.presentation });
        } else {
          setIssuedPresentation(null);
        }
        setReviewedAgreement((prev) => {
          if (!snapshot) return prev?.quotationId === id ? prev : null;
          if (
            prev &&
            prev.quotationId === id &&
            prev.agreementId === snapshot.agreementId &&
            prev.commercialVersion === snapshot.commercialVersion
          ) {
            return snapshot;
          }
          return prev?.quotationId === id ? null : null;
        });
      } else {
        setIssuedPresentation(null);
      }
    } catch (err) {
      if (isCurrentSelectionResponse(seq, selectSeqRef.current, id, activeQuotationIdRef.current)) {
        console.error('Failed to load quotation detail', err);
      }
    }
  };

  /* Load data */
  const load = async (preferredId?: string | null) => {
    if (!token) return;
    try {
      setLoading(true);
      const data = await customerPortalService.myQuotations(token);
      setRows(data);
      const fin = data.filter((r: Quotation) => r.status?.toUpperCase() === 'FINALIZED');
      if (fin.length > 0) {
        const preferred = fin.find((row: Quotation) => row.id === preferredId);
        const current = fin.find((row: Quotation) => row.id === selected?.id);
        await onSelect((preferred ?? current ?? fin[0]).id, data);
      } else {
        setSelected(null);
        setSelectedDetail(null);
      }
    } catch (e: any) {
      toast.error(e?.response?.data?.message ?? 'Failed to load agreements');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load(requestedQuotationId);
  }, [token, requestedQuotationId]);

  useEffect(() => {
    void customerPortalService
      .websiteContent()
      .then((content) => setCompany(content.company))
      .catch(() => null);
  }, []);

  /* Ensure selected is always populated when finalized agreements exist */
  useEffect(() => {
    if (finalized.length > 0) {
      const exists = selected && finalized.some((f) => f.id === selected.id);
      if (!exists) {
        void onSelect(finalized[0].id, finalized);
      }
    }
  }, [finalized, selected?.id]);

  /* Load Company & Cart */

  const selectedRef = useRef<Quotation | null>(selected);
  useEffect(() => {
    selectedRef.current = selected;
  }, [selected]);

  /* Real-Time WebSocket updates + background sync */
  useEffect(() => {
    if (!token || !socket) return;

    const handleUpdate = () => {
      void customerPortalService
        .myQuotations(token)
        .then((data) => {
          setRows(data);
          const curr = selectedRef.current;
          if (curr) {
            const updated = data.find((r: Quotation) => r.id === curr.id);
            if (updated) {
              void onSelect(curr.id, data);
            }
          }
        })
        .catch(() => null);
    };

    let debounceTimer: ReturnType<typeof setTimeout> | null = null;
    const debouncedUpdate = () => {
      if (debounceTimer) clearTimeout(debounceTimer);
      debounceTimer = setTimeout(() => {
        handleUpdate();
      }, 300);
    };

    for (const event of customerWorkflowEvents) socket.on(event, debouncedUpdate);

    return () => {
      if (debounceTimer) clearTimeout(debounceTimer);
      for (const event of customerWorkflowEvents) socket.off(event, debouncedUpdate);
    };
  }, [token, socket]);

  /* Build Agreement Data Input */
  const buildAgreementInput = (detail: any): AgreementInput => {
    if (requiresNewPresentation(detail.items ?? [])) throw new Error('This agreement breakdown is not yet supported');
    const ppLine = (detail.items ?? []).find(
      (l: any) =>
        l.unit === 'person' ||
        l.unit === 'pax' ||
        (l.item?.name || l.name || '').toLowerCase().includes('per person'),
    );
    const isPP = Boolean(ppLine && Number(ppLine.unitPrice || 0) > 0);

    return {
      quotationNumber: detail.quotationNumber,
      createdAt: detail.createdAt,
      customerName: detail.customerName,
      customerPhone: detail.customerPhone,
      customerAddress: detail.customerAddress,
      eventType: detail.eventType,
      eventDate: detail.eventDate,
      venue: detail.venue,
      guestCount: Number(detail.guestCount),
      items: (detail.items ?? []).map((l: any) => {
        const isSvc = isEventServiceItem(l) || Number(l.amount || 0) > 0 || Number(l.unitPrice || 0) > 0;
        return {
          name: l.item?.name || l.name || '',
          category: l.item?.category?.name ?? (isSvc ? 'Decor & Event Services' : 'Food Menu'),
          quantity: Number(l.quantity || 1),
          unit: l.unit,
          unitPrice: (!isPP || isSvc) ? (Number(l.unitPrice ?? 0) || null) : null,
          amount: (!isPP || isSvc) ? (Number(l.amount ?? 0) || null) : null,
        };
      }),
      isPerPerson: isPP,
      perPersonRate: isPP ? Number(ppLine?.unitPrice) : undefined,
      subTotal: Number(detail.subTotal ?? 0) || undefined,
      discountAmount: Number(detail.discountAmount ?? 0) || undefined,
      extraChargesAmount: Number(detail.extraChargesAmount ?? 0) || undefined,
      gstPercent: Number(detail.gstPercent ?? 0) > 0 ? Number(detail.gstPercent) : 0,
      gstAmount: Number(detail.gstPercent ?? 0) > 0 ? Number(detail.gstAmount ?? 0) : 0,
      grandTotal: Number(detail.grandTotal ?? 0) || undefined,
      agreementStatus: detail.agreementStatus,
      agreementAcceptedAt: detail.agreementAcceptedAt,
      terms: detail.terms,
      notes: detail.notes,
      companyName: company?.name ?? 'Thankam Events',
      companyTagline: company?.tagline,
      companyLogoUrl: company?.logoUrl ? toMediaUrl(company.logoUrl) : undefined,
      companyPhone: '+91 9745684766',
      companyEmail: 'info@thankamevents.in',
      companyAddress: 'Kollam, Kerala',
    };
  };

  /* Build HTML */
  /* View (inline preview) */
  const onView = async () => {
    if (!token || !selected?.id) return;
    const targetId = selected.id;
    if (parseStep(selected.agreementStatus) === 'not_initiated') {
      toast.info('Agreement will be available once admin initiates it.');
      return;
    }
    const seq = ++viewSeqRef.current;
    try {
      setViewLoading(true);
      const issued = await customerPortalService.myAgreementHtml(token, targetId);
      if (!isCurrentSelectionResponse(seq, viewSeqRef.current, targetId, activeQuotationIdRef.current)) {
        return;
      }
      const snapshot = createViewedAgreementSnapshot(targetId, issued);
      if (!snapshot) {
        setReviewedAgreement(null);
        toast.error('Agreement identity is incomplete. Please refresh and try again.');
        return;
      }
      setReviewedAgreement(snapshot);
      if (snapshot.presentation) {
        setIssuedPresentation({ quotationId: targetId, presentation: snapshot.presentation });
      }
      setViewHtml(snapshot.html);
      setViewOpen(true);
    } catch (e: any) {
      toast.error(e?.response?.data?.message ?? 'Failed to open agreement');
    } finally {
      setViewLoading(false);
    }
  };

  /* Accept agreement */
  const onAccept = async () => {
    if (!token || !selected?.id) return;
    const submission = buildAgreementAcceptSubmission(selected.id, reviewedAgreement);
    if (!submission) {
      toast.error('Please open and review the latest agreement before responding.');
      return;
    }
    try {
      setAcptLoading(true);
      await customerPortalService.acceptAgreement(
        token,
        submission.quotationId,
        submission.agreementId,
        submission.commercialVersion,
      );
      toast.success('Agreement successfully accepted and recorded!');
      setAcptOpen(false);
      await load(submission.quotationId);
      await onSelect(submission.quotationId);
    } catch (e: any) {
      const conflict = handleAgreementResponseConflict(reviewedAgreement, e?.response?.status);
      if (conflict.isConflict) {
        setReviewedAgreement(conflict.clearedReviewed);
        setAcptOpen(false);
        setViewOpen(false);
        toast.error('This agreement has changed. Please review the latest agreement before responding.');
        await load(submission.quotationId);
        return;
      }
      toast.error(e?.response?.data?.message ?? 'Failed to accept agreement');
    } finally {
      setAcptLoading(false);
    }
  };

  /* Request correction */
  const onCorrect = async () => {
    if (!token || !selected?.id) return;
    if (!reviewedAgreement || reviewedAgreement.quotationId !== selected.id) {
      toast.error('Please open and review the latest agreement before responding.');
      return;
    }
    const submission = buildAgreementRejectSubmission(selected.id, reviewedAgreement, corrReason);
    if (!submission) {
      toast.error('Please describe what needs correction (at least 3 characters).');
      return;
    }
    try {
      setCorrLoading(true);
      await customerPortalService.rejectAgreement(
        token,
        submission.quotationId,
        submission.reason,
        submission.agreementId,
        submission.commercialVersion,
      );
      toast.success('Correction request submitted to admin');
      setCorrOpen(false);
      setCorrReason('');
      await load(submission.quotationId);
      await onSelect(submission.quotationId);
    } catch (e: any) {
      const conflict = handleAgreementResponseConflict(reviewedAgreement, e?.response?.status);
      if (conflict.isConflict) {
        setReviewedAgreement(conflict.clearedReviewed);
        setCorrOpen(false);
        setViewOpen(false);
        toast.error('This agreement has changed. Please review the latest agreement before responding.');
        await load(submission.quotationId);
        return;
      }
      toast.error(e?.response?.data?.message ?? 'Failed to submit correction request');
    } finally {
      setCorrLoading(false);
    }
  };

  /* Download agreement */
  const onDownload = async () => {
    if (!token || !selected?.id) return;
    try {
      toast.info('Generating official Agreement PDF...');
      await customerPortalService.downloadMyAgreementPdf(token, selected.id);
      toast.success('Agreement PDF downloaded successfully!');
    } catch (e: any) {
      toast.error(e?.response?.data?.message ?? 'Download failed');
    }
  };

  /* Share agreement */
  const onShare = async () => {
    if (!token || !selected?.id) return;
    try {
      const { html } = await customerPortalService.myAgreementHtml(token, selected.id);
      const blob = new Blob([html], { type: 'text/html' });
      const file = new File([blob], `${selected.quotationNumber}-agreement.html`, {
        type: 'text/html',
      });
      if (navigator.canShare?.({ files: [file] })) {
        await navigator.share({ title: `${selected.quotationNumber} Agreement`, files: [file] });
        return;
      }
      const url = URL.createObjectURL(blob);
      window.open(url, '_blank', 'noopener,noreferrer');
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
    } catch (e: any) {
      toast.error(e?.response?.data?.message ?? 'Share failed');
    }
  };

  const step = parseStep(selected?.agreementStatus);
  const meta = STEP_META[step];
  const canDl = step === 'accepted' || step === 'initiated' || step === 'rejected';

  /* Item & billing details */
  const activeDetail = selectedDetail?.id === selected?.id ? selectedDetail : selected;
  const presentationUnavailable = requiresNewPresentation(activeDetail?.items ?? []);
  const billing = activeDetail ? computeBilling(activeDetail) : null;
  const items = activeDetail ? splitItems(activeDetail.items ?? []) : { regular: [], foodItems: [], serviceItems: [], perPerson: null, isPP: false };
  const grouped = useMemo(() => groupItems(items.regular), [items.regular]);

  const reviewed = step === 'accepted' || step === 'rejected';

  /* WhatsApp Link */
  const whatsappUrl = selected
    ? `https://wa.me/${WHATSAPP_PHONE}?text=${encodeURIComponent(
        `Hi Thankam Events, I am inquiring about my catering agreement for ${selected.quotationNumber} (${selected.eventType}) on ${selected.eventDate}.`,
      )}`
    : `https://wa.me/${WHATSAPP_PHONE}`;


  if (!token) return <Navigate to="/customer/login?next=agreement" replace />;

  return (
    <div className="customer-page">
      <CustomerHeader companyName={company?.name} logoUrl={company?.logoUrl ? toMediaUrl(company.logoUrl) : undefined} showCart />
      <main className="customer-container customer-main customer-record-main">
        <CustomerIntro icon={FileCheck2} title="My agreements" description="Review, sign, and download the catering agreements for your events.">
          <Link className="customer-button customer-button-secondary" to="/customer/portal">
            <Plus size={15} aria-hidden="true" /> New request
          </Link>
        </CustomerIntro>
        {loading ? (
          <CardListSkeleton count={3} />
        ) : finalized.length === 0 ? (
          <CustomerEmpty icon={FileCheck2} title="No agreements yet" description="Your catering agreement will appear here once the team finalizes your quotation.">
            <Link className="customer-button customer-button-primary" to="/customer/track">View quotations</Link>
          </CustomerEmpty>
        ) : (
          <div className="customer-record-layout">
            {finalized.length > 1 && (
              <CustomerRecordPicker
                label="Your agreements"
                records={finalized.map((row) => {
                  const status = STEP_META[parseStep(row.agreementStatus)];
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
                onSelect={(id) => void onSelect(id)}
              />
            )}

            {selected && (
              <div className="customer-record-content space-y-4">
                <section className="customer-record-panel customer-record-overview" aria-label="Agreement overview">
                  <div className="customer-record-overview-top">
                    <div>
                      <div className="customer-record-reference">
                        <span>{selected.quotationNumber}</span>
                        <CustomerRecordStatus label={meta.label} tone={meta.tone} />
                      </div>
                      <h2 className="customer-record-title">Catering agreement</h2>
                    </div>
                    {canDl && (
                      <div className="customer-record-actions">
                        <button type="button" className="customer-button customer-button-secondary" onClick={() => void onDownload()}>
                          <Download size={15} aria-hidden="true" /> Download PDF
                        </button>
                        <button type="button" className="customer-button customer-button-secondary" onClick={() => void onShare()}>
                          <Share2 size={15} aria-hidden="true" /> Share
                        </button>
                      </div>
                    )}
                  </div>
                  <CustomerRecordProgress
                    label="Agreement progress"
                    steps={[
                      { label: 'Quote finalized', state: 'complete' },
                      { label: 'Document sent', state: canDl ? 'complete' : 'current' },
                      { label: 'Your review', state: reviewed ? 'complete' : step === 'initiated' ? 'current' : 'pending' },
                      { label: step === 'rejected' ? 'Revision' : 'Signed', state: step === 'accepted' ? 'complete' : step === 'rejected' ? 'current' : 'pending' },
                    ]}
                  />
                </section>

                {step === 'initiated' && (
                  <section className="customer-record-action" aria-label="Agreement actions">
                    <div className="customer-record-action-top">
                      <div>
                        <h3 className="customer-record-section-title">Ready for your signature</h3>
                        <p className="customer-record-description">Review the document and confirm your event details before signing.</p>
                      </div>
                      {billing && billing.grand > 0 && (
                        <div className="customer-record-total">
                          <span>Agreement total</span>
                          <strong>{formatInr(billing.grand)}</strong>
                          {billing.gstPct > 0 && <span>Includes {billing.gstPct}% GST</span>}
                        </div>
                      )}
                    </div>
                    <div className="customer-record-actions">
                      <button type="button" className="customer-button customer-button-primary" disabled={viewLoading} onClick={() => void onView()}>
                        <FileCheck2 size={15} aria-hidden="true" /> {viewLoading ? "Opening…" : "Review document"}
                      </button>
                      <button type="button" className="customer-button customer-button-secondary" onClick={() => setAcptOpen(true)}>
                        <CheckCircle2 size={15} aria-hidden="true" /> Sign agreement
                      </button>
                      <button type="button" className="customer-button customer-button-secondary" onClick={() => setCorrOpen(true)}>
                        <RotateCcw size={15} aria-hidden="true" /> Request revision
                      </button>
                      <a href={whatsappUrl} target="_blank" rel="noopener noreferrer" className="customer-button customer-button-secondary">
                        <MessageSquare size={15} aria-hidden="true" /> Discuss changes
                      </a>
                    </div>
                  </section>
                )}

                {step === 'not_initiated' && (
                  <section className="customer-record-panel flex items-start gap-3 p-4 sm:p-5">
                    <span className="customer-record-fact-icon"><Clock size={16} aria-hidden="true" /></span>
                    <div>
                      <h3 className="customer-record-section-title">We’re preparing your agreement</h3>
                      <p className="customer-record-description">We’ll notify you when your document is ready to review and sign.</p>
                    </div>
                  </section>
                )}

                {step === 'rejected' && (
                  <section className="customer-record-panel space-y-3 p-4 sm:p-5">
                    <div>
                      <h3 className="customer-record-section-title">We’re reviewing your changes</h3>
                      <p className="customer-record-description">We’ll share a revised agreement after reviewing your feedback.</p>
                    </div>
                    {selected.agreementRejectReason && (
                      <blockquote className="rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-900">{selected.agreementRejectReason}</blockquote>
                    )}
                    <div className="customer-record-actions">
                      <button type="button" className="customer-button customer-button-secondary" disabled={viewLoading} onClick={() => void onView()}>
                        <FileCheck2 size={15} aria-hidden="true" /> {viewLoading ? "Opening…" : "View document"}
                      </button>
                    </div>
                  </section>
                )}

                {step === 'accepted' && (
                  <section className="customer-record-action" aria-label="Signed agreement">
                    <div className="customer-record-action-top">
                      <div>
                        <h3 className="customer-record-section-title">Your agreement is signed</h3>
                        <p className="customer-record-description">
                          {selected.agreementAcceptedAt ? "Signed on " + formatCustomerEventDate(selected.agreementAcceptedAt) : "Your signed copy is available to view and download."}
                        </p>
                      </div>
                      <div className="customer-record-actions">
                        <button type="button" className="customer-button customer-button-primary" disabled={viewLoading} onClick={() => void onView()}>
                          <FileCheck2 size={15} aria-hidden="true" /> {viewLoading ? "Opening…" : "View signed copy"}
                        </button>
                      </div>
                    </div>
                  </section>
                )}

                <section className="customer-record-panel space-y-4 p-4 sm:p-5">
                  <h3 className="customer-record-section-title">Event details</h3>
                  <CustomerEventFacts eventType={selected.eventType} eventDate={selected.eventDate} guests={selected.guestCount} venue={selected.venue} />
                </section>
                {presentationUnavailable && (issuedPresentation?.quotationId === selected.id ? <CommercialBreakdown presentation={issuedPresentation.presentation} quotationId={selected.id} /> : (activeDetail as any)?.structuredPresentation ? <CommercialBreakdown presentation={(activeDetail as any).structuredPresentation} quotationId={selected.id} /> : <p role="status" className="customer-record-panel p-4">The issued agreement breakdown is unavailable. Please open the agreement or contact the catering desk.</p>)}

                {/* ── 6. BOOKED FOOD MENU (Itemized Receipt List) ── */}
                {items.regular.length > 0 && (
                  <div className="customer-record-panel p-5 sm:p-6 space-y-3">
                    <div className="flex items-center justify-between border-b border-neutral-100 pb-3">
                      <div className="flex items-center gap-2">
                        <UtensilsCrossed size={15} className="text-neutral-700" />
                        <h3 className="customer-record-section-title">
                          Food menu
                        </h3>
                      </div>
                      <span className="rounded-full bg-neutral-100 px-2.5 py-0.5 text-xs font-semibold text-neutral-600">
                        {items.regular.length} Items Included
                      </span>
                    </div>

                    <div className="divide-y divide-neutral-100">
                      {grouped.map(({ cat, items: catItems }) => (
                        <div key={cat} className="py-2.5 first:pt-0 last:pb-0">
                          <p className="text-[11px] font-bold uppercase tracking-wider text-neutral-400 mb-2">
                            {cat} ({catItems.length})
                          </p>

                          <div className="space-y-2">
                            {catItems.map((item: any) => {
                              const isVeg = isVegDish(item.name || item.item?.name, cat);
                              const up = Number(item.unitPrice ?? 0);
                              const qty = Number(item.quantity ?? 1);
                              const amt = Number(item.amount ?? 0) || Number((qty * up).toFixed(2));

                              return (
                                <div
                                  key={item.id ?? item.name}
                                  className="flex items-center justify-between gap-3 text-xs py-1"
                                >
                                  <div className="flex items-center gap-2.5 min-w-0">
                                    <VegNonVegIcon isVeg={isVeg} size={14} />
                                    <span className="font-medium text-neutral-900 break-words">
                                      {item.item?.name || item.name}
                                    </span>
                                  </div>

                                  {!items.isPP && amt > 0 ? (
                                    <div className="text-right shrink-0 tabular-nums">
                                      <span className="font-bold text-neutral-900">{formatInr(amt)}</span>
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

                {/* ── 7. DECOR, PRODUCTION & EVENT RENTALS (If Booked) ── */}
                {items.serviceItems.length > 0 && (
                  <div className="customer-record-panel p-5 sm:p-6 space-y-4">
                    <div className="flex items-center justify-between border-b border-neutral-100 pb-3">
                      <div className="flex items-center gap-2">
                        <PartyPopper size={16} className="text-[#D4AF37]" />
                        <h3 className="text-xs font-bold uppercase tracking-wider text-neutral-800">
                          Decor, Production &amp; Event Rentals
                        </h3>
                      </div>
                      <span className="rounded-full bg-amber-50 text-[#B8860B] border border-amber-200 px-2.5 py-0.5 text-xs font-bold">
                        {items.serviceItems.length} Services Booked
                      </span>
                    </div>

                    <div className="space-y-3">
                      {Object.entries(
                        items.serviceItems.reduce((acc: Record<string, { icon: string; badgeClass: string; items: any[] }>, svc: any) => {
                          const meta = getServiceDepartmentGroup(svc.name || svc.item?.name, svc.category);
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
                              const parsed = formatServiceLineTitle(svc.name || svc.item?.name || '');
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
                                  <span className="font-bold tabular-nums text-neutral-900 shrink-0">
                                    {amt > 0 ? formatInr(amt) : '—'}
                                  </span>
                                </div>
                              );
                            })}
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {/* ── 8. AGREED BILL DETAILS (Thankam Receipt Card) ── */}
                {!presentationUnavailable && billing && billing.grand > 0 && (
                  <div className="customer-record-panel p-5 sm:p-6 space-y-3">
                    <h3 className="customer-record-section-title border-b border-neutral-100 pb-2.5">
                      Pricing breakdown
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
                              {(r as any).prefix || ''}
                              {formatInr(Math.abs(r.val))}
                            </span>
                          </div>
                        ))}

                      <div className="border-t border-neutral-200 pt-2.5 flex items-center justify-between text-sm font-bold text-neutral-900">
                        <span>Total Agreement Amount</span>
                        <span className="text-base font-black tabular-nums text-amber-800">
                          {formatInr(billing.grand)}
                        </span>
                      </div>
                    </div>
                  </div>
                )}

                {/* ── 10. Reassurance & Concierge Strip ── */}
                <div className="customer-record-panel p-4 sm:p-5 shadow-xs flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                  <div className="flex items-center gap-3">
                    <div className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-amber-50 text-[#B8860B] border border-amber-200/60">
                      <Phone size={18} />
                    </div>
                    <div>
                      <h4 className="text-xs font-bold text-neutral-900">
                        Need Custom Adjustments or Tasting Session?
                      </h4>
                      <p className="text-[11px] text-neutral-500 mt-0.5">
                        Our team in Kollam is on call to fine-tune your menu, spice levels, or guest counts.
                      </p>
                    </div>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    <a
                      href={whatsappUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1.5 rounded-xl border border-amber-300 bg-amber-50/70 px-3.5 py-2 text-xs font-bold text-amber-800 hover:bg-amber-100 transition-colors shadow-2xs"
                    >
                      <MessageSquare size={13} />
                      <span>WhatsApp</span>
                    </a>
                    <a
                      href="tel:+919745684766"
                      className="inline-flex items-center gap-1.5 rounded-xl border border-neutral-200 bg-white px-3.5 py-2 text-xs font-bold text-neutral-700 hover:bg-neutral-50 transition-colors shadow-2xs"
                    >
                      <Phone size={13} />
                      <span>Call Concierge</span>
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
          FULL-SCREEN INLINE AGREEMENT VIEWER MODAL
      ══════════════════════════════════════════════════════════ */}
      {viewOpen && (
        <div role="dialog" aria-modal="true" aria-label="Agreement preview" className="fixed inset-0 z-50 flex flex-col bg-[#f6f3ed]">
          {/* Viewer Toolbar */}
          <header className="flex shrink-0 items-center justify-between gap-3 border-b border-[#e8dfcc] bg-white px-4 py-3 text-neutral-900 sm:px-6">
            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={() => setViewOpen(false)}
                aria-label="Close agreement preview"
                className="grid h-9 w-9 shrink-0 place-items-center rounded-xl border border-neutral-200 bg-white text-neutral-700 hover:bg-neutral-50 transition-all"
              >
                <X size={16} />
              </button>
              <div>
                <p className="text-[10px] font-bold uppercase tracking-wider text-neutral-400">
                  Agreement preview
                </p>
                <p className="text-sm font-bold tabular-nums text-neutral-900">
                  {selected?.quotationNumber}
                </p>
              </div>
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={onDownload}
                aria-label="Download agreement PDF"
                className="inline-flex min-h-10 items-center gap-2 rounded-xl bg-[#dfba68] px-4 text-xs font-bold text-neutral-950 hover:bg-[#d2a94f] transition-colors"
              >
                <Download size={15} />
                <span className="hidden sm:inline">Download PDF</span>
              </button>
              <button
                type="button"
                onClick={() => setViewOpen(false)}
                className="rounded-xl bg-neutral-900 px-3.5 py-1.5 text-xs font-bold text-white hover:bg-black transition-all"
              >
                Close
              </button>
            </div>
          </header>

          {/* Iframe View */}
          <iframe
            ref={iframeRef}
            srcDoc={viewHtml}
            sandbox=""
            title="Agreement Document Preview"
            className="mx-auto h-full w-full max-w-5xl flex-1 border-0 bg-[#f6f3ed]"
          />
        </div>
      )}

      {/* ═════════════════════════════════════════════════════════
          ACCEPT AGREEMENT CONFIRMATION MODAL
      ══════════════════════════════════════════════════════════ */}
      {acptOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-xs p-4 animate-fade-in">
          <div className="w-full max-w-md rounded-2xl border border-neutral-200 bg-white p-6 shadow-2xl">
            <div className="mb-4 flex items-center justify-between">
              <div className="flex items-center gap-3">
                <div className="grid h-11 w-11 place-items-center rounded-xl bg-amber-100 text-amber-700">
                  <CheckCircle2 size={22} />
                </div>
                <div>
                  <h3 className="text-base font-bold text-neutral-900">Accept Agreement</h3>
                  <p className="text-xs tabular-nums text-neutral-400">{selected?.quotationNumber}</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setAcptOpen(false)}
                className="rounded-lg p-1 text-neutral-400 hover:bg-neutral-100 hover:text-neutral-600"
              >
                <X size={18} />
              </button>
            </div>

            <p className="text-xs sm:text-sm text-neutral-600 leading-relaxed">
              By confirming, you accept the catering terms, menu, and event schedule for quotation{' '}
              <strong className="text-neutral-900 tabular-nums">{selected?.quotationNumber}</strong>.
            </p>

            <div className="mt-4 rounded-xl border border-amber-200 bg-amber-50/60 p-3.5 text-xs text-amber-800 space-y-1">
              <p className="font-bold flex items-center gap-1.5">
                <Check size={14} className="stroke-[3]" /> Booking Confirmation
              </p>
              <p className="text-[11px] text-amber-700 leading-normal">
                Thankam Events will reserve the date, kitchen team, and event arrangements for your celebration.
              </p>
            </div>

            <div className="mt-6 grid grid-cols-2 gap-3">
              <button
                type="button"
                onClick={() => setAcptOpen(false)}
                className="rounded-xl border border-neutral-200 py-3 text-xs font-bold text-neutral-700 hover:bg-neutral-50 transition-colors"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => void onAccept()}
                disabled={acptLoading}
                className="flex items-center justify-center gap-2 rounded-xl bg-[color:var(--customer-gold)] py-3 text-xs font-bold uppercase tracking-wider text-[color:var(--customer-ink)] hover:bg-[color:var(--customer-gold-hover)] transition-all disabled:opacity-50"
              >
                {acptLoading && (
                  <span className="h-4 w-4 animate-spin rounded-full border-2 border-current border-t-transparent" />
                )}
                <span>{acptLoading ? 'Signing…' : 'Sign & Confirm'}</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ═════════════════════════════════════════════════════════
          REQUEST CORRECTION MODAL
      ══════════════════════════════════════════════════════════ */}
      {corrOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-xs p-4 animate-fade-in">
          <div className="w-full max-w-md rounded-2xl border border-neutral-200 bg-white p-6 shadow-2xl">
            <div className="mb-4 flex items-center justify-between">
              <div className="flex items-center gap-3">
                <div className="grid h-11 w-11 place-items-center rounded-xl bg-amber-100 text-amber-800">
                  <RotateCcw size={20} />
                </div>
                <div>
                  <h3 className="text-base font-bold text-neutral-900">Request Agreement Revision</h3>
                  <p className="text-xs tabular-nums text-neutral-400">{selected?.quotationNumber}</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => {
                  setCorrOpen(false);
                  setCorrReason('');
                }}
                className="rounded-lg p-1 text-neutral-400 hover:bg-neutral-100 hover:text-neutral-600"
              >
                <X size={18} />
              </button>
            </div>

            <p className="mb-3 text-xs text-neutral-600 leading-relaxed">
              Please specify what terms, timings, or items in the agreement need adjustment. Admin will revise and re-issue the contract.
            </p>

            <Textarea
              rows={4}
              value={corrReason}
              onChange={(e) => setCorrReason(e.target.value)}
              placeholder="Describe requested changes to schedule, guest count, menu items, or payment milestones…"
              className="text-sm rounded-xl border-[1.5px] border-neutral-200 bg-[color:var(--customer-paper)] focus:border-[#B8860B] focus:bg-white focus:ring-2 focus:ring-[#B8860B]/20"
            />

            <div className="mt-5 grid grid-cols-2 gap-3">
              <button
                type="button"
                onClick={() => {
                  setCorrOpen(false);
                  setCorrReason('');
                }}
                className="rounded-xl border border-neutral-200 py-3 text-xs font-bold text-neutral-700 hover:bg-neutral-50 transition-colors"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => void onCorrect()}
                disabled={corrLoading || !corrReason.trim()}
                className="flex items-center justify-center gap-2 rounded-xl bg-neutral-900 py-3 text-xs font-bold uppercase tracking-wider text-white hover:bg-black transition-all disabled:opacity-50"
              >
                {corrLoading && (
                  <span className="h-4 w-4 animate-spin rounded-full border-2 border-current border-t-transparent" />
                )}
                <span>{corrLoading ? 'Submitting…' : 'Submit Request'}</span>
              </button>
            </div>
          </div>
        </div>
      )}

    </div>
  );
}
