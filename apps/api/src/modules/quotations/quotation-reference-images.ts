import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import { AgreementStatus, Prisma, QuotationStatus } from '@prisma/client';
import { createHash } from 'crypto';
import * as fs from 'fs';
import * as path from 'path';
import { convertIndexedToRgb, decode as decodePng, encode as encodePng } from 'fast-png';
import * as jpeg from 'jpeg-js';
import { ACCEPTED_EVIDENCE_NULL_AND_PREDICATES, hasAcceptedAgreementMarkers } from './agreement-accepted-protection';
import { extractUploadFilename, resolveUploadDirectory } from '../../common/utils/upload-path.util';

export const ALLOWED_REFERENCE_IMAGE_MIMES = new Set(['image/png', 'image/jpeg']);
export const MAX_REFERENCE_IMAGE_BYTES = (() => {
  const raw = Number(process.env.MAX_REFERENCE_IMAGE_BYTES ?? 3 * 1024 * 1024);
  return Number.isFinite(raw) && raw >= 1024 && raw <= 10 * 1024 * 1024
    ? Math.floor(raw)
    : 3 * 1024 * 1024;
})();
export const MIN_REFERENCE_IMAGE_DIMENSION = 16;
export const MAX_REFERENCE_IMAGE_DIMENSION = 4096;
export const MAX_REFERENCE_IMAGE_PIXELS = 16_000_000;
export const MAX_IMAGES_PER_QUOTATION = 24;
export const MAX_CUSTOMER_VISIBLE_IMAGES_PER_QUOTATION = 12;
export const MAX_IMAGES_PER_TARGET = 6;
export const MAX_QUOTATION_IMAGE_TOTAL_BYTES = 12 * 1024 * 1024;
export const MAX_REFERENCE_IMAGE_CAPTION_LENGTH = 300;

const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const PNG_IEND = Buffer.from([0x00, 0x00, 0x00, 0x00, 0x49, 0x45, 0x4e, 0x44, 0xae, 0x42, 0x60, 0x82]);

export type ReferenceTargetType = 'SECTION' | 'ITEM';

export interface ValidatedReferenceImage {
  bytes: Buffer;
  sha256: string;
  mimeType: 'image/png' | 'image/jpeg';
  width: number;
  height: number;
  byteSize: number;
  storageKey: string;
  originalFilename: string | null;
}

export function resolveReferenceImageDirectory(): string {
  const configured = process.env.REFERENCE_IMAGE_DIR?.trim();
  if (configured) {
    return path.isAbsolute(configured) ? configured : path.resolve(process.cwd(), configured);
  }
  const uploadDir = resolveUploadDirectory(process.env.UPLOAD_LOCAL_DIR ?? 'uploads');
  return path.resolve(path.dirname(uploadDir), 'private-storage', 'reference-images');
}

export function sanitizeSafeOriginalFilename(raw: string | null | undefined): string | null {
  if (!raw || typeof raw !== 'string') return null;
  const base = path.basename(raw.trim()).replace(/[^a-zA-Z0-9._ -]/g, '_').slice(0, 120).trim();
  return base || null;
}

export function sanitizeReferenceImageCaption(raw: unknown): string | null {
  if (raw === undefined || raw === null) return null;
  if (typeof raw !== 'string') {
    throw new BadRequestException('Image caption must be plain text');
  }
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (trimmed.length > MAX_REFERENCE_IMAGE_CAPTION_LENGTH) {
    throw new BadRequestException(
      `Image caption cannot exceed ${MAX_REFERENCE_IMAGE_CAPTION_LENGTH} characters`,
    );
  }
  if (/[<>]/.test(trimmed) || /(?:https?:\/\/|data:image\/|javascript:)/i.test(trimmed)) {
    throw new BadRequestException('Image caption contains disallowed markup or URL content');
  }
  return trimmed;
}

export function sha256Hex(buffer: Buffer | Uint8Array): string {
  return createHash('sha256').update(buffer).digest('hex');
}

function assertNotDisguisedNonRaster(buffer: Buffer, declaredMime?: string): void {
  if (declaredMime) {
    const normalizedMime = declaredMime.toLowerCase().trim();
    if (normalizedMime === 'image/jpg') {
      // Allow browser image/jpg alias as JPEG if content actually matches JPEG.
    } else if (!ALLOWED_REFERENCE_IMAGE_MIMES.has(normalizedMime)) {
      throw new BadRequestException(
        `Unsupported image format "${declaredMime}". Only PNG and JPEG images are allowed.`,
      );
    }
  }

  // Reject executable headers (PE/MZ, ELF, Mach-O, shebang) and script/SVG text payloads.
  if (buffer.length >= 2 && buffer[0] === 0x4d && buffer[1] === 0x5a) {
    throw new BadRequestException('Disguised executable files are not allowed');
  }
  if (
    buffer.length >= 4 &&
    ((buffer[0] === 0x7f && buffer[1] === 0x45 && buffer[2] === 0x4c && buffer[3] === 0x46) ||
      (buffer[0] === 0x23 && buffer[1] === 0x21))
  ) {
    throw new BadRequestException('Executable or script payloads are not allowed');
  }
  const headText = buffer.subarray(0, Math.min(512, buffer.length)).toString('utf8').trimStart().toLowerCase();
  if (
    headText.startsWith('<svg') ||
    headText.startsWith('<?xml') ||
    headText.startsWith('<!doctype') ||
    headText.startsWith('<html') ||
    headText.startsWith('<script')
  ) {
    throw new BadRequestException('SVG, HTML, and XML payloads are rejected for reference images');
  }
}

function assertValidDimensions(width: number, height: number): void {
  if (
    !Number.isInteger(width) ||
    !Number.isInteger(height) ||
    width < MIN_REFERENCE_IMAGE_DIMENSION ||
    height < MIN_REFERENCE_IMAGE_DIMENSION ||
    width > MAX_REFERENCE_IMAGE_DIMENSION ||
    height > MAX_REFERENCE_IMAGE_DIMENSION ||
    width * height > MAX_REFERENCE_IMAGE_PIXELS
  ) {
    throw new BadRequestException(
      `Image dimensions (${width}x${height}) must be between ${MIN_REFERENCE_IMAGE_DIMENSION}x${MIN_REFERENCE_IMAGE_DIMENSION} and ${MAX_REFERENCE_IMAGE_DIMENSION}x${MAX_REFERENCE_IMAGE_DIMENSION} (${MAX_REFERENCE_IMAGE_PIXELS.toLocaleString('en-US')} max pixels)`,
    );
  }
}

