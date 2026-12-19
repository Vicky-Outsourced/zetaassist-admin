import { NextRequest, NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/auth/session';
import { generateId, getStore, paginateList, persistStore } from '@/lib/db/store';
import { recordAuditLog } from '@/lib/services/audit';
import { offerSchema } from '@/lib/validations/schemas';

export async function GET(req: NextRequest) {
  const auth = await requireAdmin(req);
  if (!auth.ok) return auth.response;

  const db = getStore();
  const { searchParams } = new URL(req.url);
  const search = (searchParams.get('search') || '').trim().toLowerCase();
  const status = searchParams.get('status') || '';

  const today = new Date().toISOString().slice(0, 10);
  const enriched = db.offers
    .map((o) => ({
      ...o,
      isExpired: o.endDate < today,
      isCurrentlyValid: o.isActive && o.startDate <= today && o.endDate >= today,
    }))
    .filter((o) => {
      if (status === 'ACTIVE' && !o.isActive) return false;
      if (status === 'INACTIVE' && o.isActive) return false;
      if (!search) return true;
      return (
        o.name.toLowerCase().includes(search) ||
        o.description.toLowerCase().includes(search) ||
        o.eligibility.toLowerCase().includes(search)
      );
    });

  return NextResponse.json({
    ...paginateList(enriched, searchParams.get('page'), searchParams.get('pageSize')),
    options: {
      products: db.products.map((p) => ({ id: p.id, name: p.name })),
      services: db.services.map((s) => ({ id: s.id, name: s.name })),
    },
  });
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

  const parsed = offerSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message || 'Invalid offer details.' },
      { status: 400 }
    );
  }

  if (parsed.data.endDate < parsed.data.startDate) {
    return NextResponse.json(
      { error: 'Offer end date must be on or after start date.' },
      { status: 400 }
    );
  }

  const db = getStore();
  const now = new Date().toISOString();
  const created = {
    id: generateId('off'),
    ...parsed.data,
    imageUrl: parsed.data.imageUrl || null,
    createdAt: now,
    updatedAt: now,
  };

  db.offers.unshift(created);
  await persistStore();

  await recordAuditLog({
    actorAdminId: auth.admin.id,
    actorName: auth.admin.name,
    actorRole: auth.admin.role,
    action: 'OFFER_CREATED',
    module: 'Offers',
    recordId: created.id,
    updatedValue: { name: created.name, isActive: created.isActive },
  });

  return NextResponse.json({ offer: created }, { status: 201 });
}
