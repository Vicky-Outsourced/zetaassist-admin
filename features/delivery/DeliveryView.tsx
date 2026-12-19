'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { Clock } from 'lucide-react';
import { apiFetch } from '@/lib/api-client';
import { useToast } from '@/components/ui/ToastProvider';
import {
  EmptyState,
  ErrorBanner,
  FilterSelect,
  FormField,
  formatCurrency,
  INPUT_CLASS,
  Modal,
  PageHeader,
  Pagination,
  PrimaryButton,
  SearchInput,
  SecondaryButton,
  StatusText,
  TableSkeleton,
} from '@/components/ui/Primitives';
import type { FulfilmentStatus, PaginatedResponse, PurchaseRecord } from '@/types';

type DeliveryRow = PurchaseRecord & {
  customerName: string;
  customerMobile: string;
};

interface DeliveryResponse extends PaginatedResponse<DeliveryRow> {
  deliveryConfig: {
    deliveryWindowStart: string;
    deliveryWindowEnd: string;
    perishableCutoffTime: string;
  };
}

export function DeliveryView() {
  const { notify } = useToast();
  const [data, setData] = useState<DeliveryResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const [search, setSearch] = useState('');
  const [stage, setStage] = useState('ALL');
  const [page, setPage] = useState(1);

  const [editing, setEditing] = useState<DeliveryRow | null>(null);
  const [nextStage, setNextStage] = useState<FulfilmentStatus>('PACKED');
  const [deliveryNotes, setDeliveryNotes] = useState('');
  const [failedReason, setFailedReason] = useState('');
  const [saving, setSaving] = useState(false);

  const loadQueue = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const qs = new URLSearchParams({
        page: String(page),
        pageSize: '12',
        queue: stage === 'ALL' ? 'ACTIVE' : '',
        fulfilmentStatus: stage,
        search,
      });
      const res = await apiFetch<DeliveryResponse>(`/api/v1/admin/purchases?${qs.toString()}`);
      setData(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load fulfilment queue.');
    } finally {
      setLoading(false);
    }
  }, [page, stage, search]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void loadQueue();
    }, 0);
    return () => window.clearTimeout(timer);
  }, [loadQueue]);

  const openModal = (row: DeliveryRow) => {
    setEditing(row);
    const defaultNext: FulfilmentStatus =
      row.fulfilmentStatus === 'PENDING'
        ? 'PACKED'
        : row.fulfilmentStatus === 'PACKED'
        ? 'OUT_FOR_DELIVERY'
        : 'DELIVERED';
    setNextStage(defaultNext);
    setDeliveryNotes(row.deliveryNotes || '');
    setFailedReason(row.failedReason || '');
  };

  const handleUpdate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editing) return;
    setSaving(true);
    try {
      await apiFetch(`/api/v1/admin/purchases/${editing.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          action: 'UPDATE_FULFILMENT',
          fulfilmentStatus: nextStage,
          deliveryNotes,
          failedReason: nextStage === 'FAILED' ? failedReason : null,
        }),
      });
      notify(`Delivery status updated to ${nextStage.replace(/_/g, ' ')}.`);
      setEditing(null);
      await loadQueue();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to update fulfilment.', 'error');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="Delivery & Fulfilment Management"
        description="Coordinate packing, dispatch, delivery completion, and failed-delivery exceptions directly from the operations console."
      />

      {data?.deliveryConfig && (
        <div className="flex flex-wrap items-center gap-4 px-4 py-3 bg-white border border-slate-200 rounded-md text-xs text-slate-700">
          <span className="inline-flex items-center gap-1.5 font-semibold text-slate-900">
            <Clock className="w-3.5 h-3.5 text-[#1D4ED8]" />
            Active Delivery Policy
          </span>
          <span>
            Delivery Window:{' '}
            <strong className="font-mono">
              {data.deliveryConfig.deliveryWindowStart} – {data.deliveryConfig.deliveryWindowEnd}
            </strong>
          </span>
          <span aria-hidden="true">·</span>
          <span>
            Perishable Order Cutoff:{' '}
            <strong className="font-mono">{data.deliveryConfig.perishableCutoffTime}</strong>
          </span>
        </div>
      )}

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
          ariaLabel="Filter fulfilment stage"
          value={stage}
          onChange={(v) => {
            setStage(v);
            setPage(1);
          }}
          options={[
            { value: 'ALL', label: 'Active Queue (Pending / Packed / Out / Failed)' },
            { value: 'PENDING', label: 'Pending Packing' },
            { value: 'PACKED', label: 'Packed' },
            { value: 'OUT_FOR_DELIVERY', label: 'Out for Delivery' },
            { value: 'FAILED', label: 'Failed Delivery' },
            { value: 'DELIVERED', label: 'Delivered' },
          ]}
        />
      </div>

      {error && <ErrorBanner message={error} onRetry={() => void loadQueue()} />}

      {loading && !data ? (
        <TableSkeleton rows={5} cols={6} />
      ) : data && data.items.length === 0 ? (
        <EmptyState
          title="No purchases in this fulfilment stage"
          description="Switch the stage filter to inspect completed or pending deliveries."
        />
      ) : (
        <>
          <div className="bg-white border border-slate-200 rounded-lg overflow-x-auto">
            <table className="w-full text-left border-collapse text-sm">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50/70 text-xs font-semibold text-slate-600">
                  <th className="py-3 px-4">Purchase Ref</th>
                  <th className="py-3 px-4">Customer & Slot</th>
                  <th className="py-3 px-4">Delivery Address</th>
                  <th className="py-3 px-4">Stage</th>
                  <th className="py-3 px-4">Notes / Exception</th>
                  <th className="py-3 px-4 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {(data?.items || []).map((p) => (
                  <tr key={p.id} className="hover:bg-slate-50/70">
                    <td className="py-3 px-4">
                      <div className="font-mono text-xs font-medium text-slate-900">{p.reference}</div>
                      <div className="text-xs font-mono text-slate-500">
                        {formatCurrency(p.totalAmount)} · <StatusText value={p.paymentStatus} />
                      </div>
                    </td>
                    <td className="py-3 px-4">
                      <div className="font-medium text-slate-900">{p.customerName}</div>
                      <div className="text-xs font-mono text-slate-500">{p.preferredSlot}</div>
                    </td>
                    <td className="py-3 px-4 text-xs text-slate-700 max-w-xs">
                      <p className="line-clamp-2">{p.deliveryAddress}</p>
                    </td>
                    <td className="py-3 px-4">
                      <StatusText value={p.fulfilmentStatus} />
                    </td>
                    <td className="py-3 px-4 text-xs text-slate-600 max-w-xs">
                      {p.failedReason ? (
                        <span className="text-red-700 font-medium">Failed: {p.failedReason}</span>
                      ) : (
                        p.deliveryNotes || '—'
                      )}
                    </td>
                    <td className="py-3 px-4 text-right">
                      {p.fulfilmentStatus !== 'DELIVERED' && p.fulfilmentStatus !== 'CANCELLED' ? (
                        <button
                          type="button"
                          onClick={() => openModal(p)}
                          className="text-xs font-medium text-[#1D4ED8] hover:underline whitespace-nowrap"
                        >
                          Update Delivery
                        </button>
                      ) : (
                        <span className="text-xs text-slate-400">Closed</span>
                      )}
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

      <Modal
        open={Boolean(editing)}
        onClose={() => setEditing(null)}
        title={`Update Fulfilment · ${editing?.reference || ''}`}
        description={editing ? `${editing.customerName} · ${editing.preferredSlot}` : undefined}
      >
        <form onSubmit={handleUpdate} className="space-y-4">
          <FormField label="Next Delivery Stage" required>
            <select
              value={nextStage}
              onChange={(e) => setNextStage(e.target.value as FulfilmentStatus)}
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
            <textarea
              rows={2}
              value={deliveryNotes}
              onChange={(e) => setDeliveryNotes(e.target.value)}
              placeholder="Dispatch batch, gate instructions, handover details"
              className={INPUT_CLASS}
            />
          </FormField>

          {nextStage === 'FAILED' && (
            <FormField label="Failed Delivery Reason" required>
              <input
                type="text"
                required
                value={failedReason}
                onChange={(e) => setFailedReason(e.target.value)}
                placeholder="Customer unreachable / rescheduling requested"
                className={INPUT_CLASS}
              />
            </FormField>
          )}

          <div className="pt-2 flex justify-end gap-2.5">
            <SecondaryButton onClick={() => setEditing(null)} disabled={saving}>
              Cancel
            </SecondaryButton>
            <PrimaryButton type="submit" disabled={saving}>
              {saving ? 'Updating...' : 'Save Delivery Update'}
            </PrimaryButton>
          </div>
        </form>
      </Modal>
    </div>
  );
}
