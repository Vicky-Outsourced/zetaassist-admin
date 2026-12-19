import { NextRequest, NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/auth/session';
import { prisma } from '@/lib/db/prisma';
import type { AdminRole, DashboardSummary } from '@/types';

export async function GET(req: NextRequest) {
  const auth = await requireAdmin(req);
  if (!auth.ok) return auth.response;

  const [
    pendingBookings,
    pendingPurchases,
    bookingCancels,
    purchaseCancels,
    recurringCancels,
    customCancels,
    pendingCustomRequests,
    sourcingExceptions,
    pendingPriceApprovals,
    auditRows,
    productMetas,
  ] = await Promise.all([
    prisma.booking.count({ where: { status: 'PENDING_CONFIRMATION' } }),
    prisma.purchase.count({ where: { status: { in: ['SUBMITTED', 'PENDING_CONFIRMATION'] } } }),
    prisma.bookingCancellationRequest.count({ where: { status: 'PENDING' } }),
    prisma.purchaseCancellationRequest.count({ where: { status: 'PENDING' } }),
    prisma.recurringOrderCancellationRequest.count({ where: { status: 'PENDING' } }),
    prisma.customRequestCancellationRequest.count({ where: { status: 'PENDING' } }),
    prisma.customRequest.count({ where: { status: 'PENDING_CONFIRMATION' } }),
    prisma.adminPurchaseItemSource.count({
      where: { sourcingStatus: { in: ['SOURCE_UNAVAILABLE', 'UNASSIGNED'] } },
    }),
    prisma.storePriceApproval.count({ where: { status: 'PENDING' } }),
    prisma.adminAuditLog.findMany({ orderBy: { createdAt: 'desc' }, take: 12 }),
    prisma.adminEntityMeta.findMany({ where: { entityType: 'PRODUCT' } }),
  ]);

  const lowStockProducts = productMetas.filter((m) => {
    const p = (m.payload ?? {}) as Record<string, unknown>;
    return (
      typeof p.stockQuantity === 'number' &&
      typeof p.lowStockThreshold === 'number' &&
      p.stockQuantity <= p.lowStockThreshold
    );
  }).length;

  const summary: DashboardSummary = {
    pendingBookings,
    pendingPurchases,
    cancellationRequests: bookingCancels + purchaseCancels + customCancels,
    pendingCustomRequests,
    recurringOrderRequests: recurringCancels,
    lowStockProducts,
    sourcingExceptions,
    pendingPriceApprovals,
    recentActivity: auditRows.map((a) => ({
      id: a.id,
      actorAdminId: a.actorAdminId,
      actorName: a.actorName,
      actorRole: a.actorRole as AdminRole,
      action: a.action,
      module: a.module,
      recordId: a.recordId,
      previousValue: (a.previousValue as Record<string, unknown> | null) ?? null,
      updatedValue: (a.updatedValue as Record<string, unknown> | null) ?? null,
      remarks: a.remarks,
      createdAt: a.createdAt.toISOString(),
    })),
  };

  return NextResponse.json(summary);
}
