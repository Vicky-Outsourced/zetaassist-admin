import { NextRequest, NextResponse } from 'next/server';
import { hashPassword } from '@/lib/auth/crypto';
import {
  requireAdmin,
  revokeAllSessionsForAdmin,
  toPublicAdmin,
} from '@/lib/auth/session';
import { getStore, persistStore } from '@/lib/db/store';
import { recordAuditLog } from '@/lib/services/audit';
import { updateAdminUserSchema } from '@/lib/validations/schemas';

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const auth = await requireAdmin(req, { requireSuperAdmin: true });
  if (!auth.ok) return auth.response;

  const { id } = await context.params;
  const store = getStore();
  const user = store.adminUsers.find((u) => u.id === id);
  if (!user) {
    return NextResponse.json({ error: 'Admin user not found.' }, { status: 404 });
  }

  return NextResponse.json({
    user: {
      ...toPublicAdmin(user),
      hasPasswordConfigured: Boolean(user.passwordHash),
    },
  });
}

export async function PATCH(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const auth = await requireAdmin(req, { requireSuperAdmin: true });
  if (!auth.ok) return auth.response;

  const { id } = await context.params;
  const store = getStore();
  const target = store.adminUsers.find((u) => u.id === id);
  if (!target) {
    return NextResponse.json({ error: 'Admin user not found.' }, { status: 404 });
  }

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: 'Invalid request body.' }, { status: 400 });
  }

  const parsed = updateAdminUserSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message || 'Invalid admin user payload.' },
      { status: 400 }
    );
  }

  // Prevent removing/deactivating the last active Super Admin
  const activeSuperAdmins = store.adminUsers.filter(
    (u) => u.role === 'SUPER_ADMIN' && u.status === 'ACTIVE'
  );
  const wouldRemoveLastSuperAdmin =
    target.role === 'SUPER_ADMIN' &&
    target.status === 'ACTIVE' &&
    activeSuperAdmins.length <= 1 &&
    (parsed.data.status === 'INACTIVE' || parsed.data.role === 'OPERATIONS_MANAGER');

  if (wouldRemoveLastSuperAdmin) {
    return NextResponse.json(
      { error: 'At least one active Super Admin account must remain enabled.' },
      { status: 400 }
    );
  }

  const previous = {
    name: target.name,
    role: target.role,
    status: target.status,
  };

  let passwordUpdated = false;
  if (parsed.data.name !== undefined) target.name = parsed.data.name;
  if (parsed.data.role !== undefined) target.role = parsed.data.role;
  if (parsed.data.status !== undefined) target.status = parsed.data.status;
  if (parsed.data.newPassword && parsed.data.newPassword.length >= 8) {
    target.passwordHash = hashPassword(parsed.data.newPassword);
    passwordUpdated = true;
  }

  target.updatedAt = new Date().toISOString();

  // Immediately invalidate active sessions on deactivation or password update
  if (target.status === 'INACTIVE' || passwordUpdated) {
    await revokeAllSessionsForAdmin(target.id);
  }

  await persistStore();

  await recordAuditLog({
    actorAdminId: auth.admin.id,
    actorName: auth.admin.name,
    actorRole: auth.admin.role,
    action: passwordUpdated ? 'ADMIN_USER_UPDATED_WITH_PASSWORD' : 'ADMIN_USER_UPDATED',
    module: 'Admin Users',
    recordId: target.id,
    previousValue: previous,
    updatedValue: {
      name: target.name,
      role: target.role,
      status: target.status,
      passwordUpdated,
    },
    remarks: passwordUpdated
      ? 'Updated administrative account details and password hash.'
      : 'Updated administrative account details.',
  });

  return NextResponse.json({
    user: {
      ...toPublicAdmin(target),
      hasPasswordConfigured: Boolean(target.passwordHash),
    },
  });
}
