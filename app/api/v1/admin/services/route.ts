import { NextRequest, NextResponse } from 'next/server';
import { Prisma } from '@/lib/generated/prisma';
import { requireAdmin } from '@/lib/auth/session';
import { mapPrismaServiceToRecord, paiseToDecimalString } from '@/lib/db/mappers';
import { prisma } from '@/lib/db/prisma';
import { mapPostgresError, paginateList } from '@/lib/db/store';
import { recordAuditLog } from '@/lib/services/audit';
import { parseRupeesToPaise } from '@/lib/services/pricing';
import { serviceSchema } from '@/lib/validations/schemas';

export async function GET(req: NextRequest) {
  const auth = await requireAdmin(req);
  if (!auth.ok) return auth.response;

  const { searchParams } = new URL(req.url);
  const search = (searchParams.get('search') || '').trim().toLowerCase();
  const categoryId = searchParams.get('categoryId') || '';
  const status = searchParams.get('status') || '';

  const [services, exts, cats, stores, offerings, metas] = await Promise.all([
    prisma.service.findMany({ orderBy: { createdAt: 'desc' } }),
    prisma.adminServiceCatalogExt.findMany(),
    prisma.serviceCategory.findMany({ orderBy: { displayOrder: 'asc' } }),
    prisma.store.findMany({ orderBy: { code: 'asc' } }),
    prisma.storeServiceOffering.findMany(),
    prisma.adminEntityMeta.findMany({ where: { entityType: 'SERVICE' } }),
  ]);

  const extMap = new Map(exts.map((e) => [e.serviceId, e]));
  const catMap = new Map(cats.map((c) => [c.id, c]));
  const storeMap = new Map(stores.map((s) => [s.id, s]));
  const metaMap = new Map(metas.map((m) => [m.entityId, m.payload as Record<string, unknown>]));

  const offeringsByService = new Map<string, typeof offerings>();
  for (const o of offerings) {
    const arr = offeringsByService.get(o.serviceId) ?? [];
    arr.push(o);
    offeringsByService.set(o.serviceId, arr);
  }

  const enriched = services
    .map((s) => {
      const rec = mapPrismaServiceToRecord(s, extMap.get(s.id), metaMap.get(s.id));
      const cat = catMap.get(s.categoryId);
      const srvOffers = offeringsByService.get(s.id) ?? [];
      const assignedStores = srvOffers
        .map((o) => storeMap.get(o.storeId))
        .filter((st): st is NonNullable<typeof st> => Boolean(st));
      const meta = metaMap.get(s.id);
      const imageUrls = Array.isArray(meta?.imageUrls)
        ? (meta.imageUrls as string[])
        : rec.imageUrl
          ? [rec.imageUrl]
          : [];
      return {
        ...rec,
        imageUrls,
        categoryName: cat?.name || 'Uncategorized',
        storeIds: assignedStores.map((st) => st.id),
        storeNames: assignedStores.map((st) => st.code),
        offeringCount: srvOffers.length,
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
      categories: cats.map((c) => ({ id: c.id, name: c.name, isActive: c.isActive })),
      stores: stores.map((s) => ({
        id: s.id,
        name: s.name,
        code: s.code,
        isActive: s.status === 'ACTIVE',
      })),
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

  const { storeIds, imageUrls, ...srvData } = parsed.data;
  try {
    const created = await prisma.$transaction(async (tx) => {
      const cat = await tx.serviceCategory.findUnique({ where: { id: srvData.categoryId } });
      if (!cat) return { status: 400 as const, error: 'Selected service category does not exist.' };

      const normalizedImages =
        Array.isArray(imageUrls) && imageUrls.length > 0
          ? Array.from(new Set(imageUrls.map((u) => u.trim()).filter(Boolean)))
          : srvData.imageUrl
            ? [srvData.imageUrl]
            : [];

      const row = await tx.service.create({
        data: {
          categoryId: srvData.categoryId,
          name: srvData.name,
          description: srvData.description,
          serviceCharge: String(srvData.price),
          estimatedDuration: `${srvData.durationMinutes} mins`,
          inclusions: srvData.inclusions ?? [],
          requirements: srvData.conditions ?? null,
          isFeatured: false,
          isActive: srvData.isActive,
        },
      });

      const ext = await tx.adminServiceCatalogExt.create({
        data: {
          serviceId: row.id,
          scope: srvData.scope ?? '',
          inclusions: (srvData.inclusions ?? []) as Prisma.InputJsonValue,
          exclusions: (srvData.exclusions ?? []) as Prisma.InputJsonValue,
          conditions: srvData.conditions ?? null,
          attributes: (srvData.attributes ?? {}) as Prisma.InputJsonValue,
        },
      });

      const metaPayload = {
        confirmationMode: srvData.confirmationMode,
        imageUrl: normalizedImages[0] ?? '',
        imageUrls: normalizedImages,
      };
      await tx.adminEntityMeta.create({
        data: {
          entityType: 'SERVICE',
          entityId: row.id,
          payload: metaPayload as Prisma.InputJsonValue,
        },
      });

      if (Array.isArray(storeIds) && storeIds.length > 0) {
        const pricePaise = parseRupeesToPaise(srvData.price, { allowZero: false });
        for (const sid of Array.from(new Set(storeIds))) {
          await tx.storeServiceOffering.upsert({
            where: { storeId_serviceId: { storeId: sid, serviceId: row.id } },
            create: {
              storeId: sid,
              serviceId: row.id,
              storePrice: paiseToDecimalString(pricePaise),
              isAvailable: true,
              isActive: true,
              availabilityStatus: 'AVAILABLE',
            },
            update: {},
          });
        }
      }

      const rec = mapPrismaServiceToRecord(row, ext, metaPayload);
      await recordAuditLog(
        {
          actorAdminId: auth.admin.id,
          actorName: auth.admin.name,
          actorRole: auth.admin.role,
          action: 'SERVICE_CREATED',
          module: 'Services',
          recordId: rec.id,
          updatedValue: { name: rec.name, price: rec.price, isActive: rec.isActive },
        },
        tx
      );

      return { status: 201 as const, service: rec };
    });

    if ('error' in created) {
      return NextResponse.json({ error: created.error }, { status: created.status });
    }
    return NextResponse.json({ service: created.service }, { status: 201 });
  } catch (error) {
    const mapped = mapPostgresError(error);
    return NextResponse.json({ error: mapped.error }, { status: mapped.httpStatus });
  }
}
