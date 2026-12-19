import { NextRequest, NextResponse } from 'next/server';
import { generateSessionToken, hashSessionToken } from './crypto';
import {
  ensureStoreLoaded,
  generateId,
  getConfiguredEnvSuperAdmin,
  getStore,
  persistStore,
} from '@/lib/db/store';
import type { AdminUserRecord, PublicAdminUser } from '@/types';

export const SESSION_COOKIE_NAME = 'zeta_admin_session';

interface RateLimitBucket {
  attempts: number[];
}

declare global {
  var __zetaLoginRateLimits: Map<string, RateLimitBucket> | undefined;
}

function getRateLimitMap(): Map<string, RateLimitBucket> {
  if (!globalThis.__zetaLoginRateLimits) {
    globalThis.__zetaLoginRateLimits = new Map();
  }
  return globalThis.__zetaLoginRateLimits;
}

export function getClientIp(req: NextRequest): string {
  const forwarded = req.headers.get('x-forwarded-for');
  if (forwarded) {
    return forwarded.split(',')[0].trim();
  }
  return req.headers.get('x-real-ip') || 'unknown';
}

export function checkLoginRateLimit(key: string): { allowed: boolean; retryAfterSeconds: number } {
  const store = getStore();
  const maxAttempts = store.settings.maxLoginAttempts || 5;
  const windowMs = (store.settings.rateLimitWindowMinutes || 15) * 60 * 1000;
  const now = Date.now();
  const map = getRateLimitMap();
  const bucket = map.get(key) ?? { attempts: [] };
  bucket.attempts = bucket.attempts.filter((ts) => now - ts < windowMs);
  map.set(key, bucket);

  if (bucket.attempts.length >= maxAttempts) {
    const oldest = bucket.attempts[0];
    const retryAfterSeconds = Math.max(1, Math.ceil((windowMs - (now - oldest)) / 1000));
    return { allowed: false, retryAfterSeconds };
  }
  return { allowed: true, retryAfterSeconds: 0 };
}

export function recordFailedLoginAttempt(key: string): void {
  const map = getRateLimitMap();
  const bucket = map.get(key) ?? { attempts: [] };
  bucket.attempts.push(Date.now());
  map.set(key, bucket);
}

export function clearFailedLoginAttempts(key: string): void {
  getRateLimitMap().delete(key);
}

export function hasEnvSuperAdminConfigured(): boolean {
  return Boolean(getConfiguredEnvSuperAdmin());
}

export function isBootstrapRequired(): boolean {
  const store = getStore();
  if (hasEnvSuperAdminConfigured()) return false;
  if (store.meta.superAdminClaimed) return false;
  const superAdmin = store.adminUsers.find((u) => u.role === 'SUPER_ADMIN' && u.passwordHash);
  return !superAdmin;
}

export function toPublicAdmin(user: AdminUserRecord): PublicAdminUser {
  const { passwordHash: _ignored, ...rest } = user;
  void _ignored;
  return rest;
}

export async function createAdminSession(adminUserId: string): Promise<{
  rawToken: string;
  expiresAt: string;
  maxAgeSeconds: number;
}> {
  const store = getStore();
  const hours = Math.max(1, store.settings.sessionExpiryHours || 12);
  const maxAgeSeconds = hours * 3600;
  const expiresAt = new Date(Date.now() + maxAgeSeconds * 1000).toISOString();
  const rawToken = generateSessionToken();
  const tokenHash = hashSessionToken(rawToken);

  const nowMs = Date.now();
  store.adminSessions = store.adminSessions.filter(
    (s) => !s.revokedAt && new Date(s.expiresAt).getTime() > nowMs
  );

  store.adminSessions.push({
    id: generateId('ses'),
    adminUserId,
    tokenHash,
    expiresAt,
    revokedAt: null,
    createdAt: new Date().toISOString(),
  });
  await persistStore();

  return { rawToken, expiresAt, maxAgeSeconds };
}

export async function revokeSessionByRawToken(rawToken: string): Promise<void> {
  const store = getStore();
  const tokenHash = hashSessionToken(rawToken);
  const now = new Date().toISOString();
  for (const session of store.adminSessions) {
    if (session.tokenHash === tokenHash && !session.revokedAt) {
      session.revokedAt = now;
    }
  }
  await persistStore();
}

export async function revokeAllSessionsForAdmin(adminUserId: string): Promise<void> {
  const store = getStore();
  const now = new Date().toISOString();
  for (const session of store.adminSessions) {
    if (session.adminUserId === adminUserId && !session.revokedAt) {
      session.revokedAt = now;
    }
  }
  await persistStore();
}