function sanitizePngBuffer(buffer: Buffer): { bytes: Buffer; width: number; height: number } {
  if (buffer.length < 33 || !buffer.subarray(0, 8).equals(PNG_MAGIC)) {
    throw new BadRequestException('Invalid PNG signature');
  }
  if (buffer.subarray(8, 16).readUInt32BE(0) !== 13 || buffer.subarray(12, 16).toString('ascii') !== 'IHDR') {
    throw new BadRequestException('Malformed PNG header (IHDR missing)');
  }
  const ihdrWidth = buffer.readUInt32BE(16);
  const ihdrHeight = buffer.readUInt32BE(20);
  assertValidDimensions(ihdrWidth, ihdrHeight);

  if (!buffer.subarray(buffer.length - 12).equals(PNG_IEND)) {
    throw new BadRequestException('Malformed or truncated PNG payload (IEND check failed)');
  }

  let decoded: ReturnType<typeof decodePng>;
  try {
    decoded = decodePng(buffer);
  } catch {
    throw new BadRequestException('Corrupted or undecodable PNG image');
  }

  assertValidDimensions(decoded.width, decoded.height);

  let width = decoded.width;
  let height = decoded.height;
  let depth = decoded.depth;
  let channels = decoded.channels;
  let data = decoded.data;

  if ((decoded as any).palette && Array.isArray((decoded as any).palette)) {
    const rgbBytes = convertIndexedToRgb(decoded as any);
    channels = 3;
    depth = 8;
    data = rgbBytes;
  }

  if (depth !== 8 && depth !== 16) {
    throw new BadRequestException(`Unsupported PNG bit depth: ${depth}`);
  }
  if (![1, 2, 3, 4].includes(channels)) {
    throw new BadRequestException(`Unsupported PNG channel count: ${channels}`);
  }

  const stripped = Buffer.from(
    encodePng({
      width,
      height,
      data,
      channels,
      depth,
    }),
  );

  if (stripped.length === 0 || stripped.length > MAX_REFERENCE_IMAGE_BYTES) {
    throw new BadRequestException('Sanitized PNG exceeds maximum allowed image byte size');
  }
  return { bytes: stripped, width, height };
}

/**
 * Parses and validates JPEG segments strictly, verifies intact entropy stream & EOI without trailing data,
 * enforces baseline/progressive RGB or Grayscale dimensions before retaining, and strips EXIF/XMP/IPTC/comment metadata.
 */
function sanitizeJpegBuffer(buffer: Buffer): { bytes: Buffer; width: number; height: number } {
  if (buffer.length < 16 || buffer[0] !== 0xff || buffer[1] !== 0xd8) {
    throw new BadRequestException('Invalid JPEG SOI marker');
  }

  const retainedChunks: Buffer[] = [Buffer.from([0xff, 0xd8])];
  let offset = 2;
  let width = 0;
  let height = 0;
  let hasSof = false;
  let hasDqt = false;
  let hasSos = false;
  let foundEoi = false;

  while (offset < buffer.length) {
    if (buffer[offset] !== 0xff) {
      throw new BadRequestException('Malformed JPEG marker structure');
    }
    while (offset < buffer.length && buffer[offset] === 0xff) {
      offset++;
    }
    if (offset >= buffer.length) {
      throw new BadRequestException('Truncated JPEG marker');
    }
    const marker = buffer[offset];
    offset++;

    if (marker === 0xd9) {
      retainedChunks.push(Buffer.from([0xff, 0xd9]));
      foundEoi = true;
      break;
    }

    if (marker === 0x00 || (marker >= 0xd0 && marker <= 0xd7) || marker === 0x01) {
      retainedChunks.push(Buffer.from([0xff, marker]));
      continue;
    }

    if (offset + 2 > buffer.length) {
      throw new BadRequestException('Truncated JPEG segment length');
    }
    const segLen = buffer.readUInt16BE(offset);
    if (segLen < 2 || offset + segLen > buffer.length) {
      throw new BadRequestException('Invalid JPEG segment length');
    }
    const segFull = buffer.subarray(offset - 2, offset + segLen);
    const segData = buffer.subarray(offset + 2, offset + segLen);

    if (marker === 0xc0 || marker === 0xc1 || marker === 0xc2) {
      if (segData.length < 6) {
        throw new BadRequestException('Malformed JPEG SOF frame');
      }
      const precision = segData[0];
      height = segData.readUInt16BE(1);
      width = segData.readUInt16BE(3);
      const components = segData[5];
      if (precision !== 8 || ![1, 3].includes(components)) {
        throw new BadRequestException('Unsupported JPEG precision or color space (only 8-bit Grayscale/YCbCr supported)');
      }
      assertValidDimensions(width, height);
      hasSof = true;
      retainedChunks.push(Buffer.from(segFull));
    } else if (
      (marker >= 0xc3 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xcc) ||
      marker === 0xcc
    ) {
      throw new BadRequestException('Unsupported JPEG encoding mode (arithmetic/lossless JPEGs are rejected)');
    } else if (marker === 0xdb) {
      hasDqt = true;
      retainedChunks.push(Buffer.from(segFull));
    } else if (marker === 0xc4 || marker === 0xdd || marker === 0xe0) {
      // Keep Huffman tables, restart interval, and basic APP0 JFIF header only.
      retainedChunks.push(Buffer.from(segFull));
    } else if (marker === 0xfe || (marker >= 0xe1 && marker <= 0xef)) {
      // Strip EXIF (APP1), ICC/FlashPix (APP2), XMP, IPTC (APP13), Adobe APP14, and COM comments.
    } else if (marker === 0xda) {
      if (!hasSof || !hasDqt) {
        throw new BadRequestException('JPEG scan started before valid frame/quantization tables');
      }
      hasSos = true;
      retainedChunks.push(Buffer.from(segFull));
      offset += segLen;

      // Scan entropy-coded bytes cleanly to EOI (FF D9).
      const entropyStart = offset;
      while (offset < buffer.length - 1) {
        if (buffer[offset] === 0xff) {
          const nextByte = buffer[offset + 1];
          if (nextByte === 0x00 || (nextByte >= 0xd0 && nextByte <= 0xd7)) {
            offset += 2;
            continue;
          }
          if (nextByte === 0xd9) {
            if (offset === entropyStart) {
              throw new BadRequestException('JPEG image contains empty scan payload');
            }
            retainedChunks.push(Buffer.from(buffer.subarray(entropyStart, offset + 2)));
            offset += 2;
            foundEoi = true;
            break;
          }
          if (nextByte === 0xff) {
            offset += 1;
            continue;
          }
          // Another scan or DNL inside progressive JPEG
          if (nextByte === 0xda || nextByte === 0xc4 || nextByte === 0xdb || nextByte === 0xdd) {
            retainedChunks.push(Buffer.from(buffer.subarray(entropyStart, offset)));
            break;
          }
        }
        offset++;
      }
      if (foundEoi) break;
      continue;
    } else {
      retainedChunks.push(Buffer.from(segFull));
    }

    offset += segLen;
  }

  if (!foundEoi || !hasSof || !hasDqt || !hasSos) {
    throw new BadRequestException('Malformed, incomplete, or undecodable JPEG image');
  }

  // Reject trailing garbage or appended polyglot files after EOI.
  if (offset < buffer.length) {
    const trailing = buffer.subarray(offset);
    if (trailing.some((byte) => byte !== 0)) {
      throw new BadRequestException('JPEG contains disallowed trailing payload after EOI');
    }
  }

  const sanitized = Buffer.concat(retainedChunks);
  if (sanitized.length > MAX_REFERENCE_IMAGE_BYTES) {
    throw new BadRequestException('Sanitized JPEG exceeds maximum allowed size');
  }

  // Decode actual JPEG scan data cleanly with strict decoding, memory, and pixel limits AFTER SOF header checks.
  assertValidDimensions(width, height);
  let decoded: { width: number; height: number; data: Uint8Array };
  try {
    decoded = jpeg.decode(sanitized, {
      useTArray: true,
      formatAsRGBA: true,
      tolerantDecoding: false,
      maxResolutionInMP: Math.ceil(MAX_REFERENCE_IMAGE_PIXELS / 1_000_000),
      maxMemoryUsageInMB: 128,
    });
  } catch (err: any) {
    const msg = typeof err?.message === 'string' && err.message ? err.message : 'Malformed or undecodable JPEG scan payload';
    throw new BadRequestException(`Invalid JPEG image content: ${msg}`);
  }

  if (
    !decoded ||
    decoded.width !== width ||
    decoded.height !== height ||
    !(decoded.data instanceof Uint8Array) ||
    decoded.data.length !== width * height * 4
  ) {
    throw new BadRequestException('Decoded JPEG dimensions or pixel buffer are invalid');
  }
  assertValidDimensions(decoded.width, decoded.height);

  return { bytes: sanitized, width: decoded.width, height: decoded.height };
}

