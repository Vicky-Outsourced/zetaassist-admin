import { NextRequest, NextResponse } from 'next/server';
import { verifyPassword } from '@/lib/auth/crypto';
import {
  attachSessionCookie,
  checkLoginRateLimit,
  clearFailedLoginAttempts,
  createAdminSession,
  getClientIp,
  recordFailedLoginAttempt,
  syncEnvSuperAdminInDb,
  toAdminUserRecord,
  toPublicAdmin,
} from '@/lib/auth/session';
import { prisma } from '@/lib/db/prisma';
import { recordAuditLog } from '@/lib/services/audit';
import { loginSchema } from '@/lib/validations/schemas';
import type { AdminRole } from '@/types';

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

  const rateStatus = await checkLoginRateLimit(rateKey);
  if (!rateStatus.allowed) {
    return NextResponse.json(
      {
        error: `Too many login attempts. Try again in ${Math.ceil(rateStatus.retryAfterSeconds / 60)} minute(s).`,
      },
      { status: 429 }
    );
  }

  await syncEnvSuperAdminInDb();
  const adminRow = await prisma.adminUser.findUnique({ where: { email } });

  if (!adminRow || !adminRow.passwordHash || !verifyPassword(parsed.data.password, adminRow.passwordHash)) {
    recordFailedLoginAttempt(rateKey);
    return NextResponse.json({ error: 'Invalid email address or password.' }, { status: 401 });
  }

  if (adminRow.status !== 'ACTIVE') {
    recordFailedLoginAttempt(rateKey);
    return NextResponse.json(
      { error: 'This administrative account is inactive. Contact a Super Admin.' },
      { status: 403 }
    );
  }

  clearFailedLoginAttempts(rateKey);
  const updated = await prisma.adminUser.update({
    where: { id: adminRow.id },
    data: { lastLoginAt: new Date() },
  });

  const session = await createAdminSession(updated.id);

  await recordAuditLog({
    actorAdminId: updated.id,
    actorName: updated.name,
    actorRole: updated.role as AdminRole,
    action: 'ADMIN_LOGIN',
    module: 'Authentication',
    recordId: updated.id,
    updatedValue: { email: updated.email, role: updated.role },
    remarks: 'Administrative session established.',
  });

  const res = NextResponse.json({
    user: toPublicAdmin(toAdminUserRecord(updated)),
    token: session.rawToken,
    expiresAt: session.expiresAt,
  });
  attachSessionCookie(res, session.rawToken, session.maxAgeSeconds, req);
  return res;
}
