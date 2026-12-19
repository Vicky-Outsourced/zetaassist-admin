import { NextRequest, NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/auth/session';
import { getStore, mapPostgresError, persistStore } from '@/lib/db/store';
import { recordAuditLog } from '@/lib/services/audit';
import { syncV1StoreAssignmentsToOfferings } from '@/lib/services/offerings';
import { serviceSchema } from '@/lib/validations/schemas';

export async function PATCH(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const auth = await requireAdmin(req);
  if (!auth.ok) return auth.response;

  const { id } = await context.params;
  const db = getStore();
  const target = db.services.find((s) => s.id === id);
  if (!target) {
    return NextResponse.json({ error: 'Service not found.' }, { status: 404 });
  }

  let body: Record<string, unknown>;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: 'Invalid request body.' }, { status: 400 });
  }

  const now = new Date().toISOString();
  const prev = {
    name: target.name,
    price: target.price,
    durationMinutes: target.durationMinutes,
    confirmationMode: target.confirmationMode,
    scope: target.scope ?? '',
    isActive: target.isActive,
    isAvailable: target.isAvailable,
  };

  if (Object.keys(body).length === 1 && typeof body.isActive === 'boolean') {
    target.isActive = body.isActive;
    target.updatedAt = now;
  } else {
    const parsed = serviceSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || 'Invalid service update.' },
        { status: 400 }
      );
    }
    const { storeIds, imageUrls, ...srvData } = parsed.data;
    const normalizedImages =
      Array.isArray(imageUrls) && imageUrls.length > 0
        ? Array.from(new Set(imageUrls.map((u) => u.trim()).filter(Boolean)))
        : srvData.imageUrl
          ? [srvData.imageUrl]
          : [];
    const primaryImage = normalizedImages[0] ?? null;

    Object.assign(target, srvData, {
      imageUrl: primaryImage,
      imageUrls: normalizedImages,
      scope: srvData.scope ?? '',
      inclusions: srvData.inclusions ?? [],
      exclusions: srvData.exclusions ?? [],
      conditions: srvData.conditions ?? null,
      attributes: srvData.attributes ?? {},
      updatedAt: now,
    });

    if (storeIds) {
      const idSet = new Set(storeIds);
      for (const st of db.stores) {
        const has = st.serviceIds.includes(target.id);
        if (idSet.has(st.id) && !has) {
          syncV1StoreAssignmentsToOfferings(db, st, {
            nextServiceIds: [...st.serviceIds, target.id],
            actorAdminId: auth.admin.id,
            actorName: auth.admin.name,
          });
        } else if (!idSet.has(st.id) && has) {
          syncV1StoreAssignmentsToOfferings(db, st, {
            nextServiceIds: st.serviceIds.filter((sid) => sid !== target.id),
            actorAdminId: auth.admin.id,
            actorName: auth.admin.name,
          });
        }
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
    action: 'SERVICE_UPDATED',
    module: 'Services',
    recordId: target.id,
    previousValue: prev,
    updatedValue: {
      name: target.name,
      price: target.price,
      durationMinutes: target.durationMinutes,
      confirmationMode: target.confirmationMode,
      scope: target.scope ?? '',
      isActive: target.isActive,
      isAvailable: target.isAvailable,
    },
  });

  return NextResponse.json({ service: target });
}

