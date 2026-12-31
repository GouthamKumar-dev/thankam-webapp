import { cn } from '@/utils/cn';
import { ReactNode } from 'react';

export function Card({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <div
      data-ui="card"
      className={cn(
        'rounded-2xl border border-[color:var(--workspace-border,#e4dfd3)] bg-white p-5 shadow-[0_1px_3px_rgba(20,25,21,0.05)]',
        className,
      )}
    >
      {children}
    </div>
  );
}
