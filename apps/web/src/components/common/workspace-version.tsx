import { Sparkles } from 'lucide-react';
import {
  APP_VERSION_CODE,
  APP_VERSION_LABEL,
  resolveWorkspaceEnvironmentLabel,
} from '@/app/constants';

export function WorkspaceVersionPill({
  compact = false,
  tone = 'light',
  className = '',
}: {
  compact?: boolean;
  tone?: 'light' | 'dark' | 'gold';
  className?: string;
}) {
  const envLabel = resolveWorkspaceEnvironmentLabel({
    configuredEnv: import.meta.env.VITE_APP_ENV,
    mode: import.meta.env.MODE,
  });
  const fullLabel = `${APP_VERSION_LABEL} · ${envLabel}`;

  return (
    <span
      className={`workspace-version-pill ${className}`.trim()}
      data-tone={tone}
      data-compact={compact}
      title={fullLabel}
      aria-label={`Application version ${fullLabel}`}
    >
      <Sparkles size={12} aria-hidden="true" />
      <span>{compact ? APP_VERSION_CODE : APP_VERSION_LABEL}</span>
      {!compact && <em data-env={envLabel.toLowerCase()}>{envLabel}</em>}
    </span>
  );
}
