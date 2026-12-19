import type { StoreRecord } from '@/types';

export const CANONICAL_STORE_QR_ORIGIN = 'https://zetaassist.in';
export const STORE_QR_PATH_PREFIX = '/store/';
export const QR_IDENTIFIER_PATTERN = /^[A-Za-z0-9_-]{1,128}$/;

export type StoreQrParseResult =
  | {
      valid: true;
      identifier: string;
      canonicalUrl: string;
    }
  | {
      valid: false;
      error: string;
    };

function hasUnsafePathSequence(raw: string): boolean {
  const lower = raw.toLowerCase();
  return (
    raw.includes('..') ||
    raw.includes('\\') ||
    lower.includes('%2e') ||
    lower.includes('%2f') ||
    lower.includes('%5c')
  );
}

/**
 * Parses and validates a pre-generated Store QR URL matching:
 * https://zetaassist.in/store/{identifier}
 */
export function parseStoreQrUrl(rawUrl: string): StoreQrParseResult {
  if (typeof rawUrl !== 'string') {
    return { valid: false, error: 'QR URL must be a string.' };
  }

  const trimmed = rawUrl.trim();
  if (!trimmed) {
    return { valid: false, error: 'QR URL is required.' };
  }

  if (/[\s\x00-\x1f\x7f]/.test(trimmed)) {
    return { valid: false, error: 'QR URL contains invalid whitespace or control characters.' };
  }

  if (hasUnsafePathSequence(trimmed)) {
    return { valid: false, error: 'QR URL contains an unsafe path sequence.' };
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { valid: false, error: 'Enter a valid Store QR URL.' };
  }

  if (parsed.protocol !== 'https:') {
    return {
      valid: false,
      error: `QR URL must use ${CANONICAL_STORE_QR_ORIGIN}${STORE_QR_PATH_PREFIX}{identifier}.`,
    };
  }

  if (
    parsed.hostname.toLowerCase() !== 'zetaassist.in' ||
    parsed.port !== '' ||
    parsed.username !== '' ||
    parsed.password !== ''
  ) {
    return {
      valid: false,
      error: `QR URL must belong to ${CANONICAL_STORE_QR_ORIGIN}.`,
    };
  }

  if (parsed.search !== '' || parsed.hash !== '') {
    return {
      valid: false,
      error: 'QR URL must not include query parameters or hash fragments.',
    };
  }

  if (!parsed.pathname.startsWith(STORE_QR_PATH_PREFIX)) {
    return {
      valid: false,
      error: `QR URL path must start with ${STORE_QR_PATH_PREFIX}.`,
    };
  }

  const remainder = parsed.pathname.slice(STORE_QR_PATH_PREFIX.length);
  if (!remainder) {
    return { valid: false, error: 'QR URL is missing the store identifier.' };
  }

  if (remainder.includes('/')) {
    return {
      valid: false,
      error: 'QR URL must contain a single identifier segment under /store/{identifier}.',
    };
  }

  if (!QR_IDENTIFIER_PATTERN.test(remainder)) {
    return {
      valid: false,
      error:
        'QR identifier may only contain letters, numbers, hyphens, and underscores (1–128 characters).',
    };
  }

  return {
    valid: true,
    identifier: remainder,
    canonicalUrl: formatStoreQrUrl(remainder),
  };
}

/**
 * Validates a standalone pre-generated Store QR identifier.
 */
export function validateQrIdentifier(rawIdentifier: string): StoreQrParseResult {
  if (typeof rawIdentifier !== 'string') {
    return { valid: false, error: 'QR identifier must be a string.' };
  }

  const trimmed = rawIdentifier.trim();
  if (!trimmed) {
    return { valid: false, error: 'QR identifier is required.' };
  }

  if (/[\s\x00-\x1f\x7f]/.test(trimmed) || hasUnsafePathSequence(trimmed)) {
    return { valid: false, error: 'QR identifier contains invalid characters.' };
  }

  if (!QR_IDENTIFIER_PATTERN.test(trimmed)) {
    return {
      valid: false,
      error:
        'QR identifier may only contain letters, numbers, hyphens, and underscores (1–128 characters).',
    };
  }

  return {
    valid: true,
    identifier: trimmed,
    canonicalUrl: formatStoreQrUrl(trimmed),
  };
}

/**
 * Accepts either a full Store QR URL (validated strictly via parseStoreQrUrl)
 * or a standalone identifier (validated strictly via validateQrIdentifier) for Admin edit screens.
 */
export function extractQrIdentifierFromInput(rawInput: string): StoreQrParseResult {
  if (typeof rawInput !== 'string') {
    return { valid: false, error: 'QR input must be a string.' };
  }
  const trimmed = rawInput.trim();
  if (!trimmed) {
    return { valid: false, error: 'QR identifier or URL is required.' };
  }
  if (trimmed.includes('://') || trimmed.includes('/')) {
    return parseStoreQrUrl(trimmed);
  }
  return validateQrIdentifier(trimmed);
}

export function formatStoreQrUrl(identifier: string): string {
  return `${CANONICAL_STORE_QR_ORIGIN}${STORE_QR_PATH_PREFIX}${identifier}`;
}

export function findStoreByQrIdentifier(
  stores: readonly Pick<StoreRecord, 'id' | 'name' | 'code' | 'qrIdentifier'>[],
  identifier: string,
  excludeStoreId?: string
): Pick<StoreRecord, 'id' | 'name' | 'code' | 'qrIdentifier'> | null {
  for (const store of stores) {
    if (excludeStoreId && store.id === excludeStoreId) continue;
    if (store.qrIdentifier && store.qrIdentifier === identifier) {
      return store;
    }
  }
  return null;
}
