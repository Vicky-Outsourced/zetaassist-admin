import { NextRequest, NextResponse } from 'next/server';
import { hashPassword } from '@/lib/auth/crypto';
import {
  requireAdmin,
  revokeAllSessionsForAdmin,
  toAdminUserRecord,
  toPublicAdmin,
} from '@/lib/auth/session';
import { prisma } from '@/lib/db/prisma';
import { recordAuditLog } from '@/lib/services/audit';
import { updateAdminUserSchema } from '@/lib/validations/schemas';

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const auth = await requireAdmin(req, { requireSuperAdmin: true });
  if (!auth.ok) return auth.response;

  const { id } = await context.params;
  const userRow = await prisma.adminUser.findUnique({ where: { id } });
  if (!userRow) {
    return NextResponse.json({ error: 'Admin user not found.' }, { status: 404 });
  }

  const user = toAdminUserRecord(userRow);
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
  const target = await prisma.adminUser.findUnique({ where: { id } });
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

  const activeSuperAdminCount = await prisma.adminUser.count({
    where: { role: 'SUPER_ADMIN', status: 'ACTIVE' },
  });
  const wouldRemoveLastSuperAdmin =
    target.role === 'SUPER_ADMIN' &&
    target.status === 'ACTIVE' &&
    activeSuperAdminCount <= 1 &&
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
  const updateData: {
    name?: string;
    role?: string;
    status?: string;
    passwordHash?: string;
  } = {};
  if (parsed.data.name !== undefined) updateData.name = parsed.data.name;
  if (parsed.data.role !== undefined) updateData.role = parsed.data.role;
  if (parsed.data.status !== undefined) updateData.status = parsed.data.status;
  if (parsed.data.newPassword && parsed.data.newPassword.length >= 8) {
    updateData.passwordHash = hashPassword(parsed.data.newPassword);
    passwordUpdated = true;
  }

  const updated = await prisma.adminUser.update({
    where: { id: target.id },
    data: updateData,
  });

  if (updated.status === 'INACTIVE' || passwordUpdated) {
    await revokeAllSessionsForAdmin(updated.id);
  }

  await recordAuditLog({
    actorAdminId: auth.admin.id,
    actorName: auth.admin.name,
    actorRole: auth.admin.role,
    action: passwordUpdated ? 'ADMIN_USER_UPDATED_WITH_PASSWORD' : 'ADMIN_USER_UPDATED',
    module: 'Admin Users',
    recordId: updated.id,
    previousValue: previous,
    updatedValue: {
      name: updated.name,
      role: updated.role,
      status: updated.status,
      passwordUpdated,
    },
    remarks: passwordUpdated
      ? 'Updated administrative account details and password hash.'
      : 'Updated administrative account details.',
  });

  const user = toAdminUserRecord(updated);
  return NextResponse.json({
    user: {
      ...toPublicAdmin(user),
      hasPasswordConfigured: Boolean(user.passwordHash),
    },
  });
}
