import { cn } from '@/utils/cn';

export function Badge({
  label,
  className,
}: {
  label: string;
  className?: string;
}) {
  return (
    <span
      className={cn(
        'inline-flex items-center rounded-full border border-[color:var(--workspace-gold-border,#e6cf98)] bg-[color:var(--workspace-gold-soft,#fbf4e1)] px-2.5 py-0.5 text-xs font-semibold text-[color:var(--workspace-gold-ink,#6a4c14)]',
        className,
      )}
    >
      {label}
    </span>
  );
}
