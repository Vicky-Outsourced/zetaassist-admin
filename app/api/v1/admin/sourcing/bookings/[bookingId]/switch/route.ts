import { NextRequest, NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/auth/session';
import { mapPostgresError } from '@/lib/db/store';
import {
  OrderSourcingDomainError,
  switchBookingSource,
} from '@/lib/services/order-sourcing';
import { bookingSwitchSchema } from '@/lib/validations/schemas';

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ bookingId: string }> }
) {
  const auth = await requireAdmin(req);
  if (!auth.ok) return auth.response;

  const { bookingId } = await context.params;
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: 'Invalid request body.' }, { status: 400 });
  }

  const parsed = bookingSwitchSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message || 'Invalid booking sourcing switch payload.' },
      { status: 400 }
    );
  }

  try {
    const result = await switchBookingSource({
      bookingId,
      targetOfferingId: parsed.data.targetOfferingId,
      reason: parsed.data.reason,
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
