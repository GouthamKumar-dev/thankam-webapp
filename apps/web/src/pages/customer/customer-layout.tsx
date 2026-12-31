import { ArrowUpRight, Camera, FileCheck2, FileText, ShoppingBag, UserRound, UtensilsCrossed, type LucideIcon } from 'lucide-react';
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { useCustomerAccount } from './customer-account';
import { CustomerNotifications } from './customer-notifications';
import { CustomerProfile } from './customer-profile';
import './customer.css';

const tabs = [
  { to: '/customer/portal', label: 'Plan a menu', shortLabel: 'Menu', icon: UtensilsCrossed },
  { to: '/customer/track', label: 'Quotations', shortLabel: 'Quotes', icon: FileText },
  { to: '/customer/agreement', label: 'Agreements', shortLabel: 'Agreements', icon: FileCheck2 },
  { to: '/customer/gallery', label: 'Gallery', shortLabel: 'Gallery', icon: Camera },
];

type CustomerHeaderProps = {
  companyName?: string;
  logoUrl?: string;
  children?: ReactNode;
  showCart?: boolean;
  showSignIn?: boolean;
};

export function CustomerHeader({ companyName, logoUrl, children, showCart, showSignIn }: CustomerHeaderProps) {
  const headerRef = useRef<HTMLElement>(null);
  const account = useCustomerAccount();
  const [drawer, setDrawer] = useState<'notifications' | 'profile' | null>(null);
  const { pathname } = useLocation();
  const normalizedPath = pathname.replace(/\/$/, '');
  const activePath = normalizedPath === '/customer' ? '/customer/portal' : normalizedPath;

  useEffect(() => {
    if (!window.location.hash) window.scrollTo(0, 0);
  }, [pathname]);

  useLayoutEffect(() => {
    const header = headerRef.current;
    const page = header?.parentElement;
    if (!header || !page) return;

    const updateOffset = () => {
      page.style.setProperty('--customer-header-offset', `${header.getBoundingClientRect().height}px`);
    };
    const observer = new ResizeObserver(updateOffset);
    updateOffset();
    observer.observe(header);

    return () => {
      observer.disconnect();
      page.style.removeProperty('--customer-header-offset');
    };
  }, []);

  return (
    <header ref={headerRef} className="customer-header">
      <div className="customer-container customer-header-inner">
        <Link className="customer-brand" to="/" aria-label="Thankam Events website">
          <img
            src={logoUrl || '/assets/img/Thankam_Logo.png'}
            alt=""
            width="42"
            height="42"
            onError={(event) => {
              const image = event.currentTarget;
              if (image.getAttribute('src') !== '/assets/img/Thankam_Logo.png') {
                image.src = '/assets/img/Thankam_Logo.png';
              }
            }}
          />
          <span>
            <strong>{companyName || 'Thankam Events'}</strong>
            <small>Customer portal</small>
          </span>
        </Link>
        <nav className="customer-nav" aria-label="Customer portal">
          {tabs.map(({ to, label, shortLabel, icon: Icon }) => (
            <Link
              key={to}
              to={to}
              className="customer-nav-link"
              aria-label={label}
              aria-current={activePath === to ? 'page' : undefined}
            >
              <Icon aria-hidden="true" size={15} />
              <span className="customer-nav-full">{label}</span>
              <span className="customer-nav-short">{shortLabel}</span>
            </Link>
          ))}
        </nav>
        <div className="customer-header-actions">
          {showCart && (
            <Link className="customer-icon-button" to="/customer/portal?cart=1" aria-label="Open your menu">
              <ShoppingBag size={17} aria-hidden="true" />
            </Link>
          )}
          {children}
          {account.token ? (
            <>
              <CustomerNotifications
                open={drawer === 'notifications'}
                onOpenChange={(open) => {
                  setDrawer(open ? 'notifications' : null);
                  if (open) void account.refreshUpdates();
                }}
                updates={account.updates}
                readIds={account.readNotificationIds}
                loading={account.loadingUpdates}
                loadFailed={account.updateLoadFailed}
                onRetry={() => void account.refreshUpdates()}
                onMarkRead={account.markUpdatesRead}
              />
              <CustomerProfile
                open={drawer === 'profile'}
                onOpenChange={(open) => setDrawer(open ? 'profile' : null)}
                name={account.profile.name}
                phone={account.authenticatedPhone}
                email={account.profile.email}
                onSignOut={() => {
                  setDrawer(null);
                  account.signOut();
                }}
              />
            </>
          ) : showSignIn && (
            <Link className="customer-button customer-button-primary" to="/customer/login">
              <UserRound size={15} aria-hidden="true" /> Sign in
            </Link>
          )}
        </div>
      </div>
    </header>
  );
}

export function CustomerFooter({ companyName }: { companyName?: string }) {
  return (
    <footer className="customer-footer">
      <div className="customer-container customer-footer-inner">
        <span>{companyName || 'Thankam Events'} <span aria-hidden="true">·</span> Kollam, Kerala</span>
        <a href="tel:+919745684766">Contact the team <ArrowUpRight size={13} aria-hidden="true" /></a>
      </div>
    </footer>
  );
}

type CustomerIntroProps = {
  title: string;
  description: string;
  icon: LucideIcon;
  children?: ReactNode;
};

export function CustomerIntro({ title, description, icon: Icon, children }: CustomerIntroProps) {
  return (
    <section className="customer-intro">
      <div className="customer-intro-copy">
        <span className="customer-intro-icon"><Icon size={21} aria-hidden="true" /></span>
        <div>
          <h1>{title}</h1>
          <p>{description}</p>
        </div>
      </div>
      {children && <div className="customer-intro-actions">{children}</div>}
    </section>
  );
}

type CustomerEmptyProps = {
  icon: LucideIcon;
  title: string;
  description: string;
  children?: ReactNode;
};

export function CustomerEmpty({ icon: Icon, title, description, children }: CustomerEmptyProps) {
  return (
    <section className="customer-empty">
      <span className="customer-empty-icon"><Icon size={25} aria-hidden="true" /></span>
      <h2>{title}</h2>
      <p>{description}</p>
      {children && <div className="customer-empty-actions">{children}</div>}
    </section>
  );
}
