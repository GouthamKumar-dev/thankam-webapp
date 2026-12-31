import { BadRequestException } from '@nestjs/common';
import { createHash } from 'crypto';

export const CANONICAL_JSON_V1 = 'CANONICAL_JSON_V1' as const;
export const SNAPSHOT_HASH_ALGORITHM = 'SHA-256' as const;
export const MAX_CANONICAL_DEPTH = 32;

export type AgreementIntegrityErrorCode =
  | 'UNSUPPORTED_SNAPSHOT_VERSION'
  | 'INVALID_SNAPSHOT_STRUCTURE'
  | 'INVALID_INTEGRITY_METADATA'
  | 'SNAPSHOT_CHECKSUM_MISMATCH'
  | 'AGREEMENT_IDENTITY_MISMATCH'
  | 'QUOTATION_IDENTITY_MISMATCH'
  | 'COMMERCIAL_VERSION_MISMATCH'
  | 'ISSUED_AT_MISMATCH'
  | 'INVALID_PRESENTATION'
  | 'INVALID_BRANDING'
  | 'INVALID_APPLICABLE_TERMS'
  | 'UNSUPPORTED_CANONICALIZATION';

export class AgreementIntegrityError extends BadRequestException {
  readonly code: AgreementIntegrityErrorCode;

  constructor(code: AgreementIntegrityErrorCode, message: string) {
    super({ code, message });
    this.code = code;
  }
}

const UNSAFE_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

/**
 * Validates that an untrusted stored JSON-like value contains only safe plain objects,
 * plain dense arrays, and JSON primitives, using own-property descriptors so getters/setters
 * are never invoked and symbol/non-enumerable/extra array properties are rejected.
 */
export function assertSafeStoredJson(value: unknown, maxDepth = MAX_CANONICAL_DEPTH): void {
  canonicalSerialize(value, maxDepth);
}

/**
 * Deterministic canonical JSON serializer (`CANONICAL_JSON_V1`).
 * - Sorts plain-object keys lexicographically by UTF-16 code unit (`a < b ? -1 : a > b ? 1 : 0`).
 * - Preserves array element order and rejects sparse arrays, inherited indices, array accessors,
 *   and unexpected own properties on arrays.
 * - Rejects Symbol keys, non-enumerable own properties, object accessors (get/set), `-0` normalized to `0`,
 *   `undefined`, `NaN`, `Infinity`, `BigInt`, functions, symbols, cycles, non-plain instances, and unsafe keys.
 */
export function canonicalSerialize(value: unknown, maxDepth = MAX_CANONICAL_DEPTH): string {
  const active = new Set<object>();

  const visit = (node: unknown, depth: number): string => {
    if (depth > maxDepth) {
      throw new AgreementIntegrityError('UNSUPPORTED_CANONICALIZATION', 'Snapshot exceeds maximum canonicalization nesting depth');
    }
    if (node === null) return 'null';

    const t = typeof node;
    if (t === 'boolean') return node ? 'true' : 'false';
    if (t === 'string') return JSON.stringify(node);
    if (t === 'number') {
      if (!Number.isFinite(node)) {
        throw new AgreementIntegrityError('UNSUPPORTED_CANONICALIZATION', 'Non-finite number cannot be canonically serialized');
      }
      return Object.is(node, -0) ? '0' : JSON.stringify(node);
    }
    if (t === 'undefined' || t === 'bigint' || t === 'function' || t === 'symbol') {
      throw new AgreementIntegrityError('UNSUPPORTED_CANONICALIZATION', `Unsupported value type "${t}" in canonical JSON`);
    }

    const obj = node as object;
    if (active.has(obj)) {
      throw new AgreementIntegrityError('UNSUPPORTED_CANONICALIZATION', 'Cyclic reference cannot be canonically serialized');
    }
    active.add(obj);
    try {
      if (Object.getOwnPropertySymbols(obj).length > 0) {
        throw new AgreementIntegrityError('UNSUPPORTED_CANONICALIZATION', 'Symbol-keyed properties are not allowed in canonical JSON');
      }

      if (Array.isArray(obj)) {
        if (Object.getPrototypeOf(obj) !== Array.prototype) {
          throw new AgreementIntegrityError('UNSUPPORTED_CANONICALIZATION', 'Custom array subclass is not supported in canonical JSON');
        }
        const ownNames = Object.getOwnPropertyNames(obj);
        if (ownNames.length !== obj.length + 1) {
          throw new AgreementIntegrityError('UNSUPPORTED_CANONICALIZATION', 'Sparse arrays or unexpected array properties are not supported');
        }
        const parts: string[] = [];
        for (let i = 0; i < obj.length; i++) {
          const desc = Object.getOwnPropertyDescriptor(obj, String(i));
          if (!desc || !desc.enumerable || 'get' in desc && desc.get !== undefined || 'set' in desc && desc.set !== undefined || !('value' in desc)) {
            throw new AgreementIntegrityError('UNSUPPORTED_CANONICALIZATION', `Invalid or accessor array element at index ${i}`);
          }
          parts.push(visit(desc.value, depth + 1));
        }
        return `[${parts.join(',')}]`;
      }

      const proto = Object.getPrototypeOf(obj);
      if (proto !== Object.prototype && proto !== null) {
        throw new AgreementIntegrityError('UNSUPPORTED_CANONICALIZATION', 'Non-plain object instance cannot be canonically serialized');
      }

      const ownKeys = Object.getOwnPropertyNames(obj).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
      const entries: string[] = [];
      for (const k of ownKeys) {
        if (UNSAFE_KEYS.has(k)) {
          throw new AgreementIntegrityError('UNSUPPORTED_CANONICALIZATION', `Unsafe object key "${k}" is forbidden`);
        }
        const desc = Object.getOwnPropertyDescriptor(obj, k);
        if (!desc || !desc.enumerable || ('get' in desc && desc.get !== undefined) || ('set' in desc && desc.set !== undefined) || !('value' in desc)) {
          throw new AgreementIntegrityError('UNSUPPORTED_CANONICALIZATION', `Non-enumerable or accessor property "${k}" is not allowed`);
        }
        entries.push(`${JSON.stringify(k)}:${visit(desc.value, depth + 1)}`);
      }
      return `{${entries.join(',')}}`;
    } finally {
      active.delete(obj);
    }
  };

  return visit(value, 0);
}

