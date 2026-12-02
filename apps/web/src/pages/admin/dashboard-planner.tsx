import { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, Bell, CalendarDays, ChevronLeft, ChevronRight, LayoutGrid, List, MapPin, MessageCircle, Phone, Plus, Trash2, Users } from 'lucide-react';
import { formatInr } from '@/utils/currency';
import { eventRoute, eventStatus, parseDateKey, toDateKey, type DashboardEvent } from './dashboard-events';

const REMINDERS_STORAGE_KEY = 'thankam_admin_event_reminders';
const weekdays = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

type Reminder = {
  id: string;
  date: string;
  title: string;
  completed: boolean;
  createdAt: string;
};

type PlannerFilter = 'ALL' | 'CONFIRMED' | 'QUOTED' | 'INQUIRY' | 'REMINDERS';

const filters: { id: PlannerFilter; label: string }[] = [
  { id: 'ALL', label: 'All' },
  { id: 'CONFIRMED', label: 'Confirmed' },
  { id: 'QUOTED', label: 'Quotations' },
  { id: 'INQUIRY', label: 'Requests' },
  { id: 'REMINDERS', label: 'Reminders' },
];

function readReminders(): Reminder[] {
  try {
    const saved = JSON.parse(localStorage.getItem(REMINDERS_STORAGE_KEY) ?? '[]');
    return Array.isArray(saved) ? saved : [];
  } catch {
    return [];
  }
}

function isPortalRequest(event: DashboardEvent) {
  return event.source === 'CUSTOMER_PORTAL' || event.type === 'INQUIRY';
}

function matchesEvent(event: DashboardEvent, filter: PlannerFilter) {
  if (filter === 'ALL') return true;
  if (filter === 'INQUIRY') return isPortalRequest(event);
  return event.type === filter;
}

function monthGrid(year: number, month: number) {
  const offset = new Date(year, month, 1).getDay();
  const numberOfDays = new Date(year, month + 1, 0).getDate();
  const cells = Math.ceil((offset + numberOfDays) / 7) * 7;
  return Array.from({ length: cells }, (_, index) => new Date(year, month, index + 1 - offset));
}

