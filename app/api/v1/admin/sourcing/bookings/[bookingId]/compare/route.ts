import { NextRequest, NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/auth/session';
import { getStore } from '@/lib/db/store';
import {
  compareBookingSourcing,
  OrderSourcingDomainError,
} from '@/lib/services/order-sourcing';

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ bookingId: string }> }
) {
  const auth = await requireAdmin(req);
  if (!auth.ok) return auth.response;

  const { bookingId } = await context.params;
  try {
    const db = getStore();
    const comparison = compareBookingSourcing(db, bookingId);
    return NextResponse.json({ comparison });
  } catch (err) {
    if (err instanceof OrderSourcingDomainError) {
      return NextResponse.json({ error: err.message }, { status: err.httpStatus });
    }
    return NextResponse.json(
      { error: 'Failed to evaluate sourcing options for booking.' },
      { status: 500 }
    );
  }
}
