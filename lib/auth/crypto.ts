import crypto from 'crypto';
import bcrypt from 'bcryptjs';

const SCRYPT_KEYLEN = 64;

declare global {
  var __zetaSessionSecretFallback: string | undefined;
  var __zetaEnvHashCache: Map<string, string> | undefined;
}

function getSessionSecret(): string {
  const envSecret = process.env.SESSION_SECRET?.trim();
  if (envSecret && envSecret.length >= 16) {
    return envSecret;
  }
  if (!globalThis.__zetaSessionSecretFallback) {
    globalThis.__zetaSessionSecretFallback = crypto.randomBytes(32).toString('hex');
  }
  return globalThis.__zetaSessionSecretFallback;
}

export function stripWrappingQuotes(value: string): string {
  const trimmed = value.trim();
  if (
    trimmed.length >= 2 &&
    ((trimmed.startsWith('"') && trimmed.endsWith('"')) ||
      (trimmed.startsWith("'") && trimmed.endsWith("'")))
  ) {
    return trimmed.slice(1, -1).trim();
  }
  return trimmed;
}

const BCRYPT_REGEX = /^\$2[aby]\$\d{2}\$[./A-Za-z0-9]{53}$/;
const SCRYPT_REGEX = /^(?:scrypt:)?([0-9a-fA-F]{16,128}):([0-9a-fA-F]{32,256})$/;
const SHA256_REGEX = /^(?:sha256:)?([0-9a-fA-F]{64})$/;
const SHA512_REGEX = /^(?:sha512:)?([0-9a-fA-F]{128})$/;

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, SCRYPT_KEYLEN).toString('hex');
  return `${salt}:${derived}`;
}

/**
 * Normalizes a server-side environment credential into a stored cryptographic hash.
 * Supports scrypt ("salt:keyHex"), bcrypt ("$2a$/$2b$/$2y$"), SHA-256/SHA-512 hex digests,
 * or a server-only secret passcode (hashed in memory with scrypt so plaintext is never persisted).
 */
export function normalizeEnvPasswordToHash(rawEnvValue: string): string {
  const cleaned = stripWrappingQuotes(rawEnvValue);
  if (!cleaned) return '';

  if (BCRYPT_REGEX.test(cleaned)) {
    return cleaned;
  }
  const scryptMatch = cleaned.match(SCRYPT_REGEX);
  if (scryptMatch) {
    return `${scryptMatch[1]}:${scryptMatch[2]}`;
  }
  const sha256Match = cleaned.match(SHA256_REGEX);
  if (sha256Match) {
    return `sha256:${sha256Match[1].toLowerCase()}`;
  }
  const sha512Match = cleaned.match(SHA512_REGEX);
  if (sha512Match) {
    return `sha512:${sha512Match[1].toLowerCase()}`;
  }

  // Raw server-side secret passcode: derive a salted scrypt hash in memory and cache by fingerprint
  if (!globalThis.__zetaEnvHashCache) {
    globalThis.__zetaEnvHashCache = new Map();
  }
  const fingerprint = computeChecksum(cleaned);
  const cached = globalThis.__zetaEnvHashCache.get(fingerprint);
  if (cached) {
    return cached;
  }
  const derivedHash = hashPassword(cleaned);
  globalThis.__zetaEnvHashCache.set(fingerprint, derivedHash);
  return derivedHash;
}

export function verifyPassword(password: string, storedHash: string): boolean {
  if (!password || !storedHash) {
    return false;
  }
  const normalized = stripWrappingQuotes(storedHash);

  // 1. Standard bcrypt ($2a$, $2b$, $2y$)
  if (BCRYPT_REGEX.test(normalized)) {
    try {
      const compatible = normalized.startsWith('$2y$')
        ? `$2a$${normalized.slice(4)}`
        : normalized;
      return bcrypt.compareSync(password, compatible);
    } catch {
      return false;
    }
  }

  // 2. Native scrypt ("salt:derivedKeyHex" or "scrypt:salt:derivedKeyHex")
  const scryptMatch = normalized.match(SCRYPT_REGEX);
  if (scryptMatch) {
    const [, salt, keyHex] = scryptMatch;
    try {
      const keyBuf = Buffer.from(keyHex, 'hex');
      if (keyBuf.length === 0) return false;
      const derivedBuf = crypto.scryptSync(password, salt, keyBuf.length);
      if (keyBuf.length !== derivedBuf.length) return false;
      return crypto.timingSafeEqual(keyBuf, derivedBuf);
    } catch {
      return false;
    }
  }

  // 3. SHA-256 hex digest ("sha256:<64hex>" or "<64hex>")
  const sha256Match = normalized.match(SHA256_REGEX);
  if (sha256Match) {
    try {
      const expectedBuf = Buffer.from(sha256Match[1].toLowerCase(), 'hex');
      const actualBuf = crypto.createHash('sha256').update(password).digest();
      if (expectedBuf.length !== actualBuf.length) return false;
      return crypto.timingSafeEqual(expectedBuf, actualBuf);
    } catch {
      return false;
    }
  }

  // 4. SHA-512 hex digest ("sha512:<128hex>" or "<128hex>")
  const sha512Match = normalized.match(SHA512_REGEX);
  if (sha512Match) {
    try {
      const expectedBuf = Buffer.from(sha512Match[1].toLowerCase(), 'hex');
      const actualBuf = crypto.createHash('sha512').update(password).digest();
      if (expectedBuf.length !== actualBuf.length) return false;
      return crypto.timingSafeEqual(expectedBuf, actualBuf);
    } catch {
      return false;
    }
  }

  return false;
}

export function generateSessionToken(): string {
  return crypto.randomBytes(32).toString('hex');
}

export function hashSessionToken(rawToken: string): string {
  return crypto
    .createHmac('sha256', getSessionSecret())
    .update(rawToken)
    .digest('hex');
}

export function computeChecksum(input: string | Buffer): string {
  return crypto.createHash('sha256').update(input).digest('hex');
}
