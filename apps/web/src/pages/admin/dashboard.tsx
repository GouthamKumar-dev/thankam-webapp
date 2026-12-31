import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, ArrowUpRight, CalendarDays, CheckCircle2, ClipboardList, FileText, Layers, RefreshCw, UtensilsCrossed } from 'lucide-react';
import { KpiGridSkeleton, CalendarSkeleton } from '@/components/common/skeleton';
import { WorkspaceVersionPill } from '@/components/common/workspace-version';
import { dashboardService, type DashboardStats } from '@/features/dashboard/dashboard.service';
import { quotationsService, type QuotationRow } from '@/features/quotations/quotations.service';
import { formatInr } from '@/utils/currency';
import { OperationsPlanner } from './dashboard-planner';
import { OperationsRevenue } from './dashboard-revenue';
import { parseDateKey, toDateKey, type DashboardEvent } from './dashboard-events';
import './dashboard.css';

export function AdminDashboardPage() {
  const [stats, setStats] = useState<DashboardStats | null>(null);
  const [quotations, setQuotations] = useState<QuotationRow[]>([]);
  const [inquiries, setInquiries] = useState<QuotationRow[]>([]);
  const [loading, setLoading] = useState(true);

  const [loadIssue, setLoadIssue] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const today = useMemo(() => new Date(), []);

  /* ── Load Data ── */
  const isFetchingRef = useRef(false);
  const loadData = async (showRefreshState = false) => {
    if (isFetchingRef.current) return;
    isFetchingRef.current = true;
    if (showRefreshState) setRefreshing(true);
    try {
      const [statsData, quotesRes, inqRes] = await Promise.allSettled([
        dashboardService.getStats(),
        quotationsService.list(1, 100),
        quotationsService.customerRequests(1, 100),
      ]);

      setLoadIssue([statsData, quotesRes, inqRes].some((result) => result.status === 'rejected'));
      if (statsData.status === 'fulfilled') setStats(statsData.value);
      if (quotesRes.status === 'fulfilled') setQuotations(quotesRes.value.data ?? []);
      if (inqRes.status === 'fulfilled') setInquiries(inqRes.value.data ?? []);
    } catch (err) {
      setLoadIssue(true);
      console.error('Failed to load dashboard data', err);
    } finally {
      isFetchingRef.current = false;
      setLoading(false);
      setRefreshing(false);
    }
  };

  useEffect(() => {
    void loadData(true);

    let debounceTimer: ReturnType<typeof setTimeout> | null = null;
    const handleEvent = () => {
      if (debounceTimer) clearTimeout(debounceTimer);
      debounceTimer = setTimeout(() => {
        void loadData(false);
      }, 300);
    };

    window.addEventListener('thankam:quotation-event', handleEvent);

    return () => {
      if (debounceTimer) clearTimeout(debounceTimer);
      window.removeEventListener('thankam:quotation-event', handleEvent);
    };
  }, []);

  /* ── Unified Calendar Events Collection ── */
  const calendarEvents = useMemo(() => {
    const events: DashboardEvent[] = [];
    const inquiryIdSet = new Set(inquiries.map((i) => i.id));

    // 1. Quotations
    for (const q of quotations) {
      if (!q.eventDate) continue;
      const dKey = toDateKey(parseDateKey(q.eventDate));
      const isConfirmed = q.agreementStatus === 'ACCEPTED';
      const isCustomerRequest =
        q.source === 'CUSTOMER_PORTAL' ||
        Boolean(q.requestStatus) ||
        inquiryIdSet.has(q.id);

      events.push({
        id: q.id,
        quotationNumber: q.quotationNumber,
        customerName: q.customerName || 'Client',
        customerPhone: q.customerPhone,
        eventDate: dKey,
        eventType: q.eventType || 'Catering Event',
        venue: q.venue,
        guestCount: Number(q.guestCount || 0),
        grandTotal: Number(q.grandTotal || 0),
        type: isConfirmed ? 'CONFIRMED' : isCustomerRequest ? 'INQUIRY' : 'QUOTED',
        source: isCustomerRequest ? 'CUSTOMER_PORTAL' : (q.source || 'ADMIN'),
      });
    }

    // 2. Incoming customer portal inquiries
    for (const inq of inquiries) {
      if (!inq.eventDate) continue;
      const dKey = toDateKey(parseDateKey(inq.eventDate));
      const existing = events.find((e) => e.id === inq.id);
      if (existing) {
        existing.source = 'CUSTOMER_PORTAL';
        if (existing.type !== 'CONFIRMED') {
          existing.type = 'INQUIRY';
        }
        continue;
      }
      const isConfirmed = inq.agreementStatus === 'ACCEPTED';
      events.push({
        id: inq.id,
        quotationNumber: inq.quotationNumber,
        customerName: inq.customerName || 'Inquiry Client',
        customerPhone: inq.customerPhone,
        eventDate: dKey,
        eventType: inq.eventType || 'Event Request',
        venue: inq.venue,
        guestCount: Number(inq.guestCount || 0),
        grandTotal: Number(inq.grandTotal || 0),
        type: isConfirmed ? 'CONFIRMED' : 'INQUIRY',
        source: 'CUSTOMER_PORTAL',
      });
    }

    // Sort chronologically
    events.sort((a, b) => a.eventDate.localeCompare(b.eventDate));

    return events;
  }, [quotations, inquiries]);

  const month = today.toLocaleDateString('en-IN', { month: 'long' });
  const monthPrefix = toDateKey(today).slice(0, 7);
  const scheduled = calendarEvents.filter((event) => event.eventDate.startsWith(monthPrefix));
  const accepted = quotations.filter((quote) => quote.agreementStatus === 'ACCEPTED');
  const summary = stats?.cards;
  const acceptedCount = summary?.acceptedCount ?? accepted.length;
  const pending = summary?.pendingRequestsCount ?? inquiries.filter((request) =>
    request.agreementStatus !== 'ACCEPTED' && ['NEW', 'OTP_VERIFIED', 'CONTACTED'].includes(request.requestStatus ?? 'NEW'),
  ).length;
  const totalConfirmed = summary?.acceptedValue ?? accepted.reduce((sum, quote) => sum + Number(quote.grandTotal || 0), 0);
  const totalQuoted = summary?.pipelineValue ?? quotations.reduce((sum, quote) => sum + Number(quote.grandTotal || 0), 0);

  return (
    <div className="operations-dashboard">
      <header className="operations-header">
        <div>
          <div className="operations-eyebrow">
            <p className="operations-date"><CalendarDays size={15} aria-hidden="true" /> {today.toLocaleDateString('en-IN', { dateStyle: 'full' })}</p>
            <WorkspaceVersionPill tone="light" />
          </div>
          <h1>Operations dashboard</h1>
        </div>
        <div className="operations-header-actions">
          <button type="button" className="workspace-action workspace-action-secondary" onClick={() => void loadData(true)} disabled={refreshing}>
            <RefreshCw size={15} className={refreshing ? 'animate-spin' : undefined} aria-hidden="true" /> {refreshing ? 'Refreshing…' : 'Refresh'}
          </button>
          <Link to="/admin/quotations" className="workspace-action">Quotations <ArrowRight size={15} aria-hidden="true" /></Link>
        </div>
      </header>

      {loadIssue && <p className="operations-load-issue" role="status">Some dashboard data is unavailable. Refresh to try again.</p>}

      {loading ? (
        <div className="space-y-5" aria-busy="true" aria-label="Loading dashboard">
          <KpiGridSkeleton count={4} />
          <CalendarSkeleton />
        </div>
      ) : (
        <>
          <section aria-label="Operations summary" className="operations-metrics">
            <OperationsMetric icon={<CalendarDays size={18} />} label="Events this month" value={scheduled.length} detail={month + ' schedule'} tone="green" />
            <OperationsMetric icon={<ClipboardList size={18} />} label="Requests to review" value={pending} detail="Awaiting a quotation" tone="gold" to="/admin/customer-requests" />
            <OperationsMetric icon={<CheckCircle2 size={18} />} label="Confirmed revenue" value={formatInr(totalConfirmed, wholeRupees)} detail={acceptedCount + ' signed ' + (acceptedCount === 1 ? 'agreement' : 'agreements')} tone="green" />
            <OperationsMetric icon={<FileText size={18} />} label="Quotation value" value={formatInr(totalQuoted, wholeRupees)} detail={(summary?.totalQuotations ?? quotations.length) + ' total quotations'} tone="neutral" to="/admin/quotations" />
          </section>
          <OperationsPlanner events={calendarEvents} today={today} />
          <OperationsRevenue events={calendarEvents} year={today.getFullYear()} />
        </>
      )}

      <nav className="operations-quick-links" aria-label="Dashboard shortcuts">
        <Link to="/admin/quotations"><FileText size={17} /> Quotations <ArrowUpRight size={14} /></Link>
        <Link to="/admin/customer-requests"><ClipboardList size={17} /> Customer requests <ArrowUpRight size={14} /></Link>
        <Link to="/admin/menus"><Layers size={17} /> Menus <ArrowUpRight size={14} /></Link>
        <Link to="/admin/categories"><UtensilsCrossed size={17} /> Catalog <ArrowUpRight size={14} /></Link>
      </nav>
    </div>
  );
}

const wholeRupees = { minimumFractionDigits: 0, maximumFractionDigits: 0 };

function OperationsMetric({ icon, label, value, detail, tone, to }: {
  icon: ReactNode;
  label: string;
  value: number | string;
  detail: string;
  tone: 'green' | 'gold' | 'neutral';
  to?: string;
}) {
  const content = (
    <>
      <span className="operations-metric-top">
        <span>{label}</span><span className="operations-metric-icon" aria-hidden="true">{icon}</span>
      </span>
      <strong>{value}</strong>
      <span className="operations-metric-detail">{detail}{to && <ArrowUpRight size={14} aria-hidden="true" />}</span>
    </>
  );

  return to ? (
    <Link to={to} className="operations-metric" data-tone={tone}>{content}</Link>
  ) : (
    <div className="operations-metric" data-tone={tone}>{content}</div>
  );
}
