import * as crypto from 'crypto';
import { isStrictDeploymentMode } from './cors-config';

const ALLOWLISTED_NETWORK_OR_TLS_CODES = new Set([
  'ECONNREFUSED',
  'ECONNRESET',
  'ECONNABORTED',
  'EPIPE',
  'ENOTFOUND',
  'EAI_AGAIN',
  'ETIMEDOUT',
  'EHOSTUNREACH',
  'ENETUNREACH',
  'ESOCKET',
  'EAUTH',
  'EENVELOPE',
  'EMESSAGE',
  'ESTREAM',
  'ERR_INVALID_ARG_TYPE',
  'DEPTH_ZERO_SELF_SIGNED_CERT',
  'SELF_SIGNED_CERT_IN_CHAIN',
  'UNABLE_TO_VERIFY_LEAF_SIGNATURE',
  'CERT_HAS_EXPIRED',
  'CERT_NOT_YET_VALID',
  'ERR_TLS_CERT_ALTNAME_INVALID',
  'CERT_REVOKED',
  'ERR_SSL_WRONG_VERSION_NUMBER',
]);

const ALLOWLISTED_PROVIDER_TYPES = new Set([
  'success',
  'error',
  'warning',
  'info',
  'failed',
  'queued',
  'accepted',
]);

const ALLOWLISTED_PROVIDER_STATUSES = new Set([
  'success',
  'error',
  'fail',
  'failed',
  'ok',
  'queued',
  'sent',
  'rejected',
  'unauthorized',
  'forbidden',
  'invalid',
]);

export function maskPhoneForLog(phone?: string | null): string {
  if (!phone || typeof phone !== 'string') return '[PHONE_UNSET]';
  const digits = phone.replace(/\D/g, '');
  if (digits.length <= 4) return '[PHONE_REDACTED]';
  return `***${digits.slice(-4)}`;
}

export function maskEmailForLog(email?: string | null): string {
  if (!email || typeof email !== 'string') return '[EMAIL_UNSET]';
  const trimmed = email.trim();
  const at = trimmed.indexOf('@');
  if (at <= 0) return '[EMAIL_REDACTED]';
  const local = trimmed.slice(0, at);
  const domain = trimmed.slice(at + 1);
  const prefix = local.slice(0, Math.min(2, local.length));
  return `${prefix}***@${domain}`;
}

export function generateInternalCorrelationId(): string {
  return `corr_${crypto.randomBytes(6).toString('hex')}`;
}

export function maskOpaqueIdForLog(
  id?: string | null,
  env: NodeJS.ProcessEnv = process.env,
): string {
  if (!id || typeof id !== 'string') return '[ID_UNSET]';
  if (isStrictDeploymentMode(env)) {
    return '[PROVIDER_ID_REDACTED]';
  }
  const trimmed = id.trim();
  if (!/^[A-Za-z0-9_-]{8,128}$/.test(trimmed)) return '[ID_REDACTED]';
  return `***${trimmed.slice(-4)}`;
}

export function sanitizeNotificationError(rawError: unknown): string {
  const rawMessage =
    rawError instanceof Error
      ? rawError.message
      : typeof rawError === 'string'
        ? rawError
        : '';

  // Recognize strictly controlled internal SMTP configuration validation messages.
  if (/^Insecure SMTP TLS override is prohibited/i.test(rawMessage)) {
    return 'Insecure SMTP TLS override is prohibited: certificate verification must remain enabled.';
  }
  if (/^Invalid SMTP_PORT value\b/i.test(rawMessage)) {
    return 'Invalid SMTP_PORT configuration.';
  }

  const codes: string[] = [];
  if (rawError && typeof rawError === 'object') {
    const errObj = rawError as Record<string, unknown>;
    const rawCode =
      typeof errObj.code === 'string'
        ? errObj.code.trim().toUpperCase()
        : typeof errObj.errno === 'string'
          ? errObj.errno.trim().toUpperCase()
          : '';
    if (ALLOWLISTED_NETWORK_OR_TLS_CODES.has(rawCode)) {
      codes.push(`code=${rawCode}`);
    }
    const responseCode = errObj.responseCode;
    if (typeof responseCode === 'number' && Number.isInteger(responseCode) && responseCode >= 200 && responseCode <= 599) {
      codes.push(`smtp=${responseCode}`);
    }
    const httpStatus = errObj.statusCode ?? errObj.status ?? errObj.httpStatus;
    if (typeof httpStatus === 'number' && Number.isInteger(httpStatus) && httpStatus >= 100 && httpStatus <= 599) {
      codes.push(`http=${httpStatus}`);
    }
  }

  if (codes.length === 0) {
    const httpOnlyMatch = /^HTTP\s+(\d{3})$/.exec(rawMessage.trim());
    if (httpOnlyMatch) {
      const status = Number(httpOnlyMatch[1]);
      if (status >= 100 && status <= 599) {
        codes.push(`http=${status}`);
      }
    }
  }

  if (
    codes.length === 0 &&
    rawError instanceof Error &&
    (rawError.name === 'AbortError' || rawError.name === 'TimeoutError')
  ) {
    codes.push('code=ETIMEDOUT');
  }

  if (codes.length > 0) {
    return `Notification operation failed (${codes.join(', ')})`;
  }
  return 'Notification operation failed (UNCLASSIFIED_ERROR)';
}

export function summarizeProviderResponseForLog(raw: string): string {
  try {
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      const safe: Record<string, unknown> = {};
      if (typeof parsed.type === 'string') {
        const normType = parsed.type.trim().toLowerCase();
        safe.type = ALLOWLISTED_PROVIDER_TYPES.has(normType) ? normType : 'UNCLASSIFIED';
      }
      if (typeof parsed.status === 'string') {
        const normStatus = parsed.status.trim().toLowerCase();
        safe.status = ALLOWLISTED_PROVIDER_STATUSES.has(normStatus) ? normStatus : 'UNCLASSIFIED';
      } else if (
        typeof parsed.status === 'number' &&
        Number.isInteger(parsed.status) &&
        parsed.status >= 100 &&
        parsed.status <= 599
      ) {
        safe.status = parsed.status;
      }
      if (
        typeof parsed.code === 'number' &&
        Number.isInteger(parsed.code) &&
        parsed.code >= 100 &&
        parsed.code <= 999
      ) {
        safe.code = parsed.code;
      } else if (typeof parsed.code === 'string') {
        const normCode = parsed.code.trim().toUpperCase();
        if (ALLOWLISTED_NETWORK_OR_TLS_CODES.has(normCode) || /^HTTP_\d{3}$/.test(normCode) || /^\d{3}$/.test(normCode)) {
          safe.code = normCode;
        } else {
          safe.code = 'UNCLASSIFIED_CODE';
        }
      }
      if (Object.keys(safe).length === 0) {
        safe.status = 'UNCLASSIFIED';
      }
      return JSON.stringify(safe);
    }
  } catch {
    // Non-JSON response body is suppressed to avoid leaking provider payloads or tokens.
  }
  return '[NON_JSON_PROVIDER_RESPONSE]';
}