export function OperationsPlanner({ events, today }: { events: DashboardEvent[]; today: Date }) {
  const todayKey = toDateKey(today);
  const [selectedKey, setSelectedKey] = useState(todayKey);
  const [mode, setMode] = useState<'calendar' | 'list'>('calendar');
  const [filter, setFilter] = useState<PlannerFilter>('ALL');
  const [reminders, setReminders] = useState(readReminders);
  const [draft, setDraft] = useState('');
  const agendaRef = useRef<HTMLElement>(null);

  const selectedDate = parseDateKey(selectedKey);
  const year = selectedDate.getFullYear();
  const month = selectedDate.getMonth();
  const monthKey = selectedKey.slice(0, 7);
  const monthTitle = selectedDate.toLocaleDateString('en-IN', { month: 'long', year: 'numeric' });

  useEffect(() => {
    try {
      localStorage.setItem(REMINDERS_STORAGE_KEY, JSON.stringify(reminders));
    } catch (error) {
      console.error('Failed to save reminders', error);
    }
  }, [reminders]);

  const days = useMemo(() => monthGrid(year, month), [year, month]);
  const eventByDate = useMemo(() => {
    const groups = new Map<string, DashboardEvent[]>();
    for (const event of events) {
      const day = groups.get(event.eventDate) ?? [];
      day.push(event);
      groups.set(event.eventDate, day);
    }
    return groups;
  }, [events]);

  const remindersByDate = useMemo(() => {
    const groups = new Map<string, Reminder[]>();
    for (const reminder of reminders) {
      const day = groups.get(reminder.date) ?? [];
      day.push(reminder);
      groups.set(reminder.date, day);
    }
    return groups;
  }, [reminders]);

  const monthEvents = events.filter((event) => event.eventDate.startsWith(monthKey));
  const reminderCount = reminders.filter((reminder) => reminder.date.startsWith(monthKey)).length;
  const counts: Record<PlannerFilter, number> = {
    ALL: monthEvents.length + reminderCount,
    CONFIRMED: monthEvents.filter((event) => event.type === 'CONFIRMED').length,
    QUOTED: monthEvents.filter((event) => event.type === 'QUOTED').length,
    INQUIRY: monthEvents.filter(isPortalRequest).length,
    REMINDERS: reminderCount,
  };
  const showReminders = filter === 'ALL' || filter === 'REMINDERS';
  const schedule = days.map((date) => {
    const key = toDateKey(date);
    return {
      key,
      date,
      events: (eventByDate.get(key) ?? []).filter((event) => matchesEvent(event, filter)),
      reminders: showReminders ? remindersByDate.get(key) ?? [] : [],
    };
  });
  const monthAgenda = schedule.filter((day) =>
    day.date.getMonth() === month && (day.events.length > 0 || day.reminders.length > 0),
  );
  const dayEvents = (eventByDate.get(selectedKey) ?? []).filter((event) => matchesEvent(event, filter));
  const dayReminders = remindersByDate.get(selectedKey) ?? [];

  const moveMonth = (direction: number) => setSelectedKey(toDateKey(new Date(year, month + direction, 1)));

  const addReminder = (title: string) => {
    const trimmed = title.trim();
    if (!trimmed) return;
    const reminder = {
      id: Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10),
      date: selectedKey,
      title: trimmed,
      completed: false,
      createdAt: new Date().toISOString(),
    };
    setReminders((previous) => [reminder, ...previous]);
  };

  return (
    <section className="operations-panel operations-planner" aria-labelledby="operations-schedule-title">
      <header className="operations-panel-heading">
        <div className="operations-panel-title">
          <span className="operations-panel-icon"><CalendarDays size={20} aria-hidden="true" /></span>
          <div><h2 id="operations-schedule-title">Event schedule</h2><p>Plan bookings and manage daily reminders.</p></div>
        </div>
        <div className="operations-segment" role="group" aria-label="Schedule view">
          <button type="button" aria-pressed={mode === 'calendar'} onClick={() => setMode('calendar')}><LayoutGrid size={15} aria-hidden="true" /> Calendar</button>
          <button type="button" aria-pressed={mode === 'list'} onClick={() => setMode('list')}><List size={16} aria-hidden="true" /> Monthly list</button>
        </div>
      </header>

      <div className="operations-planner-body">
        <div className="operations-calendar-view">
          <div className="operations-calendar-toolbar">
            <h3 aria-live="polite">{monthTitle}</h3>
            <div className="operations-month-actions">
              <button type="button" className="operations-icon-button" aria-label="Previous month" onClick={() => moveMonth(-1)}><ChevronLeft size={19} aria-hidden="true" /></button>
              <button type="button" className="operations-today-button" onClick={() => setSelectedKey(todayKey)}>Today</button>
              <button type="button" className="operations-icon-button" aria-label="Next month" onClick={() => moveMonth(1)}><ChevronRight size={19} aria-hidden="true" /></button>
            </div>
          </div>
          <div className="operations-filters" role="group" aria-label="Filter schedule">
            {filters.map(({ id, label }) => (
              <button key={id} type="button" aria-pressed={filter === id} onClick={() => setFilter(id)}>
                {id !== 'ALL' && <i data-tone={id === 'REMINDERS' ? 'REMINDER' : id} aria-hidden="true" />}
                {label} <span>{counts[id]}</span>
              </button>
            ))}
          </div>

          {mode === 'calendar' ? (
            <div className="operations-calendar" role="group" aria-label={monthTitle + ' calendar'}>
              <div className="operations-weekdays" aria-hidden="true">
                {weekdays.map((day) => <span key={day}><span>{day}</span><abbr>{day[0]}</abbr></span>)}
              </div>
              <div className="operations-days">
                {schedule.map((day) => {
                  const itemCount = day.events.length + day.reminders.length;
                  const tones = [...new Set<string>(day.events.map((event) => event.type))];
                  if (day.reminders.length) tones.push('REMINDER');
                  const preview = [
                    ...day.events.map((event) => ({ id: event.id, label: event.customerName, tone: event.type })),
                    ...day.reminders.map((reminder) => ({ id: reminder.id, label: reminder.title, tone: 'REMINDER' })),
                  ].slice(0, 2);
                  return (
                    <button
                      key={day.key}
                      type="button"
                      className="operations-day"
                      data-outside={day.date.getMonth() !== month}
                      aria-current={day.key === todayKey ? 'date' : undefined}
                      aria-pressed={day.key === selectedKey}
                      aria-label={day.date.toLocaleDateString('en-IN', { dateStyle: 'full' }) + (itemCount ? ', ' + itemCount + ' scheduled' : '')}
                      onClick={() => setSelectedKey(day.key)}
                    >
                      <span className="operations-day-number">{day.date.getDate()}</span>
                      <span className="operations-day-markers" aria-hidden="true">{tones.map((tone) => <i key={tone} data-tone={tone} />)}</span>
                      <span className="operations-day-preview" aria-hidden="true">
                        {preview.map(({ id, label, tone }) => <span key={id} data-tone={tone}>{label}</span>)}
                        {itemCount > 2 && <small>+{itemCount - 2} more</small>}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          ) : (
            <div className="operations-month-list">
              {filter !== 'REMINDERS' && monthAgenda.some((day) => day.events.length > 0) && (
                <div className="operations-month-summary"><span>Scheduled value</span><strong>{formatInr(
                  monthAgenda.reduce((sum, day) => sum + day.events.reduce((dayTotal, event) => dayTotal + event.grandTotal, 0), 0),
                )}</strong></div>
              )}
              {monthAgenda.length ? monthAgenda.map((day) => (
                <section key={day.key} className="operations-month-group">
                  <div className="operations-month-group-label">
                    <h4>{day.date.toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short' })}</h4>
                    <button type="button" className="operations-text-button" aria-pressed={selectedKey === day.key} onClick={() => {
                      setSelectedKey(day.key);
                      agendaRef.current?.focus();
                    }}>Open day <ArrowRight size={14} aria-hidden="true" /></button>
                  </div>
                  {day.events.map((event) => <ScheduleEvent key={event.id} event={event} />)}
                  {day.reminders.map((reminder) => (
                    <p className="operations-list-reminder" key={reminder.id} data-done={reminder.completed}>
                      <Bell size={14} aria-hidden="true" /> {reminder.title}
                    </p>
                  ))}
                </section>
              )) : <p className="operations-empty">No scheduled items match this view for {monthTitle}.</p>}
            </div>
          )}
        </div>

        <aside ref={agendaRef} className="operations-agenda" aria-labelledby="operations-agenda-title" tabIndex={-1}>
          <header>
            <h3 id="operations-agenda-title">Daily agenda</h3>
            <p><time dateTime={selectedKey}>{selectedDate.toLocaleDateString('en-IN', { dateStyle: 'full' })}</time>{selectedKey === todayKey && <span>Today</span>}</p>
          </header>

          <div className="operations-agenda-section">
            <div className="operations-agenda-section-title"><h4>Events</h4><span>{dayEvents.length}</span></div>
            {dayEvents.length ? (
              <div className="operations-agenda-events">
                {dayEvents.map((event) => <ScheduleEvent key={event.id} event={event} />)}
              </div>
            ) : (
              <div className="operations-empty">
                <p>{filter === 'ALL' ? 'No events scheduled for this day.' : 'No events match the current filter.'}</p>
                <Link to="/admin/quotations" className="operations-text-button">Open quotations <ArrowRight size={14} aria-hidden="true" /></Link>
              </div>
            )}
          </div>

          <div className="operations-agenda-section">
            <div className="operations-agenda-section-title">
              <h4>Reminders</h4><span>{dayReminders.filter((reminder) => !reminder.completed).length} open</span>
            </div>
            <form className="operations-reminder-form" onSubmit={(event) => {
              event.preventDefault();
              addReminder(draft);
              setDraft('');
            }}>
              <label className="sr-only" htmlFor="operations-reminder">New reminder</label>
              <input id="operations-reminder" value={draft} onChange={(event) => setDraft(event.target.value)} placeholder="Add a reminder" />
              <button type="submit" className="workspace-action" disabled={!draft.trim()} aria-label="Add reminder"><Plus size={19} aria-hidden="true" /></button>
            </form>
            {dayReminders.length ? (
              <ul className="operations-reminders">
                {dayReminders.map((reminder) => (
                  <li key={reminder.id} data-done={reminder.completed}>
                    <label>
                      <input type="checkbox" checked={reminder.completed} onChange={() => setReminders((previous) => previous.map((item) =>
                        item.id === reminder.id ? { ...item, completed: !item.completed } : item,
                      ))} />
                      <span>{reminder.title}</span>
                    </label>
                    <button type="button" className="operations-reminder-delete" aria-label={'Delete reminder ' + reminder.title} onClick={() => setReminders((previous) => previous.filter((item) => item.id !== reminder.id))}><Trash2 size={15} aria-hidden="true" /></button>
                  </li>
                ))}
              </ul>
            ) : (
              <div className="operations-suggestions">
                <button type="button" onClick={() => addReminder('Confirm final guest count')}><Plus size={12} aria-hidden="true" /> Guest count</button>
                <button type="button" onClick={() => addReminder('Brief catering & transport team')}><Plus size={12} aria-hidden="true" /> Transport brief</button>
              </div>
            )}
          </div>
        </aside>
      </div>
    </section>
  );
}

function ScheduleEvent({ event }: { event: DashboardEvent }) {
  const digits = (event.customerPhone ?? '').replace(/\D/g, '');
  const whatsappPhone = digits.length === 10 ? '91' + digits : digits;
  const message = 'Hello ' + event.customerName + ', regarding your event on ' + event.eventDate + '…';

  return (
    <article className="operations-event" data-tone={event.type}>
      <div className="operations-event-heading">
        <div>
          <Link className="operations-event-name" to={eventRoute(event)}>{event.customerName}</Link>
          <p>{event.eventType}</p>
        </div>
        <span className="operations-event-status">{eventStatus[event.type]}</span>
      </div>
      {(event.venue || event.guestCount > 0 || event.quotationNumber) && (
        <div className="operations-event-details">
          {event.quotationNumber && <span className="operations-event-reference">{event.quotationNumber}</span>}
          {event.venue && <span><MapPin size={13} aria-hidden="true" /> {event.venue}</span>}
          {event.guestCount > 0 && <span><Users size={13} aria-hidden="true" /> {event.guestCount.toLocaleString('en-IN')} guests</span>}
        </div>
      )}
      <footer>
        <strong>{formatInr(event.grandTotal)}</strong>
        <div className="operations-event-actions">
          {digits && (
            <>
              <a className="operations-icon-button" href={'tel:' + event.customerPhone} aria-label={'Call ' + event.customerName}><Phone size={14} aria-hidden="true" /></a>
              <a className="operations-icon-button" href={'https://wa.me/' + whatsappPhone + '?text=' + encodeURIComponent(message)} target="_blank" rel="noopener noreferrer" aria-label={'WhatsApp ' + event.customerName}><MessageCircle size={15} aria-hidden="true" /></a>
            </>
          )}
          <Link className="operations-icon-button" to={eventRoute(event)} aria-label={'Open event for ' + event.customerName}><ArrowRight size={15} aria-hidden="true" /></Link>
        </div>
      </footer>
    </article>
  );
}
