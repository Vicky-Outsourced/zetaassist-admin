import { NextRequest, NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/auth/session';
import { getStore, mapPostgresError, persistStore } from '@/lib/db/store';
import { recordAuditLog } from '@/lib/services/audit';
import {
  OfferingDomainError,
  buildProductOfferingView,
  buildServiceOfferingView,
  createStoreProductOffering,
  createStoreServiceOffering,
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
  const db = getStore();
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
  const db = getStore();
  const store = db.stores.find((s) => s.id === id);
  if (!store) {
    return NextResponse.json({ error: 'Store not found.' }, { status: 404 });
  }

  let body: Record<string, unknown>;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: 'Invalid request body.' }, { status: 400 });
  }

  const offeringType = body.offeringType;
  if (offeringType === 'PRODUCT') {
    const parsed = storeProductOfferingCreateSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || 'Invalid product offering details.' },
        { status: 400 }
      );
    }

    let result;
    try {
      result = createStoreProductOffering(db, {
        store,
        productId: parsed.data.productId,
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
      action: 'STORE_PRODUCT_OFFERING_CREATED',
      module: 'StoreOfferings',
      recordId: result.offering.id,
      updatedValue: {
        storeId: store.id,
        storeCode: store.code,
        productId: result.offering.productId,
        productName: result.view.productName,
        storeSellingPrice: paiseToRupeesNumber(result.offering.storeSellingPricePaise),
        availabilityStatus: result.offering.availabilityStatus,
      },
    });

    return NextResponse.json({ offeringType: 'PRODUCT', offering: result.view }, { status: 201 });
  }

  if (offeringType === 'SERVICE') {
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

    return NextResponse.json({ offeringType: 'SERVICE', offering: result.view }, { status: 201 });
  }

  return NextResponse.json(
    { error: 'offeringType must be PRODUCT or SERVICE.' },
    { status: 400 }
  );
}
