import { NextRequest, NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/auth/session';
import { prisma } from '@/lib/db/prisma';
import { mapPostgresError } from '@/lib/db/store';
import { recordAuditLog } from '@/lib/services/audit';
import {
  OFFERING_TX_OPTIONS,
  OfferingDomainError,
  buildProductOfferingView,
  buildServiceOfferingView,
  createStoreProductOfferingInPrisma,
  createStoreServiceOfferingInPrisma,
  loadOfferingsContextFromPrisma,
  loadSingleProductOfferingContextFromPrisma,
  loadSingleServiceOfferingContextFromPrisma,
} from '@/lib/services/offerings';
import { PricingValidationError, paiseToRupeesNumber } from '@/lib/services/pricing';
import {
  storeProductOfferingCreateSchema,
  storeServiceOfferingCreateSchema,
} from '@/lib/validations/schemas';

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

  const productOfferings = db.storeProductOfferings
    .filter((o) => o.storeId === id)
    .map((o) => buildProductOfferingView(db, o))
    .filter((v): v is NonNullable<typeof v> => v !== null);

  const serviceOfferings = db.storeServiceOfferings
    .filter((o) => o.storeId === id)
    .map((o) => buildServiceOfferingView(db, o))
    .filter((v): v is NonNullable<typeof v> => v !== null);

  return NextResponse.json({
    store,
    productOfferings,
    serviceOfferings,
    catalogOptions: {
      products: db.products.map((p) => ({
        id: p.id,
        name: p.name,
        categoryId: p.categoryId,
        price: p.price,
        unitLabel: p.unitLabel,
        brand: p.brand ?? '',
        variant: p.variant ?? '',
        packSize: p.packSize ?? p.unitLabel,
        mrpApplicable: Boolean(p.mrpApplicable),
        mrpValue: p.mrpValue ?? null,
        isActive: p.isActive,
      })),
      services: db.services.map((s) => ({
        id: s.id,
        name: s.name,
        categoryId: s.categoryId,
        price: s.price,
        durationMinutes: s.durationMinutes,
        confirmationMode: s.confirmationMode,
        scope: s.scope ?? '',
        isActive: s.isActive,
      })),
      productCategories: db.productCategories.map((c) => ({
        id: c.id,
        name: c.name,
        isActive: c.isActive,
      })),
      serviceCategories: db.serviceCategories.map((c) => ({
        id: c.id,
        name: c.name,
        isActive: c.isActive,
      })),
    },
  });
}

export async function POST(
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

  const offeringType = body.offeringType;
  if (offeringType === 'SERVICE') {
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

  const parsed = storeProductOfferingCreateSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message || 'Invalid product offering details.' },
      { status: 400 }
    );
  }

  try {
    const result = await prisma.$transaction(async (tx) => {
      const ctx = await loadSingleProductOfferingContextFromPrisma(tx, id, {
        productId: parsed.data.productId,
      });
      const store = ctx.stores.find((s) => s.id === id);
      if (!store) throw new OfferingDomainError('Store not found.', 404);

      const created = await createStoreProductOfferingInPrisma(tx, {
        store,
        productId: parsed.data.productId,
        storeSellingPrice: parsed.data.storeSellingPrice,
        availabilityStatus: parsed.data.availabilityStatus,
        storeAttributes: parsed.data.storeAttributes,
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
          action: 'STORE_PRODUCT_OFFERING_CREATED',
          module: 'StoreOfferings',
          recordId: created.offering.id,
          updatedValue: {
            storeId: store.id,
            storeCode: store.code,
            productId: created.offering.productId,
            productName: created.view.productName,
            storeSellingPrice: paiseToRupeesNumber(created.offering.storeSellingPricePaise),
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
