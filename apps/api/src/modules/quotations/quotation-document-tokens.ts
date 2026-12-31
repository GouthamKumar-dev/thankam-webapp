import { BadRequestException } from '@nestjs/common';
import * as fs from 'fs';
import * as path from 'path';
import type { CustomerQuotationPresentationV1 } from './quotation-customer-presentation';

export const DOCUMENT_COLORS = {
  primaryNavy: '#0F1B3C',
  accentGold: '#B8860B',
  goldHighlight: '#F3CA52',
  inkDark: '#1E293B',
  inkMuted: '#64748B',
  surfaceWarm: '#FBFBF9',
  borderWarm: '#E2DDD5',
  borderSubtle: '#CBD5E1',
  paper: '#FFFFFF',
} as const;

export const A4_GEOMETRY = {
  widthMm: 210,
  heightMm: 297,
  widthPt: 595.28,
  heightPt: 841.89,
  marginTopPt: 42,
  marginBottomPt: 52,
  marginLeftPt: 36,
  marginRightPt: 36,
  contentWidthPt: 523.28,
} as const;

export const DOCUMENT_TYPOGRAPHY = {
  fontFamilyHtml: '"Noto Sans", "Inter", "Segoe UI", system-ui, sans-serif',
  docTitlePt: 20,
  rootHeadingPt: 13,
  childHeadingPt: 11,
  serviceNamePt: 11,
  bodyPt: 10,
  menuEntryPt: 10,
  tableHeaderPt: 9,
  tableCellPt: 9.5,
  secondaryMetaPt: 9,
  footerPt: 8,
  grandTotalPt: 16,
  bodyLineHeight: 1.45,
} as const;

export type DocumentBranding = {
  name: string;
  legalName: string;
  tagline?: string | null;
  website?: string | null;
  contact?: string | null;
  altContact?: string | null;
  email?: string | null;
  address?: string | null;
  gstNumber?: string | null;
  logoDataUri?: string | null;
};

const MAX_LOGO_BYTES = 2 * 1024 * 1024;
const MAX_LOGO_BASE64_CHARS = Math.ceil(MAX_LOGO_BYTES / 3) * 4;
const APPROVED_LOGO_FILENAME = 'Thankam_Logo.png';
const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const PNG_IEND = Buffer.from([0x00, 0x00, 0x00, 0x00, 0x49, 0x45, 0x4e, 0x44, 0xae, 0x42, 0x60, 0x82]);
const JPEG_MAGIC = Buffer.from([0xff, 0xd8, 0xff]);
const JPEG_EOI = Buffer.from([0xff, 0xd9]);

export function escapeHtml(value: unknown): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function cleanOptionalText(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  const trimmed = String(value).trim();
  return trimmed.length > 0 ? trimmed : null;
}

/**
 * Formats a Decimal string using Indian digit grouping without JS floating-point conversion.
 * Enforces the authoritative 2-decimal-place monetary precision contract (no silent truncation).
 */
export function formatInrString(value: string, currencySymbol = '₹'): string {
  const raw = String(value ?? '').trim();
  const match = /^(-)?(\d+)(?:\.(\d{1,2}))?$/.exec(raw);
  if (!match) throw new BadRequestException(`Invalid or unsupported monetary precision: ${raw}`);
  const intPart = match[2].replace(/^0+(?=\d)/, '');
  const fracRaw = match[3] ?? '';
  const frac = (fracRaw + '00').slice(0, 2);
  const isZero = intPart === '0' && frac === '00';
  const sign = !isZero && match[1] ? '-' : '';
  const grouped =
    intPart.length <= 3
      ? intPart
      : `${intPart.slice(0, -3).replace(/\B(?=(\d{2})+(?!\d))/g, ',')},${intPart.slice(-3)}`;
  return `${sign}${currencySymbol}${grouped}.${frac}`;
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'] as const;

function isValidCalendarDate(year: number, month: number, day: number): boolean {
  if (month < 1 || month > 12 || day < 1 || day > 31) return false;
  const d = new Date(Date.UTC(year, month - 1, day));
  return d.getUTCFullYear() === year && d.getUTCMonth() === month - 1 && d.getUTCDate() === day;
}

/**
 * Formats a validated YYYY-MM-DD or ISO-8601 timestamp deterministically without timezone day shifts.
 * Rejects impossible calendar dates (e.g. Feb 29 on non-leap years, Apr 31) and malformed suffixes.
 */
export function formatDocumentDate(value: string | null | undefined): string | null {
  const raw = cleanOptionalText(value);
  if (!raw) return null;

  const dateOnly = /^(\d{4})-(\d{2})-(\d{2})$/.exec(raw);
  if (dateOnly) {
    const year = Number(dateOnly[1]);
    const month = Number(dateOnly[2]);
    const day = Number(dateOnly[3]);
    if (!isValidCalendarDate(year, month, day)) return null;
    return `${String(day).padStart(2, '0')} ${MONTHS[month - 1]} ${year}`;
  }

  const isoTimestamp = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:\.\d{1,9})?)?(?:Z|[+-]\d{2}:\d{2})$/.exec(raw);
  if (isoTimestamp) {
    const year = Number(isoTimestamp[1]);
    const month = Number(isoTimestamp[2]);
    const day = Number(isoTimestamp[3]);
    const hour = Number(isoTimestamp[4]);
    const minute = Number(isoTimestamp[5]);
    const second = isoTimestamp[6] ? Number(isoTimestamp[6]) : 0;
    if (!isValidCalendarDate(year, month, day)) return null;
    if (hour > 23 || minute > 59 || second > 59) return null;
    if (!Number.isFinite(Date.parse(raw))) return null;
    return `${String(day).padStart(2, '0')} ${MONTHS[month - 1]} ${year}`;
  }

  return null;
}

