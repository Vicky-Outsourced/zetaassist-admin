'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { apiFetch } from '@/lib/api-client';
import { useToast } from '@/components/ui/ToastProvider';
import {
  ConfirmDialog,
  EmptyState,
  ErrorBanner,
  FilterSelect,
  formatCurrency,
  formatDateShort,
  formatDateTime,
  PageHeader,
  Pagination,
  SearchInput,
  SecondaryButton,
  SlideOver,
  StatusText,
  TableSkeleton,
} from '@/components/ui/Primitives';
import type {
  BookingRecord,
  CustomerRecord,
  CustomRequestRecord,
  PaginatedResponse,
  PurchaseRecord,
  RecurringOrderRecord,
} from '@/types';

type CustomerListItem = CustomerRecord & {
  bookingCount: number;
  purchaseCount: number;
  recurringCount: number;
};

interface CustomerDetailResponse {
  customer: CustomerRecord;
  bookings: Array<BookingRecord & { serviceName: string }>;
  purchases: PurchaseRecord[];
  recurringOrders: RecurringOrderRecord[];
  customRequests: CustomRequestRecord[];
}

export function CustomersView() {
  const { notify } = useToast();
  const [data, setData] = useState<PaginatedResponse<CustomerListItem> | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('ALL');
  const [page, setPage] = useState(1);

  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [detail, setDetail] = useState<CustomerDetailResponse | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);

  const [confirmToggle, setConfirmToggle] = useState<CustomerRecord | null>(null);
  const [toggling, setToggling] = useState(false);

  const loadCustomers = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const qs = new URLSearchParams({
        page: String(page),
        pageSize: '12',
        status,
        search,
      });
      const res = await apiFetch<PaginatedResponse<CustomerListItem>>(
        `/api/v1/admin/customers?${qs.toString()}`
      );
      setData(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load customers.');
    } finally {
      setLoading(false);
    }
  }, [page, status, search]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void loadCustomers();
    }, 0);
    return () => window.clearTimeout(timer);
  }, [loadCustomers]);

  const openDetail = async (id: string) => {
    setSelectedId(id);
    setDetail(null);
    setDetailLoading(true);
    try {
      const res = await apiFetch<CustomerDetailResponse>(`/api/v1/admin/customers/${id}`);
      setDetail(res);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to load customer details.', 'error');
      setSelectedId(null);
    } finally {
      setDetailLoading(false);
    }
  };

  const handleToggleStatus = async () => {
    if (!confirmToggle) return;
    setToggling(true);
    const nextStatus = confirmToggle.status === 'ACTIVE' ? 'INACTIVE' : 'ACTIVE';
    try {
      await apiFetch(`/api/v1/admin/customers/${confirmToggle.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ status: nextStatus }),
      });
      notify(`Customer account marked ${nextStatus.toLowerCase()}.`);
      setConfirmToggle(null);
      await loadCustomers();
      if (selectedId === confirmToggle.id) {
        await openDetail(confirmToggle.id);
      }
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Status update failed.', 'error');
    } finally {
      setToggling(false);
    }
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="Customer Management"
        description="View registered customer accounts, saved addresses, operational history, and manage account status."
      />

      <div className="flex flex-wrap items-center gap-3">
        <SearchInput
          value={search}
          onChange={(v) => {
            setSearch(v);
            setPage(1);
          }}
          placeholder="Search by customer name, mobile, or email"
        />
        <FilterSelect
          ariaLabel="Filter by account status"
          value={status}
          onChange={(v) => {
            setStatus(v);
            setPage(1);
          }}
          options={[
            { value: 'ALL', label: 'All Statuses' },
            { value: 'ACTIVE', label: 'Active' },
            { value: 'INACTIVE', label: 'Inactive' },
          ]}
        />
      </div>

      {error && <ErrorBanner message={error} onRetry={() => void loadCustomers()} />}

      {loading && !data ? (
        <TableSkeleton rows={6} cols={6} />
      ) : data && data.items.length === 0 ? (
        <EmptyState
          title="No customers matched your criteria"
          description="Try clearing the search query or changing the status filter."
        />
      ) : (
        <>
          <div className="bg-white border border-slate-200 rounded-lg overflow-x-auto">
            <table className="w-full text-left border-collapse text-sm">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50/70 text-xs font-semibold text-slate-600">
                  <th className="py-3 px-4">Customer</th>
                  <th className="py-3 px-4">Mobile & Email</th>
                  <th className="py-3 px-4">Status</th>
                  <th className="py-3 px-4 text-right">Bookings</th>
                  <th className="py-3 px-4 text-right">Purchases</th>
                  <th className="py-3 px-4">Registered</th>
                  <th className="py-3 px-4 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {(data?.items || []).map((c) => (
                  <tr key={c.id} className="hover:bg-slate-50/70">
                    <td className="py-3 px-4">
                      <div className="font-medium text-slate-900">{c.name}</div>
                      <div className="text-xs font-mono text-slate-500">{c.id}</div>
                    </td>
                    <td className="py-3 px-4">
                      <div className="font-mono text-xs text-slate-800">{c.mobile}</div>
                      <div className="text-xs text-slate-500">{c.email || 'No email on file'}</div>
                    </td>
                    <td className="py-3 px-4">
                      <StatusText value={c.status} />
                    </td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-700">
                      {c.bookingCount}
                    </td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-700">
                      {c.purchaseCount}
                    </td>
                    <td className="py-3 px-4 font-mono tabular-nums text-xs text-slate-600 whitespace-nowrap">
                      {formatDateShort(c.registeredAt)}
                    </td>
                    <td className="py-3 px-4 text-right whitespace-nowrap space-x-2">
                      <button
                        type="button"
                        onClick={() => void openDetail(c.id)}
                        className="text-xs font-medium text-[#1D4ED8] hover:underline"
                      >
                        View Details
                      </button>
                      <span className="text-slate-300">·</span>
                      <button
                        type="button"
                        onClick={() => setConfirmToggle(c)}
                        className={`text-xs font-medium hover:underline ${
                          c.status === 'ACTIVE' ? 'text-red-700' : 'text-emerald-700'
                        }`}
                      >
                        {c.status === 'ACTIVE' ? 'Deactivate' : 'Activate'}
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

      {/* Customer Detail Panel */}
      <SlideOver
        open={Boolean(selectedId)}
        onClose={() => setSelectedId(null)}
        title={detail?.customer.name || 'Customer Details'}
        subtitle={detail ? `${detail.customer.mobile} · Registered ${formatDateShort(detail.customer.registeredAt)}` : undefined}
      >
        {detailLoading || !detail ? (
          <div className="py-12 text-center text-sm text-slate-500">Loading customer profile...</div>
        ) : (
          <div className="space-y-6">
            <div className="flex items-center justify-between pb-4 border-b border-slate-200">
              <div className="space-y-1 text-sm">
                <div className="flex items-center gap-2">
                  <span className="text-slate-500">Account Status:</span>
                  <StatusText value={detail.customer.status} />
                </div>
                <div className="text-xs text-slate-600">
                  Email: {detail.customer.email || 'Not provided'}
                </div>
              </div>
              <SecondaryButton onClick={() => setConfirmToggle(detail.customer)}>
                {detail.customer.status === 'ACTIVE' ? 'Deactivate Account' : 'Activate Account'}
              </SecondaryButton>
            </div>

            <div className="space-y-2">
              <h3 className="text-xs font-semibold text-slate-700">Saved Addresses ({detail.customer.addresses.length})</h3>
              <div className="divide-y divide-slate-200 border border-slate-200 rounded-md">
                {detail.customer.addresses.map((addr) => (
                  <div key={addr.id} className="p-3 text-xs">
                    <div className="font-semibold text-slate-900">
                      {addr.label} {addr.isDefault ? '· Default' : ''}
                    </div>
                    <p className="text-slate-600 mt-0.5">
                      {addr.line1}
                      {addr.line2 ? `, ${addr.line2}` : ''}, {addr.city}, {addr.state} {addr.postalCode}
                    </p>
                  </div>
                ))}
              </div>
            </div>

            <div className="space-y-2">
              <h3 className="text-xs font-semibold text-slate-700">Booking History ({detail.bookings.length})</h3>
              {detail.bookings.length === 0 ? (
                <p className="text-xs text-slate-500">No bookings recorded.</p>
              ) : (
                <div className="divide-y divide-slate-200 border border-slate-200 rounded-md">
                  {detail.bookings.map((b) => (
                    <div key={b.id} className="p-3 flex items-center justify-between gap-2 text-xs">
                      <div>
                        <div className="font-mono font-medium text-slate-900">{b.reference}</div>
                        <div className="text-slate-600">
                          {b.serviceName} · {b.bookingDate} ({b.preferredTime})
                        </div>
                      </div>
                      <StatusText value={b.status} />
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="space-y-2">
              <h3 className="text-xs font-semibold text-slate-700">Purchase History ({detail.purchases.length})</h3>
              {detail.purchases.length === 0 ? (
                <p className="text-xs text-slate-500">No purchases recorded.</p>
              ) : (
                <div className="divide-y divide-slate-200 border border-slate-200 rounded-md">
                  {detail.purchases.map((p) => (
                    <div key={p.id} className="p-3 flex items-center justify-between gap-2 text-xs">
                      <div>
                        <div className="font-mono font-medium text-slate-900">{p.reference}</div>
                        <div className="text-slate-600">
                          {formatCurrency(p.totalAmount)} · {formatDateTime(p.createdAt)}
                        </div>
                      </div>
                      <div className="text-right">
                        <div><StatusText value={p.fulfilmentStatus} /></div>
                        <div><StatusText value={p.paymentStatus} /></div>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="space-y-2">
              <h3 className="text-xs font-semibold text-slate-700">
                Recurring Orders ({detail.recurringOrders.length})
              </h3>
              {detail.recurringOrders.length === 0 ? (
                <p className="text-xs text-slate-500">No recurring orders.</p>
              ) : (
                <div className="divide-y divide-slate-200 border border-slate-200 rounded-md">
                  {detail.recurringOrders.map((r) => (
                    <div key={r.id} className="p-3 flex items-center justify-between text-xs">
                      <div>
                        <div className="font-mono font-medium text-slate-900">{r.reference}</div>
                        <div className="text-slate-600">
                          {r.schedule} · Start {r.startDate}
                        </div>
                      </div>
                      <StatusText value={r.status} />
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="space-y-2">
              <h3 className="text-xs font-semibold text-slate-700">
                Custom Requests ({detail.customRequests.length})
              </h3>
              {detail.customRequests.length === 0 ? (
                <p className="text-xs text-slate-500">No custom requests.</p>
              ) : (
                <div className="divide-y divide-slate-200 border border-slate-200 rounded-md">
                  {detail.customRequests.map((cr) => (
                    <div key={cr.id} className="p-3 flex items-center justify-between gap-2 text-xs">
                      <div className="min-w-0">
                        <div className="font-mono font-medium text-slate-900">{cr.reference}</div>
                        <div className="text-slate-600 truncate">{cr.description}</div>
                      </div>
                      <StatusText value={cr.status} />
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}
      </SlideOver>

      <ConfirmDialog
        open={Boolean(confirmToggle)}
        onClose={() => setConfirmToggle(null)}
        onConfirm={() => void handleToggleStatus()}
        title={
          confirmToggle?.status === 'ACTIVE'
            ? 'Deactivate Customer Account'
            : 'Activate Customer Account'
        }
        message={
          confirmToggle?.status === 'ACTIVE'
            ? `Deactivating ${confirmToggle.name} will prevent new customer orders or bookings until reactivated. Historical records remain preserved.`
            : `Reactivating ${confirmToggle?.name} will restore normal customer platform access.`
        }
        confirmLabel={confirmToggle?.status === 'ACTIVE' ? 'Deactivate' : 'Activate'}
        danger={confirmToggle?.status === 'ACTIVE'}
        loading={toggling}
      />
    </div>
  );
}
