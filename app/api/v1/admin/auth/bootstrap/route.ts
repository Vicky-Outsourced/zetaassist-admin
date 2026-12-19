import { NextRequest, NextResponse } from 'next/server';
import { hashPassword } from '@/lib/auth/crypto';
import {
  attachSessionCookie,
  createAdminSession,
  isBootstrapRequired,
  toPublicAdmin,
} from '@/lib/auth/session';
import { ensureStoreLoaded, persistStore } from '@/lib/db/store';
import { recordAuditLog } from '@/lib/services/audit';
import { bootstrapSuperAdminSchema } from '@/lib/validations/schemas';

// One-time preview setup lock: ONLY permitted when ADMIN_SUPER_EMAIL /
// ADMIN_SUPER_PASSWORD_HASH are unset and no Super Admin hash has been claimed yet.
export async function POST(req: NextRequest) {
  const store = await ensureStoreLoaded();

  if (!isBootstrapRequired()) {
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
  const now = new Date().toISOString();

  let superAdmin = store.adminUsers.find((u) => u.id === 'adm_super');
  if (!superAdmin) {
    superAdmin = {
      id: 'adm_super',
      name: parsed.data.name,
      email: normalizedEmail,
      passwordHash: hashPassword(parsed.data.password),
      role: 'SUPER_ADMIN',
      status: 'ACTIVE',
      lastLoginAt: now,
      createdAt: now,
      updatedAt: now,
    };
    store.adminUsers.unshift(superAdmin);
  } else {
    superAdmin.name = parsed.data.name;
    superAdmin.email = normalizedEmail;
    superAdmin.passwordHash = hashPassword(parsed.data.password);
    superAdmin.role = 'SUPER_ADMIN';
    superAdmin.status = 'ACTIVE';
    superAdmin.lastLoginAt = now;
    superAdmin.updatedAt = now;
  }

  store.meta.superAdminClaimed = true;
  await await persistStore();

  const session = await createAdminSession(superAdmin.id);

  await recordAuditLog({
    actorAdminId: superAdmin.id,
    actorName: superAdmin.name,
    actorRole: superAdmin.role,
    action: 'ADMIN_BOOTSTRAP_INITIALIZED',
    module: 'Authentication',
    recordId: superAdmin.id,
    updatedValue: { email: superAdmin.email, role: superAdmin.role },
    remarks: 'Initial Super Admin credentials configured for preview environment.',
  });
  await await persistStore();

  const res = NextResponse.json({
    user: toPublicAdmin(superAdmin),
    token: session.rawToken,
    expiresAt: session.expiresAt,
  });
  attachSessionCookie(res, session.rawToken, session.maxAgeSeconds, req);
  return res;
}
