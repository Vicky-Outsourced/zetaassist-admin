import { NextRequest, NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/auth/session';
import { generateId, getStore, paginateList, persistStore } from '@/lib/db/store';
import { recordAuditLog } from '@/lib/services/audit';
import { categorySchema } from '@/lib/validations/schemas';

export async function GET(req: NextRequest) {
  const auth = await requireAdmin(req);
  if (!auth.ok) return auth.response;

  const db = getStore();
  const { searchParams } = new URL(req.url);
  const search = (searchParams.get('search') || '').trim().toLowerCase();
  const status = searchParams.get('status') || '';

  const sorted = [...db.serviceCategories]
    .sort((a, b) => a.displayOrder - b.displayOrder)
    .map((cat) => ({
      ...cat,
      serviceCount: db.services.filter((s) => s.categoryId === cat.id).length,
    }))
    .filter((cat) => {
      if (status === 'ACTIVE' && !cat.isActive) return false;
      if (status === 'INACTIVE' && cat.isActive) return false;
      if (!search) return true;
      return (
        cat.name.toLowerCase().includes(search) ||
        cat.description.toLowerCase().includes(search)
      );
    });

  return NextResponse.json(
    paginateList(sorted, searchParams.get('page'), searchParams.get('pageSize'))
  );
}

export async function POST(req: NextRequest) {
  const auth = await requireAdmin(req);
  if (!auth.ok) return auth.response;

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: 'Invalid request body.' }, { status: 400 });
  }

  const parsed = categorySchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message || 'Invalid service category.' },
      { status: 400 }
    );
  }

  const db = getStore();
  if (
    db.serviceCategories.some(
      (c) => c.name.toLowerCase() === parsed.data.name.toLowerCase()
    )
  ) {
    return NextResponse.json(
      { error: 'A service category with this name already exists.' },
      { status: 409 }
    );
  }

  const now = new Date().toISOString();
  const created = {
    id: generateId('scat'),
    name: parsed.data.name,
    description: parsed.data.description,
    imageUrl: parsed.data.imageUrl || null,
    displayOrder: parsed.data.displayOrder,
    isActive: parsed.data.isActive,
    createdAt: now,
    updatedAt: now,
  };

  db.serviceCategories.push(created);
  await persistStore();

  await recordAuditLog({
    actorAdminId: auth.admin.id,
    actorName: auth.admin.name,
    actorRole: auth.admin.role,
    action: 'SERVICE_CATEGORY_CREATED',
    module: 'Service Categories',
    recordId: created.id,
    updatedValue: { name: created.name, isActive: created.isActive },
  });

  return NextResponse.json({ category: created }, { status: 201 });
}