/**
 * Reads and validates the approved Thankam Events logo from within an approved root directory,
 * rejecting path traversal, symlink escapes, wrong filenames, and invalid signatures.
 */
export function loadApprovedLogoFromRoot(candidatePath: string, approvedRootDir: string): string | null {
  try {
    if (!fs.existsSync(approvedRootDir) || !fs.existsSync(candidatePath)) return null;
    const realRoot = fs.realpathSync(approvedRootDir);
    const realFile = fs.realpathSync(candidatePath);
    const rel = path.relative(realRoot, realFile);
    if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) return null;
    if (path.basename(realFile) !== APPROVED_LOGO_FILENAME) return null;
    const stat = fs.statSync(realFile);
    if (!stat.isFile() || stat.size === 0 || stat.size > MAX_LOGO_BYTES) return null;
    const buf = fs.readFileSync(realFile);
    if (buf.subarray(0, 8).equals(PNG_MAGIC)) {
      const dataUri = `data:image/png;base64,${buf.toString('base64')}`;
      return assertValidLogoDataUri(dataUri);
    }
    if (buf.subarray(0, 3).equals(JPEG_MAGIC)) {
      const dataUri = `data:image/jpeg;base64,${buf.toString('base64')}`;
      return assertValidLogoDataUri(dataUri);
    }
    return null;
  } catch {
    return null;
  }
}

/** Resolves only the approved Thankam Events document logo from known repository/deployment asset locations. */
export function prepareLocalLogoDataUri(): string | null {
  const configuredDir = process.env.THANKAM_BRANDING_DIR?.trim();
  const approvedRoots = [
    ...(configuredDir ? [path.resolve(configuredDir)] : []),
    path.resolve(process.cwd(), 'apps/web/public/assets/img'),
    path.resolve(process.cwd(), '../web/public/assets/img'),
    path.resolve(process.cwd(), 'public/assets/img'),
    path.resolve(__dirname, '../../../../web/public/assets/img'),
    path.resolve(__dirname, '../../../../../apps/web/public/assets/img'),
  ];
  for (const root of approvedRoots) {
    const dataUri = loadApprovedLogoFromRoot(path.join(root, APPROVED_LOGO_FILENAME), root);
    if (dataUri) return dataUri;
  }
  return null;
}

/**
 * Dependency-free structural boundary validation for embedded PNG/JPEG data URIs.
 * Enforces MIME/signature match, valid base64, <= 2 MiB decoded size, and header/trailer markers.
 * Note: performs signature and structural boundary checks, not full pixel decoding.
 */
export function assertValidLogoDataUri(dataUri: string | null | undefined): string | null {
  if (dataUri == null || dataUri === '') return null;
  const match = /^data:(image\/(?:png|jpeg));base64,([A-Za-z0-9+/=]+)$/.exec(dataUri);
  if (!match) throw new BadRequestException('Unsupported logo asset format');

  const mime = match[1];
  const b64 = match[2];
  if (b64.length === 0 || b64.length > MAX_LOGO_BASE64_CHARS || b64.length % 4 !== 0) {
    throw new BadRequestException('Invalid or oversized logo base64 payload');
  }
  if (!/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(b64)) {
    throw new BadRequestException('Malformed logo base64 encoding');
  }

  const buf = Buffer.from(b64, 'base64');
  if (buf.length === 0 || buf.length > MAX_LOGO_BYTES) {
    throw new BadRequestException('Invalid or oversized decoded logo payload');
  }

  if (mime === 'image/png') {
    const hasIhdr = buf.length >= 33 && buf.subarray(12, 16).toString('ascii') === 'IHDR';
    const hasIend = buf.length >= 33 && buf.subarray(buf.length - 12).equals(PNG_IEND);
    if (!buf.subarray(0, 8).equals(PNG_MAGIC) || !hasIhdr || !hasIend) {
      throw new BadRequestException('Invalid or truncated PNG logo payload');
    }
    return dataUri;
  }

  // image/jpeg
  const hasEoi = buf.length >= 4 && buf.subarray(buf.length - 2).equals(JPEG_EOI);
  if (!buf.subarray(0, 3).equals(JPEG_MAGIC) || !hasEoi) {
    throw new BadRequestException('Invalid or truncated JPEG logo payload');
  }
  return dataUri;
}

