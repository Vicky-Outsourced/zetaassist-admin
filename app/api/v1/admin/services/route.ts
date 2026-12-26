import { NextRequest, NextResponse } from 'next/server';
import { Prisma } from '@/lib/generated/prisma';
import { requireAdmin } from '@/lib/auth/session';
import { mapPrismaServiceToRecord, paiseToDecimalString } from '@/lib/db/mappers';
import { prisma } from '@/lib/db/prisma';
import { mapPostgresError, paginateList } from '@/lib/db/store';
import { recordAuditLog } from '@/lib/services/audit';
import {
  findExistingPublicAssetIds,
  resolveAssetId,
} from '@/lib/services/media-storage';
import { parseRupeesToPaise } from '@/lib/services/pricing';
import { serviceSchema } from '@/lib/validations/schemas';

function resolveOrderedAssetIds(input: {
  imageAssetIds?: string[];
  imageAssetId?: string | null;
  imageUrls?: string[];
  imageUrl?: string | null;
}): string[] {
  const candidates: string[] = [];
  if (Array.isArray(input.imageAssetIds) && input.imageAssetIds.length > 0) {
    candidates.push(...input.imageAssetIds);
  } else if (Array.isArray(input.imageUrls) && input.imageUrls.length > 0) {
    candidates.push(...input.imageUrls);
  } else if (input.imageAssetId) {
    candidates.push(input.imageAssetId);
  } else if (input.imageUrl) {
    candidates.push(input.imageUrl);
  }

  const seen = new Set<string>();
  const resolved: string[] = [];
  for (const raw of candidates) {
    const id = resolveAssetId(raw);
    if (id && !seen.has(id)) {
      seen.add(id);
      resolved.push(id);
    }
  }
  return resolved;
}

export async function GET(req: NextRequest) {
  const auth = await requireAdmin(req);
  if (!auth.ok) return auth.response;

  const { searchParams } = new URL(req.url);
  const search = (searchParams.get('search') || '').trim().toLowerCase();
  const categoryId = searchParams.get('categoryId') || '';
  const status = searchParams.get('status') || '';

  const [services, exts, cats, stores, offerings, metas] = await Promise.all([
    prisma.service.findMany({
      orderBy: { createdAt: 'desc' },
      include: {
        images: {
          orderBy: { displayOrder: 'asc' },
          select: { fileAssetId: true, displayOrder: true },
        },
      },
    }),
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
      return {
        ...rec,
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

  const { storeIds, imageUrls, imageAssetIds, imageAssetId, ...srvData } = parsed.data;
  const resolvedAssetIds = resolveOrderedAssetIds({
    imageAssetIds,
    imageAssetId,
    imageUrls,
    imageUrl: srvData.imageUrl,
  });

  if (resolvedAssetIds.length > 0) {
    const existingAssets = await findExistingPublicAssetIds(resolvedAssetIds);
    const missing = resolvedAssetIds.filter((id) => !existingAssets.has(id));
    if (missing.length > 0) {
      return NextResponse.json(
        { error: 'One or more selected image assets do not exist or are not public.' },
        { status: 400 }
      );
    }
  }

  try {
    const created = await prisma.$transaction(async (tx) => {
      const cat = await tx.serviceCategory.findUnique({ where: { id: srvData.categoryId } });
      if (!cat) return { status: 400 as const, error: 'Selected service category does not exist.' };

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

      if (resolvedAssetIds.length > 0) {
        await tx.serviceImage.createMany({
          data: resolvedAssetIds.map((fileAssetId, displayOrder) => ({
            serviceId: row.id,
            fileAssetId,
            displayOrder,
          })),
        });
      }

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
            },
            update: {},
          });
        }
      }

      const rec = mapPrismaServiceToRecord(
        {
          ...row,
          images: resolvedAssetIds.map((fileAssetId, displayOrder) => ({
            fileAssetId,
            displayOrder,
          })),
        },
        ext,
        metaPayload
      );
      await recordAuditLog(
        {
          actorAdminId: auth.admin.id,
          actorName: auth.admin.name,
          actorRole: auth.admin.role,
          action: 'SERVICE_CREATED',
          module: 'Services',
          recordId: rec.id,
          updatedValue: {
            name: rec.name,
            price: rec.price,
            isActive: rec.isActive,
            imageAssetIds: resolvedAssetIds,
          },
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
