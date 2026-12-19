import { NextRequest, NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/auth/session';
import { getStore, mapPostgresError, persistStore } from '@/lib/db/store';
import { recordAuditLog } from '@/lib/services/audit';
import {
  countMrpBlockedOfferingsForProduct,
  syncV1StoreAssignmentsToOfferings,
} from '@/lib/services/offerings';
import { paiseToRupeesNumber, parseRupeesToPaise } from '@/lib/services/pricing';
import { productSchema } from '@/lib/validations/schemas';

export async function PATCH(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const auth = await requireAdmin(req);
  if (!auth.ok) return auth.response;

  const { id } = await context.params;
  const db = getStore();
  const target = db.products.find((p) => p.id === id);
  if (!target) {
    return NextResponse.json({ error: 'Product not found.' }, { status: 404 });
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
    brand: target.brand ?? '',
    variant: target.variant ?? '',
    packSize: target.packSize ?? '',
    mrpApplicable: Boolean(target.mrpApplicable),
    mrpValue: target.mrpValue ?? null,
    price: target.price,
    isActive: target.isActive,
    isAvailable: target.isAvailable,
    trackInventory: target.trackInventory,
    lowStockThreshold: target.lowStockThreshold,
  };

  if (Object.keys(body).length === 1 && typeof body.isActive === 'boolean') {
    // Manual activation/deactivation remains independent of inventory availability
    target.isActive = body.isActive;
    target.updatedAt = now;
  } else {
    const parsed = productSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || 'Invalid product update.' },
        { status: 400 }
      );
    }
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

    const effectiveAvailable =
      prodData.trackInventory && prodData.stockQuantity === 0
        ? false
        : prodData.isAvailable;

    Object.assign(target, prodData, {
      imageUrl: primaryImage,
      imageUrls: normalizedImages,
      packSize: prodData.packSize || prodData.unitLabel,
      mrpValue: normalizedMrpValue,
      attributes: prodData.attributes ?? {},
      isAvailable: effectiveAvailable,
      updatedAt: now,
    });

    if (storeIds) {
      const idSet = new Set(storeIds);
      for (const st of db.stores) {
        const has = st.productIds.includes(target.id);
        if (idSet.has(st.id) && !has) {
          syncV1StoreAssignmentsToOfferings(db, st, {
            nextProductIds: [...st.productIds, target.id],
            actorAdminId: auth.admin.id,
            actorName: auth.admin.name,
          });
        } else if (!idSet.has(st.id) && has) {
          syncV1StoreAssignmentsToOfferings(db, st, {
            nextProductIds: st.productIds.filter((pid) => pid !== target.id),
            actorAdminId: auth.admin.id,
            actorName: auth.admin.name,
          });
        }
      }
    }
  }

  // Never silently modify store selling prices; report offerings that now exceed lowered MRP
  const affectedInvalidOfferingCount = countMrpBlockedOfferingsForProduct(db, target);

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
    action: 'PRODUCT_UPDATED',
    module: 'Products',
    recordId: target.id,
    previousValue: prev,
    updatedValue: {
      name: target.name,
      brand: target.brand ?? '',
      variant: target.variant ?? '',
      packSize: target.packSize ?? '',
      mrpApplicable: Boolean(target.mrpApplicable),
      mrpValue: target.mrpValue ?? null,
      price: target.price,
      isActive: target.isActive,
      isAvailable: target.isAvailable,
      trackInventory: target.trackInventory,
      lowStockThreshold: target.lowStockThreshold,
      affectedInvalidOfferingCount,
    },
  });

  return NextResponse.json({ product: target, affectedInvalidOfferingCount });
}

