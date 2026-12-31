import {
  accessSync,
  constants,
  existsSync,
  lstatSync,
  mkdirSync,
  promises as fsPromises,
  realpathSync,
  statSync,
} from 'fs';
import { basename, dirname, isAbsolute, join, resolve } from 'path';

export function resolveUploadDirectory(uploadLocalDir: string): string {
  if (isAbsolute(uploadLocalDir)) {
    return uploadLocalDir;
  }

  const cwdDir = resolve(process.cwd(), uploadLocalDir);
  const apiDir = resolve(process.cwd(), 'apps', 'api', uploadLocalDir);

  if (existsSync(cwdDir)) {
    return cwdDir;
  }

  if (existsSync(apiDir)) {
    return apiDir;
  }

  if (existsSync(resolve(process.cwd(), 'apps', 'api'))) {
    return apiDir;
  }

  return join(process.cwd(), uploadLocalDir);
}

function normalizeFsComparePath(target: string): string {
  return process.platform === 'win32' ? target.toLowerCase() : target;
}

function isSameOrNestedPath(a: string, b: string): boolean {
  const normA = normalizeFsComparePath(a);
  const normB = normalizeFsComparePath(b);
  const sep = process.platform === 'win32' ? '\\' : '/';
  return (
    normA === normB ||
    normB.startsWith(`${normA}${sep}`) ||
    normA.startsWith(`${normB}${sep}`)
  );
}

/**
 * Resolves the canonical filesystem path for a configured storage root,
 * traversing symlinks/Windows junctions and failing closed on broken links.
 */
export function resolveCanonicalStoragePathFailClosed(targetPath: string): string {
  if (!targetPath || typeof targetPath !== 'string' || !targetPath.trim()) {
    throw new Error('Storage path cannot be empty.');
  }
  const resolved = resolve(targetPath);
  let cursor = resolved;
  const pendingSegments: string[] = [];

  while (!existsSync(cursor)) {
    try {
      const lst = lstatSync(cursor);
      if (lst.isSymbolicLink()) {
        throw new Error(`Broken symbolic link or junction detected at storage path: ${cursor}`);
      }
    } catch (err: any) {
      if (err?.code !== 'ENOENT') {
        throw new Error(
          `Cannot inspect storage path "${cursor}": ${err instanceof Error ? err.message : String(err)}`,
        );
      }
    }
    const parent = dirname(cursor);
    if (parent === cursor) {
      throw new Error(`Cannot establish canonical ancestor for storage path: ${resolved}`);
    }
    pendingSegments.unshift(basename(cursor));
    cursor = parent;
  }

  let canonicalBase: string;
  try {
    canonicalBase = realpathSync.native(cursor);
  } catch (err) {
    throw new Error(
      `Failed to canonicalize storage path "${cursor}": ${err instanceof Error ? err.message : String(err)}`,
    );
  }

  return pendingSegments.length > 0
    ? resolve(canonicalBase, ...pendingSegments)
    : canonicalBase;
}

export interface StorageIsolationOptions {
  verifyDirectoriesExistAndWritable?: boolean;
  ensureDirectories?: boolean;
}

/**
 * Ensures the public static uploads directory and the private reference-image directory
 * are physically and lexically isolated (neither equal nor nested, even across symlinks/junctions).
 */
export function assertStorageDirectoriesIsolated(
  publicUploadDir: string,
  privateReferenceDir: string,
  options?: StorageIsolationOptions,
): { publicUploadDir: string; privateReferenceDir: string } {
  const pubLex = resolve(publicUploadDir);
  const privLex = resolve(privateReferenceDir);

  if (isSameOrNestedPath(pubLex, privLex)) {
    throw new Error(
      `Storage isolation violation: UPLOAD_LOCAL_DIR (${pubLex}) and REFERENCE_IMAGE_DIR (${privLex}) must not overlap or nest.`,
    );
  }

  let pubCanon = resolveCanonicalStoragePathFailClosed(pubLex);
  let privCanon = resolveCanonicalStoragePathFailClosed(privLex);

  if (isSameOrNestedPath(pubCanon, privCanon)) {
    throw new Error(
      `Storage isolation violation (canonical target): UPLOAD_LOCAL_DIR (${pubCanon}) and REFERENCE_IMAGE_DIR (${privCanon}) resolve to overlapping filesystem locations.`,
    );
  }

  if (options?.ensureDirectories) {
    if (!existsSync(pubCanon)) mkdirSync(pubCanon, { recursive: true });
    if (!existsSync(privCanon)) mkdirSync(privCanon, { recursive: true });
    pubCanon = resolveCanonicalStoragePathFailClosed(pubLex);
    privCanon = resolveCanonicalStoragePathFailClosed(privLex);
    if (isSameOrNestedPath(pubCanon, privCanon)) {
      throw new Error(
        `Storage isolation violation after creation: ${pubCanon} and ${privCanon} overlap.`,
      );
    }
  }

  if (options?.verifyDirectoriesExistAndWritable) {
    for (const [label, dir] of [
      ['UPLOAD_LOCAL_DIR', pubCanon],
      ['REFERENCE_IMAGE_DIR', privCanon],
    ] as const) {
      if (!existsSync(dir)) {
        throw new Error(`Storage initialization failure: ${label} (${dir}) does not exist.`);
      }
      const st = statSync(dir);
      if (!st.isDirectory()) {
        throw new Error(`Storage initialization failure: ${label} (${dir}) is not a directory.`);
      }
      accessSync(dir, constants.R_OK | constants.W_OK);
    }
  }

  return { publicUploadDir: pubCanon, privateReferenceDir: privCanon };
}

