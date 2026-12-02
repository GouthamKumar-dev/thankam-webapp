import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { Outlet, useNavigate } from 'react-router-dom';
import type { Socket } from 'socket.io-client';
import { toast } from 'sonner';
import { customerPortalService } from '@/features/customer-portal/customer-portal.service';
import { playNotificationSound } from '@/features/notifications/notification-sound';
import { createWorkflowSocket, type WorkflowEventPayload } from '@/features/quotations/workflow-socket';
import { toUiRequestStatus } from '@/utils/request-status';
import { quotationUpdateKey, type QuotationUpdate } from './customer-notifications';

const CUSTOMER_PORTAL_TOKEN_KEY = 'customer_portal_token';
const CUSTOMER_PORTAL_PROFILE_KEY = 'customer_portal_profile';
const CUSTOMER_PORTAL_NOTIFICATIONS_KEY = 'customer_portal_notifications';
const CUSTOMER_READ_NOTIFICATIONS_KEY = "customer_read_notification_ids";

function readCustomerReadNotificationIds(): Set<string> {
  if (typeof window === "undefined") return new Set();
  try {
    const raw = localStorage.getItem(CUSTOMER_READ_NOTIFICATIONS_KEY);
    if (!raw) return new Set();
    const parsed = JSON.parse(raw);
    return new Set(Array.isArray(parsed) ? parsed : []);
  } catch {
    return new Set();
  }
}

function writeCustomerReadNotificationIds(ids: Set<string>) {
  if (typeof window === "undefined") return;
  try {
    localStorage.setItem(CUSTOMER_READ_NOTIFICATIONS_KEY, JSON.stringify(Array.from(ids)));
  } catch {
    /* silent */
  }
}

type NotificationItem = {
  id: string;
  title: string;
  subtitle: string;
  quotationNumber?: string;
  status?: string;
  requestStatus?: string;
  eventType?: string;
  eventDate?: string;
  venue?: string;
  guestCount?: number;
  grandTotal?: number;
  agreementStatus?: string;
  createdAt?: string;
  read?: boolean;
};

type CustomerProfileData = { name: string; phone: string; email: string };
type CustomerSession = { token: string | null; profile: CustomerProfileData };
type QuotationRow = {
  id: string;
  quotationNumber: string;
  eventType?: string | null;
  eventDate?: string | null;
  venue?: string | null;
  guestCount?: number | null;
  grandTotal?: number | string | null;
  gstPercent?: number | string | null;
  status?: string | null;
  requestStatus?: string | null;
  agreementStatus?: string | null;
  createdAt?: string;
  items?: unknown[];
};

const emptySession: CustomerSession = { token: null, profile: { name: '', phone: '', email: '' } };

function readSession(): CustomerSession {
  const token = localStorage.getItem(CUSTOMER_PORTAL_TOKEN_KEY);
  if (!token) return emptySession;
  try {
    const { name, phone, email } = JSON.parse(localStorage.getItem(CUSTOMER_PORTAL_PROFILE_KEY) || '{}');
    return {
      token,
      profile: {
        name: typeof name === 'string' ? name : '',
        phone: typeof phone === 'string' ? phone : '',
        email: typeof email === 'string' ? email : '',
      },
    };
  } catch {
    return { ...emptySession, token };
  }
}

function readPersistedNotifications(): NotificationItem[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = localStorage.getItem(CUSTOMER_PORTAL_NOTIFICATIONS_KEY);
    const stored = raw ? JSON.parse(raw) : [];
    return Array.isArray(stored) ? stored : [];
  } catch {
    return [];
  }
}

function extractPhoneFromPortalToken(token: string) {
  try {
    const parts = token.split(".");
    if (parts.length < 2) return "";
    const decoded = window.atob(parts[1].replace(/-/g, "+").replace(/_/g, "/"));
    const payload = JSON.parse(decoded) as { phone?: string };
    return payload.phone ?? "";
  } catch {
    return "";
  }
}

export const customerWorkflowEvents = [
  'workflow:request.created',
  'workflow:request.updated',
  'workflow:request.status',
  'workflow:quotation.status',
  'workflow:agreement.initiated',
  'workflow:agreement.feedback',
  'quotation:statusChanged',
] as const;

type WorkflowMessage = {
  title: string;
  action: string;
  page: 'track' | 'agreement';
  tone?: 'info' | 'success';
  duration?: number;
  description: (payload: WorkflowEventPayload) => string;
};

