import { NextRequest, NextResponse } from 'next/server';
import { hashPassword } from '@/lib/auth/crypto';
import {
  attachSessionCookie,
  createAdminSession,
  isBootstrapRequired,
  toAdminUserRecord,
  toPublicAdmin,
} from '@/lib/auth/session';
import { prisma } from '@/lib/db/prisma';
import { recordAuditLog } from '@/lib/services/audit';
import { bootstrapSuperAdminSchema } from '@/lib/validations/schemas';
import type { AdminRole } from '@/types';

export async function POST(req: NextRequest) {
  if (!(await isBootstrapRequired())) {
    return NextResponse.json(
      { error: 'Initial Super Admin credentials are already configured.' },
      { status: 403 }
    );
  }

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: 'Invalid JSON request body.' }, { status: 400 });
  }

  const parsed = bootstrapSuperAdminSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message || 'Invalid input.' },
      { status: 400 }
    );
  }

  const normalizedEmail = parsed.data.email.toLowerCase();
  const now = new Date();
  const passwordHash = hashPassword(parsed.data.password);

  const superAdmin = await prisma.$transaction(async (tx) => {
    const existing = await tx.adminUser.findFirst({
      where: { OR: [{ email: normalizedEmail }, { role: 'SUPER_ADMIN' }] },
    });
    const user = existing
      ? await tx.adminUser.update({
          where: { id: existing.id },
          data: {
            name: parsed.data.name,
            email: normalizedEmail,
            passwordHash,
            role: 'SUPER_ADMIN',
            status: 'ACTIVE',
            lastLoginAt: now,
          },
        })
      : await tx.adminUser.create({
          data: {
            name: parsed.data.name,
            email: normalizedEmail,
            passwordHash,
            role: 'SUPER_ADMIN',
            status: 'ACTIVE',
            lastLoginAt: now,
          },
        });

    const settings = await tx.adminSettings.findUnique({ where: { singletonKey: 'GLOBAL' } });
    const prevPayload = (settings?.payload ?? {}) as Record<string, unknown>;
    await tx.adminSettings.upsert({
      where: { singletonKey: 'GLOBAL' },
      create: {
        singletonKey: 'GLOBAL',
        payload: { ...prevPayload, superAdminClaimed: true },
      },
      update: {
        payload: { ...prevPayload, superAdminClaimed: true },
      },
    });

    await recordAuditLog(
      {
        actorAdminId: user.id,
        actorName: user.name,
        actorRole: user.role as AdminRole,
        action: 'ADMIN_BOOTSTRAP_INITIALIZED',
        module: 'Authentication',
        recordId: user.id,
        updatedValue: { email: user.email, role: user.role },
        remarks: 'Initial Super Admin credentials configured.',
      },
      tx
    );

    return user;
  });

  const session = await createAdminSession(superAdmin.id);

  const res = NextResponse.json({
    user: toPublicAdmin(toAdminUserRecord(superAdmin)),
    token: session.rawToken,
    expiresAt: session.expiresAt,
  });
  attachSessionCookie(res, session.rawToken, session.maxAgeSeconds, req);
  return res;
}