export function sanitizeAndValidateReferenceImage(
  inputBuffer: Buffer,
  declaredMime?: string,
  originalFilename?: string | null,
): ValidatedReferenceImage {
  if (!Buffer.isBuffer(inputBuffer) || inputBuffer.length === 0) {
    throw new BadRequestException('Uploaded reference image cannot be empty');
  }
  if (inputBuffer.length > MAX_REFERENCE_IMAGE_BYTES) {
    throw new BadRequestException(
      `Reference image exceeds maximum size of ${(MAX_REFERENCE_IMAGE_BYTES / (1024 * 1024)).toFixed(1)} MB`,
    );
  }

  assertNotDisguisedNonRaster(inputBuffer, declaredMime);

  let detectedMime: 'image/png' | 'image/jpeg';
  let result: { bytes: Buffer; width: number; height: number };

  if (inputBuffer.length >= 8 && inputBuffer.subarray(0, 8).equals(PNG_MAGIC)) {
    if (declaredMime && !/^image\/png$/i.test(declaredMime.trim())) {
      throw new BadRequestException('File signature (PNG) does not match declared MIME type');
    }
    detectedMime = 'image/png';
    result = sanitizePngBuffer(inputBuffer);
  } else if (inputBuffer.length >= 3 && inputBuffer[0] === 0xff && inputBuffer[1] === 0xd8 && inputBuffer[2] === 0xff) {
    if (declaredMime && !/^image\/jpe?g$/i.test(declaredMime.trim())) {
      throw new BadRequestException('File signature (JPEG) does not match declared MIME type');
    }
    detectedMime = 'image/jpeg';
    result = sanitizeJpegBuffer(inputBuffer);
  } else {
    throw new BadRequestException('Unsupported or disguised image format. Only valid PNG and JPEG images are accepted.');
  }

  const hash = sha256Hex(result.bytes);
  const ext = detectedMime === 'image/png' ? 'png' : 'jpg';
  return {
    bytes: result.bytes,
    sha256: hash,
    mimeType: detectedMime,
    width: result.width,
    height: result.height,
    byteSize: result.bytes.length,
    storageKey: `${hash}.${ext}`,
    originalFilename: sanitizeSafeOriginalFilename(originalFilename),
  };
}

export function resolvePrivateStoragePath(storageKey: string): string {
  const safeName = path.basename(storageKey);
  if (
    !safeName ||
    safeName !== storageKey ||
    !/^[0-9a-f]{64}\.(png|jpg)$/.test(safeName)
  ) {
    throw new ConflictException('Invalid reference image storage key');
  }
  const root = resolveReferenceImageDirectory();
  fs.mkdirSync(root, { recursive: true });
  const realRoot = fs.realpathSync(root);
  const target = path.resolve(realRoot, safeName);
  const rel = path.relative(realRoot, target);
  if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) {
    throw new ConflictException('Reference image path escape detected');
  }
  return target;
}

export function persistPrivateReferenceBytes(validated: ValidatedReferenceImage): string {
  const targetPath = resolvePrivateStoragePath(validated.storageKey);
  if (!fs.existsSync(targetPath)) {
    const tmpPath = `${targetPath}.${process.pid}.${Date.now()}.tmp`;
    fs.writeFileSync(tmpPath, validated.bytes);
    fs.renameSync(tmpPath, targetPath);
  }
  return targetPath;
}

export function readVerifiedReferenceAssetBytes(asset: {
  id: string;
  sha256: string;
  mimeType: string;
  storageKey: string;
  caption?: string | null;
}): Buffer {
  const label = asset.caption ? `"${asset.caption}" (${asset.id})` : asset.id;
  let targetPath: string;
  try {
    targetPath = resolvePrivateStoragePath(asset.storageKey);
  } catch {
    throw new ConflictException({
      statusCode: 409,
      code: 'REFERENCE_IMAGE_MISSING_OR_INVALID',
      message: `Selected customer-visible reference image ${label} has an invalid storage path.`,
      assetId: asset.id,
    });
  }

  if (!fs.existsSync(targetPath)) {
    throw new ConflictException({
      statusCode: 409,
      code: 'REFERENCE_IMAGE_MISSING',
      message: `Selected customer-visible reference image ${label} is missing from storage. Restore or remove the image before continuing.`,
      assetId: asset.id,
    });
  }

  const realRoot = fs.realpathSync(resolveReferenceImageDirectory());
  const realFile = fs.realpathSync(targetPath);
  const rel = path.relative(realRoot, realFile);
  if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) {
    throw new ConflictException({
      statusCode: 409,
      code: 'REFERENCE_IMAGE_MISSING_OR_INVALID',
      message: `Reference image ${label} failed storage boundary verification.`,
      assetId: asset.id,
    });
  }

  const bytes = fs.readFileSync(realFile);
  const actualSha = sha256Hex(bytes);
  if (bytes.length === 0 || actualSha !== asset.sha256) {
    throw new ConflictException({
      statusCode: 409,
      code: 'REFERENCE_IMAGE_CORRUPTED',
      message: `Selected customer-visible reference image ${label} failed SHA-256 integrity verification.`,
      assetId: asset.id,
    });
  }

  return bytes;
}

