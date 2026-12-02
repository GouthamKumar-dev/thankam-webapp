import type { LucideIcon } from 'lucide-react';
import type { ReactNode } from 'react';

export function PageShell({ title, subtitle, icon: Icon, actions, overview, children }: {
  title: string;
  subtitle?: string;
  icon?: LucideIcon;
  actions?: ReactNode;
  overview?: boolean;
  children: ReactNode;
}) {
  return (
    <section className="workspace-page space-y-5" data-overview={overview}>
      <header className="workspace-page-heading">
        <div className="workspace-page-heading-main">
          {Icon && <span className="workspace-page-icon"><Icon size={24} aria-hidden="true" /></span>}
          <div>
            <h1>{title}</h1>
            {subtitle && <p>{subtitle}</p>}
          </div>
        </div>
        {actions && <div className="workspace-page-actions">{actions}</div>}
      </header>
      {children}
    </section>
  );
}
