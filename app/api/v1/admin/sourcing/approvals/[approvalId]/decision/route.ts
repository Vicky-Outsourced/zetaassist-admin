import { NextRequest, NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/auth/session';
import { mapPostgresError } from '@/lib/db/store';
import {
  decideOrderPriceApproval,
  OrderSourcingDomainError,
} from '@/lib/services/order-sourcing';
import { orderPriceApprovalDecisionSchema } from '@/lib/validations/schemas';

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ approvalId: string }> }
) {
  const auth = await requireAdmin(req);
  if (!auth.ok) return auth.response;

  const { approvalId } = await context.params;
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: 'Invalid request body.' }, { status: 400 });
  }

  const parsed = orderPriceApprovalDecisionSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message || 'Invalid price approval decision.' },
      { status: 400 }
    );
  }

  try {
    const result = await decideOrderPriceApproval({
      approvalId,
      decision: parsed.data.decision,
      customerApprovalMethod: parsed.data.customerApprovalMethod ?? null,
      customerApprovalReference: parsed.data.customerApprovalReference ?? null,
      decisionNotes: parsed.data.decisionNotes,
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
