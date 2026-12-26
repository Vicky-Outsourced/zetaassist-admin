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
import {
  findExistingPublicAssetIds,
  resolveAssetId,
} from '@/lib/services/media-storage';
import { countMrpBlockedOfferingsForProduct } from '@/lib/services/offerings';
import { parseRupeesToPaise } from '@/lib/services/pricing';
import { productSchema } from '@/lib/validations/schemas';
import type { ZetaDatabaseState } from '@/lib/db/seed-data';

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
      const targetRow = await tx.product.findUnique({
        where: { id },
        include: {
          images: {
            orderBy: { displayOrder: 'asc' },
            select: { fileAssetId: true, displayOrder: true },
          },
        },
      });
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
        imageAssetIds: prevRec.imageAssetIds ?? [],
      };

      let updatedRow = targetRow;
      let updatedImages = targetRow.images;
      let updatedExt = existingExt;
      let nextMeta = (existingMeta?.payload ?? {}) as Record<string, unknown>;

      if (Object.keys(body).length === 1 && typeof body.isActive === 'boolean') {
        updatedRow = await tx.product.update({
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
        const parsed = productSchema.safeParse(body);
        if (!parsed.success) {
          return {
            status: 400 as const,
            body: { error: parsed.error.issues[0]?.message || 'Invalid product update.' },
          };
        }
        const { storeIds, imageUrls, imageAssetIds, imageAssetId, mrpValue, ...prodData } =
          parsed.data;

        const resolvedAssetIds = resolveOrderedAssetIds({
          imageAssetIds,
          imageAssetId,
          imageUrls,
          imageUrl: prodData.imageUrl,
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

        const mrpPaise =
          prodData.mrpApplicable && mrpValue !== null && mrpValue !== undefined
            ? parseRupeesToPaise(mrpValue, { allowZero: false })
            : null;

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
          include: {
            images: {
              orderBy: { displayOrder: 'asc' },
              select: { fileAssetId: true, displayOrder: true },
            },
          },
        });

        // Replace ONLY this product's image associations atomically; never deletes shared FileAssets.
        await tx.productImage.deleteMany({ where: { productId: id } });
        if (resolvedAssetIds.length > 0) {
          await tx.productImage.createMany({
            data: resolvedAssetIds.map((fileAssetId, displayOrder) => ({
              productId: id,
              fileAssetId,
              displayOrder,
            })),
          });
        }
        updatedImages = resolvedAssetIds.map((fileAssetId, displayOrder) => ({
          fileAssetId,
          displayOrder,
        }));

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

      const updatedRec = mapPrismaProductToRecord(
        { ...updatedRow, images: updatedImages },
        updatedExt,
        nextMeta
      );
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
            imageAssetIds: updatedRec.imageAssetIds ?? [],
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
