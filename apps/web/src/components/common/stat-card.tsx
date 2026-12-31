import { ReactNode } from 'react';
import { Card } from '../ui/card';

export function StatCard({ title, value, icon }: { title: string; value: string | number; icon?: ReactNode }) {
  return (
    <Card className="relative flex items-center justify-between overflow-hidden bg-gradient-to-br from-white via-[#fdfcf9] to-[#f7f4ec]">
      <span
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-0 top-0 h-[3px] bg-gradient-to-r from-[#1d543e] via-[#d5ab54] to-[#1d543e]/40"
      />
      <div className="min-w-0">
        <p className="text-xs font-bold uppercase tracking-wider text-[color:var(--workspace-muted,#575e56)]">
          {title}
        </p>
        <p className="mt-2 font-serif text-3xl font-bold tracking-tight text-[color:var(--workspace-ink,#141915)] tabular-nums">
          {value}
        </p>
      </div>
      {icon && (
        <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-[color:var(--workspace-gold-border,#e6cf98)] bg-[color:var(--workspace-gold-soft,#fbf4e1)] text-[color:var(--workspace-gold-ink,#6a4c14)] shadow-sm">
          {icon}
        </div>
      )}
    </Card>
  );
}
