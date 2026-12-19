import { NextRequest, NextResponse } from 'next/server';
import { generateSessionToken, hashSessionToken } from './crypto';
import { getConfiguredEnvSuperAdmin } from '@/lib/db/store';
import { prisma } from '@/lib/db/prisma';
import type { AdminRole, AdminUserRecord, PublicAdminUser } from '@/types';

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

export async function getAdminSettingsPayload(): Promise<{
  sessionExpiryHours: number;
  maxLoginAttempts: number;
  rateLimitWindowMinutes: number;
  superAdminClaimed?: boolean;
}> {
  try {
    const row = await prisma.adminSettings.findUnique({
      where: { singletonKey: 'GLOBAL' },
    });
    const payload = (row?.payload ?? {}) as Record<string, unknown>;
    return {
      sessionExpiryHours: Number(payload.sessionExpiryHours) || 12,
      maxLoginAttempts: Number(payload.maxLoginAttempts) || 5,
      rateLimitWindowMinutes: Number(payload.rateLimitWindowMinutes) || 15,
      superAdminClaimed: Boolean(payload.superAdminClaimed),
    };
  } catch {
    return {
      sessionExpiryHours: 12,
      maxLoginAttempts: 5,
      rateLimitWindowMinutes: 15,
      superAdminClaimed: false,
    };
  }
}

export async function checkLoginRateLimit(
  key: string
): Promise<{ allowed: boolean; retryAfterSeconds: number }> {
  const settings = await getAdminSettingsPayload();
  const maxAttempts = settings.maxLoginAttempts || 5;
  const windowMs = (settings.rateLimitWindowMinutes || 15) * 60 * 1000;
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

export async function syncEnvSuperAdminInDb(): Promise<void> {
  const envAdmin = getConfiguredEnvSuperAdmin();
  if (!envAdmin) return;
  const existing = await prisma.adminUser.findFirst({
    where: { email: envAdmin.email },
  });
  if (existing) {
    if (
      existing.passwordHash !== envAdmin.passwordHash ||
      existing.role !== 'SUPER_ADMIN' ||
      existing.status !== 'ACTIVE'
    ) {
      await prisma.adminUser.update({
        where: { id: existing.id },
        data: {
          passwordHash: envAdmin.passwordHash,
          role: 'SUPER_ADMIN',
          status: 'ACTIVE',
        },
      });
    }
  } else {
    await prisma.adminUser.create({
      data: {
        name: 'Super Admin',
        email: envAdmin.email,
        passwordHash: envAdmin.passwordHash,
        role: 'SUPER_ADMIN',
        status: 'ACTIVE',
      },
    });
  }
}

export async function isBootstrapRequired(): Promise<boolean> {
  if (hasEnvSuperAdminConfigured()) return false;
  const settings = await getAdminSettingsPayload();
  if (settings.superAdminClaimed) return false;
  const superAdmin = await prisma.adminUser.findFirst({
    where: { role: 'SUPER_ADMIN', passwordHash: { not: '' } },
  });
  return !superAdmin;
}

export function toAdminUserRecord(u: {
  id: string;
  name: string;
  email: string;
  passwordHash: string;
  role: string;
  status: string;
  lastLoginAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}): AdminUserRecord {
  return {
    id: u.id,
    name: u.name,
    email: u.email,
    passwordHash: u.passwordHash,
    role: u.role as AdminRole,
    status: u.status as 'ACTIVE' | 'INACTIVE',
    lastLoginAt: u.lastLoginAt ? u.lastLoginAt.toISOString() : null,
    createdAt: u.createdAt.toISOString(),
    updatedAt: u.updatedAt.toISOString(),
  };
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
  const settings = await getAdminSettingsPayload();
  const hours = Math.max(1, settings.sessionExpiryHours || 12);
  const maxAgeSeconds = hours * 3600;
  const expiresAtDate = new Date(Date.now() + maxAgeSeconds * 1000);
  const rawToken = generateSessionToken();
  const tokenHash = hashSessionToken(rawToken);

  await prisma.$transaction([
    prisma.adminSession.deleteMany({
      where: {
        OR: [{ revokedAt: { not: null } }, { expiresAt: { lte: new Date() } }],
      },
    }),
    prisma.adminSession.create({
      data: {
        adminUserId,
        tokenHash,
        expiresAt: expiresAtDate,
      },
    }),
  ]);

  return { rawToken, expiresAt: expiresAtDate.toISOString(), maxAgeSeconds };
}

export async function revokeSessionByRawToken(rawToken: string): Promise<void> {
  const tokenHash = hashSessionToken(rawToken);
  await prisma.adminSession.updateMany({
    where: { tokenHash, revokedAt: null },
    data: { revokedAt: new Date() },
  });
}

export async function revokeAllSessionsForAdmin(adminUserId: string): Promise<void> {
  await prisma.adminSession.updateMany({
    where: { adminUserId, revokedAt: null },
    data: { revokedAt: new Date() },
  });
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

  const tokenHash = hashSessionToken(token);
  const session = await prisma.adminSession.findUnique({
    where: { tokenHash },
  });

  if (!session || session.revokedAt || session.expiresAt.getTime() <= Date.now()) {
    return {
      ok: false,
      response: NextResponse.json(
        { error: 'Session expired or invalid. Please sign in again.' },
        { status: 401 }
      ),
    };
  }

  const adminRow = await prisma.adminUser.findUnique({
    where: { id: session.adminUserId },
  });
  if (!adminRow || adminRow.status !== 'ACTIVE') {
    await revokeAllSessionsForAdmin(session.adminUserId);
    return {
      ok: false,
      response: NextResponse.json({ error: 'Administrative account is inactive.' }, { status: 403 }),
    };
  }

  const admin = toAdminUserRecord(adminRow);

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
