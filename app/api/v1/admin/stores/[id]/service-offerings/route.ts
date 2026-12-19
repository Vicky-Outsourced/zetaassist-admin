import { NextRequest, NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/auth/session';
import { getStore, mapPostgresError, paginateList, persistStore } from '@/lib/db/store';
import { recordAuditLog } from '@/lib/services/audit';
import {
  OfferingDomainError,
  buildServiceOfferingView,
  createStoreServiceOffering,
} from '@/lib/services/offerings';
import { PricingValidationError, paiseToRupeesNumber } from '@/lib/services/pricing';
import { storeServiceOfferingCreateSchema } from '@/lib/validations/schemas';

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const auth = await requireAdmin(req);
  if (!auth.ok) return auth.response;

  const { id } = await context.params;
  const db = getStore();
  const store = db.stores.find((s) => s.id === id);
  if (!store) {
    return NextResponse.json({ error: 'Store not found.' }, { status: 404 });
  }

  const { searchParams } = new URL(req.url);
  const search = (searchParams.get('search') || '').trim().toLowerCase();
  const availability = searchParams.get('availability') || '';

  const views = db.storeServiceOfferings
    .filter((o) => o.storeId === id)
    .map((o) => buildServiceOfferingView(db, o))
    .filter((v): v is NonNullable<typeof v> => v !== null)
    .filter((v) => {
      if (availability && availability !== 'ALL' && v.availabilityStatus !== availability) {
        return false;
      }
      if (!search) return true;
      return (
        v.serviceName.toLowerCase().includes(search) ||
        v.serviceScope.toLowerCase().includes(search) ||
        v.categoryName.toLowerCase().includes(search)
      );
    });

  return NextResponse.json({
    ...paginateList(views, searchParams.get('page'), searchParams.get('pageSize') || '50'),
    store,
  });
}

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const auth = await requireAdmin(req);
  if (!auth.ok) return auth.response;

  const { id } = await context.params;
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

  const parsed = storeServiceOfferingCreateSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message || 'Invalid service offering details.' },
      { status: 400 }
    );
  }

  let result;
  try {
    result = createStoreServiceOffering(db, {
      store,
      serviceId: parsed.data.serviceId,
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
    action: 'STORE_SERVICE_OFFERING_CREATED',
    module: 'StoreOfferings',
    recordId: result.offering.id,
    updatedValue: {
      storeId: store.id,
      storeCode: store.code,
      serviceId: result.offering.serviceId,
      serviceName: result.view.serviceName,
      storePrice: paiseToRupeesNumber(result.offering.storePricePaise),
      availabilityStatus: result.offering.availabilityStatus,
    },
  });

  return NextResponse.json({ offering: result.view }, { status: 201 });
}
