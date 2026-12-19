import { NextRequest, NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/auth/session';
import { getStore } from '@/lib/db/store';
import { applyRecurringAction, BusinessRuleError } from '@/lib/services/operations';
import { recurringActionSchema } from '@/lib/validations/schemas';

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const auth = await requireAdmin(req);
  if (!auth.ok) return auth.response;

  const { id } = await context.params;
  const store = getStore();
  const rec = store.recurringOrders.find((r) => r.id === id);
  if (!rec) {
    return NextResponse.json({ error: 'Recurring order not found.' }, { status: 404 });
  }
  const customer = store.customers.find((c) => c.id === rec.customerId);
  const relatedPurchases = store.purchases.filter((p) => p.recurringOrderId === rec.id);

  return NextResponse.json({
    recurringOrder: {
      ...rec,
      customerName: customer?.name || 'Unknown Customer',
      customerMobile: customer?.mobile || '',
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
