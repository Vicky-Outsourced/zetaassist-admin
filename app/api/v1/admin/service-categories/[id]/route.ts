import { NextRequest, NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/auth/session';
import { getStore, persistStore } from '@/lib/db/store';
import { recordAuditLog } from '@/lib/services/audit';
import { categorySchema } from '@/lib/validations/schemas';

export async function PATCH(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const auth = await requireAdmin(req);
  if (!auth.ok) return auth.response;

  const { id } = await context.params;
  const db = getStore();
  const target = db.serviceCategories.find((c) => c.id === id);
  if (!target) {
    return NextResponse.json({ error: 'Service category not found.' }, { status: 404 });
  }

  let body: Record<string, unknown>;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: 'Invalid request body.' }, { status: 400 });
  }

  const now = new Date().toISOString();
  const prev = { name: target.name, displayOrder: target.displayOrder, isActive: target.isActive };

  if (Object.keys(body).length === 1 && typeof body.isActive === 'boolean') {
    target.isActive = body.isActive;
    target.updatedAt = now;
  } else {
    const parsed = categorySchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || 'Invalid service category.' },
        { status: 400 }
      );
    }
    if (
      db.serviceCategories.some(
        (c) => c.id !== id && c.name.toLowerCase() === parsed.data.name.toLowerCase()
      )
    ) {
      return NextResponse.json(
        { error: 'Another service category already uses this name.' },
        { status: 409 }
      );
    }
    target.name = parsed.data.name;
    target.description = parsed.data.description;
    target.imageUrl = parsed.data.imageUrl || null;
    target.displayOrder = parsed.data.displayOrder;
    target.isActive = parsed.data.isActive;
    target.updatedAt = now;
  }

  await persistStore();

  await recordAuditLog({
    actorAdminId: auth.admin.id,
    actorName: auth.admin.name,
    actorRole: auth.admin.role,
    action: 'SERVICE_CATEGORY_UPDATED',
    module: 'Service Categories',
    recordId: target.id,
    previousValue: prev,
    updatedValue: { name: target.name, displayOrder: target.displayOrder, isActive: target.isActive },
  });

  return NextResponse.json({ category: target });
}
