import { NextRequest, NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/auth/session';
import { getStore, mapPostgresError, persistStore } from '@/lib/db/store';
import { recordAuditLog } from '@/lib/services/audit';
import {
  OfferingDomainError,
  updateStoreProductOffering,
} from '@/lib/services/offerings';
import { PricingValidationError, paiseToRupeesNumber } from '@/lib/services/pricing';
import { storeProductOfferingUpdateSchema } from '@/lib/validations/schemas';

export async function PATCH(
  req: NextRequest,
  context: { params: Promise<{ id: string; offeringId: string }> }
) {
  const auth = await requireAdmin(req);
  if (!auth.ok) return auth.response;

  const { id, offeringId } = await context.params;
  const db = getStore();
  const store = db.stores.find((s) => s.id === id);
  if (!store) {
    return NextResponse.json({ error: 'Store not found.' }, { status: 404 });
  }

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: 'Invalid request body.' }, { status: 400 });
  }

  const parsed = storeProductOfferingUpdateSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message || 'Invalid product offering update.' },
      { status: 400 }
    );
  }

  let result;
  try {
    result = updateStoreProductOffering(db, {
      store,
      offeringId,
      storeSellingPrice: parsed.data.storeSellingPrice,
      availabilityStatus: parsed.data.availabilityStatus,
      storeAttributes: parsed.data.storeAttributes,
      reason: parsed.data.reason ?? null,
      actorAdminId: auth.admin.id,
      actorName: auth.admin.name,
    });
  } catch (error) {
    if (error instanceof OfferingDomainError) {
      return NextResponse.json({ error: error.message }, { status: error.httpStatus });
    }
    if (error instanceof PricingValidationError) {
      return NextResponse.json({ error: error.message }, { status: 400 });
    }
    throw error;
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
    action: 'STORE_PRODUCT_OFFERING_UPDATED',
    module: 'StoreOfferings',
    recordId: result.offering.id,
    previousValue: {
      storeSellingPrice: paiseToRupeesNumber(result.previous.storeSellingPricePaise),
      availabilityStatus: result.previous.availabilityStatus,
    },
    updatedValue: {
      storeId: store.id,
      storeCode: store.code,
      productId: result.offering.productId,
      productName: result.view.productName,
      storeSellingPrice: paiseToRupeesNumber(result.offering.storeSellingPricePaise),
      availabilityStatus: result.offering.availabilityStatus,
    },
  });

  return NextResponse.json({ offering: result.view });
}
