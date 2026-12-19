import { NextRequest, NextResponse } from 'next/server';
import { verifyPassword } from '@/lib/auth/crypto';
import {
  attachSessionCookie,
  checkLoginRateLimit,
  clearFailedLoginAttempts,
  createAdminSession,
  getClientIp,
  recordFailedLoginAttempt,
  toPublicAdmin,
} from '@/lib/auth/session';
import { ensureStoreLoaded, persistStore } from '@/lib/db/store';
import { recordAuditLog } from '@/lib/services/audit';
import { loginSchema } from '@/lib/validations/schemas';

export async function POST(req: NextRequest) {
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: 'Invalid request body.' }, { status: 400 });
  }

  const parsed = loginSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message || 'Invalid credentials format.' },
      { status: 400 }
    );
  }

  const email = parsed.data.email.toLowerCase();
  const ip = getClientIp(req);
  const rateKey = `${ip}:${email}`;

  const rateStatus = checkLoginRateLimit(rateKey);
  if (!rateStatus.allowed) {
    return NextResponse.json(
      {
        error: `Too many login attempts. Try again in ${Math.ceil(rateStatus.retryAfterSeconds / 60)} minute(s).`,
      },
      { status: 429 }
    );
  }

  const store = await ensureStoreLoaded();
  const admin = store.adminUsers.find((u) => u.email.toLowerCase() === email);

  // Generic failure message avoids revealing whether the email address exists
  if (!admin || !admin.passwordHash || !verifyPassword(parsed.data.password, admin.passwordHash)) {
    recordFailedLoginAttempt(rateKey);
    return NextResponse.json(
      { error: 'Invalid email address or password.' },
      { status: 401 }
    );
  }

  if (admin.status !== 'ACTIVE') {
    recordFailedLoginAttempt(rateKey);
    return NextResponse.json(
      { error: 'This administrative account is inactive. Contact a Super Admin.' },
      { status: 403 }
    );
  }

  clearFailedLoginAttempts(rateKey);
  const now = new Date().toISOString();
  admin.lastLoginAt = now;
  admin.updatedAt = now;
  await await persistStore();

  const session = await createAdminSession(admin.id);

  await recordAuditLog({
    actorAdminId: admin.id,
    actorName: admin.name,
    actorRole: admin.role,
    action: 'ADMIN_LOGIN',
    module: 'Authentication',
    recordId: admin.id,
    updatedValue: { email: admin.email, role: admin.role },
    remarks: 'Administrative session established.',
  });
  await await persistStore();

  const res = NextResponse.json({
    user: toPublicAdmin(admin),
    token: session.rawToken,
    expiresAt: session.expiresAt,
  });
  attachSessionCookie(res, session.rawToken, session.maxAgeSeconds, req);
  return res;
}
