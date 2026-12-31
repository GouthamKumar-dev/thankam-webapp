export interface CorsOriginConfig {
  readonly strictDeployment: boolean;
  readonly allowLocalDevExceptions: boolean;
  readonly allowedOrigins: ReadonlySet<string>;
}

const LOCAL_DEV_ORIGIN_REGEX =
  /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i;
const LAN_DEV_ORIGIN_REGEX =
  /^https?:\/\/(?:192\.168\.\d{1,3}\.\d{1,3}|10\.\d{1,3}\.\d{1,3}\.\d{1,3}|172\.(?:1[6-9]|2\d|3[0-1])\.\d{1,3}\.\d{1,3})(:\d+)?$/i;

export function isLocalOrPrivateHost(hostname: string): boolean {
  const host = hostname.toLowerCase();
  if (
    host === 'localhost' ||
    host === '127.0.0.1' ||
    host === '::1' ||
    host === '[::1]'
  ) {
    return true;
  }
  return (
    /^10\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(host) ||
    /^192\.168\.\d{1,3}\.\d{1,3}$/.test(host) ||
    /^172\.(1[6-9]|2\d|3[0-1])\.\d{1,3}\.\d{1,3}$/.test(host)
  );
}

export function isLocalDevOrigin(origin: string): boolean {
  return (
    LOCAL_DEV_ORIGIN_REGEX.test(origin) || LAN_DEV_ORIGIN_REGEX.test(origin)
  );
}

export function isStrictDeploymentMode(
  env: Record<string, string | undefined> = process.env,
): boolean {
  const nodeEnv = (env.NODE_ENV ?? '').trim().toLowerCase();
  return (
    nodeEnv === 'production' ||
    nodeEnv === 'staging' ||
    env.STRICT_CORS_ORIGINS === 'true'
  );
}

export function parseAllowedCorsOrigins(
  env: Record<string, string | undefined> = process.env,
): CorsOriginConfig {
  const strictDeployment = isStrictDeploymentMode(env);
  const rawList = env.FRONTEND_URLS ?? env.FRONTEND_URL ?? '';
  const entries = rawList
    .split(',')
    .map((v) => v.trim())
    .filter(Boolean);

  if (strictDeployment && entries.length === 0) {
    throw new Error(
      'Production/staging CORS configuration error: FRONTEND_URLS or FRONTEND_URL must explicitly list at least one HTTPS origin.',
    );
  }

  const normalizedEntries =
    entries.length > 0 ? entries : ['http://localhost:5173'];
  const allowedOrigins = new Set<string>();

  for (const rawEntry of normalizedEntries) {
    if (/\s/.test(rawEntry) || rawEntry.includes('*')) {
      throw new Error(
        `Invalid CORS origin "${rawEntry}": wildcards and whitespace are prohibited.`,
      );
    }

    let parsed: URL;
    try {
      parsed = new URL(rawEntry);
    } catch {
      throw new Error(`Malformed CORS origin "${rawEntry}".`);
    }

    if (
      parsed.username ||
      parsed.password ||
      (parsed.pathname !== '/' && parsed.pathname !== '') ||
      parsed.search ||
      parsed.hash ||
      rawEntry.endsWith('/')
    ) {
      throw new Error(
        `Invalid CORS origin "${rawEntry}": specify bare scheme + host (+ optional port) without path, query, hash, or trailing slash.`,
      );
    }

    if (strictDeployment) {
      if (parsed.protocol !== 'https:') {
        throw new Error(
          `Insecure CORS origin "${rawEntry}": production/staging origins must use HTTPS.`,
        );
      }
      if (isLocalOrPrivateHost(parsed.hostname)) {
        throw new Error(
          `Invalid production/staging CORS origin "${rawEntry}": localhost and private LAN addresses are not permitted.`,
        );
      }
    } else if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      throw new Error(`Unsupported CORS origin scheme in "${rawEntry}".`);
    }

    allowedOrigins.add(parsed.origin);
  }

  const allowLocalDevExceptions =
    !strictDeployment && env.ALLOW_LOCAL_CORS_EXCEPTIONS !== 'false';

  return {
    strictDeployment,
    allowLocalDevExceptions,
    allowedOrigins,
  };
}

export function isAllowedCorsOrigin(
  origin: string | undefined,
  config: CorsOriginConfig,
): boolean {
  if (!origin) {
    return true;
  }
  const trimmed = origin.trim();
  if (!trimmed || trimmed === 'null' || trimmed.includes('*')) {
    return false;
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return false;
  }

  // Exact origin comparison prevents deceptive subdomains, wrong ports, and scheme downgrade
  if (parsed.origin !== trimmed) {
    return false;
  }

  if (config.allowedOrigins.has(parsed.origin)) {
    return true;
  }

  if (config.allowLocalDevExceptions && isLocalDevOrigin(parsed.origin)) {
    return true;
  }

  return false;
}

export function isAllowedSocketHandshakeOrigin(
  origin: string | undefined,
  config: CorsOriginConfig,
): boolean {
  if (!origin) {
    // Browser WebSocket / polling clients always send Origin; reject missing Origin in strict deployment modes
    return !config.strictDeployment;
  }
  return isAllowedCorsOrigin(origin, config);
}

export function createCorsOriginCallback(
  envProvider: () => Record<string, string | undefined> = () => process.env,
) {
  return (
    origin: string | undefined,
    callback: (err: Error | null, allow?: boolean) => void,
  ) => {
    try {
      const config = parseAllowedCorsOrigins(envProvider());
      callback(null, isAllowedCorsOrigin(origin, config));
    } catch (error) {
      // Misconfigured strict CORS fail-closed without disclosing internals
      callback(null, false);
    }
  };
}

export function createSocketAllowRequest(
  envProvider: () => Record<string, string | undefined> = () => process.env,
) {
  return (
    req: { headers?: { origin?: string | string[] } },
    fn: (err: string | null | undefined, success: boolean) => void,
  ) => {
    try {
      const config = parseAllowedCorsOrigins(envProvider());
      const rawOrigin = req?.headers?.origin;
      const origin = Array.isArray(rawOrigin) ? rawOrigin[0] : rawOrigin;
      if (isAllowedSocketHandshakeOrigin(origin, config)) {
        fn(null, true);
        return;
      }
      fn('Origin not allowed', false);
    } catch {
      fn('Origin policy unavailable', false);
    }
  };
}
