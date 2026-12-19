import { NextRequest, NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/auth/session';
import { getStore, mapPostgresError, persistStore } from '@/lib/db/store';
import { recordAuditLog } from '@/lib/services/audit';
import {
  OfferingDomainError,
  updateStoreServiceOffering,
} from '@/lib/services/offerings';
import { PricingValidationError, paiseToRupeesNumber } from '@/lib/services/pricing';
import { storeServiceOfferingUpdateSchema } from '@/lib/validations/schemas';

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

  const parsed = storeServiceOfferingUpdateSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message || 'Invalid service offering update.' },
      { status: 400 }
    );
  }

  let result;
  try {
    result = updateStoreServiceOffering(db, {
      store,
      offeringId,
      storePrice: parsed.data.storePrice,
      availabilityStatus: parsed.data.availabilityStatus,
      offeringNotes: parsed.data.offeringNotes,
      serviceConfig: parsed.data.serviceConfig,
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
    action: 'STORE_SERVICE_OFFERING_UPDATED',
    module: 'StoreOfferings',
    recordId: result.offering.id,
    previousValue: {
      storePrice: paiseToRupeesNumber(result.previous.storePricePaise),
      availabilityStatus: result.previous.availabilityStatus,
    },
    updatedValue: {
      storeId: store.id,
      storeCode: store.code,
      serviceId: result.offering.serviceId,
      serviceName: result.view.serviceName,
      storePrice: paiseToRupeesNumber(result.offering.storePricePaise),
      availabilityStatus: result.offering.availabilityStatus,
    },
  });

  return NextResponse.json({ offering: result.view });
}
