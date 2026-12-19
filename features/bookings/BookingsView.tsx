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
import { BookingOrderSourcePanel } from '@/components/sourcing/OrderSourcePanel';
import type { BookingRecord, OrderPriceApprovalRecord, PaginatedResponse } from '@/types';

type BookingRow = BookingRecord & {
  customerName: string;
  customerMobile: string;
  serviceName: string;
  confirmationMode: 'INSTANT' | 'MANUAL_REVIEW';
  storeName: string;
  storeCode?: string | null;
  pendingApproval?: OrderPriceApprovalRecord | null;
};

type BookingDetail = BookingRow & {
  customerEmail: string | null;
  servicePrice: number;
  serviceDuration: number;
  priceApprovals?: OrderPriceApprovalRecord[];
};

interface BookingsResponse extends PaginatedResponse<BookingRow> {
  filters: {
    services: Array<{ id: string; name: string }>;
    stores: Array<{ id: string; name: string }>;
  };
}

export function BookingsView() {
  const searchParams = useSearchParams();
  const { notify } = useToast();

  const [data, setData] = useState<BookingsResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const [search, setSearch] = useState(searchParams.get('search') || '');
  const [status, setStatus] = useState(searchParams.get('status') || 'ALL');
  const [serviceId, setServiceId] = useState('ALL');
  const [storeId, setStoreId] = useState('ALL');
  const [date, setDate] = useState('');
  const [cancellationOnly, setCancellationOnly] = useState(
    searchParams.get('cancellation') === 'PENDING' ||
      searchParams.get('cancellation') === 'REQUESTED'
  );
  const [page, setPage] = useState(1);

  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [detail, setDetail] = useState<BookingDetail | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);

  // Action states inside detail drawer
  const [actionBusy, setActionBusy] = useState(false);
  const [rejectReason, setRejectReason] = useState('');
  const [confirmRejectOpen, setConfirmRejectOpen] = useState(false);
  const [rescheduleDate, setRescheduleDate] = useState('');
  const [rescheduleTime, setRescheduleTime] = useState('');
  const [rescheduleNote, setRescheduleNote] = useState('');
  const [cancelDecisionNote, setCancelDecisionNote] = useState('');
  const [notesDraft, setNotesDraft] = useState('');

  const loadBookings = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const qs = new URLSearchParams({
        page: String(page),
        pageSize: '12',
        status,
        serviceId,
        storeId,
        search,
        ...(date ? { date } : {}),
        ...(cancellationOnly ? { cancellation: 'PENDING' } : {}),
      });
      const res = await apiFetch<BookingsResponse>(`/api/v1/admin/bookings?${qs.toString()}`);
      setData(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load bookings.');
    } finally {
      setLoading(false);
    }
  }, [page, status, serviceId, storeId, date, cancellationOnly, search]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void loadBookings();
    }, 0);
    return () => window.clearTimeout(timer);
  }, [loadBookings]);

  const openDetail = async (id: string) => {
    setSelectedId(id);
    setDetail(null);
    setDetailLoading(true);
    setRejectReason('');
    setCancelDecisionNote('');
    try {
      const res = await apiFetch<{ booking: BookingDetail }>(`/api/v1/admin/bookings/${id}`);
      setDetail(res.booking);
      setRescheduleDate(res.booking.bookingDate);
      setRescheduleTime(res.booking.preferredTime);
      setRescheduleNote('');
      setNotesDraft(res.booking.internalNotes || '');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Unable to load booking.', 'error');
      setSelectedId(null);
    } finally {
      setDetailLoading(false);
    }
  };

  const runAction = async (payload: Record<string, unknown>, successMsg: string) => {
    if (!detail) return;
    setActionBusy(true);
    try {
      await apiFetch(`/api/v1/admin/bookings/${detail.id}`, {
        method: 'PATCH',
        body: JSON.stringify(payload),
      });
      notify(successMsg);
      setConfirmRejectOpen(false);
      await Promise.all([loadBookings(), openDetail(detail.id)]);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Booking update failed.', 'error');
    } finally {
      setActionBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="Booking Management"
        description="Review service bookings, confirm or reject manual-review requests, reschedule slots, and process cancellation requests."
      />

      <div className="flex flex-wrap items-center gap-3">
        <SearchInput
          value={search}
          onChange={(v) => {
            setSearch(v);
            setPage(1);
          }}
          placeholder="Search booking ref, customer, or service"
        />
        <FilterSelect
          ariaLabel="Filter by booking status"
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
        <FilterSelect
          ariaLabel="Filter by service"
          value={serviceId}
          onChange={(v) => {
            setServiceId(v);
            setPage(1);
          }}
          options={[
            { value: 'ALL', label: 'All Services' },
            ...(data?.filters.services || []).map((s) => ({ value: s.id, label: s.name })),
          ]}
        />
        <FilterSelect
          ariaLabel="Filter by store"
          value={storeId}
          onChange={(v) => {
            setStoreId(v);
            setPage(1);
          }}
          options={[
            { value: 'ALL', label: 'All Stores' },
            ...(data?.filters.stores || []).map((s) => ({ value: s.id, label: s.name })),
          ]}
        />
        <input
          type="date"
          aria-label="Filter by booking date"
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
            setCancellationOnly((prev) => !prev);
            setPage(1);
          }}
          className={`px-3 py-2 text-xs font-medium rounded-md border transition-colors whitespace-nowrap ${
            cancellationOnly
              ? 'bg-amber-50 border-amber-400 text-amber-900'
              : 'bg-white border-slate-300 text-slate-700 hover:bg-slate-50'
          }`}
        >
          {cancellationOnly ? 'Showing Cancellation Requests' : 'Cancellation Requests Only'}
        </button>
      </div>

      {error && <ErrorBanner message={error} onRetry={() => void loadBookings()} />}

      {loading && !data ? (
        <TableSkeleton rows={6} cols={6} />
      ) : data && data.items.length === 0 ? (
        <EmptyState
          title="No bookings found"
          description="Try adjusting your date, service, store, or status filters."
        />
      ) : (
        <>
          <div className="bg-white border border-slate-200 rounded-lg overflow-x-auto">
            <table className="w-full text-left border-collapse text-sm">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50/70 text-xs font-semibold text-slate-600">
                  <th className="py-3 px-4">Reference</th>
                  <th className="py-3 px-4">Customer</th>
                  <th className="py-3 px-4">Service & Mode</th>
                  <th className="py-3 px-4">Scheduled Slot</th>
                  <th className="py-3 px-4">Status</th>
                  <th className="py-3 px-4">Cancellation</th>
                  <th className="py-3 px-4 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {(data?.items || []).map((b) => (
                  <tr key={b.id} className="hover:bg-slate-50/70">
                    <td className="py-3 px-4 font-mono text-xs font-medium text-slate-900 whitespace-nowrap">
                      {b.reference}
                    </td>
                    <td className="py-3 px-4">
                      <div className="font-medium text-slate-900">{b.customerName}</div>
                      <div className="text-xs font-mono text-slate-500">{b.customerMobile}</div>
                    </td>
                    <td className="py-3 px-4">
                      <div className="text-slate-900">{b.serviceName}</div>
                      <div className="text-xs text-slate-500">
                        {b.storeName} · <StatusText value={b.confirmationMode} />
                      </div>
                    </td>
                    <td className="py-3 px-4 font-mono tabular-nums text-xs text-slate-700 whitespace-nowrap">
                      <div>{b.bookingDate}</div>
                      <div className="text-slate-500">{b.preferredTime}</div>
                    </td>
                    <td className="py-3 px-4">
                      <div><StatusText value={b.status} /></div>
                      {b.sourcingStatus && b.sourcingStatus !== 'ASSIGNED' && (
                        <div><StatusText value={b.sourcingStatus} /></div>
                      )}
                    </td>
                    <td className="py-3 px-4">
                      <StatusText value={b.cancellationRequest} />
                    </td>
                    <td className="py-3 px-4 text-right">
                      <button
                        type="button"
                        onClick={() => void openDetail(b.id)}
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

      {/* Booking Detail & Workflow Drawer */}
      <SlideOver
        open={Boolean(selectedId)}
        onClose={() => setSelectedId(null)}
        title={detail?.reference || 'Booking Details'}
        subtitle={detail ? `${detail.serviceName} · ${detail.customerName}` : undefined}
      >
        {detailLoading || !detail ? (
          <div className="py-12 text-center text-sm text-slate-500">Loading booking details...</div>
        ) : (
          <div className="space-y-6">
            {/* Summary Grid */}
            <div className="grid grid-cols-2 gap-4 pb-5 border-b border-slate-200 text-xs">
              <div>
                <div className="text-slate-500">Current Status</div>
                <div className="mt-1"><StatusText value={detail.status} /></div>
              </div>
              <div>
                <div className="text-slate-500">Booking Policy</div>
                <div className="mt-1"><StatusText value={detail.confirmationMode} /></div>
              </div>
              <div>
                <div className="text-slate-500">Scheduled Date & Slot</div>
                <div className="mt-1 font-mono text-slate-900">
                  {detail.bookingDate} · {detail.preferredTime}
                </div>
                {detail.previousPreferredTime && (
                  <div className="mt-0.5 text-slate-500">
                    Previous: {detail.previousPreferredTime}
                  </div>
                )}
              </div>
              <div>
                <div className="text-slate-500">Service Price & Duration</div>
                <div className="mt-1 font-mono text-slate-900">
                  {formatCurrency(detail.servicePrice)} · {detail.serviceDuration} min
                </div>
              </div>
              <div className="col-span-2">
                <div className="text-slate-500">Service Address</div>
                <div className="mt-1 text-slate-800">{detail.addressSnapshot}</div>
              </div>
              {detail.customerNotes && (
                <div className="col-span-2">
                  <div className="text-slate-500">Customer Notes</div>
                  <div className="mt-1 text-slate-800">{detail.customerNotes}</div>
                </div>
              )}
            </div>

            {/* Stage E Service Store Sourcing */}
            <BookingOrderSourcePanel
              booking={detail}
              storeCode={detail.storeCode}
              storeName={detail.storeName}
              pendingApproval={detail.pendingApproval}
              onChanged={async () => {
                await Promise.all([loadBookings(), openDetail(detail.id)]);
              }}
            />

            {/* Pending Cancellation Request Review */}
            {detail.cancellationRequest === 'PENDING' && (
              <div className="p-4 bg-amber-50 border border-amber-200 rounded-md space-y-3">
                <div className="text-xs font-semibold text-amber-900">
                  Customer Cancellation Request Pending Review
                </div>
                <p className="text-xs text-amber-800">
                  Customer reason: {detail.cancellationReason || 'Not specified'}
                </p>
                <input
                  type="text"
                  value={cancelDecisionNote}
                  onChange={(e) => setCancelDecisionNote(e.target.value)}
                  placeholder="Decision remarks (required to reject request)"
                  className={INPUT_CLASS}
                />
                <div className="flex items-center gap-2">
                  <DangerButton
                    disabled={actionBusy}
                    onClick={() =>
                      void runAction(
                        {
                          action: 'APPROVE_CANCELLATION',
                          reason: cancelDecisionNote || detail.cancellationReason || undefined,
                        },
                        'Booking cancellation approved.'
                      )
                    }
                  >
                    Approve Cancellation
                  </DangerButton>
                  <SecondaryButton
                    disabled={actionBusy}
                    onClick={() =>
                      void runAction(
                        {
                          action: 'REJECT_CANCELLATION',
                          reason: cancelDecisionNote,
                        },
                        'Cancellation request rejected.'
                      )
                    }
                  >
                    Reject Cancellation Request
                  </SecondaryButton>
                </div>
              </div>
            )}

            {/* Status Transitions */}
            {detail.status === 'PENDING_CONFIRMATION' && (
              <div className="space-y-3 pb-5 border-b border-slate-200">
                <h3 className="text-xs font-semibold text-slate-800">Confirmation Decision</h3>
                <div className="flex flex-wrap items-center gap-2.5">
                  <PrimaryButton
                    disabled={actionBusy}
                    onClick={() =>
                      void runAction(
                        { action: 'CONFIRM', internalNotes: notesDraft },
                        'Booking confirmed.'
                      )
                    }
                  >
                    Confirm Booking
                  </PrimaryButton>
                </div>
                <div className="pt-2 space-y-2">
                  <input
                    type="text"
                    value={rejectReason}
                    onChange={(e) => setRejectReason(e.target.value)}
                    placeholder="Reason for rejection (required)"
                    className={INPUT_CLASS}
                  />
                  <DangerButton
                    disabled={actionBusy || rejectReason.trim().length < 3}
                    onClick={() => setConfirmRejectOpen(true)}
                  >
                    Reject Booking
                  </DangerButton>
                </div>
              </div>
            )}

            {detail.status === 'CONFIRMED' && (
              <div className="flex flex-wrap gap-2.5 pb-5 border-b border-slate-200">
                <PrimaryButton
                  disabled={actionBusy}
                  onClick={() =>
                    void runAction(
                      { action: 'UPDATE_STATUS', status: 'IN_PROGRESS', internalNotes: notesDraft },
                      'Booking marked In Progress.'
                    )
                  }
                >
                  Mark In Progress
                </PrimaryButton>
                <SecondaryButton
                  disabled={actionBusy}
                  onClick={() =>
                    void runAction(
                      { action: 'UPDATE_STATUS', status: 'COMPLETED', internalNotes: notesDraft },
                      'Booking marked Completed.'
                    )
                  }
                >
                  Mark Completed
                </SecondaryButton>
              </div>
            )}

            {detail.status === 'IN_PROGRESS' && (
              <div className="pb-5 border-b border-slate-200">
                <PrimaryButton
                  disabled={actionBusy}
                  onClick={() =>
                    void runAction(
                      { action: 'UPDATE_STATUS', status: 'COMPLETED', internalNotes: notesDraft },
                      'Booking completed.'
                    )
                  }
                >
                  Mark Completed
                </PrimaryButton>
              </div>
            )}

            {/* Reschedule Section */}
            {!['COMPLETED', 'DECLINED', 'CANCELLED'].includes(detail.status) && (
              <div className="space-y-3 pb-5 border-b border-slate-200">
                <h3 className="text-xs font-semibold text-slate-800">
                  Reschedule Booking (Preserves Previous Slot)
                </h3>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <FormField label="New Date">
                    <input
                      type="date"
                      value={rescheduleDate}
                      onChange={(e) => setRescheduleDate(e.target.value)}
                      className={INPUT_CLASS}
                    />
                  </FormField>
                  <FormField label="New Preferred Time">
                    <input
                      type="text"
                      value={rescheduleTime}
                      onChange={(e) => setRescheduleTime(e.target.value)}
                      placeholder="e.g. 03:00 PM - 04:30 PM"
                      className={INPUT_CLASS}
                    />
                  </FormField>
                </div>
                <input
                  type="text"
                  value={rescheduleNote}
                  onChange={(e) => setRescheduleNote(e.target.value)}
                  placeholder="Reason for reschedule"
                  className={INPUT_CLASS}
                />
                <SecondaryButton
                  disabled={actionBusy || !rescheduleDate || !rescheduleTime || rescheduleNote.trim().length < 2}
                  onClick={() =>
                    void runAction(
                      {
                        action: 'RESCHEDULE',
                        bookingDate: rescheduleDate,
                        preferredTime: rescheduleTime,
                        reason: rescheduleNote,
                      },
                      'Booking rescheduled.'
                    )
                  }
                >
                  Save Reschedule
                </SecondaryButton>
              </div>
            )}

            {/* Internal Notes */}
            <div className="space-y-2 pb-5 border-b border-slate-200">
              <FormField label="Internal Administrative Notes">
                <textarea
                  rows={3}
                  value={notesDraft}
                  onChange={(e) => setNotesDraft(e.target.value)}
                  className={INPUT_CLASS}
                />
              </FormField>
              <SecondaryButton
                disabled={actionBusy}
                onClick={() =>
                  void runAction(
                    { action: 'UPDATE_NOTES', internalNotes: notesDraft },
                    'Internal notes saved.'
                  )
                }
              >
                Save Notes
              </SecondaryButton>
            </div>

            {/* Status History */}
            <div className="space-y-2">
              <h3 className="text-xs font-semibold text-slate-800">Status History</h3>
              <div className="divide-y divide-slate-200 border border-slate-200 rounded-md">
                {detail.statusHistory.map((h, idx) => (
                  <div key={idx} className="p-3 text-xs flex items-start justify-between gap-3">
                    <div>
                      <StatusText value={h.status} />
                      {h.note && <p className="text-slate-600 mt-0.5">{h.note}</p>}
                      <p className="text-slate-400 mt-0.5">By {h.actorName}</p>
                    </div>
                    <span className="font-mono text-[11px] text-slate-500 whitespace-nowrap">
                      {formatDateTime(h.timestamp)}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}
      </SlideOver>

      <ConfirmDialog
        open={confirmRejectOpen}
        onClose={() => setConfirmRejectOpen(false)}
        onConfirm={() =>
          void runAction(
            { action: 'REJECT', reason: rejectReason.trim(), internalNotes: notesDraft },
            'Booking rejected.'
          )
        }
        title="Reject Booking"
        message={`Reject booking ${detail?.reference} with reason: "${rejectReason}"? This transition cannot be undone.`}
        confirmLabel="Confirm Rejection"
        danger
        loading={actionBusy}
      />
    </div>
  );
}
