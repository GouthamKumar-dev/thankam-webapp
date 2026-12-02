import * as Dialog from '@radix-ui/react-dialog';
import { ChevronRight, FileCheck2, FileText, LogOut, Mail, Smartphone, UserRound, X } from 'lucide-react';
import { Link } from 'react-router-dom';

type CustomerProfileProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  name: string;
  phone: string;
  email: string;
  onSignOut: () => void;
};

const profileLinks = [
  { to: '/customer/track', label: 'My quotations', detail: 'View and track catering requests', icon: FileText },
  { to: '/customer/agreement', label: 'My agreements', detail: 'Review and manage event agreements', icon: FileCheck2 },
];

export function CustomerProfile({ open, onOpenChange, name, phone, email, onSignOut }: CustomerProfileProps) {
  const words = name.trim().split(/\s+/).filter(Boolean);
  const initials = words.slice(0, 2).map((word) => word[0].toUpperCase()).join('');
  const phoneLabel = /^\d{10}$/.test(phone) ? `+91 ${phone.slice(0, 5)} ${phone.slice(5)}` : phone;

  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Trigger asChild>
        <button type="button" className="customer-icon-button" aria-label="My profile">
          <UserRound size={17} aria-hidden="true" />
        </button>
      </Dialog.Trigger>
      <Dialog.Portal>
        <Dialog.Overlay className="customer-filter-overlay" />
        <Dialog.Content className="customer-profile" aria-describedby={undefined}>
          <div className="customer-notifications-header">
            <Dialog.Title>My profile</Dialog.Title>
            <Dialog.Close asChild>
              <button type="button" className="customer-icon-button" aria-label="Close profile">
                <X size={18} aria-hidden="true" />
              </button>
            </Dialog.Close>
          </div>
          <div className="customer-notifications-body customer-profile-body">
            <section className="customer-profile-card" aria-labelledby="customer-profile-name">
              <div className="customer-profile-identity">
                <span className="customer-profile-avatar" aria-hidden="true">
                  {initials || <UserRound size={27} />}
                </span>
                <h3 id="customer-profile-name">{name.trim() || 'Customer account'}</h3>
              </div>
              <dl className="customer-profile-contact">
                <div>
                  <Smartphone size={17} aria-hidden="true" />
                  <div><dt>Mobile number</dt><dd>{phoneLabel || 'Mobile number unavailable'}</dd></div>
                </div>
                <div>
                  <Mail size={17} aria-hidden="true" />
                  <div><dt>Email address</dt><dd>{email || 'Email not added'}</dd></div>
                </div>
              </dl>
            </section>
            <nav className="customer-profile-links" aria-label="Customer records">
              {profileLinks.map(({ to, label, detail, icon: Icon }) => (
                <Link key={to} to={to} onClick={() => onOpenChange(false)}>
                  <span className="customer-profile-link-icon"><Icon size={19} aria-hidden="true" /></span>
                  <span><strong>{label}</strong><small>{detail}</small></span>
                  <ChevronRight size={17} aria-hidden="true" />
                </Link>
              ))}
            </nav>
          </div>
          <div className="customer-notifications-footer">
            <button type="button" className="customer-button customer-button-secondary customer-profile-signout" onClick={onSignOut}>
              <LogOut size={16} aria-hidden="true" /> Sign out
            </button>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
