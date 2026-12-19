import { NextRequest, NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/auth/session';
import { generateId, getStore, mapPostgresError, paginateList, persistStore } from '@/lib/db/store';
import { recordAuditLog } from '@/lib/services/audit';
import { syncV1StoreAssignmentsToOfferings } from '@/lib/services/offerings';
import { serviceSchema } from '@/lib/validations/schemas';
import type { ServiceRecord } from '@/types';

export async function GET(req: NextRequest) {
  const auth = await requireAdmin(req);
  if (!auth.ok) return auth.response;

  const db = getStore();
  const { searchParams } = new URL(req.url);
  const search = (searchParams.get('search') || '').trim().toLowerCase();
  const categoryId = searchParams.get('categoryId') || '';
  const status = searchParams.get('status') || '';

  const offeringCountByService = new Map<string, number>();
  for (const off of db.storeServiceOfferings) {
    offeringCountByService.set(off.serviceId, (offeringCountByService.get(off.serviceId) ?? 0) + 1);
  }

  const enriched = db.services
    .map((s) => {
      const cat = db.serviceCategories.find((c) => c.id === s.categoryId);
      const assignedStores = db.stores.filter((st) => st.serviceIds.includes(s.id));
      const imageUrls =
        Array.isArray(s.imageUrls) && s.imageUrls.length > 0
          ? s.imageUrls
          : s.imageUrl
            ? [s.imageUrl]
            : [];
      return {
        ...s,
        imageUrls,
        categoryName: cat?.name || 'Uncategorized',
        storeIds: assignedStores.map((st) => st.id),
        storeNames: assignedStores.map((st) => st.code),
        offeringCount: offeringCountByService.get(s.id) ?? assignedStores.length,
      };
    })
    .filter((s) => {
      if (categoryId && categoryId !== 'ALL' && s.categoryId !== categoryId) return false;
      if (status === 'ACTIVE' && !s.isActive) return false;
      if (status === 'INACTIVE' && s.isActive) return false;
      if (!search) return true;
      return (
        s.name.toLowerCase().includes(search) ||
        s.categoryName.toLowerCase().includes(search) ||
        (s.scope || '').toLowerCase().includes(search)
      );
    });

  return NextResponse.json({
    ...paginateList(enriched, searchParams.get('page'), searchParams.get('pageSize')),
    options: {
      categories: db.serviceCategories.map((c) => ({ id: c.id, name: c.name, isActive: c.isActive })),
      stores: db.stores.map((s) => ({ id: s.id, name: s.name, code: s.code, isActive: s.isActive })),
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

  const parsed = serviceSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message || 'Invalid service details.' },
      { status: 400 }
    );
  }

  const db = getStore();
  if (!db.serviceCategories.some((c) => c.id === parsed.data.categoryId)) {
    return NextResponse.json({ error: 'Selected service category does not exist.' }, { status: 400 });
  }

  const now = new Date().toISOString();
  const { storeIds, imageUrls, ...srvData } = parsed.data;
  const normalizedImages =
    Array.isArray(imageUrls) && imageUrls.length > 0
      ? Array.from(new Set(imageUrls.map((u) => u.trim()).filter(Boolean)))
      : srvData.imageUrl
        ? [srvData.imageUrl]
        : [];
  const primaryImage = normalizedImages[0] ?? null;

  const created: ServiceRecord = {
    id: generateId('srv'),
    ...srvData,
    imageUrl: primaryImage,
    imageUrls: normalizedImages,
    scope: srvData.scope ?? '',
    inclusions: srvData.inclusions ?? [],
    exclusions: srvData.exclusions ?? [],
    conditions: srvData.conditions ?? null,
    attributes: srvData.attributes ?? {},
    createdAt: now,
    updatedAt: now,
  };

  db.services.unshift(created);

  if (storeIds && storeIds.length > 0) {
    const idSet = new Set(storeIds);
    for (const st of db.stores) {
      if (idSet.has(st.id)) {
        const nextSvcIds = Array.from(new Set([...st.serviceIds, created.id]));
        syncV1StoreAssignmentsToOfferings(db, st, {
          nextServiceIds: nextSvcIds,
          actorAdminId: auth.admin.id,
          actorName: auth.admin.name,
        });
      }
    }
  }

  try {
    await persistStore();
  } catch (error) {
    const mapped = mapPostgresError(error);
    return NextResponse.json({ error: mapped.error }, { status: mapped.httpStatus });
  }

  await recordAuditLog({
    actorAdminId: auth.admin.id,
    actorName: auth.admin.name,
    actorRole: auth.admin.role,
    action: 'SERVICE_CREATED',
    module: 'Services',
    recordId: created.id,
    updatedValue: {
      name: created.name,
      price: created.price,
      durationMinutes: created.durationMinutes,
      confirmationMode: created.confirmationMode,
      scope: created.scope,
      isActive: created.isActive,
    },
  });

  return NextResponse.json({ service: created }, { status: 201 });
}