export function attachSessionCookie(
  res: NextResponse,
  rawToken: string,
  maxAgeSeconds: number,
  req: NextRequest
): void {
  const proto =
    req.headers.get('x-forwarded-proto') || (req.url.startsWith('https://') ? 'https' : 'http');
  const isHttps = proto === 'https';
  const parts = [
    `${SESSION_COOKIE_NAME}=${rawToken}`,
    'Path=/',
    `Max-Age=${maxAgeSeconds}`,
    'HttpOnly',
  ];
  if (isHttps) {
    parts.push('Secure', 'SameSite=None', 'Partitioned');
  } else {
    parts.push('SameSite=Lax');
  }
  res.headers.append('Set-Cookie', parts.join('; '));
}

export function clearSessionCookie(res: NextResponse, req: NextRequest): void {
  const proto =
    req.headers.get('x-forwarded-proto') || (req.url.startsWith('https://') ? 'https' : 'http');
  const isHttps = proto === 'https';
  const parts = [`${SESSION_COOKIE_NAME}=`, 'Path=/', 'Max-Age=0', 'HttpOnly'];
  if (isHttps) {
    parts.push('Secure', 'SameSite=None', 'Partitioned');
  } else {
    parts.push('SameSite=Lax');
  }
  res.headers.append('Set-Cookie', parts.join('; '));
}

export function extractTokenFromRequest(req: NextRequest): {
  token: string | null;
  source: 'bearer' | 'cookie' | null;
} {
  const authHeader = req.headers.get('authorization');
  if (authHeader && authHeader.startsWith('Bearer ')) {
    const token = authHeader.slice('Bearer '.length).trim();
    if (token) return { token, source: 'bearer' };
  }
  const cookieToken = req.cookies.get(SESSION_COOKIE_NAME)?.value?.trim();
  if (cookieToken) {
    return { token: cookieToken, source: 'cookie' };
  }
  return { token: null, source: null };
}

function isMutatingMethod(method: string): boolean {
  return ['POST', 'PUT', 'PATCH', 'DELETE'].includes(method.toUpperCase());
}

function passesCsrfCheck(req: NextRequest): boolean {
  if (req.headers.get('x-requested-with') === 'ZetaAssist-Admin') {
    return true;
  }
  const origin = req.headers.get('origin');
  const host = req.headers.get('x-forwarded-host') || req.headers.get('host');
  if (!origin || !host) return false;
  try {
    const parsedOrigin = new URL(origin);
    return parsedOrigin.host === host;
  } catch {
    return false;
  }
}

export interface AuthSuccess {
  ok: true;
  admin: AdminUserRecord;
  rawToken: string;
}

export interface AuthFailure {
  ok: false;
  response: NextResponse;
}

export async function requireAdmin(
  req: NextRequest,
  options?: { requireSuperAdmin?: boolean }
): Promise<AuthSuccess | AuthFailure> {
  await ensureStoreLoaded();

  const { token, source } = extractTokenFromRequest(req);
  if (!token || !source) {
    return {
      ok: false,
      response: NextResponse.json({ error: 'Authentication required.' }, { status: 401 }),
    };
  }

  if (source === 'cookie' && isMutatingMethod(req.method) && !passesCsrfCheck(req)) {
    return {
      ok: false,
      response: NextResponse.json({ error: 'Invalid request origin.' }, { status: 403 }),
    };
  }

  const store = getStore();
  const tokenHash = hashSessionToken(token);
  const session = store.adminSessions.find((s) => s.tokenHash === tokenHash);

  if (!session || session.revokedAt || new Date(session.expiresAt).getTime() <= Date.now()) {
    return {
      ok: false,
      response: NextResponse.json(
        { error: 'Session expired or invalid. Please sign in again.' },
        { status: 401 }
      ),
    };
  }

  const admin = store.adminUsers.find((u) => u.id === session.adminUserId);
  if (!admin || admin.status !== 'ACTIVE') {
    await revokeAllSessionsForAdmin(session.adminUserId);
    return {
      ok: false,
      response: NextResponse.json({ error: 'Administrative account is inactive.' }, { status: 403 }),
    };
  }

  if (options?.requireSuperAdmin && admin.role !== 'SUPER_ADMIN') {
    return {
      ok: false,
      response: NextResponse.json(
        { error: 'Super Admin authorization is required for this operation.' },
        { status: 403 }
      ),
    };
  }

  return { ok: true, admin, rawToken: token };
}
