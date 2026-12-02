import { ArrowLeft, ArrowUpRight, Eye, EyeOff } from 'lucide-react';
import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';

export function WorkspaceAuthLayout({ title, description, children, recovery = false }: {
  title: string;
  description: string;
  children: ReactNode;
  recovery?: boolean;
}) {
  return (
    <div className="admin-auth">
      <main className="admin-auth-main">
        <header className="admin-auth-header">
          <Link to="/" className="admin-auth-brand">
            <img src="/assets/img/Thankam_Logo.png" alt="" width="42" height="42" />
            <span><strong>Thankam Events</strong><small>Team workspace</small></span>
          </Link>
          {!recovery && <Link to="/" className="admin-auth-site">Website <ArrowUpRight size={15} aria-hidden="true" /></Link>}
        </header>
        <section className="admin-auth-panel" aria-labelledby="admin-auth-title">
          {recovery && <Link to="/login" className="admin-auth-back"><ArrowLeft size={15} aria-hidden="true" /> Back to sign in</Link>}
          <div className="admin-auth-intro">
            <h1 id="admin-auth-title">{title}</h1>
            <p>{description}</p>
          </div>
          {children}
        </section>
      </main>
      <aside className="admin-auth-photo" aria-hidden="true">
        <div><span>Catering &amp; events</span><strong>Kollam, Kerala</strong></div>
      </aside>
    </div>
  );
}

export function PasswordVisibilityButton({ visible, onToggle, label = 'password' }: {
  visible: boolean;
  onToggle: () => void;
  label?: string;
}) {
  return (
    <button
      type="button"
      className="admin-auth-visibility"
      aria-label={(visible ? 'Hide ' : 'Show ') + label}
      onClick={onToggle}
    >
      {visible ? <EyeOff size={18} aria-hidden="true" /> : <Eye size={18} aria-hidden="true" />}
    </button>
  );
}
