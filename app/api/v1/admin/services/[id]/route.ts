import { NextRequest, NextResponse } from 'next/server';
import { Prisma } from '@/lib/generated/prisma';
import { requireAdmin } from '@/lib/auth/session';
import { mapPrismaServiceToRecord, paiseToDecimalString } from '@/lib/db/mappers';
import { prisma } from '@/lib/db/prisma';
import { mapPostgresError } from '@/lib/db/store';
import { recordAuditLog } from '@/lib/services/audit';
import { parseRupeesToPaise } from '@/lib/services/pricing';
import { serviceSchema } from '@/lib/validations/schemas';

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
      const targetRow = await tx.service.findUnique({ where: { id } });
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
      };

      let updatedRow = targetRow;
      let updatedExt = existingExt;
      let nextMeta = (existingMeta?.payload ?? {}) as Record<string, unknown>;

      if (Object.keys(body).length === 1 && typeof body.isActive === 'boolean') {
        updatedRow = await tx.service.update({
          where: { id },
          data: { isActive: body.isActive },
        });
      } else {
        const parsed = serviceSchema.safeParse(body);
        if (!parsed.success) {
          return {
            status: 400 as const,
            body: { error: parsed.error.issues[0]?.message || 'Invalid service update.' },
          };
        }
        const { storeIds, imageUrls, ...srvData } = parsed.data;
        const normalizedImages =
          Array.isArray(imageUrls) && imageUrls.length > 0
            ? Array.from(new Set(imageUrls.map((u) => u.trim()).filter(Boolean)))
            : srvData.imageUrl
              ? [srvData.imageUrl]
              : [];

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
        });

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
          imageUrl: normalizedImages[0] ?? '',
          imageUrls: normalizedImages,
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
                availabilityStatus: 'AVAILABLE',
              },
              update: {},
            });
          }
        }
      }

      const updatedRec = mapPrismaServiceToRecord(updatedRow, updatedExt, nextMeta);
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
