import { NextRequest, NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/auth/session';
import { prisma } from '@/lib/db/prisma';
import { mapPostgresError, paginateList } from '@/lib/db/store';
import { recordAuditLog } from '@/lib/services/audit';
import {
  OFFERING_TX_OPTIONS,
  OfferingDomainError,
  buildServiceOfferingView,
  createStoreServiceOfferingInPrisma,
  loadOfferingsContextFromPrisma,
  loadSingleServiceOfferingContextFromPrisma,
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
  const db = await loadOfferingsContextFromPrisma(prisma, id);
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

  try {
    const result = await prisma.$transaction(async (tx) => {
      const ctx = await loadSingleServiceOfferingContextFromPrisma(tx, id, {
        serviceId: parsed.data.serviceId,
      });
      const store = ctx.stores.find((s) => s.id === id);
      if (!store) throw new OfferingDomainError('Store not found.', 404);

      const created = await createStoreServiceOfferingInPrisma(tx, {
        store,
        serviceId: parsed.data.serviceId,
        storePrice: parsed.data.storePrice,
        availabilityStatus: parsed.data.availabilityStatus,
        offeringNotes: parsed.data.offeringNotes,
        serviceConfig: parsed.data.serviceConfig,
        reason: parsed.data.reason ?? null,
        actorAdminId: auth.admin.id,
        actorName: auth.admin.name,
        existingCtx: ctx,
      });

      await recordAuditLog(
        {
          actorAdminId: auth.admin.id,
          actorName: auth.admin.name,
          actorRole: auth.admin.role,
          action: 'STORE_SERVICE_OFFERING_CREATED',
          module: 'StoreOfferings',
          recordId: created.offering.id,
          updatedValue: {
            storeId: store.id,
            storeCode: store.code,
            serviceId: created.offering.serviceId,
            serviceName: created.view.serviceName,
            storePrice: paiseToRupeesNumber(created.offering.storePricePaise),
            availabilityStatus: created.offering.availabilityStatus,
          },
        },
        tx
      );
      return created;
    }, OFFERING_TX_OPTIONS);

    return NextResponse.json({ offering: result.view }, { status: 201 });
  } catch (error) {
    if (error instanceof OfferingDomainError) {
      return NextResponse.json({ error: error.message }, { status: error.httpStatus });
    }
    if (error instanceof PricingValidationError) {
      return NextResponse.json({ error: error.message }, { status: 400 });
    }
    const mapped = mapPostgresError(error);
    return NextResponse.json({ error: mapped.error }, { status: mapped.httpStatus });
  }
}
