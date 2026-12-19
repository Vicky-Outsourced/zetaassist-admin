'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { apiFetch } from '@/lib/api-client';
import { useToast } from '@/components/ui/ToastProvider';
import {
  ConfirmDialog,
  DangerButton,
  EmptyState,
  ErrorBanner,
  FilterSelect,
  FormField,
  formatCurrency,
  formatDateTime,
  INPUT_CLASS,
  PageHeader,
  Pagination,
  PrimaryButton,
  SearchInput,
  SecondaryButton,
  SlideOver,
  StatusText,
  TableSkeleton,
} from '@/components/ui/Primitives';
import { PurchaseOrderSourcePanel } from '@/components/sourcing/OrderSourcePanel';
import type {
  FulfilmentStatus,
  OfflinePaymentMethod,
  OrderPriceApprovalRecord,
  PaginatedResponse,
  PaymentStatus,
  PurchaseItemSourceRecord,
  PurchaseRecord,
} from '@/types';

type PurchaseRow = PurchaseRecord & {
  customerName: string;
  customerMobile: string;
  customerEmail?: string | null;
  itemSources?: PurchaseItemSourceRecord[];
  priceApprovals?: OrderPriceApprovalRecord[];
};

interface PurchasesResponse extends PaginatedResponse<PurchaseRow> {
  deliveryConfig: {
    deliveryWindowStart: string;
    deliveryWindowEnd: string;
    perishableCutoffTime: string;
  };
}

