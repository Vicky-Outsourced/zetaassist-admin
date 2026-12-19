import { NextRequest, NextResponse } from 'next/server';
import { Prisma } from '@/lib/generated/prisma';
import { requireAdmin } from '@/lib/auth/session';
import { prisma } from '@/lib/db/prisma';
import { recordAuditLog } from '@/lib/services/audit';
import { settingsSchema } from '@/lib/validations/schemas';
import type { SystemSettingsRecord } from '@/types';

const SUPER_ADMIN_ONLY_KEYS = [
  'sessionExpiryHours',
  'maxLoginAttempts',
  'rateLimitWindowMinutes',
  'maintenanceBannerEnabled',
  'maintenanceBannerText',
] as const;

const DEFAULT_SETTINGS: SystemSettingsRecord = {
  deliveryWindowStart: '07:00',
  deliveryWindowEnd: '21:00',
  perishableCutoffTime: '20:30',
  defaultLowStockThreshold: 5,
  sessionExpiryHours: 12,
  maxLoginAttempts: 5,
  rateLimitWindowMinutes: 15,
  maintenanceBannerEnabled: false,
  maintenanceBannerText: '',
  updatedAt: new Date(0).toISOString(),
  updatedBy: 'System',
};

async function loadSystemSettings(): Promise<SystemSettingsRecord> {
  const row = await prisma.adminSettings.findUnique({ where: { singletonKey: 'GLOBAL' } });
  const payload = (row?.payload ?? {}) as Partial<SystemSettingsRecord>;
  return {
    ...DEFAULT_SETTINGS,
    ...payload,
    updatedAt: row?.updatedAt ? row.updatedAt.toISOString() : DEFAULT_SETTINGS.updatedAt,
  };
}

export async function GET(req: NextRequest) {
  const auth = await requireAdmin(req);
  if (!auth.ok) return auth.response;

  const settings = await loadSystemSettings();
  return NextResponse.json({
    settings,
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

  const current = await loadSystemSettings();

  const attemptingCriticalChange = SUPER_ADMIN_ONLY_KEYS.some(
    (key) => parsed.data[key] !== undefined && parsed.data[key] !== current[key]
  );

  if (attemptingCriticalChange && auth.admin.role !== 'SUPER_ADMIN') {
    return NextResponse.json(
      { error: 'Critical security and system settings can only be modified by a Super Admin.' },
      { status: 403 }
    );
  }

  const now = new Date().toISOString();
  const nextSettings: SystemSettingsRecord = {
    ...current,
    ...parsed.data,
    updatedAt: now,
    updatedBy: auth.admin.name,
  };

  await prisma.adminSettings.upsert({
    where: { singletonKey: 'GLOBAL' },
    create: {
      singletonKey: 'GLOBAL',
      payload: nextSettings as unknown as Prisma.InputJsonValue,
    },
    update: {
      payload: nextSettings as unknown as Prisma.InputJsonValue,
    },
  });

  await recordAuditLog({
    actorAdminId: auth.admin.id,
    actorName: auth.admin.name,
    actorRole: auth.admin.role,
    action: 'SYSTEM_SETTINGS_UPDATED',
    module: 'Settings',
    recordId: 'system_settings',
    previousValue: { ...current },
    updatedValue: { ...nextSettings },
  });

  return NextResponse.json({
    settings: nextSettings,
    canEditCritical: auth.admin.role === 'SUPER_ADMIN',
  });
}
