'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { apiFetch } from '@/lib/api-client';
import { useToast } from '@/components/ui/ToastProvider';
import {
  DangerButton,
  EmptyState,
  ErrorBanner,
  FilterSelect,
  FormField,
  formatCurrency,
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
import type { PaginatedResponse, PurchaseRecord, RecurringOrderRecord } from '@/types';

type RecurringRow = RecurringOrderRecord & {
  customerName: string;
  customerMobile: string;
  relatedPurchasesCount: number;
};

type RecurringDetail = RecurringOrderRecord & {
  customerName: string;
  customerMobile: string;
  relatedPurchases: PurchaseRecord[];
};

export function RecurringOrdersView() {
  const searchParams = useSearchParams();
  const { notify } = useToast();

  const [data, setData] = useState<PaginatedResponse<RecurringRow> | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('ALL');
  const [schedule, setSchedule] = useState('ALL');
  const [pendingOnly, setPendingOnly] = useState(
    searchParams.get('pendingRequest') === 'true'
  );
  const [page, setPage] = useState(1);

  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [detail, setDetail] = useState<RecurringDetail | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [busy, setBusy] = useState(false);

  const [remarks, setRemarks] = useState('');
  const [deliveryDate, setDeliveryDate] = useState('');
  const [notesDraft, setNotesDraft] = useState('');

  const loadOrders = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const qs = new URLSearchParams({
        page: String(page),
        pageSize: '12',
        status,
        schedule,
        search,
        ...(pendingOnly ? { pendingRequest: 'true' } : {}),
      });
      const res = await apiFetch<PaginatedResponse<RecurringRow>>(
        `/api/v1/admin/recurring-orders?${qs.toString()}`
      );
      setData(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load recurring orders.');
    } finally {
      setLoading(false);
    }
  }, [page, status, schedule, pendingOnly, search]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void loadOrders();
    }, 0);
    return () => window.clearTimeout(timer);
  }, [loadOrders]);

  const openDetail = async (id: string) => {
    setSelectedId(id);
    setDetail(null);
    setDetailLoading(true);
    setRemarks('');
    try {
      const res = await apiFetch<{ recurringOrder: RecurringDetail }>(
        `/api/v1/admin/recurring-orders/${id}`
      );
      setDetail(res.recurringOrder);
      setDeliveryDate(res.recurringOrder.nextDeliveryDate || new Date().toISOString().slice(0, 10));
      setNotesDraft(res.recurringOrder.internalNotes || '');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Unable to load recurring order.', 'error');
      setSelectedId(null);
    } finally {
      setDetailLoading(false);
    }
  };

  const runAction = async (payload: Record<string, unknown>, msg: string) => {
    if (!detail) return;
    setBusy(true);
    try {
      await apiFetch(`/api/v1/admin/recurring-orders/${detail.id}`, {
        method: 'PATCH',
        body: JSON.stringify(payload),
      });
      notify(msg);
      await Promise.all([loadOrders(), openDetail(detail.id)]);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Update failed.', 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="Recurring Order Management"
        description="Manage daily, weekly, and monthly customer product subscriptions, review pause/resume/cancel requests, and prevent duplicate scheduled deliveries."
      />

      <div className="flex flex-wrap items-center gap-3">
        <SearchInput
          value={search}
          onChange={(v) => {
            setSearch(v);
            setPage(1);
          }}
          placeholder="Search recurring ref or customer"
        />
        <FilterSelect
          ariaLabel="Filter by schedule"
          value={schedule}
          onChange={(v) => {
            setSchedule(v);
            setPage(1);
          }}
          options={[
            { value: 'ALL', label: 'All Schedules' },
            { value: 'DAILY', label: 'Daily' },
            { value: 'WEEKLY', label: 'Weekly' },
            { value: 'MONTHLY', label: 'Monthly' },
          ]}
        />
        <FilterSelect
          ariaLabel="Filter by status"
          value={status}
          onChange={(v) => {
            setStatus(v);
            setPage(1);
          }}
          options={[
            { value: 'ALL', label: 'All Statuses' },
            { value: 'ACTIVE', label: 'Active' },
            { value: 'PAUSED', label: 'Paused' },
            { value: 'CANCELLED', label: 'Cancelled' },
            { value: 'COMPLETED', label: 'Completed' },
          ]}
        />
        <button
          type="button"
          onClick={() => {
            setPendingOnly((prev) => !prev);
            setPage(1);
          }}
          className={`px-3 py-2 text-xs font-medium rounded-md border whitespace-nowrap ${
            pendingOnly
              ? 'bg-amber-50 border-amber-400 text-amber-900'
              : 'bg-white border-slate-300 text-slate-700 hover:bg-slate-50'
          }`}
        >
          {pendingOnly ? 'Pending Requests Only' : 'Show Customer Requests'}
        </button>
      </div>

      {error && <ErrorBanner message={error} onRetry={() => void loadOrders()} />}

      {loading && !data ? (
        <TableSkeleton rows={5} cols={6} />
      ) : data && data.items.length === 0 ? (
        <EmptyState
          title="No recurring orders found"
          description="Try clearing schedule or status filters."
        />
      ) : (
        <>
          <div className="bg-white border border-slate-200 rounded-lg overflow-x-auto">
            <table className="w-full text-left border-collapse text-sm">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50/70 text-xs font-semibold text-slate-600">
                  <th className="py-3 px-4">Reference</th>
                  <th className="py-3 px-4">Customer</th>
                  <th className="py-3 px-4">Schedule & Dates</th>
                  <th className="py-3 px-4">Status</th>
                  <th className="py-3 px-4">Pending Request</th>
                  <th className="py-3 px-4 text-right">Deliveries</th>
                  <th className="py-3 px-4 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {(data?.items || []).map((r) => (
                  <tr key={r.id} className="hover:bg-slate-50/70">
                    <td className="py-3 px-4 font-mono text-xs font-medium text-slate-900 whitespace-nowrap">
                      {r.reference}
                    </td>
                    <td className="py-3 px-4">
                      <div className="font-medium text-slate-900">{r.customerName}</div>
                      <div className="text-xs font-mono text-slate-500">{r.customerMobile}</div>
                    </td>
                    <td className="py-3 px-4 text-xs">
                      <div className="font-medium text-slate-800">{r.schedule}</div>
                      <div className="font-mono text-slate-500">
                        {r.startDate} → {r.endDate || 'Open-ended'}
                      </div>
                    </td>
                    <td className="py-3 px-4">
                      <StatusText value={r.status} />
                    </td>
                    <td className="py-3 px-4">
                      <StatusText value={r.pendingRequest} />
                    </td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-700">
                      {r.deliveryHistory.length}
                    </td>
                    <td className="py-3 px-4 text-right">
                      <button
                        type="button"
                        onClick={() => void openDetail(r.id)}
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

      <SlideOver
        open={Boolean(selectedId)}
        onClose={() => setSelectedId(null)}
        title={detail?.reference || 'Recurring Order'}
        subtitle={detail ? `${detail.customerName} · ${detail.schedule} Schedule` : undefined}
      >
        {detailLoading || !detail ? (
          <div className="py-12 text-center text-sm text-slate-500">Loading recurring order...</div>
        ) : (
          <div className="space-y-6">
            <div className="grid grid-cols-2 gap-4 pb-4 border-b border-slate-200 text-xs">
              <div>
                <span className="text-slate-500">Current Status</span>
                <div className="mt-1"><StatusText value={detail.status} /></div>
              </div>
              <div>
                <span className="text-slate-500">Next Scheduled Delivery</span>
                <div className="mt-1 font-mono text-slate-900">
                  {detail.nextDeliveryDate || 'None scheduled'}
                </div>
              </div>
              <div>
                <span className="text-slate-500">Start Date</span>
                <div className="mt-1 font-mono text-slate-900">{detail.startDate}</div>
              </div>
              <div>
                <span className="text-slate-500">End Date</span>
                <div className="mt-1 font-mono text-slate-900">{detail.endDate || 'Open-ended'}</div>
              </div>
            </div>

            {/* Subscribed Items */}
            <div className="space-y-2">
              <h3 className="text-xs font-semibold text-slate-800">Scheduled Products</h3>
              <div className="divide-y divide-slate-200 border border-slate-200 rounded-md">
                {detail.items.map((item, idx) => (
                  <div key={idx} className="p-3 flex items-center justify-between text-xs">
                    <div>
                      <div className="font-medium text-slate-900">{item.productName}</div>
                      <div className="text-slate-500">
                        {item.quantity} × {item.unitLabel}
                      </div>
                    </div>
                    <span className="font-mono tabular-nums text-slate-900">
                      {formatCurrency(item.subtotal)}
                    </span>
                  </div>
                ))}
              </div>
            </div>

            {/* Pending Customer Request */}
            {detail.pendingRequest !== 'NONE' && (
              <div className="p-4 bg-amber-50 border border-amber-200 rounded-md space-y-3">
                <div className="text-xs font-semibold text-amber-900">
                  Customer Request: <StatusText value={detail.pendingRequest} />
                </div>
                <p className="text-xs text-amber-800">
                  Reason: {detail.requestReason || 'No remarks provided'}
                </p>
                <input
                  type="text"
                  value={remarks}
                  onChange={(e) => setRemarks(e.target.value)}
                  placeholder="Decision remarks (required when rejecting)"
                  className={INPUT_CLASS}
                />
                <div className="flex flex-wrap gap-2">
                  <PrimaryButton
                    disabled={busy}
                    onClick={() =>
                      void runAction(
                        { action: 'APPROVE_REQUEST', remarks: remarks || undefined },
                        'Customer recurring order request processed.'
                      )
                    }
                  >
                    Approve Request
                  </PrimaryButton>
                  <DangerButton
                    disabled={busy || remarks.trim().length < 3}
                    onClick={() =>
                      void runAction(
                        { action: 'REJECT_REQUEST', remarks: remarks.trim() },
                        'Customer request rejected.'
                      )
                    }
                  >
                    Reject Request
                  </DangerButton>
                </div>
              </div>
            )}

            {/* Generate Next Scheduled Delivery (Duplicate-Guarded) */}
            {detail.status === 'ACTIVE' && (
              <div className="space-y-3 pb-5 border-b border-slate-200">
                <h3 className="text-xs font-semibold text-slate-800">
                  Trigger Scheduled Delivery Purchase
                </h3>
                <p className="text-xs text-slate-500">
                  Creates the scheduled purchase record and deducts tracked stock. Duplicate deliveries for the same date are blocked automatically.
                </p>
                <div className="flex items-end gap-3">
                  <div className="flex-1">
                    <FormField label="Scheduled Date">
                      <input
                        type="date"
                        value={deliveryDate}
                        onChange={(e) => setDeliveryDate(e.target.value)}
                        className={INPUT_CLASS}
                      />
                    </FormField>
                  </div>
                  <PrimaryButton
                    disabled={busy || !deliveryDate}
                    onClick={() =>
                      void runAction(
                        { action: 'GENERATE_DELIVERY', scheduledDate: deliveryDate },
                        `Scheduled delivery purchase generated for ${deliveryDate}.`
                      )
                    }
                  >
                    Generate Delivery
                  </PrimaryButton>
                </div>
              </div>
            )}

            {/* Direct Status Control */}
            {detail.status !== 'CANCELLED' && (
              <div className="space-y-2 pb-5 border-b border-slate-200">
                <h3 className="text-xs font-semibold text-slate-800">Operational Status Control</h3>
                <div className="flex flex-wrap gap-2">
                  {detail.status === 'ACTIVE' && (
                    <SecondaryButton
                      disabled={busy}
                      onClick={() =>
                        void runAction(
                          { action: 'SET_STATUS', status: 'PAUSED', remarks: 'Paused by operations' },
                          'Recurring order paused.'
                        )
                      }
                    >
                      Pause Schedule
                    </SecondaryButton>
                  )}
                  {detail.status === 'PAUSED' && (
                    <PrimaryButton
                      disabled={busy}
                      onClick={() =>
                        void runAction(
                          { action: 'SET_STATUS', status: 'ACTIVE', remarks: 'Resumed by operations' },
                          'Recurring order resumed.'
                        )
                      }
                    >
                      Resume Schedule
                    </PrimaryButton>
                  )}
                  <DangerButton
                    disabled={busy}
                    onClick={() =>
                      void runAction(
                        {
                          action: 'SET_STATUS',
                          status: 'CANCELLED',
                          remarks: 'Cancelled by operations (historical deliveries preserved)',
                        },
                        'Recurring order cancelled.'
                      )
                    }
                  >
                    Cancel Recurring Order
                  </DangerButton>
                </div>
              </div>
            )}

            {/* Delivery History */}
            <div className="space-y-2">
              <h3 className="text-xs font-semibold text-slate-800">
                Delivery History ({detail.deliveryHistory.length})
              </h3>
              {detail.deliveryHistory.length === 0 ? (
                <p className="text-xs text-slate-500">No deliveries generated yet.</p>
              ) : (
                <div className="divide-y divide-slate-200 border border-slate-200 rounded-md">
                  {detail.deliveryHistory.map((d) => (
                    <div key={d.id} className="p-3 flex items-center justify-between text-xs">
                      <div>
                        <div className="font-mono font-medium text-slate-900">
                          {d.scheduledDate} · {d.purchaseReference}
                        </div>
                      </div>
                      <StatusText value={d.status} />
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="space-y-2">
              <FormField label="Internal Notes">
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
    </div>
  );
}
