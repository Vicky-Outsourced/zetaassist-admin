import { NextRequest, NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/auth/session';
import { getStore } from '@/lib/db/store';
import {
  comparePurchaseItemSourcing,
  OrderSourcingDomainError,
} from '@/lib/services/order-sourcing';

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ purchaseId: string; itemRef: string }> }
) {
  const auth = await requireAdmin(req);
  if (!auth.ok) return auth.response;

  const { purchaseId, itemRef } = await context.params;
  const { searchParams } = new URL(req.url);
  const rawConn = searchParams.get('isConnectedStore');
  let isConnectedStore: boolean | undefined;
  if (rawConn === 'true') isConnectedStore = true;
  else if (rawConn === 'false') isConnectedStore = false;

  try {
    const db = getStore();
    const comparison = comparePurchaseItemSourcing(db, purchaseId, itemRef, {
      isConnectedStore,
    });
    return NextResponse.json({ comparison });
  } catch (err) {
    if (err instanceof OrderSourcingDomainError) {
      return NextResponse.json({ error: err.message }, { status: err.httpStatus });
    }
    return NextResponse.json(
      { error: 'Failed to evaluate sourcing options for purchase item.' },
      { status: 500 }
    );
  }
}
