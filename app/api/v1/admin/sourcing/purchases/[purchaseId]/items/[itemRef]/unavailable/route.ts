import { NextRequest, NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/auth/session';
import { mapPostgresError } from '@/lib/db/store';
import {
  markPurchaseItemSourceUnavailable,
  OrderSourcingDomainError,
} from '@/lib/services/order-sourcing';
import { markSourceUnavailableSchema } from '@/lib/validations/schemas';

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

  const parsed = markSourceUnavailableSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message || 'Invalid unavailability reason.' },
      { status: 400 }
    );
  }

  try {
    const result = await markPurchaseItemSourceUnavailable({
      purchaseId,
      itemRef,
      reason: parsed.data.reason,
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