export function sha256Utf8(text: string): string {
  return createHash('sha256').update(text, 'utf8').digest('hex');
}

export function sha256Bytes(bytes: Uint8Array | Buffer): string {
  return createHash('sha256').update(bytes).digest('hex');
}

export function isValidSha256Hex(value: unknown): value is string {
  return typeof value === 'string' && /^[0-9a-f]{64}$/.test(value);
}

export function calculateHtmlSha256(html: string): string {
  if (typeof html !== 'string') {
    throw new AgreementIntegrityError('INVALID_SNAPSHOT_STRUCTURE', 'HTML artifact must be a string');
  }
  return sha256Utf8(html);
}

export function calculatePdfSha256(pdf: Buffer | Uint8Array): string {
  if (!(pdf instanceof Uint8Array)) {
    throw new AgreementIntegrityError('INVALID_SNAPSHOT_STRUCTURE', 'PDF artifact must be binary bytes');
  }
  return sha256Bytes(pdf);
}

export type ArtifactIntegrityStatus =
  | 'VERIFIED'
  | 'ARTIFACT_MISSING'
  | 'CHECKSUM_MISSING'
  | 'CHECKSUM_MALFORMED'
  | 'CHECKSUM_MISMATCH';

export interface ArtifactIntegrityResult {
  readonly status: ArtifactIntegrityStatus;
  readonly verified: boolean;
  readonly expectedSha256: string | null;
  readonly actualSha256: string | null;
}

export function verifyHtmlArtifactIntegrity(
  html: string | null | undefined,
  expectedSha256: string | null | undefined,
): ArtifactIntegrityResult {
  if (typeof html !== 'string' || html.length === 0) {
    return { status: 'ARTIFACT_MISSING', verified: false, expectedSha256: expectedSha256 ?? null, actualSha256: null };
  }
  if (expectedSha256 == null || expectedSha256 === '') {
    return { status: 'CHECKSUM_MISSING', verified: false, expectedSha256: null, actualSha256: calculateHtmlSha256(html) };
  }
  if (!isValidSha256Hex(expectedSha256)) {
    return { status: 'CHECKSUM_MALFORMED', verified: false, expectedSha256, actualSha256: calculateHtmlSha256(html) };
  }
  const actualSha256 = calculateHtmlSha256(html);
  const verified = actualSha256 === expectedSha256;
  return { status: verified ? 'VERIFIED' : 'CHECKSUM_MISMATCH', verified, expectedSha256, actualSha256 };
}

export function verifyPdfArtifactIntegrity(
  pdf: Buffer | Uint8Array | null | undefined,
  expectedSha256: string | null | undefined,
): ArtifactIntegrityResult {
  if (!(pdf instanceof Uint8Array) || pdf.length === 0) {
    return { status: 'ARTIFACT_MISSING', verified: false, expectedSha256: expectedSha256 ?? null, actualSha256: null };
  }
  if (expectedSha256 == null || expectedSha256 === '') {
    return { status: 'CHECKSUM_MISSING', verified: false, expectedSha256: null, actualSha256: calculatePdfSha256(pdf) };
  }
  if (!isValidSha256Hex(expectedSha256)) {
    return { status: 'CHECKSUM_MALFORMED', verified: false, expectedSha256, actualSha256: calculatePdfSha256(pdf) };
  }
  const actualSha256 = calculatePdfSha256(pdf);
  const verified = actualSha256 === expectedSha256;
  return { status: verified ? 'VERIFIED' : 'CHECKSUM_MISMATCH', verified, expectedSha256, actualSha256 };
}