export function PurchasesView() {
  const searchParams = useSearchParams();
  const { notify } = useToast();

  const [data, setData] = useState<PurchasesResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const [search, setSearch] = useState(searchParams.get('search') || '');
  const [fulfilmentStatus, setFulfilmentStatus] = useState(
    searchParams.get('fulfilmentStatus') || 'ALL'
  );
  const [paymentStatus, setPaymentStatus] = useState(
    searchParams.get('paymentStatus') || 'ALL'
  );
  const [reconciliationStatus, setReconciliationStatus] = useState(
    searchParams.get('reconciliationStatus') || 'ALL'
  );
  const [date, setDate] = useState('');
  const [pendingOnly, setPendingOnly] = useState(searchParams.get('pending') === 'true');
  const [cancellationOnly, setCancellationOnly] = useState(
    searchParams.get('cancellation') === 'PENDING' ||
      searchParams.get('cancellation') === 'REQUESTED'
  );
  const [page, setPage] = useState(1);

  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [detail, setDetail] = useState<PurchaseRow | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [busy, setBusy] = useState(false);

  // Payment form state
  const [payStatus, setPayStatus] = useState<PaymentStatus>('PENDING');
  const [payMethod, setPayMethod] = useState<OfflinePaymentMethod | ''>('');
  const [payAmount, setPayAmount] = useState('');
  const [payRef, setPayRef] = useState('');
  const [payDate, setPayDate] = useState('');
  const [payReason, setPayReason] = useState('');

  // Fulfilment form state
  const [fulStatus, setFulStatus] = useState<FulfilmentStatus>('PENDING');
  const [delNotes, setDelNotes] = useState('');
  const [failReason, setFailReason] = useState('');

  // Cancellation & Refund state
  const [cancelReason, setCancelReason] = useState('');
  const [restoreStock, setRestoreStock] = useState(true);
  const [confirmCancelOpen, setConfirmCancelOpen] = useState(false);
  const [refundStatus, setRefundStatus] = useState<'NOT_APPLICABLE' | 'REFUND_PENDING' | 'REFUNDED'>('REFUND_PENDING');
  const [refundNotes, setRefundNotes] = useState('');
  const [notesDraft, setNotesDraft] = useState('');

  const loadPurchases = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const qs = new URLSearchParams({
        page: String(page),
        pageSize: '12',
        fulfilmentStatus,
        paymentStatus,
        reconciliationStatus,
        search,
        ...(date ? { date } : {}),
        ...(pendingOnly ? { pending: 'true' } : {}),
        ...(cancellationOnly ? { cancellation: 'PENDING' } : {}),
      });
      const res = await apiFetch<PurchasesResponse>(`/api/v1/admin/purchases?${qs.toString()}`);
      setData(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load purchases.');
    } finally {
      setLoading(false);
    }
  }, [page, fulfilmentStatus, paymentStatus, reconciliationStatus, date, pendingOnly, cancellationOnly, search]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void loadPurchases();
    }, 0);
    return () => window.clearTimeout(timer);
  }, [loadPurchases]);

  const openDetail = async (id: string) => {
    setSelectedId(id);
    setDetail(null);
    setDetailLoading(true);
    try {
      const res = await apiFetch<{ purchase: PurchaseRow }>(`/api/v1/admin/purchases/${id}`);
      const p = res.purchase;
      setDetail(p);
      setPayStatus(p.paymentStatus);
      setPayMethod(p.paymentMethod || '');
      setPayAmount(p.paymentAmount !== null ? String(p.paymentAmount) : String(p.totalAmount));
      setPayRef(p.paymentReference || '');
      setPayDate(p.paymentDate || new Date().toISOString().slice(0, 10));
      setPayReason('');
      setFulStatus(p.fulfilmentStatus);
      setDelNotes(p.deliveryNotes || '');
      setFailReason(p.failedReason || '');
      setCancelReason(p.cancellationReason || '');
      setRestoreStock(true);
      setRefundStatus(
        p.refundStatus === 'REFUNDED'
          ? 'REFUNDED'
          : p.refundStatus === 'NOT_APPLICABLE'
          ? 'NOT_APPLICABLE'
          : 'REFUND_PENDING'
      );
      setRefundNotes(p.refundNotes || '');
      setNotesDraft(p.internalNotes || '');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to load purchase details.', 'error');
      setSelectedId(null);
    } finally {
      setDetailLoading(false);
    }
  };

  const runAction = async (payload: Record<string, unknown>, msg: string) => {
    if (!detail) return;
    setBusy(true);
    try {
      await apiFetch(`/api/v1/admin/purchases/${detail.id}`, {
        method: 'PATCH',
        body: JSON.stringify(payload),
      });
      notify(msg);
      setConfirmCancelOpen(false);
      await Promise.all([loadPurchases(), openDetail(detail.id)]);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Purchase update failed.', 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="Purchase Management"
        description="Track customer purchases, record offline payments independently of fulfilment, process cancellations with controlled stock restoration, and record manual refunds."
      />

      <div className="flex flex-wrap items-center gap-3">
        <SearchInput
          value={search}
          onChange={(v) => {
            setSearch(v);
            setPage(1);
          }}
          placeholder="Search purchase ref or customer"
        />
        <FilterSelect
          ariaLabel="Filter by fulfilment status"
          value={fulfilmentStatus}
          onChange={(v) => {
            setFulfilmentStatus(v);
            setPage(1);
          }}
          options={[
            { value: 'ALL', label: 'All Fulfilment' },
            { value: 'PENDING', label: 'Pending' },
            { value: 'PACKED', label: 'Packed' },
            { value: 'OUT_FOR_DELIVERY', label: 'Out for Delivery' },
            { value: 'DELIVERED', label: 'Delivered' },
            { value: 'FAILED', label: 'Failed' },
            { value: 'CANCELLED', label: 'Cancelled' },
          ]}
        />
        <FilterSelect
          ariaLabel="Filter by payment status"
          value={paymentStatus}
          onChange={(v) => {
            setPaymentStatus(v);
            setPage(1);
          }}
          options={[
            { value: 'ALL', label: 'All Payments' },
            { value: 'PENDING', label: 'Payment Pending' },
            { value: 'PARTIALLY_PAID', label: 'Partially Paid' },
            { value: 'PAID', label: 'Paid' },
            { value: 'REFUND_PENDING', label: 'Refund Pending' },
            { value: 'REFUNDED', label: 'Refunded' },
          ]}
        />
        <FilterSelect
          ariaLabel="Filter by overpayment reconciliation"
          value={reconciliationStatus}
          onChange={(v) => {
            setReconciliationStatus(v);
            setPage(1);
          }}
          options={[
            { value: 'ALL', label: 'All Reconciliations' },
            { value: 'PENDING_RECONCILIATION', label: 'Pending Reconciliation' },
            { value: 'RECONCILED', label: 'Reconciled' },
            { value: 'NOT_REQUIRED', label: 'Not Required' },
          ]}
        />
        <input
          type="date"
          aria-label="Filter by purchase date"
          value={date}
          onChange={(e) => {
            setDate(e.target.value);
            setPage(1);
          }}
          className="px-3 py-2 text-sm bg-white border border-slate-300 rounded-md text-slate-800"
        />
        <button
          type="button"
          onClick={() => {
            setPendingOnly((prev) => !prev);
            setPage(1);
          }}
          className={`px-3 py-2 text-xs font-medium rounded-md border whitespace-nowrap ${
            pendingOnly
              ? 'bg-blue-50 border-blue-400 text-blue-900'
              : 'bg-white border-slate-300 text-slate-700 hover:bg-slate-50'
          }`}
        >
          {pendingOnly ? 'Pending Action Only' : 'Filter Pending Action'}
        </button>
        <button
          type="button"
          onClick={() => {
            setCancellationOnly((prev) => !prev);
            setPage(1);
          }}
          className={`px-3 py-2 text-xs font-medium rounded-md border whitespace-nowrap ${
            cancellationOnly
              ? 'bg-amber-50 border-amber-400 text-amber-900'
              : 'bg-white border-slate-300 text-slate-700 hover:bg-slate-50'
          }`}
        >
          {cancellationOnly ? 'Cancellation Requests' : 'Cancellation Only'}
        </button>
      </div>

      {error && <ErrorBanner message={error} onRetry={() => void loadPurchases()} />}

      {loading && !data ? (
        <TableSkeleton rows={6} cols={6} />
      ) : data && data.items.length === 0 ? (
        <EmptyState
          title="No purchases found"
          description="Try clearing filters to view all customer purchases."
        />
      ) : (
        <>
          <div className="bg-white border border-slate-200 rounded-lg overflow-x-auto">
            <table className="w-full text-left border-collapse text-sm">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50/70 text-xs font-semibold text-slate-600">
                  <th className="py-3 px-4">Reference</th>
                  <th className="py-3 px-4">Customer</th>
                  <th className="py-3 px-4 text-right">Amount</th>
                  <th className="py-3 px-4">Offline Payment</th>
                  <th className="py-3 px-4">Fulfilment</th>
                  <th className="py-3 px-4">Cancellation</th>
                  <th className="py-3 px-4 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {(data?.items || []).map((p) => (
                  <tr key={p.id} className="hover:bg-slate-50/70">
                    <td className="py-3 px-4">
                      <div className="font-mono text-xs font-medium text-slate-900">{p.reference}</div>
                      <div className="text-[11px] font-mono text-slate-500">
                        {formatDateTime(p.createdAt)}
                      </div>
                    </td>
                    <td className="py-3 px-4">
                      <div className="font-medium text-slate-900">{p.customerName}</div>
                      <div className="text-xs font-mono text-slate-500">{p.preferredSlot}</div>
                    </td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums font-medium text-slate-900 whitespace-nowrap">
                      <div>{formatCurrency(p.totalAmount)}</div>
                      {p.revisedAcceptedTotalAmount !== undefined &&
                        p.revisedAcceptedTotalAmount !== p.totalAmount && (
                          <div className="text-[11px] text-blue-700">
                            Revised: {formatCurrency(p.revisedAcceptedTotalAmount)}
                          </div>
                        )}
                    </td>
                    <td className="py-3 px-4">
                      <div><StatusText value={p.paymentStatus} /></div>
                      {p.paymentMethod && (
                        <div className="text-[11px] text-slate-500">{p.paymentMethod}</div>
                      )}
                      {p.paymentReconciliation &&
                        p.paymentReconciliation.status !== 'NOT_REQUIRED' && (
                          <div>
                            <StatusText value={p.paymentReconciliation.status} />
                          </div>
                        )}
                    </td>
                    <td className="py-3 px-4">
                      <StatusText value={p.fulfilmentStatus} />
                    </td>
                    <td className="py-3 px-4">
                      <StatusText value={p.cancellationRequest} />
                    </td>
                    <td className="py-3 px-4 text-right">
                      <button
                        type="button"
                        onClick={() => void openDetail(p.id)}
                        className="text-xs font-medium text-[#1D4ED8] hover:underline whitespace-nowrap"
                      >
                        Manage
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {data && (
            <Pagination
              page={data.page}
              totalPages={data.totalPages}
              total={data.total}
              pageSize={data.pageSize}
              onPageChange={setPage}
            />
          )}
        </>
      )}

      {/* Purchase Detail Drawer */}
      <SlideOver
        open={Boolean(selectedId)}
        onClose={() => setSelectedId(null)}
        title={detail?.reference || 'Purchase Details'}
        subtitle={detail ? `${detail.customerName} · ${detail.customerMobile}` : undefined}
      >
        {detailLoading || !detail ? (
          <div className="py-12 text-center text-sm text-slate-500">Loading purchase record...</div>
        ) : (
          <div className="space-y-6">
            {/* Items Table */}
            <div className="space-y-2">
              <div className="flex items-center justify-between text-xs">
                <span className="font-semibold text-slate-800">Purchased Products</span>
                <span className="font-mono text-slate-600">Slot: {detail.preferredSlot}</span>
              </div>
              <div className="border border-slate-200 rounded-md overflow-hidden">
                <table className="w-full text-xs text-left">
                  <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                    <tr>
                      <th className="py-2 px-3">Product</th>
                      <th className="py-2 px-3 text-right">Qty</th>
                      <th className="py-2 px-3 text-right">Unit Price</th>
                      <th className="py-2 px-3 text-right">Subtotal</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {detail.items.map((item, idx) => (
                      <tr key={idx}>
                        <td className="py-2 px-3">
                          <div className="font-medium text-slate-900">{item.productName}</div>
                          <div className="text-slate-500">{item.unitLabel}</div>
                        </td>
                        <td className="py-2 px-3 text-right font-mono tabular-nums">{item.quantity}</td>
                        <td className="py-2 px-3 text-right font-mono tabular-nums">
                          {formatCurrency(item.unitPrice)}
                        </td>
                        <td className="py-2 px-3 text-right font-mono tabular-nums font-medium">
                          {formatCurrency(item.subtotal)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                  <tfoot className="bg-slate-50 border-t border-slate-200">
                    <tr>
                      <td colSpan={3} className="py-2 px-3 font-semibold text-slate-800 text-right">
                        Original Order Total
                      </td>
                      <td className="py-2 px-3 font-mono tabular-nums font-semibold text-slate-900 text-right">
                        {formatCurrency(detail.totalAmount)}
                      </td>
                    </tr>
                    {detail.revisedAcceptedTotalAmount !== undefined &&
                      detail.revisedAcceptedTotalAmount !== detail.totalAmount && (
                        <tr>
                          <td colSpan={3} className="py-1.5 px-3 font-semibold text-blue-800 text-right">
                            Revised Accepted Total
                          </td>
                          <td className="py-1.5 px-3 font-mono tabular-nums font-semibold text-blue-800 text-right">
                            {formatCurrency(detail.revisedAcceptedTotalAmount)}
                          </td>
                        </tr>
                      )}
                  </tfoot>
                </table>
              </div>
              <p className="text-xs text-slate-600">
                <span className="font-medium text-slate-700">Delivery Address:</span>{' '}
                {detail.deliveryAddress}
              </p>
            </div>

            {/* Stage E Item-Level Sourcing & Overpayment Reconciliation */}
            <PurchaseOrderSourcePanel
              purchase={detail}
              itemSources={detail.itemSources ?? []}
              priceApprovals={detail.priceApprovals ?? []}
              onChanged={async () => {
                await Promise.all([loadPurchases(), openDetail(detail.id)]);
              }}
            />

            {/* Cancellation Request Panel */}
            {detail.fulfilmentStatus !== 'DELIVERED' && detail.fulfilmentStatus !== 'CANCELLED' && (
              <div
                className={`p-4 border rounded-md space-y-3 ${
                  detail.cancellationRequest === 'PENDING'
                    ? 'bg-amber-50 border-amber-200'
                    : 'bg-slate-50 border-slate-200'
                }`}
              >
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-slate-900">
                    {detail.cancellationRequest === 'PENDING'
                      ? 'Pending Customer Cancellation Request'
                      : 'Purchase Cancellation'}
                  </span>
                  <StatusText value={detail.cancellationRequest} />
                </div>
                {detail.cancellationReason && (
                  <p className="text-xs text-slate-700">
                    Customer Reason: {detail.cancellationReason}
                  </p>
                )}
                <input
                  type="text"
                  value={cancelReason}
                  onChange={(e) => setCancelReason(e.target.value)}
                  placeholder="Cancellation confirmation or rejection reason"
                  className={INPUT_CLASS}
                />
                <label className="flex items-start gap-2 text-xs text-slate-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={restoreStock}
                    onChange={(e) => setRestoreStock(e.target.checked)}
                    disabled={detail.stockRestored}
                    className="mt-0.5 rounded border-slate-300"
                  />
                  <span>
                    Items are unopened/reusable — restore tracked inventory quantities on cancellation
                    {detail.stockRestored ? ' (Already restored)' : ''}
                  </span>
                </label>
                <div className="flex flex-wrap gap-2">
                  <DangerButton
                    disabled={busy || cancelReason.trim().length < 3}
                    onClick={() => setConfirmCancelOpen(true)}
                  >
                    Confirm Purchase Cancellation
                  </DangerButton>
                  {detail.cancellationRequest === 'PENDING' && (
                    <SecondaryButton
                      disabled={busy || cancelReason.trim().length < 3}
                      onClick={() =>
                        void runAction(
                          { action: 'REJECT_CANCELLATION', reason: cancelReason.trim() },
                          'Cancellation request rejected.'
                        )
                      }
                    >
                      Reject Request
                    </SecondaryButton>
                  )}
                </div>
              </div>
            )}

            {/* Offline Payment Management (Independent of Fulfilment) */}
            <div className="space-y-3 pb-5 border-b border-slate-200">
              <div className="flex items-center justify-between">
                <h3 className="text-xs font-semibold text-slate-800">
                  Offline Payment Recording
                </h3>
                {detail.paymentUpdatedBy && (
                  <span className="text-[11px] text-slate-500">
                    Last updated by {detail.paymentUpdatedBy}
                  </span>
                )}
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <FormField label="Payment Status">
                  <select
                    value={payStatus}
                    onChange={(e) => setPayStatus(e.target.value as PaymentStatus)}
                    className={INPUT_CLASS}
                  >
                    <option value="PENDING">Pending</option>
                    <option value="PARTIALLY_PAID">Partially Paid</option>
                    <option value="PAID">Paid</option>
                    <option value="REFUND_PENDING">Refund Pending</option>
                    <option value="REFUNDED">Refunded</option>
                  </select>
                </FormField>
                <FormField label="Offline Method">
                  <select
                    value={payMethod}
                    onChange={(e) => setPayMethod(e.target.value as OfflinePaymentMethod | '')}
                    className={INPUT_CLASS}
                  >
                    <option value="">Select method...</option>
                    <option value="CASH">Cash</option>
                    <option value="UPI">UPI</option>
                    <option value="BANK_TRANSFER">Bank Transfer</option>
                    <option value="CARD_ON_DELIVERY">Card on Delivery</option>
                    <option value="CHEQUE">Cheque</option>
                  </select>
                </FormField>
                <FormField label="Amount Recorded (₹)">
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    value={payAmount}
                    onChange={(e) => setPayAmount(e.target.value)}
                    className={INPUT_CLASS}
                  />
                </FormField>
                <FormField label="Payment Date">
                  <input
                    type="date"
                    value={payDate}
                    onChange={(e) => setPayDate(e.target.value)}
                    className={INPUT_CLASS}
                  />
                </FormField>
              </div>
              <FormField label="Transaction / Receipt Reference">
                <input
                  type="text"
                  value={payRef}
                  onChange={(e) => setPayRef(e.target.value)}
                  placeholder="e.g. UPI-634910294812 or Receipt #"
                  className={INPUT_CLASS}
                />
              </FormField>
              <FormField
                label="Payment Remarks / Correction Reason"
                hint="Mandatory when correcting a previously recorded payment."
              >
                <input
                  type="text"
                  value={payReason}
                  onChange={(e) => setPayReason(e.target.value)}
                  placeholder="Enter remarks or correction reason"
                  className={INPUT_CLASS}
                />
              </FormField>
              <PrimaryButton
                disabled={busy}
                onClick={() =>
                  void runAction(
                    {
                      action: 'UPDATE_PAYMENT',
                      paymentStatus: payStatus,
                      paymentMethod: payMethod || null,
                      paymentAmount: payAmount ? Number(payAmount) : null,
                      paymentReference: payRef || null,
                      paymentDate: payDate || null,
                      reason: payReason || undefined,
                    },
                    'Offline payment status recorded.'
                  )
                }
              >
                Save Payment Status
              </PrimaryButton>
            </div>

            {/* Fulfilment Status Update */}
            {detail.fulfilmentStatus !== 'CANCELLED' && (
              <div className="space-y-3 pb-5 border-b border-slate-200">
                <h3 className="text-xs font-semibold text-slate-800">Fulfilment & Delivery Status</h3>
                <FormField label="Fulfilment Stage">
                  <select
                    value={fulStatus}
                    onChange={(e) => setFulStatus(e.target.value as FulfilmentStatus)}
                    className={INPUT_CLASS}
                  >
                    <option value="PENDING">Pending</option>
                    <option value="PACKED">Packed</option>
                    <option value="OUT_FOR_DELIVERY">Out for Delivery</option>
                    <option value="DELIVERED">Delivered</option>
                    <option value="FAILED">Failed Delivery</option>
                  </select>
                </FormField>
                <FormField label="Delivery Notes">
                  <input
                    type="text"
                    value={delNotes}
                    onChange={(e) => setDelNotes(e.target.value)}
                    className={INPUT_CLASS}
                  />
                </FormField>
                {fulStatus === 'FAILED' && (
                  <FormField label="Failed Delivery Reason" required>
                    <input
                      type="text"
                      value={failReason}
                      onChange={(e) => setFailReason(e.target.value)}
                      placeholder="Customer unavailable / address issue"
                      className={INPUT_CLASS}
                    />
                  </FormField>
                )}
                <SecondaryButton
                  disabled={busy}
                  onClick={() =>
                    void runAction(
                      {
                        action: 'UPDATE_FULFILMENT',
                        fulfilmentStatus: fulStatus,
                        deliveryNotes: delNotes,
                        failedReason: fulStatus === 'FAILED' ? failReason : null,
                      },
                      'Fulfilment status updated.'
                    )
                  }
                >
                  Update Fulfilment
                </SecondaryButton>
              </div>
            )}

            {/* Manual Refund Status Recording */}
            <div className="space-y-3 pb-5 border-b border-slate-200">
              <h3 className="text-xs font-semibold text-slate-800">
                Manual Refund Tracking (Record Only)
              </h3>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <FormField label="Refund Status">
                  <select
                    value={refundStatus}
                    onChange={(e) =>
                      setRefundStatus(
                        e.target.value as 'NOT_APPLICABLE' | 'REFUND_PENDING' | 'REFUNDED'
                      )
                    }
                    className={INPUT_CLASS}
                  >
                    <option value="NOT_APPLICABLE">Not Applicable</option>
                    <option value="REFUND_PENDING">Refund Pending</option>
                    <option value="REFUNDED">Refunded Manually</option>
                  </select>
                </FormField>
                <FormField label="Manual Refund Reference & Notes">
                  <input
                    type="text"
                    value={refundNotes}
                    onChange={(e) => setRefundNotes(e.target.value)}
                    placeholder="Cash / UPI refund ref & date"
                    className={INPUT_CLASS}
                  />
                </FormField>
              </div>
              <SecondaryButton
                disabled={busy || refundNotes.trim().length < 2}
                onClick={() =>
                  void runAction(
                    {
                      action: 'RECORD_REFUND',
                      refundStatus,
                      refundNotes: refundNotes.trim(),
                    },
                    'Manual refund status recorded.'
                  )
                }
              >
                Record Refund Status
              </SecondaryButton>
            </div>

            {/* Internal Notes */}
            <div className="space-y-2">
              <FormField label="Internal Administrative Notes">
                <textarea
                  rows={3}
                  value={notesDraft}
                  onChange={(e) => setNotesDraft(e.target.value)}
                  className={INPUT_CLASS}
                />
              </FormField>
              <SecondaryButton
                disabled={busy}
                onClick={() =>
                  void runAction(
                    { action: 'UPDATE_NOTES', internalNotes: notesDraft },
                    'Internal notes updated.'
                  )
                }
              >
                Save Notes
              </SecondaryButton>
            </div>
          </div>
        )}
      </SlideOver>

      <ConfirmDialog
        open={confirmCancelOpen}
        onClose={() => setConfirmCancelOpen(false)}
        onConfirm={() =>
          void runAction(
            {
              action: 'APPROVE_CANCELLATION',
              reason: cancelReason.trim(),
              restoreStock,
            },
            restoreStock
              ? 'Purchase cancelled and eligible tracked inventory restored.'
              : 'Purchase cancelled without stock restoration.'
          )
        }
        title="Confirm Purchase Cancellation"
        message={`Cancel purchase ${detail?.reference}? ${
          restoreStock
            ? 'Tracked product quantities will be returned to available inventory once.'
            : 'Inventory will NOT be restored.'
        }`}
        confirmLabel="Confirm Cancellation"
        danger
        loading={busy}
      />
    </div>
  );
}