async function acquireStorageKeyAdvisoryLock(
  tx: any,
  storageKey: string,
  required = false,
): Promise<void> {
  if (typeof tx?.$executeRawUnsafe === 'function') {
    await tx.$executeRawUnsafe(`SELECT pg_advisory_xact_lock(hashtext($1))`, storageKey);
    return;
  }
  if (required) {
    throw new ConflictException('Database advisory lock capability is unavailable for safe reference asset cleanup.');
  }
}

async function isStorageKeyReferencedInDb(tx: any, storageKey: string): Promise<boolean> {
  if (
    typeof tx?.referenceImageAsset?.count !== 'function' ||
    typeof tx?.quotationReferenceImage?.count !== 'function' ||
    typeof tx?.eventQuotationTemplateImage?.count !== 'function' ||
    typeof tx?.agreementRevisionAsset?.count !== 'function' ||
    typeof tx?.eventServiceCatalogItem?.count !== 'function'
  ) {
    throw new ConflictException('Required reference tracking delegates are unavailable for safe asset cleanup.');
  }
  const assetCount = await tx.referenceImageAsset.count({ where: { storageKey } });
  const quoteRefCount = await tx.quotationReferenceImage.count({ where: { asset: { storageKey } } });
  const tplRefCount = await tx.eventQuotationTemplateImage.count({ where: { asset: { storageKey } } });
  const agrRefCount = await tx.agreementRevisionAsset.count({ where: { asset: { storageKey } } });
  const svcRefCount = await tx.eventServiceCatalogItem.count({ where: { referenceAsset: { storageKey } } });
  return assetCount + quoteRefCount + tplRefCount + agrRefCount + svcRefCount > 0;
}

/**
 * Transaction-safe orphan cleanup (Phase 1 — inside transaction):
 * Locks the ReferenceImageAsset row, re-verifies zero quotation/template/agreement references,
 * deletes the DB row, and defers physical file deletion until commit completes.
 * NEVER unlinks physical files directly during an uncommitted transaction.
 */
export async function cleanupOrphanedReferenceAssetIfUnused(
  prismaOrTx: any,
  assetId: string,
  deferredStorageKeys?: string[],
): Promise<boolean> {
  const isCommittedTopLevel = typeof prismaOrTx?.$transaction === 'function' && !deferredStorageKeys;
  if (isCommittedTopLevel) {
    const queue: string[] = [];
    const removed = await prismaOrTx.$transaction(
      async (tx: any) => cleanupOrphanedReferenceAssetIfUnused(tx, assetId, queue),
      { isolationLevel: 'Serializable', timeout: 15000 },
    );
    if (queue.length > 0) {
      await finalizeDeferredReferenceAssetCleanup(prismaOrTx, queue);
    }
    return removed;
  }

  if (typeof prismaOrTx?.$queryRawUnsafe === 'function') {
    await prismaOrTx.$queryRawUnsafe(
      `SELECT id FROM "ReferenceImageAsset" WHERE id = $1 FOR UPDATE`,
      assetId,
    );
  }

  const asset = await prismaOrTx.referenceImageAsset.findUnique({
    where: { id: assetId },
    select: {
      id: true,
      storageKey: true,
      _count: {
        select: {
          quotationImages: true,
          templateImages: true,
          agreementAssets: true,
          eventServiceItems: true,
        },
      },
    },
  });
  if (!asset) return false;
  if (
    !asset._count ||
    typeof asset._count.quotationImages !== 'number' ||
    typeof asset._count.templateImages !== 'number' ||
    typeof asset._count.agreementAssets !== 'number' ||
    typeof asset._count.eventServiceItems !== 'number'
  ) {
    throw new ConflictException('Incomplete asset reference counts for fail-closed orphan cleanup.');
  }
  const totalRefs =
    asset._count.quotationImages +
    asset._count.templateImages +
    asset._count.agreementAssets +
    asset._count.eventServiceItems;
  if (totalRefs > 0) return false;

  try {
    await prismaOrTx.referenceImageAsset.delete({ where: { id: assetId } });
  } catch {
    return false;
  }

  if (Array.isArray(deferredStorageKeys) && asset.storageKey && !deferredStorageKeys.includes(asset.storageKey)) {
    deferredStorageKeys.push(asset.storageKey);
  }
  return true;
}

/**
 * Transaction-safe orphan cleanup (Phase 2 — strictly after DB commit):
 * Acquires an exclusive PostgreSQL transaction advisory lock per storageKey under ReadCommitted isolation
 * so post-lock reference checks never read a stale snapshot, and holds that lock continuously
 * through physical removal so concurrent uploads reusing the same storageKey cannot race with unlink.
 * Retains the file if locking or reference verification fails, and remains idempotent on retry.
 */
export async function finalizeDeferredReferenceAssetCleanup(
  prisma: any,
  storageKeys: string[],
  unlinkFn: (filePath: string) => void = (p) => fs.unlinkSync(p),
): Promise<{ deletedCount: number; retainedCount: number; failedCount: number }> {
  const uniqueKeys = Array.from(new Set(storageKeys.filter(Boolean)));
  let deletedCount = 0;
  let retainedCount = 0;
  let failedCount = 0;

  if (!prisma || typeof prisma.$transaction !== 'function') {
    return { deletedCount: 0, retainedCount: uniqueKeys.length, failedCount: 0 };
  }

  for (const storageKey of uniqueKeys) {
    try {
      const outcome = await prisma.$transaction(
        async (tx: any) => {
          await acquireStorageKeyAdvisoryLock(tx, storageKey, true);
          const referenced = await isStorageKeyReferencedInDb(tx, storageKey);
          if (referenced) {
            return 'RETAINED' as const;
          }
          const filePath = resolvePrivateStoragePath(storageKey);
          if (!fs.existsSync(filePath)) {
            return 'ALREADY_ABSENT' as const;
          }
          try {
            unlinkFn(filePath);
            return 'DELETED' as const;
          } catch {
            return 'FAILED' as const;
          }
        },
        { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted, timeout: 15000 },
      );

      if (outcome === 'DELETED') {
        deletedCount++;
      } else if (outcome === 'RETAINED') {
        retainedCount++;
      } else if (outcome === 'FAILED') {
        failedCount++;
      }
    } catch {
      // If advisory locking or reference verification fails, retain physical file safely.
      retainedCount++;
    }
  }

  return { deletedCount, retainedCount, failedCount };
}

