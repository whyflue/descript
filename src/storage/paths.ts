import path from 'node:path';
import { ASSETS_DIRECTORY, FILE_SUFFIX, FILES_DIRECTORY, STORAGE_DIRECTORY } from '../shared/model';
import { sanitizeAssetPath } from '../shared/validation';

const WINDOWS_RESERVED = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\..*)?$/i;
const UNSAFE_SEGMENT_CHARS = /[<>:"|?*%\\/\u0000-\u001f]/g;

/**
 * Normalize a workspace-relative path to POSIX separators and reject paths
 * that could escape the workspace.
 */
export function normalizeRelativePath(input: string): string | undefined {
  if (typeof input !== 'string') return undefined;
  let value = input.trim().replace(/\\/g, '/');
  if (!value) return undefined;
  while (value.startsWith('./')) value = value.slice(2);
  value = value.replace(/\/+/g, '/');
  if (value.startsWith('/') || /^[a-zA-Z]:/.test(value)) return undefined;
  const segments = value.split('/');
  if (segments.some((segment) => segment.length === 0 || segment === '.' || segment === '..')) return undefined;
  if (value.includes('\0')) return undefined;
  return value;
}

/**
 * Encode a single path segment so it is a valid, portable file name on
 * Windows, macOS and Linux while staying human-readable for normal names.
 * Characters that are illegal on Windows (and `%` itself) are percent-encoded.
 */
export function encodePathSegment(segment: string): string {
  let encoded = segment.replace(UNSAFE_SEGMENT_CHARS, (char) => `%${char.charCodeAt(0).toString(16).toUpperCase().padStart(2, '0')}`);
  if (encoded === '.' || encoded === '..') {
    encoded = encoded.replace(/\./g, '%2E');
  }
  // Windows trims trailing dots and spaces.
  encoded = encoded.replace(/([. ]+)$/g, (match) =>
    [...match].map((char) => `%${char.charCodeAt(0).toString(16).toUpperCase().padStart(2, '0')}`).join(''),
  );
  if (WINDOWS_RESERVED.test(encoded)) {
    encoded = `_${encoded}`;
  }
  return encoded || '_';
}

export function decodePathSegment(segment: string): string {
  try {
    return decodeURIComponent(segment);
  } catch {
    return segment;
  }
}

export function normalizeStorageDirectory(input: string | undefined): string {
  const fallback = STORAGE_DIRECTORY;
  if (!input) return fallback;
  const normalized = normalizeRelativePath(input);
  if (!normalized) return fallback;
  // The storage directory should not be the workspace root itself.
  if (normalized.length === 0) return fallback;
  return normalized;
}

export function annotationFileRelativePath(
  workspaceRelativePath: string,
  storageDirectory: string = STORAGE_DIRECTORY,
): string | undefined {
  const rel = normalizeRelativePath(workspaceRelativePath);
  if (!rel) return undefined;
  const dir = normalizeStorageDirectory(storageDirectory);
  const encoded = rel.split('/').map(encodePathSegment).join('/');
  return `${dir}/${FILES_DIRECTORY}/${encoded}${FILE_SUFFIX}`;
}

/**
 * Inverse of `annotationFileRelativePath` for scanning the storage folder.
 * Returns the workspace-relative POSIX path, or undefined when the file is
 * not an annotation file of this storage directory.
 */
export function sourcePathFromAnnotationFile(
  storageRelativePath: string,
  storageDirectory: string = STORAGE_DIRECTORY,
): string | undefined {
  const dir = normalizeStorageDirectory(storageDirectory);
  const normalized = storageRelativePath.replace(/\\/g, '/');
  const prefix = `${dir}/${FILES_DIRECTORY}/`;
  if (!normalized.startsWith(prefix) || !normalized.endsWith(FILE_SUFFIX)) return undefined;
  const inner = normalized.slice(prefix.length, -FILE_SUFFIX.length);
  if (!inner) return undefined;
  const source = inner
    .split('/')
    .map(decodePathSegment)
    .join('/');
  return normalizeRelativePath(source);
}

export function storagePath(storageDirectory: string, ...segments: string[]): string {
  return [normalizeStorageDirectory(storageDirectory), ...segments].join('/');
}

export function assetFileRelativePath(assetPath: string): string | undefined {
  return sanitizeAssetPath(assetPath);
}

export function absoluteFromRelative(root: string, relative: string): string {
  const normalized = normalizeRelativePath(relative);
  if (!normalized) throw new Error(`Invalid relative path: ${relative}`);
  const absolute = path.resolve(root, ...normalized.split('/'));
  const rootResolved = path.resolve(root);
  if (absolute !== rootResolved && !absolute.startsWith(rootResolved + path.sep)) {
    throw new Error(`Path escapes workspace: ${relative}`);
  }
  return absolute;
}

export function toPosixPath(input: string): string {
  return input.split(path.sep).join('/');
}

export function basenameWithoutExtension(fileName: string): string {
  const base = fileName.replace(/\\/g, '/').split('/').pop() ?? fileName;
  const dot = base.lastIndexOf('.');
  return dot > 0 ? base.slice(0, dot) : base;
}

export function listFilesDirRelative(storageDirectory: string = STORAGE_DIRECTORY): string {
  return `${normalizeStorageDirectory(storageDirectory)}/${FILES_DIRECTORY}`;
}

export function assetsDirRelative(storageDirectory: string = STORAGE_DIRECTORY): string {
  return `${normalizeStorageDirectory(storageDirectory)}/${ASSETS_DIRECTORY}`;
}
