import { NextRequest, NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/auth/session';
import { prisma, paginateList } from '@/lib/db/store';
import { decimalToRupees, mapPrismaProductToRecord } from '@/lib/db/mappers';

type ReportRow = Record<string, string | number | boolean | null>;

function escapeCsvCell(val: string | number | boolean | null | undefined): string {
  const raw = val === null || val === undefined ? '' : String(val);
  // Neutralize spreadsheet formula triggers on exported text cells
  const safe = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
  return `"${safe.replace(/"/g, '""')}"`;
}

function toCsv(columns: string[], rows: ReportRow[]): string {
  const header = columns.map((c) => escapeCsvCell(c)).join(',');
  const lines = rows.map((row) => columns.map((col) => escapeCsvCell(row[col])).join(','));
  return [header, ...lines].join('\r\n');
}

export async function GET(req: NextRequest) {
  const auth = await requireAdmin(req);
  if (!auth.ok) return auth.response;

  const { searchParams } = new URL(req.url);
  const type = searchParams.get('type') || 'bookings';
  const from = searchParams.get('from') || '';
  const to = searchParams.get('to') || '';
  const status = searchParams.get('status') || '';
  const search = (searchParams.get('search') || '').trim().toLowerCase();
  const format = searchParams.get('format') || 'json';

  const inDateRange = (isoOrDate: string) => {
    const d = isoOrDate.slice(0, 10);
    if (from && d < from) return false;
    if (to && d > to) return false;
    return true;
  };

  let columns: string[] = [];
  let rows: ReportRow[] = [];
  let summary: Record<string, string | number> = {};

  switch (type) {
    case 'bookings': {
      columns = ['reference', 'customer', 'service', 'store', 'bookingDate', 'preferredTime', 'status', 'cancellationRequest'];
      const bookings = await prisma.booking.findMany({
        include: {
          customer: true,
          service: true,
          store: true,
          cancellationRequests: { orderBy: { createdAt: 'desc' }, take: 1 },
        },
        orderBy: { createdAt: 'desc' },
      });
      rows = bookings
        .filter((b) => inDateRange(b.preferredDate.toISOString()))
        .filter((b) => !status || status === 'ALL' || b.status === status)
        .map((b) => ({
          reference: b.reference,
          customer: b.customer?.name || 'Unknown',
          service: b.service?.name || b.serviceNameSnapshot || 'Unknown',
          store: b.store?.code || b.storeNameSnapshot || 'Unassigned',
          bookingDate: b.preferredDate.toISOString().slice(0, 10),
          preferredTime: b.preferredTime || '—',
          status: b.status,
          cancellationRequest: b.cancellationRequests[0]?.status ?? 'NONE',
        }));
      break;
    }

    case 'purchases': {
      columns = [
        'reference',
        'customer',
        'itemCount',
        'totalAmount',
        'revisedAcceptedTotalAmount',
        'paymentStatus',
        'reconciliationStatus',
        'fulfilmentStatus',
        'preferredSlot',
        'createdDate',
      ];
      const [purchases, reconciliations, metas] = await Promise.all([
        prisma.purchase.findMany({
          include: { customer: true },
          orderBy: { createdAt: 'desc' },
        }),
        prisma.adminPurchasePaymentReconciliation.findMany(),
        prisma.adminEntityMeta.findMany({ where: { entityType: 'PURCHASE' } }),
      ]);
      const recMap = new Map(reconciliations.map((r) => [r.purchaseId, r]));
      const metaMap = new Map(metas.map((m) => [m.entityId, (m.payload ?? {}) as Record<string, unknown>]));

      rows = purchases
        .filter((p) => inDateRange(p.createdAt.toISOString()))
        .filter((p) => {
          const meta = metaMap.get(p.id);
          const fStatus = typeof meta?.fulfilmentStatus === 'string' ? meta.fulfilmentStatus : p.status;
          return !status || status === 'ALL' || fStatus === status;
        })
        .map((p) => {
          const meta = metaMap.get(p.id);
          const rec = recMap.get(p.id);
          const totalAmount = decimalToRupees(p.totalPriceSnapshot);
          const revised =
            typeof meta?.revisedAcceptedTotalAmount === 'number'
              ? meta.revisedAcceptedTotalAmount
              : rec?.revisedAcceptedTotalPaise != null
              ? Number(rec.revisedAcceptedTotalPaise) / 100
              : totalAmount;
          const paymentStatus = typeof meta?.paymentStatus === 'string' ? meta.paymentStatus : 'UNPAID';
          const fulfilmentStatus = typeof meta?.fulfilmentStatus === 'string' ? meta.fulfilmentStatus : p.status;
          return {
            reference: p.reference,
            customer: p.customer?.name || 'Unknown',
            itemCount: Number(p.quantity),
            totalAmount,
            revisedAcceptedTotalAmount: revised,
            paymentStatus,
            reconciliationStatus: rec?.status ?? 'NOT_REQUIRED',
            fulfilmentStatus,
            preferredSlot: p.deliverySlot || '—',
            createdDate: p.createdAt.toISOString().slice(0, 10),
          };
        });
      break;
    }

    case 'payments': {
      columns = [
        'reference',
        'customer',
        'totalAmount',
        'revisedAcceptedTotalAmount',
        'paymentStatus',
        'reconciliationStatus',
        'paymentMethod',
        'paymentAmount',
        'paymentReference',
        'paymentDate',
        'updatedBy',
      ];
      const [purchases, reconciliations, metas] = await Promise.all([
        prisma.purchase.findMany({
          include: { customer: true },
          orderBy: { createdAt: 'desc' },
        }),
        prisma.adminPurchasePaymentReconciliation.findMany(),
        prisma.adminEntityMeta.findMany({ where: { entityType: 'PURCHASE' } }),
      ]);
      const recMap = new Map(reconciliations.map((r) => [r.purchaseId, r]));
      const metaMap = new Map(metas.map((m) => [m.entityId, (m.payload ?? {}) as Record<string, unknown>]));

      rows = purchases
        .filter((p) => {
          const meta = metaMap.get(p.id);
          const pDate = typeof meta?.paymentDate === 'string' ? meta.paymentDate : p.createdAt.toISOString();
          return inDateRange(pDate);
        })
        .filter((p) => {
          const meta = metaMap.get(p.id);
          const pStatus = typeof meta?.paymentStatus === 'string' ? meta.paymentStatus : 'UNPAID';
          return !status || status === 'ALL' || pStatus === status;
        })
        .map((p) => {
          const meta = metaMap.get(p.id);
          const rec = recMap.get(p.id);
          const totalAmount = decimalToRupees(p.totalPriceSnapshot);
          const revised =
            typeof meta?.revisedAcceptedTotalAmount === 'number'
              ? meta.revisedAcceptedTotalAmount
              : rec?.revisedAcceptedTotalPaise != null
              ? Number(rec.revisedAcceptedTotalPaise) / 100
              : totalAmount;
          return {
            reference: p.reference,
            customer: p.customer?.name || 'Unknown',
            totalAmount,
            revisedAcceptedTotalAmount: revised,
            paymentStatus: typeof meta?.paymentStatus === 'string' ? meta.paymentStatus : 'UNPAID',
            reconciliationStatus: rec?.status ?? 'NOT_REQUIRED',
            paymentMethod: typeof meta?.paymentMethod === 'string' ? meta.paymentMethod : '—',
            paymentAmount: typeof meta?.paymentAmount === 'number' ? meta.paymentAmount : 0,
            paymentReference: typeof meta?.paymentReference === 'string' ? meta.paymentReference : '—',
            paymentDate: typeof meta?.paymentDate === 'string' ? meta.paymentDate : '—',
            updatedBy: typeof meta?.paymentUpdatedBy === 'string' ? meta.paymentUpdatedBy : '—',
          };
        });
      break;
    }

    case 'recurring-orders': {
      columns = ['reference', 'customer', 'schedule', 'startDate', 'endDate', 'nextDeliveryDate', 'status', 'pendingRequest', 'deliveriesCompleted'];
      const [recurringOrders, metas] = await Promise.all([
        prisma.recurringOrder.findMany({
          include: {
            customer: true,
            cancellationRequests: { orderBy: { createdAt: 'desc' }, take: 1 },
            deliveries: true,
          },
          orderBy: { createdAt: 'desc' },
        }),
        prisma.adminEntityMeta.findMany({ where: { entityType: 'RECURRING_ORDER' } }),
      ]);
      const metaMap = new Map(metas.map((m) => [m.entityId, (m.payload ?? {}) as Record<string, unknown>]));

      rows = recurringOrders
        .filter((r) => inDateRange(r.startDate.toISOString()))
        .filter((r) => !status || status === 'ALL' || r.status === status)
        .map((r) => {
          const meta = metaMap.get(r.id);
          return {
            reference: r.reference,
            customer: r.customer?.name || 'Unknown',
            schedule: r.frequency,
            startDate: r.startDate.toISOString().slice(0, 10),
            endDate: r.endDate ? r.endDate.toISOString().slice(0, 10) : 'Open-ended',
            nextDeliveryDate: typeof meta?.nextDeliveryDate === 'string' ? meta.nextDeliveryDate : '—',
            status: r.status,
            pendingRequest: r.cancellationRequests[0]?.status ?? 'NONE',
            deliveriesCompleted: r.deliveries.filter((d) => d.status === 'DELIVERED').length,
          };
        });
      break;
    }

    case 'inventory': {
      columns = ['product', 'category', 'tracking', 'stockQuantity', 'lowStockThreshold', 'isAvailable', 'isActive', 'stockState'];
      const [products, productMetas] = await Promise.all([
        prisma.product.findMany({
          include: { category: true },
          orderBy: { name: 'asc' },
        }),
        prisma.adminEntityMeta.findMany({ where: { entityType: 'PRODUCT' } }),
      ]);
      const pMetaMap = new Map(
        productMetas.map((m) => [m.entityId, (m.payload ?? {}) as Record<string, unknown>])
      );
      rows = products
        .map((raw) => {
          const pMeta = pMetaMap.get(raw.id);
          const p = mapPrismaProductToRecord(raw, null, pMeta);
          const trackInventory = Boolean(pMeta?.trackInventory);
          const stockState = !trackInventory
            ? 'UNTRACKED'
            : p.stockQuantity === 0
            ? 'OUT_OF_STOCK'
            : p.stockQuantity <= p.lowStockThreshold
            ? 'LOW_STOCK'
            : 'IN_STOCK';
          return {
            product: p.name,
            category: raw.category?.name || 'Uncategorized',
            tracking: trackInventory ? 'Enabled' : 'Disabled',
            stockQuantity: trackInventory ? p.stockQuantity : 'N/A',
            lowStockThreshold: trackInventory ? p.lowStockThreshold : 'N/A',
            isAvailable: raw.isAvailable ? 'Yes' : 'No',
            isActive: p.isActive ? 'Active' : 'Inactive',
            stockState,
          };
        })
        .filter((r) => !status || status === 'ALL' || r.stockState === status);
      break;
    }

    case 'custom-requests': {
      columns = ['reference', 'customer', 'status', 'proposedPrice', 'submittedDate', 'description'];
      const [customRequests, metas] = await Promise.all([
        prisma.customRequest.findMany({
          include: { customer: true },
          orderBy: { createdAt: 'desc' },
        }),
        prisma.adminEntityMeta.findMany({ where: { entityType: 'CUSTOM_REQUEST' } }),
      ]);
      const metaMap = new Map(metas.map((m) => [m.entityId, (m.payload ?? {}) as Record<string, unknown>]));

      rows = customRequests
        .filter((cr) => inDateRange(cr.createdAt.toISOString()))
        .filter((cr) => !status || status === 'ALL' || cr.status === status)
        .map((cr) => {
          const meta = metaMap.get(cr.id);
          const quoted = typeof meta?.quotedAmount === 'number' ? meta.quotedAmount : null;
          return {
            reference: cr.reference,
            customer: cr.customer?.name || 'Unknown',
            status: cr.status,
            proposedPrice: quoted ?? 'Pending',
            submittedDate: cr.createdAt.toISOString().slice(0, 10),
            description: cr.description,
          };
        });
      break;
    }

    case 'fulfilment': {
      columns = ['reference', 'customer', 'fulfilmentStatus', 'preferredSlot', 'deliveryAddress', 'deliveryNotes', 'failedReason'];
      const [purchases, metas] = await Promise.all([
        prisma.purchase.findMany({
          include: { customer: true },
          orderBy: { createdAt: 'desc' },
        }),
        prisma.adminEntityMeta.findMany({ where: { entityType: 'PURCHASE' } }),
      ]);
      const metaMap = new Map(metas.map((m) => [m.entityId, (m.payload ?? {}) as Record<string, unknown>]));

      rows = purchases
        .filter((p) => inDateRange(p.createdAt.toISOString()))
        .filter((p) => {
          const meta = metaMap.get(p.id);
          const fStatus = typeof meta?.fulfilmentStatus === 'string' ? meta.fulfilmentStatus : p.status;
          return !status || status === 'ALL' || fStatus === status;
        })
        .map((p) => {
          const meta = metaMap.get(p.id);
          const addr = p.addressSnapshot as Record<string, unknown> | null;
          const addressText =
            typeof addr?.formattedAddress === 'string'
              ? addr.formattedAddress
              : typeof addr?.line1 === 'string'
              ? addr.line1
              : JSON.stringify(addr ?? {});
          return {
            reference: p.reference,
            customer: p.customer?.name || 'Unknown',
            fulfilmentStatus: typeof meta?.fulfilmentStatus === 'string' ? meta.fulfilmentStatus : p.status,
            preferredSlot: p.deliverySlot || '—',
            deliveryAddress: addressText,
            deliveryNotes: typeof meta?.deliveryNotes === 'string' ? meta.deliveryNotes : '—',
            failedReason: typeof meta?.failedReason === 'string' ? meta.failedReason : '—',
          };
        });
      break;
    }

    default:
      return NextResponse.json({ error: 'Unsupported report type.' }, { status: 400 });
  }

  if (search) {
    rows = rows.filter((row) =>
      Object.values(row).some((val) => String(val ?? '').toLowerCase().includes(search))
    );
  }

  if (type === 'purchases' || type === 'payments') {
    const totalValue = rows.reduce((sum, r) => sum + Number(r.totalAmount || 0), 0);
    const revisedTotalValue = rows.reduce(
      (sum, r) => sum + Number(r.revisedAcceptedTotalAmount ?? r.totalAmount ?? 0),
      0
    );
    const collectedValue = rows.reduce((sum, r) => sum + Number(r.paymentAmount || 0), 0);
    summary = {
      recordCount: rows.length,
      totalOrderValue: totalValue,
      revisedTotalOrderValue: revisedTotalValue,
      ...(type === 'payments' ? { totalRecordedPayments: collectedValue } : {}),
    };
  } else {
    summary = { recordCount: rows.length };
  }

  if (format === 'csv') {
    const csv = toCsv(columns, rows);
    return new NextResponse(csv, {
      status: 200,
      headers: {
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': `attachment; filename="zetaassist-${type}-report.csv"`,
      },
    });
  }

  return NextResponse.json({
    type,
    columns,
    summary,
    ...paginateList(rows, searchParams.get('page'), searchParams.get('pageSize')),
  });
}