function assertMutableStructuredQuotation(quotation: any): void {
  if (!quotation) throw new NotFoundException('Quotation not found');
  if (quotation.presentationSchemaVersion !== 1) {
    throw new BadRequestException('Reference images require structured quotation presentation schema version 1');
  }
  if (
    quotation.status === QuotationStatus.FINALIZED ||
    quotation.agreementStatus === AgreementStatus.INITIATED ||
    quotation.agreementStatus === AgreementStatus.ACCEPTED ||
    hasAcceptedAgreementMarkers(quotation)
  ) {
    throw new ConflictException({
      statusCode: 409,
      code: 'QUOTATION_LOCKED_FOR_REFERENCE_IMAGES',
      message: 'Reference images cannot be modified after a quotation is finalized or an agreement is initiated or accepted.',
    });
  }
}

async function resolveAndCheckQuotationTarget(
  tx: any,
  quotationId: string,
  targetType: ReferenceTargetType,
  targetId: string,
): Promise<{ sectionId: string | null; quotationItemId: string | null }> {
  if (targetType === 'SECTION') {
    const sec = await tx.quotationSection.findFirst({
      where: { id: targetId, quotationId },
      select: { id: true },
    });
    if (!sec) {
      throw new BadRequestException('Target section does not belong to this quotation');
    }
    return { sectionId: sec.id, quotationItemId: null };
  }

  if (targetType === 'ITEM') {
    const item = await tx.quotationItem.findFirst({
      where: { id: targetId, quotationId },
      select: { id: true, pricingKind: true },
    });
    if (!item) {
      throw new BadRequestException('Target quotation item does not belong to this quotation');
    }
    if (!['ITEM', 'SERVICE', 'GROUP'].includes(item.pricingKind ?? '')) {
      throw new BadRequestException('Reference images can be attached to items, services, or commercial packages');
    }
    return { sectionId: null, quotationItemId: item.id };
  }

  throw new BadRequestException('Unsupported reference image target type');
}

export async function upsertReferenceImageAssetRecord(
  tx: any,
  validated: ValidatedReferenceImage,
  adminUserId: string,
  sourceMediaId?: string | null,
) {
  await acquireStorageKeyAdvisoryLock(tx, validated.storageKey);
  persistPrivateReferenceBytes(validated);
  const existing = await tx.referenceImageAsset.findUnique({
    where: { sha256: validated.sha256 },
  });
  if (existing) {
    // Ensure physical bytes exist cleanly if a prior file was missing while asset row lingered
    persistPrivateReferenceBytes(validated);
    return existing;
  }

  return tx.referenceImageAsset.create({
    data: {
      sha256: validated.sha256,
      mimeType: validated.mimeType,
      storageKey: validated.storageKey,
      width: validated.width,
      height: validated.height,
      byteSize: validated.byteSize,
      originalFilename: validated.originalFilename,
      sourceMediaId: sourceMediaId ?? null,
      uploadedById: adminUserId,
    },
  });
}

async function assertQuotationImageCapacity(
  tx: any,
  quotationId: string,
  targetWhere: { sectionId: string | null; quotationItemId: string | null },
  addingBytes: number,
  addingCount: number,
  addingVisibleCount: number,
): Promise<void> {
  const existingImages = await tx.quotationReferenceImage.findMany({
    where: { quotationId },
    select: {
      id: true,
      sectionId: true,
      quotationItemId: true,
      isCustomerVisible: true,
      asset: { select: { byteSize: true } },
    },
  });

  if (existingImages.length + addingCount > MAX_IMAGES_PER_QUOTATION) {
    throw new BadRequestException(
      `Quotation cannot exceed ${MAX_IMAGES_PER_QUOTATION} total reference images`,
    );
  }

  const currentVisible = existingImages.filter((r: any) => r.isCustomerVisible).length;
  if (currentVisible + addingVisibleCount > MAX_CUSTOMER_VISIBLE_IMAGES_PER_QUOTATION) {
    throw new BadRequestException(
      `Quotation cannot exceed ${MAX_CUSTOMER_VISIBLE_IMAGES_PER_QUOTATION} customer-visible reference images`,
    );
  }

  const currentTargetCount = existingImages.filter((r: any) =>
    targetWhere.sectionId
      ? r.sectionId === targetWhere.sectionId
      : r.quotationItemId === targetWhere.quotationItemId,
  ).length;
  if (currentTargetCount + addingCount > MAX_IMAGES_PER_TARGET) {
    throw new BadRequestException(
      `A single section or item cannot exceed ${MAX_IMAGES_PER_TARGET} reference images`,
    );
  }

  const currentBytes = existingImages.reduce(
    (sum: number, r: any) => sum + (r.asset?.byteSize ?? 0),
    0,
  );
  if (currentBytes + addingBytes > MAX_QUOTATION_IMAGE_TOTAL_BYTES) {
    throw new BadRequestException(
      `Total reference image payload per quotation cannot exceed ${(MAX_QUOTATION_IMAGE_TOTAL_BYTES / (1024 * 1024)).toFixed(0)} MB`,
    );
  }
}

