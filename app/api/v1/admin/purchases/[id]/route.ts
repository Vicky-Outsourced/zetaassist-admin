import { NextRequest, NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/auth/session';
import { loadEntityMetaMap } from '@/lib/db/entity-meta';
import { prisma } from '@/lib/db/store';
import {
  mapPrismaPriceApprovalToRecord,
  mapPrismaPurchaseItemSourceToRecord,
  mapPrismaPurchaseToRecord,
} from '@/lib/db/mappers';
import { applyPurchaseAction, BusinessRuleError } from '@/lib/services/operations';
import { purchaseActionSchema } from '@/lib/validations/schemas';

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const auth = await requireAdmin(req);
  if (!auth.ok) return auth.response;

  const { id } = await context.params;
  const raw = await prisma.purchase.findUnique({
    where: { id },
    include: {
      customer: true,
      store: true,
      cancellationRequests: { orderBy: { createdAt: 'desc' }, take: 1 },
    },
  });
  if (!raw) {
    return NextResponse.json({ error: 'Purchase not found.' }, { status: 404 });
  }

  const [metaRow, rec, rawSources, rawApprovals] = await Promise.all([
    prisma.adminEntityMeta.findUnique({
      where: { entityType_entityId: { entityType: 'PURCHASE', entityId: raw.id } },
    }),
    prisma.adminPurchasePaymentReconciliation.findUnique({ where: { purchaseId: raw.id } }),
    prisma.adminPurchaseItemSource.findMany({ where: { purchaseId: raw.id } }),
    prisma.storePriceApproval.findMany({
      where: { purchaseId: raw.id },
      orderBy: { createdAt: 'desc' },
    }),
  ]);

  const p = mapPrismaPurchaseToRecord(
    raw,
    (metaRow?.payload ?? {}) as Record<string, unknown>,
    rec
  );
  const approvalMetas = await loadEntityMetaMap(
    prisma,
    'STORE_PRICE_APPROVAL',
    rawApprovals.map((a) => a.id)
  );
  const itemSources = rawSources.map(mapPrismaPurchaseItemSourceToRecord);
  const priceApprovals = rawApprovals.map((a) =>
    mapPrismaPriceApprovalToRecord(a, approvalMetas.get(a.id))
  );

  return NextResponse.json({
    purchase: {
      ...p,
      originalTotalAmount: p.originalTotalAmount ?? p.totalAmount,
      revisedAcceptedTotalAmount: p.revisedAcceptedTotalAmount ?? p.totalAmount,
      itemSources,
      priceApprovals,
      customerName: raw.customer?.name || 'Unknown Customer',
      customerMobile: raw.customer?.mobile || '',
      customerEmail: raw.customer?.email || null,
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