/**
 * Validates that an incoming HTTP /uploads/* path stays inside canonicalUploadRoot
 * and does not traverse any symbolic links or Windows junctions.
 */
export function resolveUploadStaticRequestPath(
  canonicalUploadRoot: string,
  requestPath: string,
): string | null {
  if (!requestPath || typeof requestPath !== 'string') return null;
  let decoded: string;
  try {
    decoded = decodeURIComponent(requestPath);
  } catch {
    return null;
  }
  if (decoded.includes('\0') || decoded.includes('\\')) return null;
  const rel = decoded.replace(/^\/+/, '');
  if (!rel) return null;
  const segments = rel.split('/');
  if (segments.some((s) => !s || s === '.' || s === '..' || s.startsWith('.'))) {
    return null;
  }

  const rootCanon = resolveCanonicalStoragePathFailClosed(canonicalUploadRoot);
  const sep = process.platform === 'win32' ? '\\' : '/';
  let current = rootCanon;
  for (const seg of segments) {
    current = resolve(current, seg);
    try {
      const lst = lstatSync(current);
      if (lst.isSymbolicLink()) {
        return null;
      }
    } catch (err: any) {
      if (err?.code === 'ENOENT') {
        return null;
      }
      return null;
    }
  }

  try {
    const fileCanon = realpathSync.native(current);
    const normRoot = normalizeFsComparePath(rootCanon);
    const normFile = normalizeFsComparePath(fileCanon);
    if (!normFile.startsWith(`${normRoot}${sep}`)) {
      return null;
    }
    const st = statSync(fileCanon);
    if (!st.isFile()) return null;
    return fileCanon;
  } catch {
    return null;
  }
}

/**
 * Safely extracts the base filename from an upload URL or relative path.
 * Strips domain, query params, hashes, and '/uploads/' prefix.
 * Rejects path traversal attempts.
 */
export function extractUploadFilename(fileUrlOrName?: string | null): string | null {
  if (!fileUrlOrName || typeof fileUrlOrName !== 'string') return null;

  let cleaned = fileUrlOrName.trim();
  if (cleaned.startsWith('http://') || cleaned.startsWith('https://')) {
    try {
      cleaned = new URL(cleaned).pathname;
    } catch {
      // ignore
    }
  }

  if (cleaned.includes('/uploads/')) {
    cleaned = cleaned.substring(cleaned.indexOf('/uploads/') + '/uploads/'.length);
  } else if (cleaned.startsWith('/')) {
    cleaned = cleaned.replace(/^\/+/, '');
  }

  // Strip query string or hash if present
  cleaned = cleaned.split('?')[0].split('#')[0];

  const fileName = basename(cleaned);
  if (
    !fileName ||
    fileName === '.' ||
    fileName === '..' ||
    fileName.includes('/') ||
    fileName.includes('\\')
  ) {
    return null;
  }

  return fileName;
}

/**
 * Safely deletes a file from the uploads directory if it exists.
 * Returns true if deleted, false if file did not exist or was invalid.
 */
export async function deleteUploadedFile(fileUrlOrName?: string | null): Promise<boolean> {
  const fileName = extractUploadFilename(fileUrlOrName);
  if (!fileName) return false;

  try {
    const uploadDir = resolveUploadDirectory(process.env.UPLOAD_LOCAL_DIR ?? 'uploads');
    const fullPath = resolve(uploadDir, fileName);

    // Prevent directory traversal outside uploadDir
    if (!fullPath.startsWith(resolve(uploadDir))) {
      return false;
    }

    if (existsSync(fullPath)) {
      await fsPromises.unlink(fullPath);
      return true;
    }
  } catch (error) {
    console.warn(`[Upload] Failed to delete file "${fileUrlOrName}":`, error);
  }
  return false;
}


