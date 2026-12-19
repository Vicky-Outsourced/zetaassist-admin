import { NextRequest, NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/auth/session';
import { getStore, paginateList } from '@/lib/db/store';
import { ensureOrderSourcingInitialized } from '@/lib/services/order-sourcing';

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

  const db = getStore();
  ensureOrderSourcingInitialized(db, { emitHistory: false });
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
      rows = db.bookings
        .filter((b) => inDateRange(b.bookingDate))
        .filter((b) => !status || status === 'ALL' || b.status === status)
        .map((b) => ({
          reference: b.reference,
          customer: db.customers.find((c) => c.id === b.customerId)?.name || 'Unknown',
          service: db.services.find((s) => s.id === b.serviceId)?.name || 'Unknown',
          store: db.stores.find((s) => s.id === b.storeId)?.code || 'Unassigned',
          bookingDate: b.bookingDate,
          preferredTime: b.preferredTime,
          status: b.status,
          cancellationRequest: b.cancellationRequest,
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
      rows = db.purchases
        .filter((p) => inDateRange(p.createdAt))
        .filter((p) => !status || status === 'ALL' || p.fulfilmentStatus === status)
        .map((p) => ({
          reference: p.reference,
          customer: db.customers.find((c) => c.id === p.customerId)?.name || 'Unknown',
          itemCount: p.items.reduce((sum, i) => sum + i.quantity, 0),
          totalAmount: p.totalAmount,
          revisedAcceptedTotalAmount: p.revisedAcceptedTotalAmount ?? p.totalAmount,
          paymentStatus: p.paymentStatus,
          reconciliationStatus: p.paymentReconciliation?.status ?? 'NOT_REQUIRED',
          fulfilmentStatus: p.fulfilmentStatus,
          preferredSlot: p.preferredSlot,
          createdDate: p.createdAt.slice(0, 10),
        }));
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
      rows = db.purchases
        .filter((p) => inDateRange(p.paymentDate || p.createdAt))
        .filter((p) => !status || status === 'ALL' || p.paymentStatus === status)
        .map((p) => ({
          reference: p.reference,
          customer: db.customers.find((c) => c.id === p.customerId)?.name || 'Unknown',
          totalAmount: p.totalAmount,
          revisedAcceptedTotalAmount: p.revisedAcceptedTotalAmount ?? p.totalAmount,
          paymentStatus: p.paymentStatus,
          reconciliationStatus: p.paymentReconciliation?.status ?? 'NOT_REQUIRED',
          paymentMethod: p.paymentMethod || '—',
          paymentAmount: p.paymentAmount ?? 0,
          paymentReference: p.paymentReference || '—',
          paymentDate: p.paymentDate || '—',
          updatedBy: p.paymentUpdatedBy || '—',
        }));
      break;
    }

    case 'recurring-orders': {
      columns = ['reference', 'customer', 'schedule', 'startDate', 'endDate', 'nextDeliveryDate', 'status', 'pendingRequest', 'deliveriesCompleted'];
      rows = db.recurringOrders
        .filter((r) => inDateRange(r.startDate))
        .filter((r) => !status || status === 'ALL' || r.status === status)
        .map((r) => ({
          reference: r.reference,
          customer: db.customers.find((c) => c.id === r.customerId)?.name || 'Unknown',
          schedule: r.schedule,
          startDate: r.startDate,
          endDate: r.endDate || 'Open-ended',
          nextDeliveryDate: r.nextDeliveryDate || '—',
          status: r.status,
          pendingRequest: r.pendingRequest,
          deliveriesCompleted: r.deliveryHistory.length,
        }));
      break;
    }

    case 'inventory': {
      columns = ['product', 'category', 'tracking', 'stockQuantity', 'lowStockThreshold', 'isAvailable', 'isActive', 'stockState'];
      rows = db.products
        .map((p) => {
          const stockState = !p.trackInventory
            ? 'UNTRACKED'
            : p.stockQuantity === 0
            ? 'OUT_OF_STOCK'
            : p.stockQuantity <= p.lowStockThreshold
            ? 'LOW_STOCK'
            : 'IN_STOCK';
          return {
            product: p.name,
            category: db.productCategories.find((c) => c.id === p.categoryId)?.name || 'Uncategorized',
            tracking: p.trackInventory ? 'Enabled' : 'Disabled',
            stockQuantity: p.trackInventory ? p.stockQuantity : 'N/A',
            lowStockThreshold: p.trackInventory ? p.lowStockThreshold : 'N/A',
            isAvailable: p.isAvailable ? 'Yes' : 'No',
            isActive: p.isActive ? 'Active' : 'Inactive',
            stockState,
          };
        })
        .filter((r) => !status || status === 'ALL' || r.stockState === status);
      break;
    }

    case 'custom-requests': {
      columns = ['reference', 'customer', 'status', 'proposedPrice', 'submittedDate', 'description'];
      rows = db.customRequests
        .filter((cr) => inDateRange(cr.createdAt))
        .filter((cr) => !status || status === 'ALL' || cr.status === status)
        .map((cr) => ({
          reference: cr.reference,
          customer: db.customers.find((c) => c.id === cr.customerId)?.name || 'Unknown',
          status: cr.status,
          proposedPrice: cr.proposedPrice ?? 'Pending',
          submittedDate: cr.createdAt.slice(0, 10),
          description: cr.description,
        }));
      break;
    }

    case 'fulfilment': {
      columns = ['reference', 'customer', 'fulfilmentStatus', 'preferredSlot', 'deliveryAddress', 'deliveryNotes', 'failedReason'];
      rows = db.purchases
        .filter((p) => inDateRange(p.createdAt))
        .filter((p) => !status || status === 'ALL' || p.fulfilmentStatus === status)
        .map((p) => ({
          reference: p.reference,
          customer: db.customers.find((c) => c.id === p.customerId)?.name || 'Unknown',
          fulfilmentStatus: p.fulfilmentStatus,
          preferredSlot: p.preferredSlot,
          deliveryAddress: p.deliveryAddress,
          deliveryNotes: p.deliveryNotes || '—',
          failedReason: p.failedReason || '—',
        }));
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
