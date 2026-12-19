import { NextRequest, NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/auth/session';
import { loadEntityMetaMap } from '@/lib/db/entity-meta';
import { prisma } from '@/lib/db/store';
import { mapPrismaBookingToRecord, mapPrismaPriceApprovalToRecord } from '@/lib/db/mappers';
import { applyBookingAction, BusinessRuleError } from '@/lib/services/operations';
import { bookingActionSchema } from '@/lib/validations/schemas';

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const auth = await requireAdmin(req);
  if (!auth.ok) return auth.response;

  const { id } = await context.params;
  const raw = await prisma.booking.findUnique({
    where: { id },
    include: {
      customer: true,
      service: true,
      store: true,
      cancellationRequests: { orderBy: { createdAt: 'desc' }, take: 1 },
      storePriceApprovals: { orderBy: { createdAt: 'desc' } },
    },
  });
  if (!raw) {
    return NextResponse.json({ error: 'Booking not found.' }, { status: 404 });
  }

  const [metaRow, approvalMetas] = await Promise.all([
    prisma.adminEntityMeta.findUnique({
      where: { entityType_entityId: { entityType: 'BOOKING', entityId: raw.id } },
    }),
    loadEntityMetaMap(
      prisma,
      'STORE_PRICE_APPROVAL',
      raw.storePriceApprovals.map((a) => a.id)
    ),
  ]);
  const booking = mapPrismaBookingToRecord(
    raw,
    (metaRow?.payload ?? {}) as Record<string, unknown>
  );
  const priceApprovals = raw.storePriceApprovals.map((a) =>
    mapPrismaPriceApprovalToRecord(a, approvalMetas.get(a.id))
  );
  const pendingApproval =
    priceApprovals.find((a) => a.status === 'PENDING_APPROVAL') ?? null;

  return NextResponse.json({
    booking: {
      ...booking,
      customerName: raw.customer?.name || 'Unknown Customer',
      customerMobile: raw.customer?.mobile || '',
      customerEmail: raw.customer?.email || null,
      serviceName: raw.service?.name || raw.serviceNameSnapshot || 'Unknown Service',
      servicePrice: raw.service ? Number(raw.service.serviceCharge) : 0,
      storeName: raw.store?.name || raw.storeNameSnapshot || 'Unassigned',
      storeCode: raw.store?.code || null,
      pendingApproval,
      priceApprovals,
    },
    acceptedPricePaise: booking.acceptedPricePaise ?? 0,
    priceApprovals,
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

  const parsed = bookingActionSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message || 'Invalid booking action.' },
      { status: 400 }
    );
  }

  try {
    const booking = await applyBookingAction(id, parsed.data, auth.admin);
    return NextResponse.json({ booking });
  } catch (err) {
    if (err instanceof BusinessRuleError) {
      return NextResponse.json({ error: err.message }, { status: err.status });
    }
    return NextResponse.json({ error: 'Failed to update booking.' }, { status: 500 });
  }
}