/** Validates that a projection is a supported structured CustomerQuotationPresentationV1. */
export function assertStructuredProjection(projection: CustomerQuotationPresentationV1): void {
  if (!projection || typeof projection !== 'object') throw new BadRequestException('Quotation projection is required');
  if (projection.projectionSchemaVersion !== 1) throw new BadRequestException('Unsupported projection schema version');
  if (projection.presentationMode !== 'STRUCTURED') throw new BadRequestException('Structured renderer requires STRUCTURED presentationMode');
  if (
    !projection.quotation ||
    typeof projection.quotation.reference !== 'string' ||
    !projection.customer ||
    typeof projection.customer.name !== 'string' ||
    !projection.event ||
    !Array.isArray(projection.sections) ||
    !Array.isArray(projection.unsectionedEntries) ||
    !Array.isArray(projection.commercialPackages) ||
    !projection.commercialSummary ||
    !Array.isArray(projection.commercialSummary.rows) ||
    !projection.terms
  ) {
    throw new BadRequestException('Malformed structured quotation projection');
  }
  for (const key of ['subtotal', 'discount', 'extraCharges', 'taxable', 'gstPercent', 'gst', 'total'] as const) {
    if (typeof projection.commercialSummary[key] !== 'string') {
      throw new BadRequestException(`Missing commercial summary field: ${key}`);
    }
  }
  const packageIds = new Set(projection.commercialPackages.map(pkg => pkg.id));
  const checkEntries = (entries: CustomerQuotationPresentationV1['unsectionedEntries']) => {
    for (const entry of entries) {
      if (!['PACKAGE', 'INCLUDED_DISH', 'ITEM', 'SERVICE'].includes(entry.kind)) {
        throw new BadRequestException(`Unsupported structured entry kind: ${entry.kind}`);
      }
      if ((entry.kind === 'PACKAGE' || entry.kind === 'INCLUDED_DISH') && (!entry.packageId || !packageIds.has(entry.packageId))) {
        throw new BadRequestException(`Unresolvable package reference on entry: ${entry.id}`);
      }
    }
  };
  for (const root of projection.sections) {
    checkEntries(root.entries);
    for (const child of root.children) checkEntries(child.entries);
  }
  checkEntries(projection.unsectionedEntries);
}

export type QuotationApplicableTermsOption = {
  schemaVersion?: 1;
  source: 'SAVED_QUOTATION_TERMS' | 'EXPLICIT_APPROVED_TERMS' | 'EXPLICIT_NONE';
  content: string;
};

export type SplitQuotationTermsResult =
  | {
      mode: 'RAW_TERMS';
      termsText: string | null;
    }
  | {
      mode: 'APPROVED';
      source: 'SAVED_QUOTATION_TERMS' | 'EXPLICIT_APPROVED_TERMS';
      paymentSchedule: string | null;
      contractualTerms: string | null;
      combinedContent: string;
    }
  | {
      mode: 'UNRESOLVED';
      notice: string;
    };

export function resolveQuotationTermsDisplay(
  rawTerms: string | null | undefined,
  applicableTerms?: QuotationApplicableTermsOption | null,
): SplitQuotationTermsResult {
  if (!applicableTerms) {
    return { mode: 'RAW_TERMS', termsText: cleanOptionalText(rawTerms) };
  }
  if (applicableTerms.source === 'EXPLICIT_NONE' || !cleanOptionalText(applicableTerms.content)) {
    return {
      mode: 'UNRESOLVED',
      notice:
        'Payment schedule and binding agreement obligations are pending resolution and admin confirmation prior to agreement issuance.',
    };
  }
  const content = applicableTerms.content.trim();
  const splitMatch =
    /^Payment Terms:\s*\n([\s\S]*?)\n\s*\nContractual & Event Terms:\s*\n([\s\S]*)$/i.exec(
      content,
    );
  if (splitMatch) {
    return {
      mode: 'APPROVED',
      source: applicableTerms.source,
      paymentSchedule: cleanOptionalText(splitMatch[1]),
      contractualTerms: cleanOptionalText(splitMatch[2]),
      combinedContent: content,
    };
  }
  if (applicableTerms.source === 'EXPLICIT_APPROVED_TERMS') {
    return {
      mode: 'APPROVED',
      source: applicableTerms.source,
      paymentSchedule: cleanOptionalText(content),
      contractualTerms: null,
      combinedContent: content,
    };
  }
  return {
    mode: 'APPROVED',
    source: applicableTerms.source,
    paymentSchedule: cleanOptionalText(content),
    contractualTerms: null,
    combinedContent: content,
  };
}