export async function attachValidatedImagesToQuotation(
  prisma: any,
  args: {
    quotationId: string;
    adminUserId: string;
    targetType: ReferenceTargetType;
    targetId: string;
    items: Array<{ validated: ValidatedReferenceImage; caption?: string | null; isCustomerVisible?: boolean; sourceMediaId?: string | null }>;
  },
) {
  if (!args.items.length) {
    throw new BadRequestException('At least one valid image is required');
  }

  return prisma.$transaction(async (tx: any) => {
    const quotation = await tx.quotation.findFirst({
      where: { id: args.quotationId, isDeleted: false },
      select: {
        id: true,
        status: true,
        agreementStatus: true,
        activeAgreementId: true,
        acceptedAgreementId: true,
        acceptedCommercialVersion: true,
        acceptedByPhone: true,
        acceptedDocumentSha256: true,
        agreementAcceptedAt: true,
        presentationSchemaVersion: true,
      },
    });
    assertMutableStructuredQuotation(quotation);

    const targetWhere = await resolveAndCheckQuotationTarget(
      tx,
      args.quotationId,
      args.targetType,
      args.targetId,
    );

    const addingBytes = args.items.reduce((sum, entry) => sum + entry.validated.byteSize, 0);
    const addingVisible = args.items.filter((entry) => entry.isCustomerVisible === true).length;
    await assertQuotationImageCapacity(
      tx,
      args.quotationId,
      targetWhere,
      addingBytes,
      args.items.length,
      addingVisible,
    );

    const maxSortAgg = await tx.quotationReferenceImage.aggregate({
      where: {
        quotationId: args.quotationId,
        ...(targetWhere.sectionId ? { sectionId: targetWhere.sectionId } : { quotationItemId: targetWhere.quotationItemId }),
      },
      _max: { sortOrder: true },
    });
    let nextSort = (maxSortAgg._max?.sortOrder ?? -1) + 1;

    const created: any[] = [];
    for (const entry of args.items) {
      const caption = sanitizeReferenceImageCaption(entry.caption);
      const isCustomerVisible = entry.isCustomerVisible === true; // Explicit boolean, defaults false (internal only)
      const asset = await upsertReferenceImageAssetRecord(
        tx,
        entry.validated,
        args.adminUserId,
        entry.sourceMediaId,
      );
      const row = await tx.quotationReferenceImage.create({
        data: {
          quotationId: args.quotationId,
          sectionId: targetWhere.sectionId,
          quotationItemId: targetWhere.quotationItemId,
          assetId: asset.id,
          caption,
          sortOrder: nextSort++,
          isCustomerVisible,
        },
        include: { asset: true },
      });
      created.push(row);
    }

    if (addingVisible > 0) {
      const res = await tx.quotation.updateMany({
        where: {
          id: args.quotationId,
          status: { not: QuotationStatus.FINALIZED },
          agreementStatus: { notIn: [AgreementStatus.INITIATED, AgreementStatus.ACCEPTED] },
          isDeleted: false,
          AND: [...ACCEPTED_EVIDENCE_NULL_AND_PREDICATES],
        },
        data: {
          commercialVersion: { increment: 1 },
          reviewVersion: { increment: 1 },
        },
      });
      if (res.count !== 1) {
        throw new ConflictException('Quotation state changed while attaching customer-visible reference images');
      }
    }

    return created.map(serializeQuotationReferenceImage);
  }, { isolationLevel: 'Serializable', timeout: 30000 });
}

export async function attachExistingMediaToQuotation(
  prisma: any,
  args: {
    quotationId: string;
    adminUserId: string;
    mediaId: string;
    targetType: ReferenceTargetType;
    targetId: string;
    caption?: string | null;
    isCustomerVisible?: boolean;
  },
) {
  const media = await prisma.media.findUnique({ where: { id: args.mediaId } });
  if (!media || media.type !== 'IMAGE') {
    throw new NotFoundException('Authorized gallery image not found');
  }
  const filename = extractUploadFilename(media.url);
  if (!filename) {
    throw new BadRequestException('Selected gallery media has an unsupported or remote URL');
  }
  const uploadRoot = fs.realpathSync(
    resolveUploadDirectory(process.env.UPLOAD_LOCAL_DIR ?? 'uploads'),
  );
  const fullPath = path.resolve(uploadRoot, filename);
  const rel = path.relative(uploadRoot, fullPath);
  if (!rel || rel.startsWith('..') || path.isAbsolute(rel) || !fs.existsSync(fullPath)) {
    throw new NotFoundException('Selected gallery image file is unavailable on storage');
  }
  const realFile = fs.realpathSync(fullPath);
  const realRel = path.relative(uploadRoot, realFile);
  if (!realRel || realRel.startsWith('..') || path.isAbsolute(realRel)) {
    throw new ConflictException('Invalid gallery file path');
  }
  const rawBuffer = fs.readFileSync(realFile);
  const validated = sanitizeAndValidateReferenceImage(rawBuffer, undefined, filename);

  const created = await attachValidatedImagesToQuotation(prisma, {
    quotationId: args.quotationId,
    adminUserId: args.adminUserId,
    targetType: args.targetType,
    targetId: args.targetId,
    items: [
      {
        validated,
        caption: args.caption ?? media.title ?? null,
        isCustomerVisible: args.isCustomerVisible,
        sourceMediaId: media.id,
      },
    ],
  });
  return created[0];
}

export async function attachEventServiceImageToQuotation(
  prisma: any,
  args: {
    quotationId: string;
    eventServiceId: string;
    targetType: ReferenceTargetType;
    targetId: string;
    caption?: string | null;
    isCustomerVisible?: boolean;
  },
) {
  return prisma.$transaction(async (tx: any) => {
    const quotation = await tx.quotation.findFirst({
      where: { id: args.quotationId, isDeleted: false },
      select: {
        id: true,
        status: true,
        agreementStatus: true,
        activeAgreementId: true,
        acceptedAgreementId: true,
        acceptedCommercialVersion: true,
        acceptedByPhone: true,
        acceptedDocumentSha256: true,
        agreementAcceptedAt: true,
        presentationSchemaVersion: true,
      },
    });
    assertMutableStructuredQuotation(quotation);

    const targetWhere = await resolveAndCheckQuotationTarget(
      tx,
      args.quotationId,
      args.targetType,
      args.targetId,
    );

    const service = await tx.eventServiceCatalogItem.findUnique({
      where: { id: args.eventServiceId },
      include: { referenceAsset: true },
    });
    if (!service || !service.referenceAsset) {
      throw new NotFoundException('Reference image is not available for the selected event service.');
    }

    // Fail closed if the underlying private asset bytes are missing or corrupted
    readVerifiedReferenceAssetBytes({
      id: service.referenceAsset.id,
      sha256: service.referenceAsset.sha256,
      mimeType: service.referenceAsset.mimeType,
      storageKey: service.referenceAsset.storageKey,
      caption: args.caption ?? service.name,
    });

    const isCustomerVisible = args.isCustomerVisible === true;
    await assertQuotationImageCapacity(
      tx,
      args.quotationId,
      targetWhere,
      service.referenceAsset.byteSize ?? 0,
      1,
      isCustomerVisible ? 1 : 0,
    );

    const maxSortAgg = await tx.quotationReferenceImage.aggregate({
      where: {
        quotationId: args.quotationId,
        ...(targetWhere.sectionId
          ? { sectionId: targetWhere.sectionId }
          : { quotationItemId: targetWhere.quotationItemId }),
      },
      _max: { sortOrder: true },
    });
    const nextSort = (maxSortAgg._max?.sortOrder ?? -1) + 1;
    const caption = sanitizeReferenceImageCaption(
      args.caption !== undefined ? args.caption : service.name,
    );

    const row = await tx.quotationReferenceImage.create({
      data: {
        quotationId: args.quotationId,
        sectionId: targetWhere.sectionId,
        quotationItemId: targetWhere.quotationItemId,
        assetId: service.referenceAsset.id,
        caption,
        sortOrder: nextSort,
        isCustomerVisible,
      },
      include: { asset: true },
    });

    if (isCustomerVisible) {
      const res = await tx.quotation.updateMany({
        where: {
          id: args.quotationId,
          status: { not: QuotationStatus.FINALIZED },
          agreementStatus: { notIn: [AgreementStatus.INITIATED, AgreementStatus.ACCEPTED] },
          isDeleted: false,
          AND: [...ACCEPTED_EVIDENCE_NULL_AND_PREDICATES],
        },
        data: {
          commercialVersion: { increment: 1 },
          reviewVersion: { increment: 1 },
        },
      });
      if (res.count !== 1) {
        throw new ConflictException('Quotation state changed while carrying event-service reference image');
      }
    }

    return serializeQuotationReferenceImage(row);
  }, { isolationLevel: 'Serializable', timeout: 30000 });
}

