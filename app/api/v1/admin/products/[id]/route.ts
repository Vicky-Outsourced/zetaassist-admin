import { NextRequest, NextResponse } from 'next/server';
import { Prisma } from '@/lib/generated/prisma';
import { requireAdmin } from '@/lib/auth/session';
import { loadEntityMetaMap } from '@/lib/db/entity-meta';
import {
  mapPrismaProductOfferingToRecord,
  mapPrismaProductToRecord,
  paiseToDecimalString,
} from '@/lib/db/mappers';
import { prisma } from '@/lib/db/prisma';
import { mapPostgresError } from '@/lib/db/store';
import { recordAuditLog } from '@/lib/services/audit';
import { countMrpBlockedOfferingsForProduct } from '@/lib/services/offerings';
import { parseRupeesToPaise } from '@/lib/services/pricing';
import { productSchema } from '@/lib/validations/schemas';
import type { ZetaDatabaseState } from '@/lib/db/seed-data';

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
      const targetRow = await tx.product.findUnique({ where: { id } });
      if (!targetRow) return { status: 404 as const, body: { error: 'Product not found.' } };

      const existingExt = await tx.adminProductCatalogExt.findUnique({ where: { productId: id } });
      const existingMeta = await tx.adminEntityMeta.findUnique({
        where: { entityType_entityId: { entityType: 'PRODUCT', entityId: id } },
      });
      const prevRec = mapPrismaProductToRecord(
        targetRow,
        existingExt,
        (existingMeta?.payload ?? null) as Record<string, unknown> | null
      );

      const prev = {
        name: prevRec.name,
        brand: prevRec.brand ?? '',
        variant: prevRec.variant ?? '',
        packSize: prevRec.packSize ?? '',
        mrpApplicable: Boolean(prevRec.mrpApplicable),
        mrpValue: prevRec.mrpValue ?? null,
        price: prevRec.price,
        isActive: prevRec.isActive,
      };

      let updatedRow = targetRow;
      let updatedExt = existingExt;
      let nextMeta = (existingMeta?.payload ?? {}) as Record<string, unknown>;

      if (Object.keys(body).length === 1 && typeof body.isActive === 'boolean') {
        updatedRow = await tx.product.update({
          where: { id },
          data: { isActive: body.isActive },
        });
      } else {
        const parsed = productSchema.safeParse(body);
        if (!parsed.success) {
          return {
            status: 400 as const,
            body: { error: parsed.error.issues[0]?.message || 'Invalid product update.' },
          };
        }
        const { storeIds, imageUrls, mrpValue, ...prodData } = parsed.data;
        const mrpPaise =
          prodData.mrpApplicable && mrpValue !== null && mrpValue !== undefined
            ? parseRupeesToPaise(mrpValue, { allowZero: false })
            : null;

        const normalizedImages =
          Array.isArray(imageUrls) && imageUrls.length > 0
            ? Array.from(new Set(imageUrls.map((u) => u.trim()).filter(Boolean)))
            : prodData.imageUrl
              ? [prodData.imageUrl]
              : [];

        updatedRow = await tx.product.update({
          where: { id },
          data: {
            categoryId: prodData.categoryId,
            name: prodData.name,
            description: prodData.description,
            price: String(prodData.price),
            mrp: mrpPaise !== null ? paiseToDecimalString(mrpPaise) : null,
            unit: prodData.unitLabel,
            quantityModel: prodData.unitType === 'FIXED_UNIT' ? 'FIXED' : 'UNIT',
            quantityIncrement: String(prodData.quantityStep),
            minimumQuantity: String(prodData.quantityStep),
            maximumQuantity: null,
            isPerishable: prodData.isPerishable,
            recurringEnabled: false,
            recurrenceOptions: [],
            isAvailable: prodData.isAvailable,
            isActive: prodData.isActive,
          },
        });

        updatedExt = await tx.adminProductCatalogExt.upsert({
          where: { productId: id },
          create: {
            productId: id,
            brand: prodData.brand ?? '',
            variant: prodData.variant ?? '',
            packSize: prodData.packSize ?? prodData.unitLabel,
            mrpApplicable: Boolean(prodData.mrpApplicable),
            attributes: (prodData.attributes ?? {}) as Prisma.InputJsonValue,
          },
          update: {
            brand: prodData.brand ?? '',
            variant: prodData.variant ?? '',
            packSize: prodData.packSize ?? prodData.unitLabel,
            mrpApplicable: Boolean(prodData.mrpApplicable),
            attributes: (prodData.attributes ?? {}) as Prisma.InputJsonValue,
          },
        });

        nextMeta = {
          trackInventory: prodData.trackInventory,
          stockQuantity: prodData.trackInventory ? prodData.stockQuantity : 0,
          lowStockThreshold: prodData.lowStockThreshold,
          imageUrl: normalizedImages[0] ?? '',
          imageUrls: normalizedImages,
        };
        await tx.adminEntityMeta.upsert({
          where: { entityType_entityId: { entityType: 'PRODUCT', entityId: id } },
          create: {
            entityType: 'PRODUCT',
            entityId: id,
            payload: nextMeta as Prisma.InputJsonValue,
          },
          update: { payload: nextMeta as Prisma.InputJsonValue },
        });

        if (Array.isArray(storeIds)) {
          const basePaise = parseRupeesToPaise(prodData.price, { allowZero: false });
          for (const sid of Array.from(new Set(storeIds))) {
            await tx.storeProductOffering.upsert({
              where: { storeId_productId: { storeId: sid, productId: id } },
              create: {
                storeId: sid,
                productId: id,
                basePrice: paiseToDecimalString(basePaise),
                isAvailable: true,
                isActive: true,
              },
              update: {},
            });
          }
        }
      }

      const updatedRec = mapPrismaProductToRecord(updatedRow, updatedExt, nextMeta);
      const allOfferings = await tx.storeProductOffering.findMany({ where: { productId: id } });
      const offeringMetas = await loadEntityMetaMap(
        tx,
        'STORE_PRODUCT_OFFERING',
        allOfferings.map((o) => o.id)
      );
      const fakeCtx = {
        storeProductOfferings: allOfferings.map((o) =>
          mapPrismaProductOfferingToRecord(o, offeringMetas.get(o.id))
        ),
      } as unknown as ZetaDatabaseState;
      const mrpBlockedOfferingCount = countMrpBlockedOfferingsForProduct(fakeCtx, updatedRec);

      await recordAuditLog(
        {
          actorAdminId: auth.admin.id,
          actorName: auth.admin.name,
          actorRole: auth.admin.role,
          action: 'PRODUCT_UPDATED',
          module: 'Products',
          recordId: updatedRec.id,
          previousValue: prev,
          updatedValue: {
            name: updatedRec.name,
            brand: updatedRec.brand,
            variant: updatedRec.variant,
            price: updatedRec.price,
            mrpValue: updatedRec.mrpValue ?? null,
            isActive: updatedRec.isActive,
          },
        },
        tx
      );

      return {
        status: 200 as const,
        body: {
          product: updatedRec,
          mrpBlockedOfferingCount,
        },
      };
    });

    return NextResponse.json(outcome.body, { status: outcome.status });
  } catch (error) {
    const mapped = mapPostgresError(error);
    return NextResponse.json({ error: mapped.error }, { status: mapped.httpStatus });
  }
}
