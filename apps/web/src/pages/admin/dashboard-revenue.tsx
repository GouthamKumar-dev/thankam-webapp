import { useMemo, useState } from 'react';
import { TrendingUp } from 'lucide-react';
import { formatInr } from '@/utils/currency';
import { parseDateKey, toDateKey, type DashboardEvent } from './dashboard-events';

const compactRupees = new Intl.NumberFormat('en-IN', {
  style: 'currency', currency: 'INR', notation: 'compact', maximumFractionDigits: 1,
});

const months = Array.from({ length: 12 }, (_, index) => new Date(2020, index, 1));

function chartPoints(events: DashboardEvent[], year: number, month: number | 'ALL', confirmed: boolean) {
  const monthly = month !== 'ALL';
  const dateCount = monthly ? new Date(year, month + 1, 0).getDate() : 12;
  const prefixLength = monthly ? 10 : 7;
  const totals = new Map<string, { value: number; count: number }>();
  for (const event of events) {
    if (confirmed && event.type !== 'CONFIRMED') continue;
    const key = event.eventDate.slice(0, prefixLength);
    const total = totals.get(key) ?? { value: 0, count: 0 };
    total.value += event.grandTotal;
    total.count++;
    totals.set(key, total);
  }
  return Array.from({ length: dateCount }, (_, index) => {
    const date = monthly ? new Date(year, month, index + 1) : new Date(year, index, 1);
    const key = toDateKey(date).slice(0, prefixLength);
    return {
      key,
      label: monthly ? String(index + 1) : date.toLocaleDateString('en-IN', { month: 'short' }),
      description: date.toLocaleDateString('en-IN', { day: monthly ? 'numeric' : undefined, month: 'long', year: 'numeric' }),
      ...(totals.get(key) ?? { value: 0, count: 0 }),
    };
  });
}

export function OperationsRevenue({ events, year: currentYear }: { events: DashboardEvent[]; year: number }) {
  const [year, setYear] = useState(currentYear);
  const [month, setMonth] = useState<number | 'ALL'>('ALL');
  const [confirmed, setConfirmed] = useState(true);
  const [selectedKey, setSelectedKey] = useState<string>();
  const points = useMemo(() => chartPoints(events, year, month, confirmed), [events, year, month, confirmed]);
  const years = [...new Set([currentYear + 1, currentYear, currentYear - 1, currentYear - 2,
    ...events.map((event) => parseDateKey(event.eventDate).getFullYear()).filter(Number.isFinite)])].sort((a, b) => b - a);
  const totalValue = points.reduce((total, point) => total + point.value, 0);
  const totalEvents = points.reduce((total, point) => total + point.count, 0);
  const peak = points.reduce((best, point) => point.value > best.value ? point : best, points[0]);
  const selected = points.find((point) => point.key === selectedKey) ?? peak;
  const tickStep = Math.max(1, Math.ceil(Math.max(peak.value, 0) / 4));
  const ticks = [4, 3, 2, 1, 0].map((tick) => tick * tickStep);

  return (
    <section className="operations-panel operations-revenue" aria-labelledby="operations-revenue-title">
      <header className="operations-panel-heading">
        <div className="operations-panel-title">
          <span className="operations-panel-icon"><TrendingUp size={20} aria-hidden="true" /></span>
          <div><h2 id="operations-revenue-title">Revenue overview</h2><p>Quotation values by scheduled event date.</p></div>
        </div>
        <div className="operations-revenue-controls">
          <div className="operations-segment" role="group" aria-label="Revenue scope">
            <button type="button" aria-pressed={confirmed} onClick={() => { setConfirmed(true); setSelectedKey(undefined); }}>Confirmed</button>
            <button type="button" aria-pressed={!confirmed} onClick={() => { setConfirmed(false); setSelectedKey(undefined); }}>All proposals</button>
          </div>
          <label>
            <span className="sr-only">Revenue month</span>
            <select value={month} onChange={(event) => {
              setMonth(event.target.value === 'ALL' ? 'ALL' : Number(event.target.value));
              setSelectedKey(undefined);
            }}>
              <option value="ALL">Full year</option>
              {months.map((date, index) => <option key={index} value={index}>{date.toLocaleDateString('en-IN', { month: 'long' })}</option>)}
            </select>
          </label>
          <label>
            <span className="sr-only">Revenue year</span>
            <select value={year} onChange={(event) => { setYear(Number(event.target.value)); setSelectedKey(undefined); }}>
              {years.map((option) => <option key={option}>{option}</option>)}
            </select>
          </label>
        </div>
      </header>

      <div className="operations-revenue-body">
        <dl className="operations-revenue-stats">
          <div><dt>Period total</dt><dd>{formatInr(totalValue)}</dd></div>
          <div><dt>Events in period</dt><dd>{totalEvents}</dd></div>
          <div><dt>Highest {month === 'ALL' ? 'month' : 'day'}</dt><dd>{peak.value > 0 ? peak.description : '—'}</dd></div>
        </dl>
        <div className="operations-chart" role="group" aria-label="Revenue chart">
          <div className="operations-chart-axis" aria-hidden="true">{ticks.map((tick) => <span key={tick}>{compactRupees.format(tick)}</span>)}</div>
          <div className="operations-chart-scroll">
            <div className="operations-chart-columns" data-daily={month !== 'ALL'} style={{ gridTemplateColumns: 'repeat(' + points.length + ', minmax(0, 1fr))' }}>
              {points.map((point) => (
                <button
                  type="button"
                  key={point.key}
                  className="operations-chart-point"
                  aria-label={point.description + ', ' + formatInr(point.value) + ', ' + point.count + ' events'}
                  aria-pressed={selected.key === point.key}
                  onFocus={() => setSelectedKey(point.key)}
                  onClick={() => setSelectedKey(point.key)}
                >
                  <span className="operations-chart-bar-track"><span style={{ height: Math.max(0, point.value / ticks[0]) * 100 + '%' }} /></span>
                  <span className="operations-chart-label">{point.label}</span>
                </button>
              ))}
            </div>
          </div>
        </div>
        <div className="operations-revenue-selection" aria-live="polite" aria-atomic="true">
          <strong>{selected.description}</strong>
          <span>{formatInr(selected.value)}</span>
          <span>{selected.count} {selected.count === 1 ? 'event' : 'events'}</span>
        </div>
      </div>
    </section>
  );
}