const workflowMessages: Partial<Record<(typeof customerWorkflowEvents)[number], WorkflowMessage>> = {
  'workflow:request.created': {
    title: 'Request submitted', action: 'Track', page: 'track', tone: 'success', duration: 7000,
    description: () => 'Your catering request has been received.',
  },
  'workflow:request.updated': {
    title: 'Quotation updated', action: 'View', page: 'track', duration: 6000,
    description: () => 'Your catering quotation details have changed.',
  },
  'workflow:request.status': {
    title: 'Quotation status updated', action: 'Track', page: 'track', duration: 7000,
    description: ({ requestStatus }) => {
      if (requestStatus === 'CONVERTED') return 'Your quotation has been accepted.';
      if (requestStatus === 'CLOSED_REJECTED') return 'Your quotation is closed.';
      return 'Your quotation status has changed.';
    },
  },
  'workflow:quotation.status': {
    title: 'Quotation ready', action: 'Review quote', page: 'track', tone: 'success', duration: 8000,
    description: () => 'Your catering quotation is ready for review.',
  },
  'workflow:agreement.initiated': {
    title: 'Agreement ready', action: 'Review agreement', page: 'agreement', tone: 'success', duration: 8000,
    description: () => 'Your catering agreement is ready to review and sign.',
  },
  'workflow:agreement.feedback': {
    title: 'Agreement updated', action: 'View agreement', page: 'agreement',
    description: ({ status }) => status === 'ACCEPTED'
      ? 'Your signed agreement has been recorded.'
      : 'Your feedback has been shared with the team.',
  },
};

type CustomerAccount = CustomerSession & {
  authenticatedPhone: string;
  signIn: (token: string, profile: CustomerProfileData) => void;
  updateProfile: (profile: Partial<CustomerProfileData>) => void;
  signOut: () => void;
  socket: Socket | null;
  updates: QuotationUpdate[];
  readNotificationIds: ReadonlySet<string>;
  loadingUpdates: boolean;
  updateLoadFailed: boolean;
  refreshUpdates: () => Promise<void>;
  markUpdatesRead: (updates: QuotationUpdate[]) => void;
};

const CustomerAccountContext = createContext<CustomerAccount | null>(null);

export function useCustomerAccount() {
  const account = useContext(CustomerAccountContext);
  if (!account) throw new Error('Customer account is only available inside the customer portal.');
  return account;
}

