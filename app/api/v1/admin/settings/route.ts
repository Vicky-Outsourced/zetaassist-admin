import { NextRequest, NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/auth/session';
import { getStore, persistStore } from '@/lib/db/store';
import { recordAuditLog } from '@/lib/services/audit';
import { settingsSchema } from '@/lib/validations/schemas';

const SUPER_ADMIN_ONLY_KEYS = [
  'sessionExpiryHours',
  'maxLoginAttempts',
  'rateLimitWindowMinutes',
  'maintenanceBannerEnabled',
  'maintenanceBannerText',
] as const;

export async function GET(req: NextRequest) {
  const auth = await requireAdmin(req);
  if (!auth.ok) return auth.response;

  const db = getStore();
  return NextResponse.json({
    settings: db.settings,
    canEditCritical: auth.admin.role === 'SUPER_ADMIN',
  });
}

export async function PATCH(req: NextRequest) {
  const auth = await requireAdmin(req);
  if (!auth.ok) return auth.response;

  let body: Record<string, unknown>;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: 'Invalid request body.' }, { status: 400 });
  }

  const parsed = settingsSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message || 'Invalid settings payload.' },
      { status: 400 }
    );
  }

  const db = getStore();

  // Backend RBAC enforcement: Operations Managers cannot change critical security/system settings
  const attemptingCriticalChange = SUPER_ADMIN_ONLY_KEYS.some(
    (key) => parsed.data[key] !== undefined && parsed.data[key] !== db.settings[key]
  );

  if (attemptingCriticalChange && auth.admin.role !== 'SUPER_ADMIN') {
    return NextResponse.json(
      { error: 'Critical security and system settings can only be modified by a Super Admin.' },
      { status: 403 }
    );
  }

  const prev = { ...db.settings };
  Object.assign(db.settings, parsed.data, {
    updatedAt: new Date().toISOString(),
    updatedBy: auth.admin.name,
  });
  await persistStore();

  await recordAuditLog({
    actorAdminId: auth.admin.id,
    actorName: auth.admin.name,
    actorRole: auth.admin.role,
    action: 'SYSTEM_SETTINGS_UPDATED',
    module: 'Settings',
    recordId: 'system_settings',
    previousValue: prev,
    updatedValue: { ...db.settings },
  });

  return NextResponse.json({
    settings: db.settings,
    canEditCritical: auth.admin.role === 'SUPER_ADMIN',
  });
}
