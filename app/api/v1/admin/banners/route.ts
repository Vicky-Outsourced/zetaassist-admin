import { NextRequest, NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/auth/session';
import { generateId, getStore, paginateList, persistStore } from '@/lib/db/store';
import { recordAuditLog } from '@/lib/services/audit';
import { bannerSchema } from '@/lib/validations/schemas';

export async function GET(req: NextRequest) {
  const auth = await requireAdmin(req);
  if (!auth.ok) return auth.response;

  const db = getStore();
  const { searchParams } = new URL(req.url);
  const search = (searchParams.get('search') || '').trim().toLowerCase();
  const status = searchParams.get('status') || '';

  const sorted = [...db.banners]
    .sort((a, b) => a.displayOrder - b.displayOrder)
    .filter((b) => {
      if (status && status !== 'ALL' && b.status !== status) return false;
      if (!search) return true;
      return (
        b.title.toLowerCase().includes(search) ||
        b.destination.toLowerCase().includes(search)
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

  const parsed = bannerSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message || 'Invalid banner data.' },
      { status: 400 }
    );
  }

  if (parsed.data.endDate < parsed.data.startDate) {
    return NextResponse.json(
      { error: 'Banner end date must be on or after start date.' },
      { status: 400 }
    );
  }

  const db = getStore();
  const now = new Date().toISOString();
  const created = {
    id: generateId('ban'),
    ...parsed.data,
    createdAt: now,
    updatedAt: now,
  };

  db.banners.push(created);
  await persistStore();

  await recordAuditLog({
    actorAdminId: auth.admin.id,
    actorName: auth.admin.name,
    actorRole: auth.admin.role,
    action: 'BANNER_CREATED',
    module: 'Banners',
    recordId: created.id,
    updatedValue: { title: created.title, status: created.status },
  });

  return NextResponse.json({ banner: created }, { status: 201 });
}
