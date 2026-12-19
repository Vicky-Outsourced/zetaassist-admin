import { NextRequest, NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/auth/session';
import { mapPostgresError } from '@/lib/db/store';
import {
  OrderSourcingDomainError,
  switchPurchaseItemSource,
} from '@/lib/services/order-sourcing';
import { purchaseItemSwitchSchema } from '@/lib/validations/schemas';

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ purchaseId: string; itemRef: string }> }
) {
  const auth = await requireAdmin(req);
  if (!auth.ok) return auth.response;

  const { purchaseId, itemRef } = await context.params;
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: 'Invalid request body.' }, { status: 400 });
  }

  const parsed = purchaseItemSwitchSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message || 'Invalid purchase item switch payload.' },
      { status: 400 }
    );
  }

  try {
    const result = await switchPurchaseItemSource({
      purchaseId,
      itemRef,
      targetOfferingId: parsed.data.targetOfferingId,
      reason: parsed.data.reason,
      isConnectedStore: parsed.data.isConnectedStore,
      requestPriceApproval: parsed.data.requestPriceApproval,
      actor: auth.admin,
    });
    return NextResponse.json(result);
  } catch (err) {
    if (err instanceof OrderSourcingDomainError) {
      return NextResponse.json({ error: err.message }, { status: err.httpStatus });
    }
    const mapped = mapPostgresError(err);
    return NextResponse.json({ error: mapped.error }, { status: mapped.httpStatus });
  }
}
