import {
  Bell,
  Camera,
  CheckCheck,
  ChevronDown,
  ArrowUpRight,
  PanelLeftClose,
  PanelLeftOpen,
  ClipboardList,
  Clock3,
  FileText,
  Gauge,
  Image,
  Layers3,
  LayoutDashboard,
  LogOut,
  Menu,
  MessageSquare,
  Settings,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import * as Dialog from '@radix-ui/react-dialog';
import * as DropdownMenu from '@radix-ui/react-dropdown-menu';
import { toast } from 'sonner';

import { useAppDispatch, useAppSelector } from '@/hooks/store';
import {
  APP_VERSION_LABEL,
  resolveWorkspaceEnvironmentLabel,
} from '@/app/constants';
import { WorkspaceVersionPill } from '@/components/common/workspace-version';
import './admin-workspace.css';
import { logoutThunk } from '@/store/slices/auth.slice';

import {
  createWorkflowSocket,
  type WorkflowEventPayload,
} from '@/features/quotations/workflow-socket';

import { playNotificationSound } from '@/features/notifications/notification-sound';

import {
  AdminNotificationItem,
  readAdminNotifications,
  writeAdminNotifications,
} from '@/features/notifications/admin-notifications';

import { settingsService } from '@/features/settings/settings.service';
import { toMediaUrl } from '@/utils/media-url';

type SidebarLink = {
  label: string;
  to: string;
  icon: typeof LayoutDashboard;
  children?: SidebarLink[];
};

type SidebarSection = {
  title: string;
  links: SidebarLink[];
};

const adminSections: SidebarSection[] = [
  {
    title: 'Operations',
    links: [
      { label: 'Dashboard', to: '/admin/dashboard', icon: LayoutDashboard },
      { label: 'Customer Requests', to: '/admin/customer-requests', icon: Gauge },
      { label: 'Quotations', to: '/admin/quotations', icon: FileText },
      { label: 'Notifications', to: '/admin/notifications', icon: Bell },
    ],
  },
  {
    title: 'Catalog',
    links: [
      { label: 'Categories', to: '/admin/categories', icon: Layers3 },
      { label: 'Menus', to: '/admin/menus', icon: ClipboardList },
      {
        label: 'Event Media',
        to: '/admin/event-media/gallery',
        icon: Camera,
        children: [
          { label: 'Gallery', to: '/admin/event-media/gallery', icon: Image },
          { label: 'Testimonials', to: '/admin/event-media/testimonials', icon: MessageSquare },
        ],
      },
    ],
  },
  {
    title: 'Administration',
    links: [
      { label: 'Users', to: '/admin/users', icon: Users },
      { label: 'Settings', to: '/admin/settings', icon: Settings },
    ],
  },
];

const staffSections: SidebarSection[] = [
  {
    title: 'Workspace',
    links: [
      { label: 'Dashboard', to: '/staff/dashboard', icon: LayoutDashboard },
      { label: 'Event Photos', to: '/staff/gallery', icon: Image },
    ],
  },
];

const DASHBOARD_SIDEBAR_COLLAPSED_KEY = 'dashboard_sidebar_collapsed';

type CompanyBranding = {
  name: string;
  logoName: string;
  logoUrl: string;
  faviconUrl: string;
  tagline: string;
};

const defaultCompanyBranding: CompanyBranding = {
  name: 'Thankam Events',
  logoName: 'Thankam Events',
  logoUrl: '/assets/img/Thankam_Logo.png',
  faviconUrl: '/assets/img/favicon.png',
  tagline: 'Celebrations Crafted • Kollam',
};

export function DashboardLayout() {
  const { user, accessToken } = useAppSelector((s) => s.auth);
  const dispatch = useAppDispatch();

  const isAdmin = user?.role === 'ADMIN';
  const sidebarSections = isAdmin ? adminSections : staffSections;
  const home = isAdmin ? '/admin/dashboard' : '/staff/dashboard';
  const navigate = useNavigate();
  const location = useLocation();

  const [isSidebarCollapsed, setIsSidebarCollapsed] = useState(() => localStorage.getItem(DASHBOARD_SIDEBAR_COLLAPSED_KEY) === '1');
  const [isNavDrawerOpen, setIsNavDrawerOpen] = useState(false);
  const [isEventMediaExpanded, setIsEventMediaExpanded] = useState(false);

  const [branding, setBranding] = useState<CompanyBranding>(defaultCompanyBranding);
  const [notificationOpen, setNotificationOpen] = useState(false);
  const [notificationItems, setNotificationItems] = useState<AdminNotificationItem[]>(() =>
    readAdminNotifications(),
  );
  const [socketStatus, setSocketStatus] = useState<
    'idle' | 'connecting' | 'connected' | 'disconnected'
  >('idle');

  const unreadCount = useMemo(
    () => notificationItems.filter((item) => !item.read).length,
    [notificationItems],
  );

  const markAllNotificationsRead = () => {
    setNotificationItems((prev) => {
      const updated = prev.map((item) => ({ ...item, read: true }));
      writeAdminNotifications(updated);
      if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('thankam:admin-notifications-updated'));
      }
      return updated;
    });
  };

  const clearNotifications = () => {
    setNotificationItems([]);
    writeAdminNotifications([]);
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('thankam:admin-notifications-updated'));
    }
  };

  const markNotificationRead = (id: string) => {
    setNotificationItems((prev) => {
      const updated = prev.map((item) => (item.id === id ? { ...item, read: true } : item));
      writeAdminNotifications(updated);
      if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('thankam:admin-notifications-updated'));
      }
      return updated;
    });
  };

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const handleSync = () => {
      setNotificationItems(readAdminNotifications());
    };
    window.addEventListener('storage', handleSync);
    window.addEventListener('thankam:admin-notifications-updated', handleSync);
    return () => {
      window.removeEventListener('storage', handleSync);
      window.removeEventListener('thankam:admin-notifications-updated', handleSync);
    };
  }, []);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    localStorage.setItem(DASHBOARD_SIDEBAR_COLLAPSED_KEY, isSidebarCollapsed ? '1' : '0');
  }, [isSidebarCollapsed]);

  useEffect(() => {
    if (location.pathname.startsWith('/admin/event-media')) {
      setIsEventMediaExpanded(true);
    }
  }, [location.pathname]);

  useEffect(() => {
    let active = true;
    const loadBranding = () => {
      void settingsService
        .list()
        .then((rows) => {
          if (!active) return;
          const company = rows.find((row) => row.key === 'company');
          const value = company?.value ?? {};
          setBranding({
            name: String(value.name || 'Thankam Events'),
            logoName: String(value.logoName || 'Thankam Events'),
            logoUrl: toMediaUrl(String(value.logoUrl ?? '')) || '/assets/img/Thankam_Logo.png',
            faviconUrl: toMediaUrl(String(value.faviconUrl ?? '')) || '/assets/img/favicon.png',
            tagline: String(value.tagline || 'Celebrations Crafted • Kollam'),
          });
        })
        .catch(() => {
          if (!active) return;
          setBranding(defaultCompanyBranding);
        });
    };

    loadBranding();
    window.addEventListener('thankam:settings-updated', loadBranding);

    return () => {
      active = false;
      window.removeEventListener('thankam:settings-updated', loadBranding);
    };
  }, []);

  useEffect(() => {
    if (typeof document === 'undefined') return;
    if (branding.name) {
      document.title = `${branding.name} | Admin`;
    }
    if (!branding.faviconUrl) return;
    const existing = document.querySelector<HTMLLinkElement>('link[rel="icon"]');
    if (existing) {
      existing.href = branding.faviconUrl;
      return;
    }
    const link = document.createElement('link');
    link.rel = 'icon';
    link.href = branding.faviconUrl;
    document.head.appendChild(link);
  }, [branding.faviconUrl, branding.name]);

  const isInitialMount = useRef(true);
  useEffect(() => {
    if (isInitialMount.current) {
      isInitialMount.current = false;
      return;
    }
    writeAdminNotifications(notificationItems);
  }, [notificationItems]);

  useEffect(() => {
    if (!accessToken) return;
    setSocketStatus('connecting');
    const socket = createWorkflowSocket({ token: accessToken });
    const lastPushedMap = new Map<string, number>();

    const pushNotification = (
      title: string,
      subtitle: string,
      quotationId?: string,
      quotationNumber?: string,
    ) => {
      const dedupKey = `${title}:${quotationId || quotationNumber || ''}`;
      const now = Date.now();
      const lastTime = lastPushedMap.get(dedupKey) || 0;
      if (now - lastTime < 15000) {
        // Suppress duplicate notification
        return;
      }
      lastPushedMap.set(dedupKey, now);

      setNotificationItems((prev) => {
        const isDuplicate = prev.some((item) => {
          const sameTitle = item.title === title;
          const sameQuote =
            (quotationNumber && item.quotationNumber === quotationNumber) ||
            (quotationId && item.quotationId === quotationId);
          const timeDiff = Math.abs(new Date(item.createdAt).getTime() - now);
          return sameTitle && (sameQuote || (!quotationNumber && !item.quotationNumber)) && timeDiff < 30000;
        });
        if (isDuplicate) return prev;

        const next = [
          {
            id: `${now}-${Math.random().toString(36).slice(2, 8)}`,
            title,
            subtitle,
            quotationId,
            quotationNumber,
            createdAt: new Date().toISOString(),
            read: false,
          },
          ...prev,
        ];
        writeAdminNotifications(next);
        if (typeof window !== 'undefined') {
          window.dispatchEvent(new CustomEvent('thankam:admin-notifications-updated'));
        }
        return next;
      });

      if (
        typeof window !== 'undefined' &&
        localStorage.getItem('admin_notifications_sound_muted') !== 'true'
      ) {
        void playNotificationSound('admin');
      }

      toast.info(title, {
        description: subtitle,
        duration: 8000,
        action:
          quotationId || quotationNumber
            ? {
                label: 'View',
                onClick: () => {
                  navigate(resolveNotificationRoute(title, quotationId));
                },
              }
            : undefined,
      });
    };

    socket.on('connect', () => setSocketStatus('connected'));
    socket.on('disconnect', () => setSocketStatus('disconnected'));
    socket.on('connect_error', () => setSocketStatus('disconnected'));

    const withTime = (text: string) =>
      `${text} | ${new Date().toLocaleTimeString('en-IN', {
        hour: '2-digit',
        minute: '2-digit',
      })}`;

    const broadcastEvent = (event: string, payload: WorkflowEventPayload) => {
      if (typeof window !== 'undefined') {
        window.dispatchEvent(
          new CustomEvent('thankam:quotation-event', { detail: { event, payload } }),
        );
      }
    };

    socket.on('workflow:request.created', (payload: WorkflowEventPayload) => {
      broadcastEvent('workflow:request.created', payload);
      pushNotification(
        `New Request: ${payload.quotationNumber}`,
        withTime('Customer submitted a new quotation request'),
        payload.quotationId,
        payload.quotationNumber,
      );
    });

    socket.on('workflow:request.updated', (payload: WorkflowEventPayload) => {
      broadcastEvent('workflow:request.updated', payload);
      pushNotification(
        `Request Updated: ${payload.quotationNumber}`,
        withTime('Customer edited their quotation request'),
        payload.quotationId,
        payload.quotationNumber,
      );
    });

    socket.on('workflow:request.status', (payload: WorkflowEventPayload) => {
      broadcastEvent('workflow:request.status', payload);
      const statusLabel =
        payload.requestStatus === 'CONVERTED'
          ? 'Customer accepted the quote'
          : payload.requestStatus === 'CLOSED_REJECTED'
            ? 'Customer declined the quote'
            : payload.requestStatus === 'CONTACTED'
              ? 'Customer marked as interested'
              : `Status changed to ${payload.requestStatus ?? 'unknown'}`;
      pushNotification(
        `Customer Response: ${payload.quotationNumber}`,
        withTime(statusLabel),
        payload.quotationId,
        payload.quotationNumber,
      );
    });

    socket.on('workflow:quotation.status', (payload: WorkflowEventPayload) => {
      broadcastEvent('workflow:quotation.status', payload);
      pushNotification(
        `Quotation Status: ${payload.quotationNumber}`,
        withTime(`Status updated to ${payload.status || 'Active'}`),
        payload.quotationId,
        payload.quotationNumber,
      );
    });

    socket.on('workflow:agreement.initiated', (payload: WorkflowEventPayload) => {
      broadcastEvent('workflow:agreement.initiated', payload);
      pushNotification(
        `Agreement Sent: ${payload.quotationNumber}`,
        withTime('Catering agreement created and awaiting customer review'),
        payload.quotationId,
        payload.quotationNumber,
      );
    });

    socket.on('workflow:agreement.feedback', (payload: WorkflowEventPayload) => {
      broadcastEvent('workflow:agreement.feedback', payload);
      const action = payload.status === 'ACCEPTED' ? 'accepted' : 'rejected';
      pushNotification(
        `Agreement ${payload.status === 'ACCEPTED' ? 'Accepted' : 'Rejected'}: ${payload.quotationNumber}`,
        withTime(`Customer ${action} the agreement`),
        payload.quotationId,
        payload.quotationNumber,
      );
    });

    socket.on('workflow:customer.interested', (payload: WorkflowEventPayload) => {
      broadcastEvent('workflow:customer.interested', payload);
      pushNotification(
        `Interested: ${payload.quotationNumber}`,
        withTime('Customer expressed interest — follow up needed'),
        payload.quotationId,
        payload.quotationNumber,
      );
    });

    socket.on('workflow:customer.otpVerified', (payload: WorkflowEventPayload) => {
      broadcastEvent('workflow:customer.otpVerified', payload);
      if (!payload.existingCustomer) {
        pushNotification(
          'New Customer Registered',
          withTime(`+${payload.customerPhone ?? 'unknown'} just created an account`),
          undefined,
          undefined,
        );
      }
    });

    return () => {
      socket.disconnect();
      setSocketStatus('disconnected');
    };
  }, [accessToken]);

  const activeSection = sidebarSections.find(({ links }) => links.some((link) =>
    link.to === location.pathname || link.children?.some((child) => child.to === location.pathname),
  ));
  const activeLink = activeSection?.links.find((link) =>
    link.to === location.pathname || link.children?.some((child) => child.to === location.pathname),
  );
  const childLink = activeLink?.children?.find((child) => child.to === location.pathname);
  const initials = user?.name?.trim().split(/\s+/).slice(0, 2).map((word) => word[0]).join('').toUpperCase() || (isAdmin ? 'AD' : 'ST');

  const signOut = async () => {
    await dispatch(logoutThunk());
    navigate('/login', { replace: true });
  };

  const navigation = {
    sections: sidebarSections, activePath: location.pathname, expanded: isEventMediaExpanded,
    onToggleGroup: () => setIsEventMediaExpanded((previous) => !previous),
  };

  return (
    <div className="admin-workspace">
      <aside className="workspace-sidebar" data-collapsed={isSidebarCollapsed}>
        <WorkspaceBrand home={home} branding={branding} isAdmin={isAdmin} collapsed={isSidebarCollapsed} />
        <WorkspaceNavigation {...navigation} collapsed={isSidebarCollapsed} />
        <div className="workspace-sidebar-footer">
          <WorkspaceVersionPill tone="dark" compact={isSidebarCollapsed} />
          <Link to="/" className="workspace-nav-link" aria-label="View public website" title={isSidebarCollapsed ? 'View public website' : undefined}>
            <ArrowUpRight size={18} aria-hidden="true" />
            {!isSidebarCollapsed && <span>View website</span>}
          </Link>
        </div>
      </aside>

      <div className="workspace-frame">
        <header className="workspace-header">
          <div className="workspace-header-start">
            <button
              type="button"
              className="workspace-icon-button workspace-collapse-button"
              aria-label={isSidebarCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
              onClick={() => setIsSidebarCollapsed((previous) => !previous)}
            >
              {isSidebarCollapsed ? <PanelLeftOpen size={19} /> : <PanelLeftClose size={19} />}
            </button>
            <Dialog.Root open={isNavDrawerOpen} onOpenChange={setIsNavDrawerOpen}>
              <Dialog.Trigger asChild>
                <button className="workspace-icon-button workspace-mobile-toggle" type="button" aria-label="Open navigation">
                  <Menu size={20} aria-hidden="true" />
                </button>
              </Dialog.Trigger>
              <Dialog.Portal>
                <Dialog.Overlay className="workspace-overlay" />
                <Dialog.Content className="workspace-nav-drawer" aria-describedby={undefined}>
                  <Dialog.Title className="sr-only">Workspace navigation</Dialog.Title>
                  <div className="workspace-drawer-brand">
                    <WorkspaceBrand home={home} branding={branding} isAdmin={isAdmin} onNavigate={() => setIsNavDrawerOpen(false)} />
                    <Dialog.Close className="workspace-icon-button" aria-label="Close navigation"><X size={19} /></Dialog.Close>
                  </div>
                  <WorkspaceNavigation {...navigation} onNavigate={() => setIsNavDrawerOpen(false)} />
                  <div className="workspace-sidebar-footer">
                    <WorkspaceVersionPill tone="dark" />
                    <Link to="/" className="workspace-nav-link"><ArrowUpRight size={18} /> View website</Link>
                    <button type="button" className="workspace-nav-link" onClick={() => void signOut()}><LogOut size={18} /> Sign out</button>
                  </div>
                </Dialog.Content>
              </Dialog.Portal>
            </Dialog.Root>
            <nav className="workspace-path" aria-label="Current section">
              {activeSection && <span>{activeSection.title}</span>}
              <strong aria-current="page">{childLink?.label || activeLink?.label || 'Workspace'}</strong>
            </nav>
          </div>
          <div className="workspace-header-end">
            <WorkspaceVersionPill tone="light" className="workspace-header-version" />
            {isAdmin && (
              <div className="workspace-live" data-connected={socketStatus === 'connected'} title="Live update connection">
                <i aria-hidden="true" />
                {socketStatus === 'connected' ? 'Live updates' : socketStatus === 'connecting' ? 'Connecting' : 'Updates offline'}
              </div>
            )}
            <Dialog.Root open={notificationOpen} onOpenChange={setNotificationOpen}>
              <Dialog.Trigger asChild>
                <button className="workspace-icon-button workspace-bell" type="button" aria-label={unreadCount ? 'Notifications, ' + unreadCount + ' unread' : 'Notifications'}>
                  <Bell size={18} aria-hidden="true" />
                  {unreadCount > 0 && <span aria-hidden="true">{unreadCount > 99 ? '99+' : unreadCount}</span>}
                </button>
              </Dialog.Trigger>
              <Dialog.Portal>
                <Dialog.Overlay className="workspace-overlay" />
                <Dialog.Content className="workspace-notice-drawer">
                  <div className="workspace-notice-heading">
                    <div>
                      <Dialog.Title>Notifications</Dialog.Title>
                      <Dialog.Description>Updates to requests, quotations, and agreements.</Dialog.Description>
                    </div>
                    <Dialog.Close className="workspace-icon-button" aria-label="Close notifications"><X size={18} /></Dialog.Close>
                  </div>
                  <div className="workspace-notice-toolbar">
                    <strong>{unreadCount} unread</strong>
                    <div>
                      <button type="button" className="workspace-action workspace-action-secondary" onClick={markAllNotificationsRead} disabled={!unreadCount}>
                        <CheckCheck size={15} /> Mark all read
                      </button>
                      <button type="button" className="workspace-icon-button" onClick={clearNotifications} disabled={!notificationItems.length} aria-label="Clear notifications" title="Clear notifications">
                        <Trash2 size={16} />
                      </button>
                    </div>
                  </div>
                  <div className="workspace-notice-list">
                    {notificationItems.length === 0 ? (
                      <div className="workspace-notice-empty"><Bell size={23} aria-hidden="true" /><p>No notifications yet.</p></div>
                    ) : notificationItems.map((item) => (
                      <button key={item.id} type="button" className="workspace-notice" data-unread={!item.read} onClick={() => {
                        markNotificationRead(item.id);
                        setNotificationOpen(false);
                        if (isAdmin) navigate(resolveNotificationRoute(item.title, item.quotationId));
                      }}>
                        <strong>{item.title}</strong>
                        <span>{item.subtitle}</span>
                        <small><Clock3 size={12} aria-hidden="true" /> {new Date(item.createdAt).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' })}</small>
                      </button>
                    ))}
                  </div>
                  {isAdmin && (
                    <div className="workspace-notice-footer">
                      <Link to="/admin/notifications" className="workspace-action" onClick={() => setNotificationOpen(false)}>View all notifications <ArrowUpRight size={15} /></Link>
                    </div>
                  )}
                </Dialog.Content>
              </Dialog.Portal>
            </Dialog.Root>
            <DropdownMenu.Root>
              <DropdownMenu.Trigger className="workspace-account" aria-label="Account menu">
                <span className="workspace-avatar" aria-hidden="true">{initials}</span>
                <span className="workspace-account-label"><strong>{user?.name || 'Account'}</strong><small>{isAdmin ? 'Administrator' : 'Staff'}</small></span>
                <ChevronDown size={15} aria-hidden="true" />
              </DropdownMenu.Trigger>
              <DropdownMenu.Portal>
                <DropdownMenu.Content className="workspace-account-menu" sideOffset={8} align="end" collisionPadding={12}>
                  <DropdownMenu.Label className="workspace-account-details">
                    <strong>{user?.name || 'Account'}</strong>
                    {user?.email && <span>{user.email}</span>}
                    <div className="workspace-account-version">
                      <span>{APP_VERSION_LABEL}</span>
                      <span>
                        {resolveWorkspaceEnvironmentLabel({
                          configuredEnv: import.meta.env.VITE_APP_ENV,
                          mode: import.meta.env.MODE,
                        })}
                      </span>
                    </div>
                  </DropdownMenu.Label>
                  {isAdmin && (
                    <DropdownMenu.Item onSelect={() => navigate('/admin/settings')}>
                      <Settings size={16} aria-hidden="true" /> Account settings
                    </DropdownMenu.Item>
                  )}
                  <DropdownMenu.Item onSelect={() => void signOut()}><LogOut size={16} /> Sign out</DropdownMenu.Item>
                </DropdownMenu.Content>
              </DropdownMenu.Portal>
            </DropdownMenu.Root>
          </div>
        </header>
        <main className="workspace-main" key={location.pathname}>
          <div className="workspace-content"><Outlet /></div>
        </main>
      </div>
    </div>
  );
}

function WorkspaceBrand({ home, branding, isAdmin, collapsed, onNavigate }: {
  home: string;
  branding: CompanyBranding;
  isAdmin: boolean;
  collapsed?: boolean;
  onNavigate?: () => void;
}) {
  return (
    <Link to={home} className="workspace-brand" aria-label={branding.name + ' dashboard'} onClick={onNavigate}>
      <img src={branding.logoUrl} alt="" width="42" height="42" onError={(event) => {
        const image = event.currentTarget;
        if (image.getAttribute('src') !== '/assets/img/Thankam_Logo.png') image.src = '/assets/img/Thankam_Logo.png';
      }} />
      {!collapsed && <span><strong>{branding.name}</strong><small>{isAdmin ? 'Admin workspace' : 'Staff workspace'}</small></span>}
    </Link>
  );
}

function WorkspaceNavigation({ sections, activePath, collapsed, expanded, onToggleGroup, onNavigate }: {
  sections: SidebarSection[];
  activePath: string;
  collapsed?: boolean;
  expanded: boolean;
  onToggleGroup: () => void;
  onNavigate?: () => void;
}) {
  return (
    <nav className="workspace-navigation" aria-label="Workspace">
      {sections.map((section) => (
        <div key={section.title} className="workspace-nav-group">
          {!collapsed && <p>{section.title}</p>}
          {section.links.map(({ label, to, icon: Icon, children }) => {
            const activeChild = children?.find((child) => child.to === activePath);
            return children && !collapsed ? (
              <div key={to} className="workspace-nav-branch">
                <button type="button" className="workspace-nav-link" aria-expanded={expanded} data-active={Boolean(activeChild)} onClick={onToggleGroup}>
                  <Icon size={18} aria-hidden="true" /> <span>{label}</span> <ChevronDown size={15} aria-hidden="true" />
                </button>
                {expanded && (
                  <div className="workspace-nav-children">
                    {children.map((child) => (
                      <NavLink key={child.to} to={child.to} onClick={onNavigate}>{child.label}</NavLink>
                    ))}
                  </div>
                )}
              </div>
            ) : (
              <NavLink
                key={to}
                to={activeChild?.to || to}
                end
                className="workspace-nav-link"
                title={collapsed ? label : undefined}
                aria-label={label}
                onClick={onNavigate}
              >
                <Icon size={18} aria-hidden="true" />
                {!collapsed && <span>{label}</span>}
              </NavLink>
            );
          })}
        </div>
      ))}
    </nav>
  );
}

function resolveNotificationRoute(title: string, quotationId?: string): string {
  const t = title.toLowerCase();
  if (
    t.startsWith('new request') ||
    t.startsWith('request updated') ||
    t.startsWith('customer response') ||
    t.startsWith('interested:') ||
    t.startsWith('agreement') ||
    t.startsWith('new customer') ||
    quotationId
  ) {
    return '/admin/customer-requests';
  }
  return '/admin/notifications';
}
