import { NextRequest, NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/auth/session';
import { prisma } from '@/lib/db/prisma';
import { mapPostgresError } from '@/lib/db/store';
import { recordAuditLog } from '@/lib/services/audit';
import {
  OFFERING_TX_OPTIONS,
  OfferingDomainError,
  loadSingleServiceOfferingContextFromPrisma,
  updateStoreServiceOfferingInPrisma,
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

  try {
    const result = await prisma.$transaction(async (tx) => {
      const ctx = await loadSingleServiceOfferingContextFromPrisma(tx, id, { offeringId });
      const store = ctx.stores.find((s) => s.id === id);
      if (!store) throw new OfferingDomainError('Store not found.', 404);

      const updated = await updateStoreServiceOfferingInPrisma(tx, {
        store,
        offeringId,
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
          action: 'STORE_SERVICE_OFFERING_UPDATED',
          module: 'StoreOfferings',
          recordId: updated.offering.id,
          previousValue: {
            storePrice: paiseToRupeesNumber(updated.previous.storePricePaise),
            availabilityStatus: updated.previous.availabilityStatus,
          },
          updatedValue: {
            storeId: store.id,
            storeCode: store.code,
            serviceId: updated.offering.serviceId,
            serviceName: updated.view.serviceName,
            storePrice: paiseToRupeesNumber(updated.offering.storePricePaise),
            availabilityStatus: updated.offering.availabilityStatus,
          },
        },
        tx
      );
      return updated;
    }, OFFERING_TX_OPTIONS);

    return NextResponse.json({ offering: result.view });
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
