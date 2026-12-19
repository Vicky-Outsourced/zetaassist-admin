import { NextRequest, NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/auth/session';
import { getStore, persistStore } from '@/lib/db/store';
import { recordAuditLog } from '@/lib/services/audit';
import { bannerSchema } from '@/lib/validations/schemas';

export async function PATCH(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const auth = await requireAdmin(req);
  if (!auth.ok) return auth.response;

  const { id } = await context.params;
  const db = getStore();
  const target = db.banners.find((b) => b.id === id);
  if (!target) {
    return NextResponse.json({ error: 'Banner not found.' }, { status: 404 });
  }

  let body: Record<string, unknown>;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: 'Invalid request body.' }, { status: 400 });
  }

  const prev = { title: target.title, status: target.status, displayOrder: target.displayOrder };
  const now = new Date().toISOString();

  if (Object.keys(body).length === 1 && (body.status === 'DRAFT' || body.status === 'PUBLISHED')) {
    target.status = body.status;
    target.updatedAt = now;
  } else {
    const parsed = bannerSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || 'Invalid banner update.' },
        { status: 400 }
      );
    }
    if (parsed.data.endDate < parsed.data.startDate) {
      return NextResponse.json(
        { error: 'Banner end date must be on or after start date.' },
        { status: 400 }
      );
    }
    Object.assign(target, parsed.data, { updatedAt: now });
  }

  await persistStore();

  await recordAuditLog({
    actorAdminId: auth.admin.id,
    actorName: auth.admin.name,
    actorRole: auth.admin.role,
    action: 'BANNER_UPDATED',
    module: 'Banners',
    recordId: target.id,
    previousValue: prev,
    updatedValue: { title: target.title, status: target.status, displayOrder: target.displayOrder },
  });

  return NextResponse.json({ banner: target });
}

export async function DELETE(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const auth = await requireAdmin(req);
  if (!auth.ok) return auth.response;

  const { id } = await context.params;
  const db = getStore();
  const idx = db.banners.findIndex((b) => b.id === id);
  if (idx === -1) {
    return NextResponse.json({ error: 'Banner not found.' }, { status: 404 });
  }

  const [removed] = db.banners.splice(idx, 1);
  await persistStore();

  await recordAuditLog({
    actorAdminId: auth.admin.id,
    actorName: auth.admin.name,
    actorRole: auth.admin.role,
    action: 'BANNER_DELETED',
    module: 'Banners',
    recordId: removed.id,
    previousValue: { title: removed.title, status: removed.status },
  });

  return NextResponse.json({ success: true });
}
