import path from 'node:path';
import {
  ANNOTATION_FILE_SUFFIX,
  ANNOTATIONS_DIRECTORY,
  STORAGE_DIRECTORY,
} from '../models/Annotation';

const WINDOWS_RESERVED = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\..*)?$/i;
const UNSAFE_SEGMENT_CHARS = /[<>:"|?*%\\/\u0000-\u001f]/g;

/**
 * Normalize a workspace-relative path to POSIX separators and reject paths
 * that could escape the workspace.
 */
export function normalizeRelativePath(input: string): string | undefined {
  if (typeof input !== 'string') return undefined;
  let value = input.replace(/\\/g, '/');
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
 * Encode one path segment so it is a valid, portable file name on Windows,
 * macOS and Linux while staying human-readable for ordinary names. Characters
 * that are illegal on Windows (and `%` itself) are percent-encoded.
 */
export function encodePathSegment(segment: string): string {
  let encoded = segment.replace(
    UNSAFE_SEGMENT_CHARS,
    (char) => `%${char.charCodeAt(0).toString(16).toUpperCase().padStart(2, '0')}`,
  );
  if (encoded === '.' || encoded === '..') {
    encoded = encoded.replace(/\./g, '%2E');
  }
  // Windows trims trailing dots and spaces.
  encoded = encoded.replace(/([. ]+)$/g, (match) =>
    [...match].map((char) => `%${char.charCodeAt(0).toString(16).toUpperCase().padStart(2, '0')}`).join(''),
  );
  if (WINDOWS_RESERVED.test(encoded)) {
    // Do not use a plain prefix such as `_`, which could collide with a real
    // file that already starts with that prefix. Percent-encoding the first
    // character is reversible and collision-free because `%` itself is
    // percent-encoded in every segment.
    const first = encoded.charCodeAt(0);
    encoded = `%${first.toString(16).toUpperCase().padStart(2, '0')}${encoded.slice(1)}`;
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
  if (typeof input !== 'string') return fallback;
  const trimmed = input.trim();
  if (!trimmed) return fallback;
  const normalized = normalizeRelativePath(trimmed);
  if (!normalized) return fallback;
  return normalized;
}

/**
 * Annotation file for a source file:
 *   src/features/App.tsx -> .descript/annotations/src/features/App.tsx.json
 *
 * The full workspace-relative path is encoded, so equal file names in
 * different directories never collide and the layout stays readable.
 */
export function annotationFileRelativePath(
  workspaceRelativePath: string,
  storageDirectory: string = STORAGE_DIRECTORY,
): string | undefined {
  const rel = normalizeRelativePath(workspaceRelativePath);
  if (!rel) return undefined;
  const dir = normalizeStorageDirectory(storageDirectory);
  const encoded = rel.split('/').map(encodePathSegment).join('/');
  return `${dir}/${ANNOTATIONS_DIRECTORY}/${encoded}${ANNOTATION_FILE_SUFFIX}`;
}

/** Inverse of `annotationFileRelativePath` for scanning the storage folder. */
export function sourcePathFromAnnotationFile(
  storageRelativePath: string,
  storageDirectory: string = STORAGE_DIRECTORY,
): string | undefined {
  const dir = normalizeStorageDirectory(storageDirectory);
  const normalized = storageRelativePath.replace(/\\/g, '/');
  const prefix = `${dir}/${ANNOTATIONS_DIRECTORY}/`;
  if (!normalized.startsWith(prefix) || !normalized.endsWith(ANNOTATION_FILE_SUFFIX)) return undefined;
  const inner = normalized.slice(prefix.length, -ANNOTATION_FILE_SUFFIX.length);
  if (!inner) return undefined;
  const source = inner.split('/').map(decodePathSegment).join('/');
  return normalizeRelativePath(source);
}

export function annotationDirectoryRelativePath(storageDirectory: string = STORAGE_DIRECTORY): string {
  return `${normalizeStorageDirectory(storageDirectory)}/${ANNOTATIONS_DIRECTORY}`;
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
