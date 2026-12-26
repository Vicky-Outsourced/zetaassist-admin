import { NextRequest, NextResponse } from 'next/server';
import { Prisma } from '@/lib/generated/prisma';
import { requireAdmin } from '@/lib/auth/session';
import { mapPrismaServiceToRecord, paiseToDecimalString } from '@/lib/db/mappers';
import { prisma } from '@/lib/db/prisma';
import { mapPostgresError } from '@/lib/db/store';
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

export async function PATCH(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const auth = await requireAdmin(req);
  if (!auth.ok) return auth.response;

  const { id } = await context.params;
  let body: Record<string, unknown>;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: 'Invalid request body.' }, { status: 400 });
  }

  try {
    const outcome = await prisma.$transaction(async (tx) => {
      const targetRow = await tx.service.findUnique({
        where: { id },
        include: {
          images: {
            orderBy: { displayOrder: 'asc' },
            select: { fileAssetId: true, displayOrder: true },
          },
        },
      });
      if (!targetRow) return { status: 404 as const, body: { error: 'Service not found.' } };

      const existingExt = await tx.adminServiceCatalogExt.findUnique({ where: { serviceId: id } });
      const existingMeta = await tx.adminEntityMeta.findUnique({
        where: { entityType_entityId: { entityType: 'SERVICE', entityId: id } },
      });
      const prevRec = mapPrismaServiceToRecord(
        targetRow,
        existingExt,
        (existingMeta?.payload ?? null) as Record<string, unknown> | null
      );

      const prev = {
        name: prevRec.name,
        price: prevRec.price,
        durationMinutes: prevRec.durationMinutes,
        confirmationMode: prevRec.confirmationMode,
        scope: prevRec.scope ?? '',
        isActive: prevRec.isActive,
        imageAssetIds: prevRec.imageAssetIds ?? [],
      };

      let updatedRow = targetRow;
      let updatedImages = targetRow.images;
      let updatedExt = existingExt;
      let nextMeta = (existingMeta?.payload ?? {}) as Record<string, unknown>;

      if (Object.keys(body).length === 1 && typeof body.isActive === 'boolean') {
        updatedRow = await tx.service.update({
          where: { id },
          data: { isActive: body.isActive },
          include: {
            images: {
              orderBy: { displayOrder: 'asc' },
              select: { fileAssetId: true, displayOrder: true },
            },
          },
        });
        updatedImages = updatedRow.images;
      } else {
        const parsed = serviceSchema.safeParse(body);
        if (!parsed.success) {
          return {
            status: 400 as const,
            body: { error: parsed.error.issues[0]?.message || 'Invalid service update.' },
          };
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
          const missing = resolvedAssetIds.filter((assetId) => !existingAssets.has(assetId));
          if (missing.length > 0) {
            return {
              status: 400 as const,
              body: { error: 'One or more selected image assets do not exist or are not public.' },
            };
          }
        }

        updatedRow = await tx.service.update({
          where: { id },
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
          include: {
            images: {
              orderBy: { displayOrder: 'asc' },
              select: { fileAssetId: true, displayOrder: true },
            },
          },
        });

        // Replace ONLY this service's image associations atomically; never deletes shared FileAssets.
        await tx.serviceImage.deleteMany({ where: { serviceId: id } });
        if (resolvedAssetIds.length > 0) {
          await tx.serviceImage.createMany({
            data: resolvedAssetIds.map((fileAssetId, displayOrder) => ({
              serviceId: id,
              fileAssetId,
              displayOrder,
            })),
          });
        }
        updatedImages = resolvedAssetIds.map((fileAssetId, displayOrder) => ({
          fileAssetId,
          displayOrder,
        }));

        updatedExt = await tx.adminServiceCatalogExt.upsert({
          where: { serviceId: id },
          create: {
            serviceId: id,
            scope: srvData.scope ?? '',
            inclusions: (srvData.inclusions ?? []) as Prisma.InputJsonValue,
            exclusions: (srvData.exclusions ?? []) as Prisma.InputJsonValue,
            conditions: srvData.conditions ?? null,
            attributes: (srvData.attributes ?? {}) as Prisma.InputJsonValue,
          },
          update: {
            scope: srvData.scope ?? '',
            inclusions: (srvData.inclusions ?? []) as Prisma.InputJsonValue,
            exclusions: (srvData.exclusions ?? []) as Prisma.InputJsonValue,
            conditions: srvData.conditions ?? null,
            attributes: (srvData.attributes ?? {}) as Prisma.InputJsonValue,
          },
        });

        nextMeta = {
          confirmationMode: srvData.confirmationMode,
        };
        await tx.adminEntityMeta.upsert({
          where: { entityType_entityId: { entityType: 'SERVICE', entityId: id } },
          create: {
            entityType: 'SERVICE',
            entityId: id,
            payload: nextMeta as Prisma.InputJsonValue,
          },
          update: { payload: nextMeta as Prisma.InputJsonValue },
        });

        if (Array.isArray(storeIds)) {
          const pricePaise = parseRupeesToPaise(srvData.price, { allowZero: false });
          for (const sid of Array.from(new Set(storeIds))) {
            await tx.storeServiceOffering.upsert({
              where: { storeId_serviceId: { storeId: sid, serviceId: id } },
              create: {
                storeId: sid,
                serviceId: id,
                storePrice: paiseToDecimalString(pricePaise),
                isAvailable: true,
                isActive: true,
              },
              update: {},
            });
          }
        }
      }

      const updatedRec = mapPrismaServiceToRecord(
        { ...updatedRow, images: updatedImages },
        updatedExt,
        nextMeta
      );
      await recordAuditLog(
        {
          actorAdminId: auth.admin.id,
          actorName: auth.admin.name,
          actorRole: auth.admin.role,
          action: 'SERVICE_UPDATED',
          module: 'Services',
          recordId: updatedRec.id,
          previousValue: prev,
          updatedValue: {
            name: updatedRec.name,
            price: updatedRec.price,
            durationMinutes: updatedRec.durationMinutes,
            isActive: updatedRec.isActive,
            imageAssetIds: updatedRec.imageAssetIds ?? [],
          },
        },
        tx
      );

      return { status: 200 as const, body: { service: updatedRec } };
    });

    return NextResponse.json(outcome.body, { status: outcome.status });
  } catch (error) {
    const mapped = mapPostgresError(error);
    return NextResponse.json({ error: mapped.error }, { status: mapped.httpStatus });
  }
}
