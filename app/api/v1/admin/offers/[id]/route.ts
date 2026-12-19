import { NextRequest, NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/auth/session';
import { getStore, persistStore } from '@/lib/db/store';
import { recordAuditLog } from '@/lib/services/audit';
import { offerSchema } from '@/lib/validations/schemas';

export async function PATCH(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const auth = await requireAdmin(req);
  if (!auth.ok) return auth.response;

  const { id } = await context.params;
  const db = getStore();
  const target = db.offers.find((o) => o.id === id);
  if (!target) {
    return NextResponse.json({ error: 'Offer not found.' }, { status: 404 });
  }

  let body: Record<string, unknown>;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: 'Invalid request body.' }, { status: 400 });
  }

  const prev = { name: target.name, isActive: target.isActive, endDate: target.endDate };
  const now = new Date().toISOString();

  if (Object.keys(body).length === 1 && typeof body.isActive === 'boolean') {
    target.isActive = body.isActive;
    target.updatedAt = now;
  } else {
    const parsed = offerSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || 'Invalid offer update.' },
        { status: 400 }
      );
    }
    if (parsed.data.endDate < parsed.data.startDate) {
      return NextResponse.json(
        { error: 'Offer end date must be on or after start date.' },
        { status: 400 }
      );
    }
    Object.assign(target, parsed.data, {
      imageUrl: parsed.data.imageUrl || null,
      updatedAt: now,
    });
  }

  await persistStore();

  await recordAuditLog({
    actorAdminId: auth.admin.id,
    actorName: auth.admin.name,
    actorRole: auth.admin.role,
    action: 'OFFER_UPDATED',
    module: 'Offers',
    recordId: target.id,
    previousValue: prev,
    updatedValue: { name: target.name, isActive: target.isActive, endDate: target.endDate },
  });

  return NextResponse.json({ offer: target });
}

export async function DELETE(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const auth = await requireAdmin(req);
  if (!auth.ok) return auth.response;

  const { id } = await context.params;
  const db = getStore();
  const idx = db.offers.findIndex((o) => o.id === id);
  if (idx === -1) {
    return NextResponse.json({ error: 'Offer not found.' }, { status: 404 });
  }

  const [removed] = db.offers.splice(idx, 1);
  await persistStore();

  await recordAuditLog({
    actorAdminId: auth.admin.id,
    actorName: auth.admin.name,
    actorRole: auth.admin.role,
    action: 'OFFER_DELETED',
    module: 'Offers',
    recordId: removed.id,
    previousValue: { name: removed.name },
  });

  return NextResponse.json({ success: true });
}
