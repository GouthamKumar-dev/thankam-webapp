import * as Dialog from '@radix-ui/react-dialog';
import { ArrowRight, Bell, CalendarDays, CheckCheck, FileText, MapPin, Users, UtensilsCrossed, X } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Skeleton } from '@/components/common/skeleton';
import { formatInr } from '@/utils/currency';
import type { UiRequestStatus } from '@/utils/request-status';

export type QuotationUpdate = {
  id: string;
  quotationNumber: string;
  eventType: string;
  eventDate?: string | null;
  venue?: string | null;
  guestCount?: number | null;
  dishCount: number;
  grandTotal?: number;
  gstPercent?: number;
  createdAt?: string;
  status?: string | null;
  requestStatus?: string | null;
  agreementStatus?: string | null;
  uiStatus: UiRequestStatus;
};

export function quotationUpdateKey({ id, status, requestStatus, agreementStatus }: QuotationUpdate) {
  return `${id}_${status || ''}_${requestStatus || ''}_${agreementStatus || ''}`;
}

const statusLabels: Record<UiRequestStatus, string> = {
  REQUESTED: 'Submitted',
  UNDER_REVIEW: 'Under review',
  QUOTED: 'Quote ready',
  ACCEPTED: 'Accepted',
  DECLINED: 'Declined',
};

function formatUpdateDate(value: string) {
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? value
    : date.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
}

type CustomerNotificationsProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  updates: QuotationUpdate[];
  readIds: ReadonlySet<string>;
  loading: boolean;
  loadFailed: boolean;
  onRetry: () => void;
  onMarkRead: (updates: QuotationUpdate[]) => void;
};

