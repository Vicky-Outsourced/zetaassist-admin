import { NextRequest, NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/auth/session';
import { getStore, persistStore } from '@/lib/db/store';
import { recordAuditLog } from '@/lib/services/audit';
import { updateCustomerStatusSchema } from '@/lib/validations/schemas';

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const auth = await requireAdmin(req);
  if (!auth.ok) return auth.response;

  const { id } = await context.params;
  const store = getStore();
  const customer = store.customers.find((c) => c.id === id);
  if (!customer) {
    return NextResponse.json({ error: 'Customer not found.' }, { status: 404 });
  }

  const bookings = store.bookings
    .filter((b) => b.customerId === id)
    .map((b) => ({
      ...b,
      serviceName: store.services.find((s) => s.id === b.serviceId)?.name || 'Unknown Service',
    }));

  const purchases = store.purchases.filter((p) => p.customerId === id);
  const recurringOrders = store.recurringOrders.filter((r) => r.customerId === id);
  const customRequests = store.customRequests.filter((c) => c.customerId === id);

  return NextResponse.json({
    customer,
    bookings,
    purchases,
    recurringOrders,
    customRequests,
  });
}

export async function PATCH(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const auth = await requireAdmin(req);
  if (!auth.ok) return auth.response;

  const { id } = await context.params;
  const store = getStore();
  const customer = store.customers.find((c) => c.id === id);
  if (!customer) {
    return NextResponse.json({ error: 'Customer not found.' }, { status: 404 });
  }

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: 'Invalid request body.' }, { status: 400 });
  }

  const parsed = updateCustomerStatusSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message || 'Invalid status update.' },
      { status: 400 }
    );
  }

  const previousStatus = customer.status;
  customer.status = parsed.data.status;
  customer.updatedAt = new Date().toISOString();
  await persistStore();

  await recordAuditLog({
    actorAdminId: auth.admin.id,
    actorName: auth.admin.name,
    actorRole: auth.admin.role,
    action: 'CUSTOMER_STATUS_UPDATED',
    module: 'Customers',
    recordId: customer.id,
    previousValue: { status: previousStatus },
    updatedValue: { status: customer.status },
    remarks: parsed.data.reason || `Customer account marked ${customer.status}`,
  });

  return NextResponse.json({ customer });
}