export async function updateQuotationReferenceImage(
  prisma: any,
  quotationId: string,
  imageId: string,
  dto: { caption?: string | null; isCustomerVisible?: boolean; sortOrder?: number },
) {
  return prisma.$transaction(async (tx: any) => {
    const quotation = await tx.quotation.findFirst({
      where: { id: quotationId, isDeleted: false },
    });
    assertMutableStructuredQuotation(quotation);

    const existing = await tx.quotationReferenceImage.findFirst({
      where: { id: imageId, quotationId },
      include: { asset: true },
    });
    if (!existing) {
      throw new NotFoundException('Reference image not found on this quotation');
    }

    const nextVisible =
      dto.isCustomerVisible !== undefined ? Boolean(dto.isCustomerVisible) : existing.isCustomerVisible;
    const nextCaption =
      dto.caption !== undefined ? sanitizeReferenceImageCaption(dto.caption) : existing.caption;
    const nextSort =
      dto.sortOrder !== undefined ? Math.max(0, Math.floor(Number(dto.sortOrder))) : existing.sortOrder;

    if (!existing.isCustomerVisible && nextVisible) {
      const visibleCount = await tx.quotationReferenceImage.count({
        where: { quotationId, isCustomerVisible: true },
      });
      if (visibleCount + 1 > MAX_CUSTOMER_VISIBLE_IMAGES_PER_QUOTATION) {
        throw new BadRequestException(
          `Quotation cannot exceed ${MAX_CUSTOMER_VISIBLE_IMAGES_PER_QUOTATION} customer-visible reference images`,
        );
      }
    }

    const customerFacingChanged =
      existing.isCustomerVisible !== nextVisible ||
      ((existing.isCustomerVisible || nextVisible) &&
        (nextCaption !== existing.caption || nextSort !== existing.sortOrder));

    const updated = await tx.quotationReferenceImage.update({
      where: { id: imageId },
      data: {
        caption: nextCaption,
        isCustomerVisible: nextVisible,
        sortOrder: nextSort,
      },
      include: { asset: true },
    });

    if (customerFacingChanged) {
      const res = await tx.quotation.updateMany({
        where: {
          id: quotationId,
          status: { not: QuotationStatus.FINALIZED },
          agreementStatus: { notIn: [AgreementStatus.INITIATED, AgreementStatus.ACCEPTED] },
          isDeleted: false,
          AND: [...ACCEPTED_EVIDENCE_NULL_AND_PREDICATES],
        },
        data: {
          commercialVersion: { increment: 1 },
          reviewVersion: { increment: 1 },
        },
      });
      if (res.count !== 1) {
        throw new ConflictException('Quotation state changed while updating reference image');
      }
    }

    return serializeQuotationReferenceImage(updated);
  }, { isolationLevel: 'Serializable', timeout: 30000 });
}

export async function reorderQuotationReferenceImages(
  prisma: any,
  quotationId: string,
  dto: { targetType: ReferenceTargetType; targetId: string; orderedImageIds: string[] },
) {
  if (!Array.isArray(dto.orderedImageIds) || new Set(dto.orderedImageIds).size !== dto.orderedImageIds.length) {
    throw new BadRequestException('Invalid or duplicate ordered image IDs');
  }

  return prisma.$transaction(async (tx: any) => {
    const quotation = await tx.quotation.findFirst({
      where: { id: quotationId, isDeleted: false },
    });
    assertMutableStructuredQuotation(quotation);

    const targetWhere = await resolveAndCheckQuotationTarget(
      tx,
      quotationId,
      dto.targetType,
      dto.targetId,
    );
    const current = await tx.quotationReferenceImage.findMany({
      where: {
        quotationId,
        ...(targetWhere.sectionId ? { sectionId: targetWhere.sectionId } : { quotationItemId: targetWhere.quotationItemId }),
      },
      orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }],
      include: { asset: true },
    });

    if (
      current.length !== dto.orderedImageIds.length ||
      current.some((row: any) => !dto.orderedImageIds.includes(row.id))
    ) {
      throw new BadRequestException('Ordered image IDs must match all images attached to this target');
    }

    let orderChanged = false;
    for (let i = 0; i < dto.orderedImageIds.length; i++) {
      const id = dto.orderedImageIds[i];
      const existingRow = current.find((r: any) => r.id === id);
      if (existingRow && existingRow.sortOrder !== i) {
        orderChanged = true;
      }
      await tx.quotationReferenceImage.update({
        where: { id },
        data: { sortOrder: i },
      });
    }

    const anyCustomerVisible = current.some((r: any) => r.isCustomerVisible);
    if (orderChanged && anyCustomerVisible) {
      const res = await tx.quotation.updateMany({
        where: {
          id: quotationId,
          status: { not: QuotationStatus.FINALIZED },
          agreementStatus: { notIn: [AgreementStatus.INITIATED, AgreementStatus.ACCEPTED] },
          isDeleted: false,
          AND: [...ACCEPTED_EVIDENCE_NULL_AND_PREDICATES],
        },
        data: {
          commercialVersion: { increment: 1 },
          reviewVersion: { increment: 1 },
        },
      });
      if (res.count !== 1) {
        throw new ConflictException('Quotation state changed while reordering reference images');
      }
    }

    const updated = await tx.quotationReferenceImage.findMany({
      where: {
        quotationId,
        ...(targetWhere.sectionId ? { sectionId: targetWhere.sectionId } : { quotationItemId: targetWhere.quotationItemId }),
      },
      orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }],
      include: { asset: true },
    });
    return updated.map(serializeQuotationReferenceImage);
  }, { isolationLevel: 'Serializable', timeout: 30000 });
}

