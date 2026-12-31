import { Button } from '@/components/ui/button';
import { ReactNode } from 'react';

type SectionHeaderProps = {
  title: string;
  subtitle?: string;
  actionLabel?: string;
  onAction?: () => void;
  actionIcon?: ReactNode;
};

export function SectionHeader({ title, subtitle, actionLabel, onAction, actionIcon }: SectionHeaderProps) {
  return (
    <div className="mb-4 flex flex-wrap items-center justify-between gap-3 border-b border-[color:var(--workspace-border,#e4dfd3)] pb-3">
      <div>
        <h3 className="font-serif text-xl font-bold tracking-tight text-[color:var(--workspace-ink,#141915)]">
          {title}
        </h3>
        {subtitle ? <p className="mt-0.5 text-sm text-[color:var(--workspace-muted,#575e56)]">{subtitle}</p> : null}
      </div>

      {actionLabel && onAction ? (
        <Button onClick={onAction}>
          {actionIcon}
          {actionLabel}
        </Button>
      ) : null}
    </div>
  );
}
