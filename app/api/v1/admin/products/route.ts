import { NextRequest, NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/auth/session';
import { generateId, getStore, mapPostgresError, paginateList, persistStore } from '@/lib/db/store';
import { recordAuditLog } from '@/lib/services/audit';
import {
  countMrpBlockedOfferingsForProduct,
  syncV1StoreAssignmentsToOfferings,
} from '@/lib/services/offerings';
import { paiseToRupeesNumber, parseRupeesToPaise } from '@/lib/services/pricing';
import { productSchema } from '@/lib/validations/schemas';
import type { ProductRecord } from '@/types';

export async function GET(req: NextRequest) {
  const auth = await requireAdmin(req);
  if (!auth.ok) return auth.response;

  const db = getStore();
  const { searchParams } = new URL(req.url);
  const search = (searchParams.get('search') || '').trim().toLowerCase();
  const categoryId = searchParams.get('categoryId') || '';
  const status = searchParams.get('status') || '';
  const mrpApplicable = searchParams.get('mrpApplicable') || '';
  const brand = (searchParams.get('brand') || '').trim().toLowerCase();

  const offeringCountByProduct = new Map<string, number>();
  for (const off of db.storeProductOfferings) {
    offeringCountByProduct.set(off.productId, (offeringCountByProduct.get(off.productId) ?? 0) + 1);
  }

  const enriched = db.products
    .map((p) => {
      const cat = db.productCategories.find((c) => c.id === p.categoryId);
      const assignedStores = db.stores.filter((s) => s.productIds.includes(p.id));
      const imageUrls =
        Array.isArray(p.imageUrls) && p.imageUrls.length > 0
          ? p.imageUrls
          : p.imageUrl
            ? [p.imageUrl]
            : [];
      return {
        ...p,
        imageUrls,
        categoryName: cat?.name || 'Uncategorized',
        storeIds: assignedStores.map((s) => s.id),
        storeNames: assignedStores.map((s) => s.code),
        offeringCount: offeringCountByProduct.get(p.id) ?? assignedStores.length,
        mrpBlockedOfferingCount: countMrpBlockedOfferingsForProduct(db, p),
      };
    })
    .filter((p) => {
      if (categoryId && categoryId !== 'ALL' && p.categoryId !== categoryId) return false;
      if (status === 'ACTIVE' && !p.isActive) return false;
      if (status === 'INACTIVE' && p.isActive) return false;
      if (status === 'LOW_STOCK' && !(p.trackInventory && p.stockQuantity <= p.lowStockThreshold)) {
        return false;
      }
      if (mrpApplicable === 'YES' && !p.mrpApplicable) return false;
      if (mrpApplicable === 'NO' && p.mrpApplicable) return false;
      if (brand && brand !== 'all' && (p.brand || '').toLowerCase() !== brand) return false;
      if (!search) return true;
      return (
        p.name.toLowerCase().includes(search) ||
        p.categoryName.toLowerCase().includes(search) ||
        p.unitLabel.toLowerCase().includes(search) ||
        (p.brand || '').toLowerCase().includes(search) ||
        (p.variant || '').toLowerCase().includes(search)
      );
    });

  const brands = Array.from(
    new Set(db.products.map((p) => (p.brand || '').trim()).filter(Boolean))
  ).sort();

  return NextResponse.json({
    ...paginateList(enriched, searchParams.get('page'), searchParams.get('pageSize')),
    options: {
      categories: db.productCategories.map((c) => ({ id: c.id, name: c.name, isActive: c.isActive })),
      stores: db.stores.map((s) => ({ id: s.id, name: s.name, code: s.code, isActive: s.isActive })),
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

  const db = getStore();
  if (!db.productCategories.some((c) => c.id === parsed.data.categoryId)) {
    return NextResponse.json({ error: 'Selected product category does not exist.' }, { status: 400 });
  }

  const now = new Date().toISOString();
  const { storeIds, imageUrls, mrpValue, ...prodData } = parsed.data;
  const normalizedImages =
    Array.isArray(imageUrls) && imageUrls.length > 0
      ? Array.from(new Set(imageUrls.map((u) => u.trim()).filter(Boolean)))
      : prodData.imageUrl
        ? [prodData.imageUrl]
        : [];
  const primaryImage = normalizedImages[0] ?? null;

  let normalizedMrpValue: number | null = null;
  if (prodData.mrpApplicable && mrpValue !== null && mrpValue !== undefined) {
    normalizedMrpValue = paiseToRupeesNumber(parseRupeesToPaise(mrpValue, { allowZero: false }));
  }

  const effectiveAvailable = prodData.trackInventory && prodData.stockQuantity === 0
    ? false
    : prodData.isAvailable;

  const created: ProductRecord = {
    id: generateId('prod'),
    ...prodData,
    imageUrl: primaryImage,
    imageUrls: normalizedImages,
    packSize: prodData.packSize || prodData.unitLabel,
    mrpValue: normalizedMrpValue,
    attributes: prodData.attributes ?? {},
    isAvailable: effectiveAvailable,
    createdAt: now,
    updatedAt: now,
  };

  db.products.unshift(created);

  if (storeIds && storeIds.length > 0) {
    const idSet = new Set(storeIds);
    for (const st of db.stores) {
      if (idSet.has(st.id)) {
        const nextProdIds = Array.from(new Set([...st.productIds, created.id]));
        syncV1StoreAssignmentsToOfferings(db, st, {
          nextProductIds: nextProdIds,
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
    action: 'PRODUCT_CREATED',
    module: 'Products',
    recordId: created.id,
    updatedValue: {
      name: created.name,
      brand: created.brand,
      variant: created.variant,
      packSize: created.packSize,
      mrpApplicable: created.mrpApplicable,
      mrpValue: created.mrpValue,
      price: created.price,
      isActive: created.isActive,
      trackInventory: created.trackInventory,
      stockQuantity: created.stockQuantity,
    },
  });

  return NextResponse.json({ product: created }, { status: 201 });
}

