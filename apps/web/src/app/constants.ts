export const APP_NAME = 'Thankam Events Management';
export const WEBSITE_URL = 'https://thankamevents.in';
export const ADMIN_URL = 'https://thankamevents.in/admin';

export const APP_VERSION_CODE = 'v2.0';
export const APP_VERSION_NAME = 'Heritage';
export const APP_VERSION_LABEL = `${APP_VERSION_CODE} — ${APP_VERSION_NAME}`;

export function resolveWorkspaceEnvironmentLabel(options?: {
  configuredEnv?: string;
  hostname?: string;
  mode?: string;
}): 'Staging' | 'Local' | 'Production' {
  const configured = options?.configuredEnv?.trim().toLowerCase();
  if (configured === 'staging') return 'Staging';
  if (configured === 'production' || configured === 'prod') return 'Production';
  if (configured === 'local' || configured === 'development' || configured === 'dev') return 'Local';

  const rawHost =
    options?.hostname ??
    (typeof window !== 'undefined' ? window.location?.hostname : undefined);
  if (rawHost) {
    const host = rawHost.toLowerCase();
    if (host.startsWith('staging.')) return 'Staging';
    if (host === 'localhost' || host === '127.0.0.1' || host.endsWith('.local')) return 'Local';
    return 'Production';
  }

  return options?.mode === 'production' ? 'Production' : 'Local';
}
