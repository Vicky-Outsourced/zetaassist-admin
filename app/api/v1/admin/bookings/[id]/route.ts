import { NextRequest, NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/auth/session';
import { getStore } from '@/lib/db/store';
import { ensureOrderSourcingInitialized } from '@/lib/services/order-sourcing';
import { applyBookingAction, BusinessRuleError } from '@/lib/services/operations';
import { bookingActionSchema } from '@/lib/validations/schemas';

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const auth = await requireAdmin(req);
  if (!auth.ok) return auth.response;

  const { id } = await context.params;
  const store = getStore();
  ensureOrderSourcingInitialized(store, { emitHistory: false });

  const b = store.bookings.find((item) => item.id === id);
  if (!b) {
    return NextResponse.json({ error: 'Booking not found.' }, { status: 404 });
  }

  const customer = store.customers.find((c) => c.id === b.customerId);
  const service = store.services.find((s) => s.id === b.serviceId);
  const st = b.storeId ? store.stores.find((s) => s.id === b.storeId) : null;
  const priceApprovals = store.orderPriceApprovals.filter(
    (a) => a.entityType === 'BOOKING' && a.bookingId === b.id
  );
  const pendingApproval = b.pendingApprovalId
    ? priceApprovals.find((a) => a.id === b.pendingApprovalId && a.status === 'PENDING_APPROVAL') ??
      null
    : null;

  return NextResponse.json({
    booking: {
      ...b,
      customerName: customer?.name || 'Unknown Customer',
      customerMobile: customer?.mobile || '',
      customerEmail: customer?.email || null,
      serviceName: service?.name || 'Unknown Service',
      servicePrice: service?.price ?? 0,
      serviceDuration: service?.durationMinutes ?? 0,
      confirmationMode: service?.confirmationMode || 'MANUAL_REVIEW',
      storeName: st?.name || 'Unassigned',
      storeCode: st?.code || null,
      pendingApproval,
      priceApprovals,
    },
    acceptedPricePaise: b.acceptedPricePaise ?? 0,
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
      { error: parsed.error.issues[0]?.message || 'Invalid booking update.' },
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