export function CustomerAccountRoute() {
  const navigate = useNavigate();
  const [session, setSession] = useState(readSession);
  const { token, profile } = session;
  const [socket, setSocket] = useState<Socket | null>(null);
  const [notificationItems, setNotificationItems] = useState(readPersistedNotifications);
  const [liveQuotations, setLiveQuotations] = useState<QuotationRow[] | null>(null);
  const [readNotificationIds, setReadNotificationIds] = useState(readCustomerReadNotificationIds);
  const [loadingUpdates, setLoadingUpdates] = useState(false);
  const [updateLoadFailed, setUpdateLoadFailed] = useState(false);
  const requestVersion = useRef(0);

  const authenticatedPhone = useMemo(() => token ? extractPhoneFromPortalToken(token) || profile.phone : '', [token, profile.phone]);

  const signIn = (nextToken: string, nextProfile: CustomerProfileData) => {
    localStorage.setItem(CUSTOMER_PORTAL_TOKEN_KEY, nextToken);
    localStorage.setItem(CUSTOMER_PORTAL_PROFILE_KEY, JSON.stringify(nextProfile));
    setSession({ token: nextToken, profile: nextProfile });
  };

  const updateProfile = (changes: Partial<CustomerProfileData>) => {
    const nextProfile = { ...profile, ...changes };
    localStorage.setItem(CUSTOMER_PORTAL_PROFILE_KEY, JSON.stringify(nextProfile));
    setSession({ token, profile: nextProfile });
  };

  const signOut = () => {
    requestVersion.current++;
    localStorage.removeItem(CUSTOMER_PORTAL_TOKEN_KEY);
    localStorage.removeItem(CUSTOMER_PORTAL_PROFILE_KEY);
    localStorage.removeItem(CUSTOMER_PORTAL_NOTIFICATIONS_KEY);
    setSession(emptySession);
    setNotificationItems([]);
    setLiveQuotations(null);
    setLoadingUpdates(false);
    setUpdateLoadFailed(false);
    toast.success('Signed out');
  };

  const refreshUpdates = useCallback(async () => {
    if (!token) return;
    const version = ++requestVersion.current;
    setLoadingUpdates(true);
    setUpdateLoadFailed(false);
    try {
      const data = await customerPortalService.myQuotations(token);
      if (version === requestVersion.current && Array.isArray(data)) setLiveQuotations(data);
    } catch {
      if (version === requestVersion.current) setUpdateLoadFailed(true);
    } finally {
      if (version === requestVersion.current) setLoadingUpdates(false);
    }
  }, [token]);

  useEffect(() => {
    if (!token) {
      setSocket(null);
      return;
    }
    void refreshUpdates();

    const connection = createWorkflowSocket({ token });
    setSocket(connection);
    let timer: ReturnType<typeof setTimeout> | undefined;
    const queueRefresh = () => {
      clearTimeout(timer);
      timer = setTimeout(() => void refreshUpdates(), 300);
    };
    for (const event of customerWorkflowEvents) connection.on(event, queueRefresh);
    for (const [event, message] of Object.entries(workflowMessages)) {
      connection.on(event, (payload: WorkflowEventPayload) => {
        void playNotificationSound('customer');
        const path = '/customer/' + message.page;
        const search = payload.quotationId ? new URLSearchParams({ quotation: payload.quotationId }).toString() : '';
        toast[message.tone ?? 'info'](payload.quotationNumber ? message.title + ' · ' + payload.quotationNumber : message.title, {
          description: message.description(payload),
          duration: message.duration,
          action: { label: message.action, onClick: () => navigate({ pathname: path, search }) },
        });
      });
    }

    return () => {
      requestVersion.current++;
      clearTimeout(timer);
      connection.disconnect();
    };
  }, [token, refreshUpdates, navigate]);

  const updates = useMemo<QuotationUpdate[]>(() => {
    if (liveQuotations) {
      return liveQuotations.map((q) => {
        const uiSt = toUiRequestStatus(q.requestStatus || q.status);
        const grandNum = Number(q.grandTotal ?? 0);
        return {
          id: q.id,
          quotationNumber: q.quotationNumber,
          eventType: q.eventType || "Grand Catering Feast",
          eventDate: q.eventDate,
          venue: q.venue,
          guestCount: q.guestCount,
          dishCount: Array.isArray(q.items) ? q.items.length : 0,
          grandTotal: grandNum > 0 ? grandNum : undefined,
          gstPercent: Number(q.gstPercent) || undefined,
          status: q.status,
          requestStatus: q.requestStatus,
          uiStatus: uiSt,
          agreementStatus: q.agreementStatus,
          createdAt: q.createdAt,
        };
      });
    }

    return notificationItems.map((n) => {
      const titleMatch = n.title?.match(/(Q-\d{4}-\d+)(?:\s*-\s*(\w+))?/);
      const qNum = n.quotationNumber || titleMatch?.[1] || "Quotation";
      const rawStatus = n.status || n.requestStatus || titleMatch?.[2] || "REQUESTED";
      const uiSt = toUiRequestStatus(rawStatus);

      let evType = n.eventType;
      let evDate = n.eventDate;
      if ((!evType || !evDate) && n.subtitle) {
        const parts = n.subtitle.split("•").map((s) => s.trim());
        if (parts.length >= 2) {
          evType = evType || parts[0];
          evDate = evDate || parts[1];
        } else {
          evType = evType || n.subtitle;
        }
      }

      return {
        id: n.id,
        quotationNumber: qNum,
        eventType: evType || "Grand Catering Feast",
        eventDate: evDate,
        venue: n.venue,
        guestCount: n.guestCount,
        dishCount: 0,
        grandTotal: n.grandTotal,
        status: rawStatus,
        requestStatus: rawStatus,
        uiStatus: uiSt,
        agreementStatus: n.agreementStatus,
        createdAt: n.createdAt,
      };
    });
  }, [liveQuotations, notificationItems]);

  const markUpdatesRead = (items: QuotationUpdate[]) => {
    setReadNotificationIds((previous) => {
      const next = new Set(previous);
      for (const update of items) next.add(quotationUpdateKey(update));
      writeCustomerReadNotificationIds(next);
      return next;
    });
  };

  return (
    <CustomerAccountContext.Provider value={{
      ...session, authenticatedPhone, signIn, updateProfile, signOut, socket, updates, readNotificationIds,
      loadingUpdates, updateLoadFailed, refreshUpdates, markUpdatesRead,
    }}>
      <Outlet />
    </CustomerAccountContext.Provider>
  );
}