export function CustomerNotifications({
  open, onOpenChange, updates, readIds, loading, loadFailed, onRetry, onMarkRead,
}: CustomerNotificationsProps) {
  const [unreadOnly, setUnreadOnly] = useState(false);
  const unread = updates.filter((update) => !readIds.has(quotationUpdateKey(update)));
  const visibleUpdates = unreadOnly ? unread : updates;
  const unreadCount = unread.length;

  return (
    <Dialog.Root open={open} onOpenChange={(nextOpen) => {
      if (nextOpen) setUnreadOnly(false);
      onOpenChange(nextOpen);
    }}>
      <Dialog.Trigger asChild>
        <button
          type="button"
          className="customer-icon-button"
          aria-label={unreadCount ? `Notifications, ${unreadCount} unread` : 'Notifications'}
        >
          <Bell size={17} aria-hidden="true" />
          {unreadCount > 0 && <span className="customer-notifications-badge" aria-hidden="true">{unreadCount}</span>}
        </button>
      </Dialog.Trigger>

      <Dialog.Portal>
        <Dialog.Overlay className="customer-filter-overlay" />
        <Dialog.Content className="customer-notifications">
          <div className="customer-notifications-header">
            <div>
              <Dialog.Title>Notifications</Dialog.Title>
              <Dialog.Description>Quotation and agreement updates</Dialog.Description>
            </div>
            <Dialog.Close asChild>
              <button type="button" className="customer-icon-button" aria-label="Close notifications">
                <X size={18} aria-hidden="true" />
              </button>
            </Dialog.Close>
          </div>

          {updates.length > 0 && (
            <div className="customer-notifications-toolbar">
              <div className="customer-notifications-tabs" role="group" aria-label="Filter notifications">
                <button type="button" aria-pressed={!unreadOnly} onClick={() => setUnreadOnly(false)}>All</button>
                <button type="button" aria-pressed={unreadOnly} onClick={() => setUnreadOnly(true)}>
                  Unread <span aria-live="polite">{unreadCount}</span>
                </button>
              </div>
              {unreadCount > 0 && (
                <button type="button" className="customer-notifications-read" onClick={() => onMarkRead(unread)}>
                  <CheckCheck size={16} aria-hidden="true" /> Mark all as read
                </button>
              )}
            </div>
          )}

          <div className="customer-notifications-body">
            {loading && updates.length === 0 ? (
              <div className="space-y-3" aria-label="Loading notifications" aria-busy="true">
                <Skeleton className="h-36 rounded-2xl" />
                <Skeleton className="h-36 rounded-2xl" />
              </div>
            ) : visibleUpdates.length > 0 ? (
              <ul className="customer-notifications-list">
                {visibleUpdates.map((update) => (
                  <li key={update.id}>
                    <QuotationUpdateCard
                      update={update}
                      unread={!readIds.has(quotationUpdateKey(update))}
                      onOpen={() => {
                        onMarkRead([update]);
                        onOpenChange(false);
                      }}
                    />
                  </li>
                ))}
              </ul>
            ) : (
              <div className="customer-notifications-empty">
                <span className="customer-empty-icon">
                  {unreadOnly ? <CheckCheck size={23} aria-hidden="true" /> : <Bell size={23} aria-hidden="true" />}
                </span>
                <h3>{unreadOnly ? 'You’re all caught up' : loadFailed ? 'Couldn’t load updates' : 'No updates yet'}</h3>
                <p>
                  {unreadOnly
                    ? 'You’ve read all your quotation updates.'
                    : loadFailed
                      ? 'Try loading your notifications again.'
                      : 'Your quotation and agreement updates will appear here.'}
                </p>
                {unreadOnly ? (
                  <button type="button" className="customer-button customer-button-secondary" onClick={() => setUnreadOnly(false)}>
                    Show all updates
                  </button>
                ) : loadFailed ? (
                  <button type="button" className="customer-button customer-button-secondary" onClick={onRetry}>Try again</button>
                ) : (
                  <Dialog.Close asChild>
                    <button type="button" className="customer-button customer-button-secondary">Done</button>
                  </Dialog.Close>
                )}
              </div>
            )}
          </div>

          {updates.length > 0 && (
            <div className="customer-notifications-footer">
              <Link to="/customer/track" className="customer-button customer-button-primary" onClick={() => onOpenChange(false)}>
                View all quotations <ArrowRight size={16} aria-hidden="true" />
              </Link>
            </div>
          )}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

function QuotationUpdateCard({ update, unread, onOpen }: { update: QuotationUpdate; unread: boolean; onOpen: () => void }) {
  const reviewAgreement = update.status === 'FINALIZED' && update.agreementStatus === 'INITIATED';
  const signedAgreement = update.status === 'FINALIZED' && update.agreementStatus === 'ACCEPTED';
  const showPrice = (update.uiStatus === 'QUOTED' || update.uiStatus === 'ACCEPTED' || update.status === 'FINALIZED')
    && update.grandTotal && update.grandTotal > 0;
  const destination = reviewAgreement || signedAgreement ? '/customer/agreement' : '/customer/track';
  const action = reviewAgreement ? 'Review agreement' : signedAgreement ? 'View agreement' : update.uiStatus === 'QUOTED' ? 'Review quote' : 'Track quotation';

  return (
    <article className="customer-notification-card" data-unread={unread}>
      <div className="customer-notification-card-top">
        <div className="customer-notification-reference">
          <span className="customer-notification-icon"><FileText size={16} aria-hidden="true" /></span>
          <div>
            <p className="customer-notification-number">
              {update.quotationNumber}
              {unread && <span className="customer-notification-new">New</span>}
            </p>
            {update.createdAt && <p className="customer-notification-date">Requested {formatUpdateDate(update.createdAt)}</p>}
          </div>
        </div>
        <span className="customer-notification-status" data-status={update.uiStatus}>{statusLabels[update.uiStatus]}</span>
      </div>

      <h3>{update.eventType}</h3>
      <div className="customer-notification-details">
        {update.eventDate && <span><CalendarDays size={14} aria-hidden="true" /> {formatUpdateDate(update.eventDate)}</span>}
        {update.guestCount ? <span><Users size={14} aria-hidden="true" /> {update.guestCount} {update.guestCount === 1 ? 'guest' : 'guests'}</span> : null}
        {update.dishCount > 0 && <span><UtensilsCrossed size={14} aria-hidden="true" /> {update.dishCount} {update.dishCount === 1 ? 'dish' : 'dishes'}</span>}
      </div>
      {update.venue && <p className="customer-notification-venue"><MapPin size={14} aria-hidden="true" /> {update.venue}</p>}

      <div className="customer-notification-card-footer">
        {showPrice && update.grandTotal ? (
          <div>
            <p className="customer-notification-price">{formatInr(update.grandTotal)}</p>
            {update.gstPercent ? <p className="customer-notification-date">Includes {update.gstPercent}% GST</p> : null}
          </div>
        ) : (
          <span className="customer-notification-date">{update.uiStatus === 'DECLINED' ? 'Request closed' : 'Quote pending'}</span>
        )}
        <Link
          to={{ pathname: destination, search: new URLSearchParams({ quotation: update.id }).toString() }}
          className="customer-button customer-button-secondary"
          onClick={onOpen}
        >
          {action} <ArrowRight size={14} aria-hidden="true" />
        </Link>
      </div>
    </article>
  );
}
