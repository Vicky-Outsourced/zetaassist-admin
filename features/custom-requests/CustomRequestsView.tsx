'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { apiFetch } from '@/lib/api-client';
import { useToast } from '@/components/ui/ToastProvider';
import {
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
  SlideOver,
  StatusText,
  TableSkeleton,
} from '@/components/ui/Primitives';
import type { CustomRequestRecord, CustomRequestStatus, PaginatedResponse } from '@/types';

type CustomRequestRow = CustomRequestRecord & {
  customerName: string;
  customerMobile: string;
  customerEmail?: string | null;
};

export function CustomRequestsView() {
  const searchParams = useSearchParams();
  const { notify } = useToast();

  const [data, setData] = useState<PaginatedResponse<CustomRequestRow> | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('ALL');
  const [date, setDate] = useState('');
  const [pendingOnly, setPendingOnly] = useState(searchParams.get('pending') === 'true');
  const [page, setPage] = useState(1);

  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [detail, setDetail] = useState<CustomRequestRow | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [saving, setSaving] = useState(false);

  const [editStatus, setEditStatus] = useState<CustomRequestStatus>('PENDING_CONFIRMATION');
  const [proposedPrice, setProposedPrice] = useState('');
  const [rejectionReason, setRejectionReason] = useState('');
  const [internalNotes, setInternalNotes] = useState('');
  const [commMessage, setCommMessage] = useState('');

  const loadRequests = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const qs = new URLSearchParams({
        page: String(page),
        pageSize: '12',
        status,
        search,
        ...(date ? { date } : {}),
        ...(pendingOnly ? { pending: 'true' } : {}),
      });
      const res = await apiFetch<PaginatedResponse<CustomRequestRow>>(
        `/api/v1/admin/custom-requests?${qs.toString()}`
      );
      setData(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load custom requests.');
    } finally {
      setLoading(false);
    }
  }, [page, status, date, pendingOnly, search]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void loadRequests();
    }, 0);
    return () => window.clearTimeout(timer);
  }, [loadRequests]);

  const openDetail = async (id: string) => {
    setSelectedId(id);
    setDetail(null);
    setDetailLoading(true);
    setCommMessage('');
    try {
      const res = await apiFetch<{ customRequest: CustomRequestRow }>(
        `/api/v1/admin/custom-requests/${id}`
      );
      const cr = res.customRequest;
      setDetail(cr);
      setEditStatus(cr.status);
      setProposedPrice(cr.proposedPrice !== null ? String(cr.proposedPrice) : '');
      setRejectionReason(cr.rejectionReason || '');
      setInternalNotes(cr.internalNotes || '');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to load request.', 'error');
      setSelectedId(null);
    } finally {
      setDetailLoading(false);
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!detail) return;
    setSaving(true);
    try {
      await apiFetch(`/api/v1/admin/custom-requests/${detail.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          status: editStatus,
          proposedPrice: proposedPrice.trim() ? Number(proposedPrice) : null,
          rejectionReason: editStatus === 'DECLINED' ? rejectionReason.trim() : null,
          internalNotes,
          communicationMessage: commMessage.trim() || undefined,
        }),
      });
      notify('Custom request updated.');
      setCommMessage('');
      await Promise.all([loadRequests(), openDetail(detail.id)]);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Update failed.', 'error');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="Custom Request Management"
        description="Review customer-submitted custom service or product requests, record quotations, update progress, and log communication notes."
      />

      <div className="flex flex-wrap items-center gap-3">
        <SearchInput
          value={search}
          onChange={(v) => {
            setSearch(v);
            setPage(1);
          }}
          placeholder="Search ref, customer, or description"
        />
        <FilterSelect
          ariaLabel="Filter by request status"
          value={status}
          onChange={(v) => {
            setStatus(v);
            setPage(1);
          }}
          options={[
            { value: 'ALL', label: 'All Statuses' },
            { value: 'PENDING_CONFIRMATION', label: 'Pending Confirmation' },
            { value: 'CONFIRMED', label: 'Confirmed' },
            { value: 'IN_PROGRESS', label: 'In Progress' },
            { value: 'COMPLETED', label: 'Completed' },
            { value: 'DECLINED', label: 'Declined' },
            { value: 'CANCELLED', label: 'Cancelled' },
          ]}
        />
        <input
          type="date"
          aria-label="Filter by submission date"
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
              ? 'bg-amber-50 border-amber-400 text-amber-900'
              : 'bg-white border-slate-300 text-slate-700 hover:bg-slate-50'
          }`}
        >
          {pendingOnly ? 'Awaiting Review Only' : 'Filter Awaiting Action'}
        </button>
      </div>

      {error && <ErrorBanner message={error} onRetry={() => void loadRequests()} />}

      {loading && !data ? (
        <TableSkeleton rows={5} cols={5} />
      ) : data && data.items.length === 0 ? (
        <EmptyState
          title="No custom requests found"
          description="Try clearing search or status filters."
        />
      ) : (
        <>
          <div className="bg-white border border-slate-200 rounded-lg overflow-x-auto">
            <table className="w-full text-left border-collapse text-sm">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50/70 text-xs font-semibold text-slate-600">
                  <th className="py-3 px-4">Reference</th>
                  <th className="py-3 px-4">Customer</th>
                  <th className="py-3 px-4">Request Summary</th>
                  <th className="py-3 px-4 text-right">Proposed Price</th>
                  <th className="py-3 px-4">Status</th>
                  <th className="py-3 px-4 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {(data?.items || []).map((cr) => (
                  <tr key={cr.id} className="hover:bg-slate-50/70">
                    <td className="py-3 px-4">
                      <div className="font-mono text-xs font-medium text-slate-900">{cr.reference}</div>
                      <div className="text-[11px] font-mono text-slate-500">
                        {formatDateTime(cr.createdAt)}
                      </div>
                    </td>
                    <td className="py-3 px-4">
                      <div className="font-medium text-slate-900">{cr.customerName}</div>
                      <div className="text-xs font-mono text-slate-500">{cr.customerMobile}</div>
                    </td>
                    <td className="py-3 px-4 text-xs text-slate-700 max-w-sm">
                      <p className="line-clamp-2">{cr.description}</p>
                    </td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-900 whitespace-nowrap">
                      {formatCurrency(cr.proposedPrice)}
                    </td>
                    <td className="py-3 px-4">
                      <StatusText value={cr.status} />
                    </td>
                    <td className="py-3 px-4 text-right">
                      <button
                        type="button"
                        onClick={() => void openDetail(cr.id)}
                        className="text-xs font-medium text-[#1D4ED8] hover:underline whitespace-nowrap"
                      >
                        Review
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
        title={detail?.reference || 'Custom Request'}
        subtitle={detail ? `${detail.customerName} · ${detail.customerMobile}` : undefined}
      >
        {detailLoading || !detail ? (
          <div className="py-12 text-center text-sm text-slate-500">Loading request...</div>
        ) : (
          <div className="space-y-6">
            <div className="p-4 bg-slate-50 border border-slate-200 rounded-md space-y-1">
              <div className="text-xs font-semibold text-slate-700">Customer Request Description</div>
              <p className="text-sm text-slate-900 leading-relaxed">{detail.description}</p>
              <div className="text-[11px] font-mono text-slate-500 pt-1">
                Submitted {formatDateTime(detail.createdAt)}
              </div>
            </div>

            <form onSubmit={handleSave} className="space-y-4 pb-5 border-b border-slate-200">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <FormField label="Request Status" required>
                  <select
                    value={editStatus}
                    onChange={(e) => setEditStatus(e.target.value as CustomRequestStatus)}
                    className={INPUT_CLASS}
                  >
                    <option value="PENDING_CONFIRMATION">Pending Confirmation</option>
                    <option value="CONFIRMED">Confirmed</option>
                    <option value="IN_PROGRESS">In Progress</option>
                    <option value="COMPLETED">Completed</option>
                    <option value="DECLINED">Declined</option>
                    <option value="CANCELLED">Cancelled</option>
                  </select>
                </FormField>
                <FormField label="Proposed Price / Quotation (₹)">
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    value={proposedPrice}
                    onChange={(e) => setProposedPrice(e.target.value)}
                    placeholder="e.g. 2500"
                    className={INPUT_CLASS}
                  />
                </FormField>
              </div>

              {editStatus === 'DECLINED' && (
                <FormField label="Rejection Reason" required>
                  <input
                    type="text"
                    required
                    value={rejectionReason}
                    onChange={(e) => setRejectionReason(e.target.value)}
                    placeholder="Explain why this request cannot be fulfilled"
                    className={INPUT_CLASS}
                  />
                </FormField>
              )}

              <FormField label="Internal Notes">
                <textarea
                  rows={2}
                  value={internalNotes}
                  onChange={(e) => setInternalNotes(e.target.value)}
                  className={INPUT_CLASS}
                />
              </FormField>

              <FormField label="Add Communication Record (Optional)">
                <textarea
                  rows={2}
                  value={commMessage}
                  onChange={(e) => setCommMessage(e.target.value)}
                  placeholder="Log quotation summary or follow-up message sent to customer"
                  className={INPUT_CLASS}
                />
              </FormField>

              <PrimaryButton type="submit" disabled={saving}>
                {saving ? 'Saving Update...' : 'Save Request Update'}
              </PrimaryButton>
            </form>

            <div className="space-y-2">
              <h3 className="text-xs font-semibold text-slate-800">
                Communication History ({detail.communications.length})
              </h3>
              <div className="divide-y divide-slate-200 border border-slate-200 rounded-md">
                {detail.communications.map((c) => (
                  <div key={c.id} className="p-3 text-xs space-y-1">
                    <div className="flex items-center justify-between">
                      <span className="font-semibold text-slate-900">
                        {c.senderName} · {c.sender === 'ADMIN' ? 'Operations' : 'Customer'}
                      </span>
                      <span className="font-mono text-[11px] text-slate-500">
                        {formatDateTime(c.timestamp)}
                      </span>
                    </div>
                    <p className="text-slate-700">{c.message}</p>
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}
      </SlideOver>
    </div>
  );
}
