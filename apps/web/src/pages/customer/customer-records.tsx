import { CalendarDays, Check, ChevronDown, ChevronRight, MapPin, PartyPopper, Users } from 'lucide-react';

export type RecordTone = 'neutral' | 'waiting' | 'ready' | 'closed';

export function CustomerRecordStatus({ label, tone }: { label: string; tone: RecordTone }) {
  return <span className="customer-record-status" data-tone={tone}>{label}</span>;
}

type RecordOption = {
  id: string;
  number: string;
  title: string;
  date?: string | null;
  status: string;
  tone: RecordTone;
};

type CustomerRecordPickerProps = {
  label: string;
  records: RecordOption[];
  selectedId?: string;
  onSelect: (id: string) => void;
};

export function CustomerRecordPicker({ label, records, selectedId, onSelect }: CustomerRecordPickerProps) {
  return (
    <aside className="customer-record-switcher" aria-label={label}>
      <h2 className="customer-record-switcher-title">{label} <span>{records.length}</span></h2>
      <label className="customer-record-select">
        <span className="sr-only">{label}</span>
        <select value={selectedId ?? records[0]?.id ?? ''} onChange={(event) => onSelect(event.target.value)}>
          {records.map((record) => (
            <option key={record.id} value={record.id}>{record.title} · {record.number}</option>
          ))}
        </select>
        <ChevronDown size={16} aria-hidden="true" />
      </label>
      <div className="customer-record-options">
        {records.map((record) => (
          <button key={record.id} type="button" className="customer-record-option" aria-pressed={record.id === selectedId} onClick={() => onSelect(record.id)}>
            <div className="customer-record-option-heading">
              <span>{record.number}</span>
              <ChevronRight size={15} aria-hidden="true" />
            </div>
            <strong>{record.title}</strong>
            <div className="customer-record-option-meta">
              <CustomerRecordStatus label={record.status} tone={record.tone} />
              {record.date && <span>{formatCustomerEventDate(record.date, false)}</span>}
            </div>
          </button>
        ))}
      </div>
    </aside>
  );
}

type RecordProgressStep = { label: string; state: 'complete' | 'current' | 'pending' };

export function CustomerRecordProgress({ label, steps }: { label: string; steps: RecordProgressStep[] }) {
  return (
    <ol className="customer-record-progress" aria-label={label}>
      {steps.map(({ label: stepLabel, state }) => (
        <li key={stepLabel} data-state={state} aria-current={state === 'current' ? 'step' : undefined}>
          <span className="customer-record-progress-dot" aria-hidden="true">
            {state === 'complete' && <Check size={13} />}
          </span>
          <span>{stepLabel}</span>
        </li>
      ))}
    </ol>
  );
}

export function formatCustomerEventDate(value: string, includeYear = true) {
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? value
    : date.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: includeYear ? 'numeric' : undefined });
}

type CustomerEventFactsProps = {
  eventType?: string | null;
  eventDate?: string | null;
  guests?: number | null;
  venue?: string | null;
};

export function CustomerEventFacts({ eventType, eventDate, guests, venue }: CustomerEventFactsProps) {
  const facts = [
    { icon: PartyPopper, label: 'Occasion', value: eventType || 'Catering event' },
    { icon: CalendarDays, label: 'Event date', value: eventDate ? formatCustomerEventDate(eventDate) : 'Date pending' },
    { icon: Users, label: 'Guests', value: guests ? guests.toLocaleString('en-IN') : 'Guest count pending' },
    { icon: MapPin, label: 'Venue', value: venue || 'Venue pending' },
  ];

  return (
    <dl className="customer-record-facts">
      {facts.map(({ icon: Icon, label, value }) => (
        <div key={label}>
          <span className="customer-record-fact-icon"><Icon size={16} aria-hidden="true" /></span>
          <div><dt>{label}</dt><dd>{value}</dd></div>
        </div>
      ))}
    </dl>
  );
}
