import { NextRequest, NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/auth/session';
import { getStore } from '@/lib/db/store';
import { ensureOrderSourcingInitialized } from '@/lib/services/order-sourcing';
import { applyPurchaseAction, BusinessRuleError } from '@/lib/services/operations';
import { purchaseActionSchema } from '@/lib/validations/schemas';

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const auth = await requireAdmin(req);
  if (!auth.ok) return auth.response;

  const { id } = await context.params;
  const store = getStore();
  ensureOrderSourcingInitialized(store, { emitHistory: false });

  const p = store.purchases.find((item) => item.id === id);
  if (!p) {
    return NextResponse.json({ error: 'Purchase not found.' }, { status: 404 });
  }
  const customer = store.customers.find((c) => c.id === p.customerId);
  const itemSources = store.purchaseItemSources.filter((s) => s.purchaseId === p.id);
  const priceApprovals = store.orderPriceApprovals.filter(
    (a) => a.entityType === 'PURCHASE_ITEM' && a.purchaseId === p.id
  );
  return NextResponse.json({
    purchase: {
      ...p,
      originalTotalAmount: p.originalTotalAmount ?? p.totalAmount,
      revisedAcceptedTotalAmount: p.revisedAcceptedTotalAmount ?? p.totalAmount,
      itemSources,
      priceApprovals,
      customerName: customer?.name || 'Unknown Customer',
      customerMobile: customer?.mobile || '',
      customerEmail: customer?.email || null,
    },
    itemSources,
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

  const parsed = purchaseActionSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message || 'Invalid purchase action.' },
      { status: 400 }
    );
  }

  try {
    const purchase = await applyPurchaseAction(id, parsed.data, auth.admin);
    return NextResponse.json({ purchase });
  } catch (err) {
    if (err instanceof BusinessRuleError) {
      return NextResponse.json({ error: err.message }, { status: err.status });
    }
    return NextResponse.json({ error: 'Failed to update purchase.' }, { status: 500 });
  }
}