export async function replaceQuotationReferenceImage(
  prisma: any,
  quotationId: string,
  adminUserId: string,
  imageId: string,
  validated: ValidatedReferenceImage,
  options?: { caption?: string | null; isCustomerVisible?: boolean; sourceMediaId?: string | null },
) {
  const deferredDeletes: string[] = [];
  const result = await prisma.$transaction(async (tx: any) => {
    const quotation = await tx.quotation.findFirst({
      where: { id: quotationId, isDeleted: false },
    });
    assertMutableStructuredQuotation(quotation);

    const existing = await tx.quotationReferenceImage.findFirst({
      where: { id: imageId, quotationId },
      include: { asset: true },
    });
    if (!existing) {
      throw new NotFoundException('Reference image not found on this quotation');
    }

    const allQuotationBytes = await tx.quotationReferenceImage.findMany({
      where: { quotationId, id: { not: imageId } },
      select: { asset: { select: { byteSize: true } } },
    });
    const otherBytes = allQuotationBytes.reduce((sum: number, row: any) => sum + (row.asset?.byteSize ?? 0), 0);
    if (otherBytes + validated.byteSize > MAX_QUOTATION_IMAGE_TOTAL_BYTES) {
      throw new BadRequestException(
        `Total reference image payload per quotation cannot exceed ${(MAX_QUOTATION_IMAGE_TOTAL_BYTES / (1024 * 1024)).toFixed(0)} MB`,
      );
    }

    const nextVisible =
      options?.isCustomerVisible !== undefined ? Boolean(options.isCustomerVisible) : existing.isCustomerVisible;
    if (!existing.isCustomerVisible && nextVisible) {
      const visibleCount = await tx.quotationReferenceImage.count({
        where: { quotationId, isCustomerVisible: true },
      });
      if (visibleCount + 1 > MAX_CUSTOMER_VISIBLE_IMAGES_PER_QUOTATION) {
        throw new BadRequestException(
          `Quotation cannot exceed ${MAX_CUSTOMER_VISIBLE_IMAGES_PER_QUOTATION} customer-visible reference images`,
        );
      }
    }

    const nextCaption =
      options?.caption !== undefined ? sanitizeReferenceImageCaption(options.caption) : existing.caption;
    const newAsset = await upsertReferenceImageAssetRecord(
      tx,
      validated,
      adminUserId,
      options?.sourceMediaId,
    );

    const updated = await tx.quotationReferenceImage.update({
      where: { id: imageId },
      data: {
        assetId: newAsset.id,
        caption: nextCaption,
        isCustomerVisible: nextVisible,
      },
      include: { asset: true },
    });

    if (existing.assetId !== newAsset.id) {
      await cleanupOrphanedReferenceAssetIfUnused(tx, existing.assetId, deferredDeletes);
    }

    if (existing.isCustomerVisible || nextVisible) {
      const res = await tx.quotation.updateMany({
        where: {
          id: quotationId,
          status: { not: QuotationStatus.FINALIZED },
          agreementStatus: { notIn: [AgreementStatus.INITIATED, AgreementStatus.ACCEPTED] },
          isDeleted: false,
          AND: [...ACCEPTED_EVIDENCE_NULL_AND_PREDICATES],
        },
        data: {
          commercialVersion: { increment: 1 },
          reviewVersion: { increment: 1 },
        },
      });
      if (res.count !== 1) {
        throw new ConflictException('Quotation state changed while replacing reference image');
      }
    }

    return serializeQuotationReferenceImage(updated);
  }, { isolationLevel: 'Serializable', timeout: 30000 });

  if (deferredDeletes.length > 0) {
    await finalizeDeferredReferenceAssetCleanup(prisma, deferredDeletes);
  }
  return result;
}

export async function removeQuotationReferenceImage(
  prisma: any,
  quotationId: string,
  imageId: string,
) {
  const deferredDeletes: string[] = [];
  const result = await prisma.$transaction(async (tx: any) => {
    const quotation = await tx.quotation.findFirst({
      where: { id: quotationId, isDeleted: false },
    });
    assertMutableStructuredQuotation(quotation);

    const existing = await tx.quotationReferenceImage.findFirst({
      where: { id: imageId, quotationId },
    });
    if (!existing) {
      throw new NotFoundException('Reference image not found on this quotation');
    }

    await tx.quotationReferenceImage.delete({ where: { id: imageId } });
    await cleanupOrphanedReferenceAssetIfUnused(tx, existing.assetId, deferredDeletes);

    if (existing.isCustomerVisible) {
      const res = await tx.quotation.updateMany({
        where: {
          id: quotationId,
          status: { not: QuotationStatus.FINALIZED },
          agreementStatus: { notIn: [AgreementStatus.INITIATED, AgreementStatus.ACCEPTED] },
          isDeleted: false,
          AND: [...ACCEPTED_EVIDENCE_NULL_AND_PREDICATES],
        },
        data: {
          commercialVersion: { increment: 1 },
          reviewVersion: { increment: 1 },
        },
      });
      if (res.count !== 1) {
        throw new ConflictException('Quotation state changed while removing reference image');
      }
    }

    return { deleted: true, id: imageId };
  }, { isolationLevel: 'Serializable', timeout: 30000 });

  if (deferredDeletes.length > 0) {
    await finalizeDeferredReferenceAssetCleanup(prisma, deferredDeletes);
  }
  return result;
}

export async function readQuotationReferenceImageContent(
  prisma: any,
  args: { quotationId: string; imageId: string; requireCustomerVisible: boolean },
): Promise<{ buffer: Buffer; mimeType: string; sha256: string; caption: string | null }> {
  const row = await prisma.quotationReferenceImage.findFirst({
    where: {
      id: args.imageId,
      quotationId: args.quotationId,
      quotation: { isDeleted: false },
      ...(args.requireCustomerVisible ? { isCustomerVisible: true } : {}),
    },
    include: { asset: true },
  });
  if (!row || !row.asset) {
    throw new NotFoundException('Reference image not found');
  }
  const buffer = readVerifiedReferenceAssetBytes({
    id: row.asset.id,
    sha256: row.asset.sha256,
    mimeType: row.asset.mimeType,
    storageKey: row.asset.storageKey,
    caption: row.caption,
  });
  return {
    buffer,
    mimeType: row.asset.mimeType,
    sha256: row.asset.sha256,
    caption: row.caption ?? null,
  };
}

export function serializeQuotationReferenceImage(row: any) {
  return {
    id: row.id,
    quotationId: row.quotationId,
    sectionId: row.sectionId ?? null,
    quotationItemId: row.quotationItemId ?? null,
    targetType: row.sectionId ? ('SECTION' as const) : ('ITEM' as const),
    targetId: row.sectionId ?? row.quotationItemId,
    assetId: row.assetId,
    caption: row.caption ?? null,
    sortOrder: row.sortOrder,
    isCustomerVisible: Boolean(row.isCustomerVisible),
    mimeType: row.asset?.mimeType ?? null,
    width: row.asset?.width ?? null,
    height: row.asset?.height ?? null,
    byteSize: row.asset?.byteSize ?? null,
    sha256: row.asset?.sha256 ?? null,
    originalFilename: row.asset?.originalFilename ?? null,
    createdAt: row.createdAt,
  };
}
