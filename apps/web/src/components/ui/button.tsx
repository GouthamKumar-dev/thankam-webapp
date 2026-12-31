import * as React from 'react';
import { cn } from '@/utils/cn';

type ButtonVariant = 'primary' | 'outline' | 'ghost' | 'danger';

type ButtonProps = React.ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: ButtonVariant;
};

const variants: Record<ButtonVariant, string> = {
  primary:
    'bg-[color:var(--workspace-accent,#1d543e)] text-white shadow-xs hover:bg-[color:var(--workspace-accent-hover,#143d2c)] active:scale-[0.99] transition-all',
  outline:
    'border border-[color:var(--workspace-border-strong,#d3ccb8)] bg-white/95 text-[color:var(--workspace-ink,#141915)] hover:border-[color:var(--workspace-gold-border,#e6cf98)] hover:bg-[color:var(--workspace-gold-soft,#fbf4e1)]',
  ghost:
    'hover:bg-[color:var(--workspace-gold-soft,#fbf4e1)] text-[color:var(--workspace-muted,#575e56)] hover:text-[color:var(--workspace-ink,#141915)]',
  danger: 'bg-[#a63a33] text-white hover:bg-[#8d2d27]',
};

export function Button({ className, variant = 'primary', ...props }: ButtonProps) {
  return (
    <button
      className={cn(
        'inline-flex h-10 items-center justify-center gap-1.5 rounded-xl px-4 text-sm font-semibold transition-all disabled:cursor-not-allowed disabled:opacity-50',
        variants[variant],
        className,
      )}
      {...props}
    />
  );
}
