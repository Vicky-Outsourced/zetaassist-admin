import { NextRequest, NextResponse } from 'next/server';
import { Prisma } from '@/lib/generated/prisma';
import { requireAdmin } from '@/lib/auth/session';
import { loadEntityMetaMap } from '@/lib/db/entity-meta';
import {
  mapPrismaProductOfferingToRecord,
  mapPrismaProductToRecord,
  paiseToDecimalString,
  paiseToRupeesNumber,
} from '@/lib/db/mappers';
import { prisma } from '@/lib/db/prisma';
import { mapPostgresError, paginateList } from '@/lib/db/store';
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

export async function GET(req: NextRequest) {
  const auth = await requireAdmin(req);
  if (!auth.ok) return auth.response;

  const { searchParams } = new URL(req.url);
  const search = (searchParams.get('search') || '').trim().toLowerCase();
  const categoryId = searchParams.get('categoryId') || '';
  const status = searchParams.get('status') || '';
  const mrpApplicable = searchParams.get('mrpApplicable') || '';
  const brand = (searchParams.get('brand') || '').trim().toLowerCase();

  const [products, exts, cats, stores, offerings, metas, offeringMetas] = await Promise.all([
    prisma.product.findMany({
      orderBy: { createdAt: 'desc' },
      include: {
        images: {
          orderBy: { displayOrder: 'asc' },
          select: { fileAssetId: true, displayOrder: true },
        },
      },
    }),
    prisma.adminProductCatalogExt.findMany(),
    prisma.productCategory.findMany({ orderBy: { displayOrder: 'asc' } }),
    prisma.store.findMany({ orderBy: { code: 'asc' } }),
    prisma.storeProductOffering.findMany(),
    prisma.adminEntityMeta.findMany({ where: { entityType: 'PRODUCT' } }),
    loadEntityMetaMap(prisma, 'STORE_PRODUCT_OFFERING'),
  ]);

  const extMap = new Map(exts.map((e) => [e.productId, e]));
  const catMap = new Map(cats.map((c) => [c.id, c]));
  const storeMap = new Map(stores.map((s) => [s.id, s]));
  const metaMap = new Map(metas.map((m) => [m.entityId, m.payload as Record<string, unknown>]));

  const mappedOfferings = offerings.map((o) =>
    mapPrismaProductOfferingToRecord(o, offeringMetas.get(o.id))
  );
  const offeringsByProduct = new Map<string, typeof mappedOfferings>();
  for (const o of mappedOfferings) {
    const arr = offeringsByProduct.get(o.productId) ?? [];
    arr.push(o);
    offeringsByProduct.set(o.productId, arr);
  }

  const fakeCtx = {
    storeProductOfferings: mappedOfferings,
  } as unknown as ZetaDatabaseState;

  const enriched = products
    .map((p) => {
      const rec = mapPrismaProductToRecord(p, extMap.get(p.id), metaMap.get(p.id));
      const cat = catMap.get(p.categoryId);
      const prodOffers = offeringsByProduct.get(p.id) ?? [];
      const assignedStores = prodOffers
        .map((o) => storeMap.get(o.storeId))
        .filter((s): s is NonNullable<typeof s> => Boolean(s));
      const trackInventory = rec.stockQuantity !== null;
      return {
        ...rec,
        trackInventory,
        isAvailable: p.isAvailable,
        mrpValue: rec.mrpValue ?? null,
        categoryName: cat?.name || 'Uncategorized',
        storeIds: assignedStores.map((s) => s.id),
        storeNames: assignedStores.map((s) => s.code),
        offeringCount: prodOffers.length,
        mrpBlockedOfferingCount: countMrpBlockedOfferingsForProduct(fakeCtx, rec),
      };
    })
    .filter((p) => {
      if (categoryId && categoryId !== 'ALL' && p.categoryId !== categoryId) return false;
      if (status === 'ACTIVE' && !p.isActive) return false;
      if (status === 'INACTIVE' && p.isActive) return false;
      if (
        status === 'LOW_STOCK' &&
        !(p.trackInventory && (p.stockQuantity ?? 0) <= (p.lowStockThreshold ?? 0))
      ) {
        return false;
      }
      if (mrpApplicable === 'YES' && !p.mrpApplicable) return false;
      if (mrpApplicable === 'NO' && p.mrpApplicable) return false;
      if (brand && brand !== 'all' && (p.brand || '').toLowerCase() !== brand) return false;
      if (!search) return true;
      return (
        p.name.toLowerCase().includes(search) ||
        p.categoryName.toLowerCase().includes(search) ||
        (p.brand || '').toLowerCase().includes(search) ||
        (p.variant || '').toLowerCase().includes(search)
      );
    });

  const brands = Array.from(
    new Set(enriched.map((p) => (p.brand || '').trim()).filter(Boolean))
  ).sort();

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
      brands,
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

  const parsed = productSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message || 'Invalid product details.' },
      { status: 400 }
    );
  }

  const { storeIds, imageUrls, imageAssetIds, imageAssetId, mrpValue, ...prodData } = parsed.data;
  const resolvedAssetIds = resolveOrderedAssetIds({
    imageAssetIds,
    imageAssetId,
    imageUrls,
    imageUrl: prodData.imageUrl,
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

  const mrpPaise =
    prodData.mrpApplicable && mrpValue !== null && mrpValue !== undefined
      ? parseRupeesToPaise(mrpValue, { allowZero: false })
      : null;

  try {
    const created = await prisma.$transaction(async (tx) => {
      const cat = await tx.productCategory.findUnique({ where: { id: prodData.categoryId } });
      if (!cat) return { status: 400 as const, error: 'Selected product category does not exist.' };

      const row = await tx.product.create({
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

      if (resolvedAssetIds.length > 0) {
        await tx.productImage.createMany({
          data: resolvedAssetIds.map((fileAssetId, idx) => ({
            productId: row.id,
            fileAssetId,
            displayOrder: idx,
          })),
        });
      }

      const ext = await tx.adminProductCatalogExt.create({
        data: {
          productId: row.id,
          brand: prodData.brand ?? '',
          variant: prodData.variant ?? '',
          packSize: prodData.packSize ?? prodData.unitLabel,
          mrpApplicable: Boolean(prodData.mrpApplicable),
          attributes: (prodData.attributes ?? {}) as Prisma.InputJsonValue,
        },
      });

      const metaPayload = {
        trackInventory: prodData.trackInventory,
        stockQuantity: prodData.trackInventory ? prodData.stockQuantity : 0,
        lowStockThreshold: prodData.lowStockThreshold,
      };
      await tx.adminEntityMeta.create({
        data: {
          entityType: 'PRODUCT',
          entityId: row.id,
          payload: metaPayload as Prisma.InputJsonValue,
        },
      });

      if (Array.isArray(storeIds) && storeIds.length > 0) {
        const basePaise = parseRupeesToPaise(prodData.price, { allowZero: false });
        for (const sid of Array.from(new Set(storeIds))) {
          await tx.storeProductOffering.upsert({
            where: { storeId_productId: { storeId: sid, productId: row.id } },
            create: {
              storeId: sid,
              productId: row.id,
              basePrice: paiseToDecimalString(basePaise),
              isAvailable: true,
              isActive: true,
            },
            update: {},
          });
        }
      }

      const rec = mapPrismaProductToRecord(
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
          action: 'PRODUCT_CREATED',
          module: 'Products',
          recordId: rec.id,
          updatedValue: {
            name: rec.name,
            brand: rec.brand,
            variant: rec.variant,
            price: rec.price,
            mrpValue: mrpPaise !== null ? paiseToRupeesNumber(mrpPaise) : null,
            imageAssetIds: resolvedAssetIds,
          },
        },
        tx
      );

      return { status: 201 as const, product: rec };
    });

    if ('error' in created) {
      return NextResponse.json({ error: created.error }, { status: created.status });
    }
    return NextResponse.json({ product: created.product }, { status: 201 });
  } catch (error) {
    const mapped = mapPostgresError(error);
    return NextResponse.json({ error: mapped.error }, { status: mapped.httpStatus });
  }
}
