import { NextRequest, NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/auth/session';
import { mapPostgresError } from '@/lib/db/store';
import {
  OrderSourcingDomainError,
  reconcilePurchaseOverpayment,
} from '@/lib/services/order-sourcing';
import { purchaseOverpaymentReconcileSchema } from '@/lib/validations/schemas';

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ purchaseId: string }> }
) {
  const auth = await requireAdmin(req);
  if (!auth.ok) return auth.response;

  const { purchaseId } = await context.params;
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: 'Invalid request body.' }, { status: 400 });
  }

  const parsed = purchaseOverpaymentReconcileSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message || 'Invalid overpayment reconciliation payload.' },
      { status: 400 }
    );
  }

  try {
    const purchase = await reconcilePurchaseOverpayment({
      purchaseId,
      reconciliationReference: parsed.data.reconciliationReference,
      reconciliationNotes: parsed.data.reconciliationNotes,
      actor: auth.admin,
    });
    return NextResponse.json({ purchase });
  } catch (err) {
    if (err instanceof OrderSourcingDomainError) {
      return NextResponse.json({ error: err.message }, { status: err.httpStatus });
    }
    const mapped = mapPostgresError(err);
    return NextResponse.json({ error: mapped.error }, { status: mapped.httpStatus });
  }
}
