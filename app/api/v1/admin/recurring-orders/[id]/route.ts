import { NextRequest, NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/auth/session';
import { prisma } from '@/lib/db/store';
import { mapPrismaPurchaseToRecord, mapPrismaRecurringOrderToRecord } from '@/lib/db/mappers';
import { applyRecurringAction, BusinessRuleError } from '@/lib/services/operations';
import { recurringActionSchema } from '@/lib/validations/schemas';

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const auth = await requireAdmin(req);
  if (!auth.ok) return auth.response;

  const { id } = await context.params;
  const raw = await prisma.recurringOrder.findUnique({
    where: { id },
    include: {
      customer: true,
      product: true,
      deliveries: {
        include: { store: true, cancellationRequests: { orderBy: { createdAt: 'desc' }, take: 1 } },
        orderBy: { deliveryDate: 'desc' },
      },
      cancellationRequests: { orderBy: { createdAt: 'desc' }, take: 1 },
    },
  });
  if (!raw) {
    return NextResponse.json({ error: 'Recurring order not found.' }, { status: 404 });
  }

  const metaRow = await prisma.adminEntityMeta.findUnique({
    where: { entityType_entityId: { entityType: 'RECURRING_ORDER', entityId: raw.id } },
  });
  const rec = mapPrismaRecurringOrderToRecord(
    raw,
    (metaRow?.payload ?? {}) as Record<string, unknown>
  );
  const relatedPurchases = raw.deliveries.map((d) => mapPrismaPurchaseToRecord(d));

  return NextResponse.json({
    recurringOrder: {
      ...rec,
      customerName: raw.customer?.name || 'Unknown Customer',
      customerMobile: raw.customer?.mobile || '',
      relatedPurchases,
    },
  });
}

export async function PATCH(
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

  const parsed = recurringActionSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message || 'Invalid recurring order action.' },
      { status: 400 }
    );
  }

  try {
    const recurringOrder = await applyRecurringAction(id, parsed.data, auth.admin);
    return NextResponse.json({ recurringOrder });
  } catch (err) {
    if (err instanceof BusinessRuleError) {
      return NextResponse.json({ error: err.message }, { status: err.status });
    }
    return NextResponse.json({ error: 'Failed to update recurring order.' }, { status: 500 });
  }
}
