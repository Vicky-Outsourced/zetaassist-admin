'use client';

import React, { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { History, Plus } from 'lucide-react';
import { apiFetch } from '@/lib/api-client';
import { useToast } from '@/components/ui/ToastProvider';
import {
  EmptyState,
  ErrorBanner,
  FilterSelect,
  FormField,
  INPUT_CLASS,
  Modal,
  PageHeader,
  Pagination,
  PrimaryButton,
  SearchInput,
  SecondaryButton,
  SlideOver,
  StatusText,
  TableSkeleton,
  formatCurrency,
  formatDateTime,
} from '@/components/ui/Primitives';
import type {
  OfferingAuditHistoryRecord,
  OfferingAvailabilityStatus,
  PaginatedResponse,
  StoreLifecycleStatus,
  StoreServiceOfferingView,
} from '@/types';

interface ServiceOfferingsListResponse extends PaginatedResponse<StoreServiceOfferingView> {
  stats: {
    total: number;
    available: number;
    blocked: number;
  };
  options: {
    stores: Array<{ id: string; name: string; code: string; status: StoreLifecycleStatus }>;
    categories: Array<{ id: string; name: string; isActive: boolean }>;
  };
}

interface StoreCatalogChoiceResponse {
  catalogOptions: {
    services: Array<{
      id: string;
      name: string;
      durationMinutes: number;
      price: number;
    }>;
  };
  serviceOfferings: StoreServiceOfferingView[];
}

export function StoreServiceOfferingsView() {
  const { notify } = useToast();
  const [data, setData] = useState<ServiceOfferingsListResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const [search, setSearch] = useState('');
  const [storeId, setStoreId] = useState('ALL');
  const [categoryId, setCategoryId] = useState('ALL');
  const [availability, setAvailability] = useState('ALL');
  const [page, setPage] = useState(1);

  const [editing, setEditing] = useState<StoreServiceOfferingView | null>(null);
  const [editPrice, setEditPrice] = useState('');
  const [editAvailability, setEditAvailability] =
    useState<OfferingAvailabilityStatus>('AVAILABLE');
  const [editNotes, setEditNotes] = useState('');
  const [editReason, setEditReason] = useState('');
  const [editError, setEditError] = useState('');
  const [savingEdit, setSavingEdit] = useState(false);

  const [createOpen, setCreateOpen] = useState(false);
  const [createStoreId, setCreateStoreId] = useState('');
  const [createServices, setCreateServices] = useState<
    Array<{ id: string; name: string; durationMinutes: number; price: number }>
  >([]);
  const [createServiceId, setCreateServiceId] = useState('');
  const [createPrice, setCreatePrice] = useState('');
  const [createAvailability, setCreateAvailability] =
    useState<OfferingAvailabilityStatus>('AVAILABLE');
  const [createNotes, setCreateNotes] = useState('');
  const [createReason, setCreateReason] = useState('');
  const [loadingCreateOptions, setLoadingCreateOptions] = useState(false);
  const [createError, setCreateError] = useState('');
  const [savingCreate, setSavingCreate] = useState(false);

  const [historyOpen, setHistoryOpen] = useState(false);
  const [historyTitle, setHistoryTitle] = useState('');
  const [historyLoading, setHistoryLoading] = useState(false);
  const [historyRows, setHistoryRows] = useState<OfferingAuditHistoryRecord[]>([]);

  const loadList = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const qs = new URLSearchParams({
        page: String(page),
        pageSize: '20',
        storeId,
        categoryId,
        availability,
        search,
      });
      const res = await apiFetch<ServiceOfferingsListResponse>(
        `/api/v1/admin/offerings/services?${qs.toString()}`
      );
      setData(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load service offerings.');
    } finally {
      setLoading(false);
    }
  }, [page, storeId, categoryId, availability, search]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void loadList();
    }, 0);
    return () => window.clearTimeout(timer);
  }, [loadList]);

  const loadUnmappedServicesForStore = async (targetStoreId: string) => {
    if (!targetStoreId) {
      setCreateServices([]);
      setCreateServiceId('');
      setCreatePrice('');
      return;
    }
    setLoadingCreateOptions(true);
    setCreateError('');
    try {
      const res = await apiFetch<StoreCatalogChoiceResponse>(
        `/api/v1/admin/stores/${targetStoreId}/offerings`
      );
      const mapped = new Set(res.serviceOfferings.map((o) => o.serviceId));
      const available = res.catalogOptions.services.filter((s) => !mapped.has(s.id));
      setCreateServices(available);
      setCreateServiceId('');
      setCreatePrice('');
    } catch (err) {
      setCreateError(err instanceof Error ? err.message : 'Unable to load store service options.');
    } finally {
      setLoadingCreateOptions(false);
    }
  };

  const openCreateModal = () => {
    const initialStore =
      storeId !== 'ALL' ? storeId : data?.options.stores[0]?.id || '';
    setCreateStoreId(initialStore);
    setCreateServiceId('');
    setCreatePrice('');
    setCreateAvailability('AVAILABLE');
    setCreateNotes('');
    setCreateReason('');
    setCreateError('');
    setCreateOpen(true);
    if (initialStore) {
      void loadUnmappedServicesForStore(initialStore);
    }
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!createStoreId || !createServiceId) return;
    setSavingCreate(true);
    setCreateError('');
    try {
      await apiFetch(`/api/v1/admin/stores/${createStoreId}/service-offerings`, {
        method: 'POST',
        body: JSON.stringify({
          serviceId: createServiceId,
          storePrice: Number(createPrice),
          availabilityStatus: createAvailability,
          offeringNotes: createNotes.trim(),
          reason: createReason.trim() || null,
        }),
      });
      notify('Store service offering created.');
      setCreateOpen(false);
      await loadList();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to create service offering.';
      setCreateError(msg);
      notify(msg, 'error');
    } finally {
      setSavingCreate(false);
    }
  };

  const openEditModal = (o: StoreServiceOfferingView) => {
    setEditing(o);
    setEditPrice(String(o.storePrice));
    setEditAvailability(o.availabilityStatus);
    setEditNotes(o.offeringNotes || '');
    setEditReason('');
    setEditError('');
  };

  const handleSaveEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editing) return;
    setSavingEdit(true);
    setEditError('');
    try {
      await apiFetch(
        `/api/v1/admin/stores/${editing.storeId}/service-offerings/${editing.id}`,
        {
          method: 'PATCH',
          body: JSON.stringify({
            storePrice: Number(editPrice),
            availabilityStatus: editAvailability,
            offeringNotes: editNotes.trim(),
            reason: editReason.trim() || null,
          }),
        }
      );
      notify('Store service offering updated.');
      setEditing(null);
      await loadList();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to update service offering.';
      setEditError(msg);
      notify(msg, 'error');
    } finally {
      setSavingEdit(false);
    }
  };

  const openHistory = async (o: StoreServiceOfferingView) => {
    setHistoryTitle(`${o.serviceName} · ${o.storeCode}`);
    setHistoryOpen(true);
    setHistoryLoading(true);
    try {
      const res = await apiFetch<PaginatedResponse<OfferingAuditHistoryRecord>>(
        `/api/v1/admin/offering-history?offeringId=${encodeURIComponent(o.id)}&pageSize=50`
      );
      setHistoryRows(res.items);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to load offering history.', 'error');
    } finally {
      setHistoryLoading(false);
    }
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="Store Service Offerings"
        description="Manage store-specific service offerings with direct store service pricing (no platform markup applied)."
        actions={
          <PrimaryButton onClick={openCreateModal}>
            <Plus className="w-4 h-4" />
            Map Service to Store
          </PrimaryButton>
        }
      />

      {data && (
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <div className="bg-white border border-slate-200 rounded-lg p-4">
            <div className="text-xs font-medium text-slate-500">Total Service Offerings</div>
            <div className="mt-1 font-mono tabular-nums text-2xl font-semibold text-slate-900">
              {data.stats.total}
            </div>
          </div>
          <div className="bg-white border border-slate-200 rounded-lg p-4">
            <div className="text-xs font-medium text-slate-500">Available</div>
            <div className="mt-1 font-mono tabular-nums text-2xl font-semibold text-emerald-700">
              {data.stats.available}
            </div>
          </div>
          <div className="bg-white border border-slate-200 rounded-lg p-4">
            <div className="text-xs font-medium text-slate-500">Publication Blocked</div>
            <div className="mt-1 font-mono tabular-nums text-2xl font-semibold text-amber-700">
              {data.stats.blocked}
            </div>
          </div>
        </div>
      )}

      <div className="flex flex-wrap items-center gap-3">
        <SearchInput
          value={search}
          onChange={(v) => {
            setSearch(v);
            setPage(1);
          }}
          placeholder="Search service, scope, store code, or category"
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
            ...(data?.options.stores || []).map((s) => ({
              value: s.id,
              label: `${s.code} · ${s.name}`,
            })),
          ]}
        />
        <FilterSelect
          ariaLabel="Filter by category"
          value={categoryId}
          onChange={(v) => {
            setCategoryId(v);
            setPage(1);
          }}
          options={[
            { value: 'ALL', label: 'All Categories' },
            ...(data?.options.categories || []).map((c) => ({ value: c.id, label: c.name })),
          ]}
        />
        <FilterSelect
          ariaLabel="Filter by availability"
          value={availability}
          onChange={(v) => {
            setAvailability(v);
            setPage(1);
          }}
          options={[
            { value: 'ALL', label: 'All Availability' },
            { value: 'AVAILABLE', label: 'Available' },
            { value: 'UNAVAILABLE', label: 'Unavailable' },
            { value: 'TEMPORARILY_DISABLED', label: 'Temporarily Disabled' },
          ]}
        />
      </div>

      {error && <ErrorBanner message={error} onRetry={() => void loadList()} />}

      {loading && !data ? (
        <TableSkeleton rows={6} cols={6} />
      ) : data && data.items.length === 0 ? (
        <EmptyState
          title="No store service offerings found"
          description="Map a master service to a store or clear your active filters."
          action={<PrimaryButton onClick={openCreateModal}>Map Service to Store</PrimaryButton>}
        />
      ) : (
        <>
          <div className="bg-white border border-slate-200 rounded-lg overflow-x-auto">
            <table className="w-full text-left border-collapse text-sm">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50/70 text-xs font-semibold text-slate-600">
                  <th className="py-3 px-4">Service & Scope</th>
                  <th className="py-3 px-4">Store</th>
                  <th className="py-3 px-4 text-right">Direct Store Price</th>
                  <th className="py-3 px-4">Confirmation & Duration</th>
                  <th className="py-3 px-4">Availability</th>
                  <th className="py-3 px-4 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {(data?.items || []).map((o) => (
                  <tr key={o.id} className="hover:bg-slate-50/70">
                    <td className="py-3 px-4">
                      <div className="font-medium text-slate-900">{o.serviceName}</div>
                      <div className="text-[11px] text-slate-500 max-w-sm truncate">
                        {o.offeringNotes || o.serviceScope || o.categoryName}
                      </div>
                    </td>
                    <td className="py-3 px-4 text-xs">
                      <Link
                        href={`/stores/${o.storeId}`}
                        className="font-mono font-semibold text-[#1D4ED8] hover:underline"
                      >
                        {o.storeCode}
                      </Link>
                      <div className="text-slate-600 truncate max-w-[160px]">{o.storeName}</div>
                    </td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums font-medium text-slate-900">
                      {formatCurrency(o.storePrice)}
                    </td>
                    <td className="py-3 px-4 text-xs">
                      <div>
                        <StatusText value={o.confirmationMode} />
                      </div>
                      <div className="font-mono text-[11px] text-slate-500">
                        {o.durationMinutes} min
                      </div>
                    </td>
                    <td className="py-3 px-4">
                      <div>
                        <StatusText value={o.availabilityStatus} />
                      </div>
                      {o.blockedReason && (
                        <div className="text-[11px] text-amber-800 max-w-xs">{o.blockedReason}</div>
                      )}
                    </td>
                    <td className="py-3 px-4 text-right whitespace-nowrap space-x-2">
                      <button
                        type="button"
                        onClick={() => openEditModal(o)}
                        className="text-xs font-medium text-[#1D4ED8] hover:underline"
                      >
                        Edit
                      </button>
                      <span className="text-slate-300">·</span>
                      <button
                        type="button"
                        onClick={() => void openHistory(o)}
                        className="inline-flex items-center gap-1 text-xs font-medium text-slate-700 hover:underline"
                      >
                        <History className="w-3 h-3" />
                        History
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

      {/* Map Service Modal */}
      <Modal
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        title="Map Master Service to Store"
        maxWidth="max-w-lg"
      >
        <form onSubmit={handleCreate} className="space-y-4">
          {createError && <ErrorBanner message={createError} />}
          <FormField label="Target Store" required>
            <select
              required
              value={createStoreId}
              onChange={(e) => {
                setCreateStoreId(e.target.value);
                void loadUnmappedServicesForStore(e.target.value);
              }}
              className={INPUT_CLASS}
            >
              <option value="">Select store...</option>
              {(data?.options.stores || []).map((s) => (
                <option key={s.id} value={s.id}>
                  {s.code} · {s.name} ({s.status})
                </option>
              ))}
            </select>
          </FormField>
          <FormField label="Unmapped Master Service" required>
            <select
              required
              disabled={!createStoreId || loadingCreateOptions}
              value={createServiceId}
              onChange={(e) => {
                const sid = e.target.value;
                setCreateServiceId(sid);
                const chosen = createServices.find((s) => s.id === sid);
                setCreatePrice(chosen ? String(chosen.price) : '');
              }}
              className={INPUT_CLASS}
            >
              <option value="">
                {loadingCreateOptions
                  ? 'Loading store service options...'
                  : createServices.length > 0
                    ? 'Select service...'
                    : 'No unmapped services remaining'}
              </option>
              {createServices.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name} ({s.durationMinutes} min · Base ₹{s.price})
                </option>
              ))}
            </select>
          </FormField>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <FormField label="Direct Store Price (₹)" required hint="No platform markup applied.">
              <input
                type="number"
                step="0.01"
                min="0.01"
                required
                value={createPrice}
                onChange={(e) => setCreatePrice(e.target.value)}
                className={INPUT_CLASS}
              />
            </FormField>
            <FormField label="Availability" required>
              <select
                value={createAvailability}
                onChange={(e) =>
                  setCreateAvailability(e.target.value as OfferingAvailabilityStatus)
                }
                className={INPUT_CLASS}
              >
                <option value="AVAILABLE">Available</option>
                <option value="UNAVAILABLE">Unavailable</option>
                <option value="TEMPORARILY_DISABLED">Temporarily Disabled</option>
              </select>
            </FormField>
          </div>
          <FormField label="Offering Notes (Optional)">
            <input
              type="text"
              value={createNotes}
              onChange={(e) => setCreateNotes(e.target.value)}
              className={INPUT_CLASS}
            />
          </FormField>
          <FormField label="Reason / Note (Optional)">
            <input
              type="text"
              value={createReason}
              onChange={(e) => setCreateReason(e.target.value)}
              className={INPUT_CLASS}
            />
          </FormField>
          <div className="pt-2 flex justify-end gap-2.5">
            <SecondaryButton onClick={() => setCreateOpen(false)} disabled={savingCreate}>
              Cancel
            </SecondaryButton>
            <PrimaryButton
              type="submit"
              disabled={savingCreate || !createStoreId || !createServiceId}
            >
              {savingCreate ? 'Creating...' : 'Create Offering'}
            </PrimaryButton>
          </div>
        </form>
      </Modal>

      {/* Edit Modal */}
      <Modal
        open={Boolean(editing)}
        onClose={() => setEditing(null)}
        title={editing ? `Edit · ${editing.serviceName}` : 'Edit Service Offering'}
        maxWidth="max-w-md"
      >
        {editing && (
          <form onSubmit={handleSaveEdit} className="space-y-4">
            {editError && <ErrorBanner message={editError} />}
            <div className="p-3 bg-slate-50 border border-slate-200 rounded text-xs text-slate-700">
              Store: <strong className="font-mono">{editing.storeCode}</strong> · Direct service
              pricing (no markup)
            </div>
            <FormField label="Direct Store Price (₹)" required>
              <input
                type="number"
                step="0.01"
                min="0.01"
                required
                value={editPrice}
                onChange={(e) => setEditPrice(e.target.value)}
                className={INPUT_CLASS}
              />
            </FormField>
            <FormField label="Availability Status" required>
              <select
                value={editAvailability}
                onChange={(e) =>
                  setEditAvailability(e.target.value as OfferingAvailabilityStatus)
                }
                className={INPUT_CLASS}
              >
                <option value="AVAILABLE">Available</option>
                <option value="UNAVAILABLE">Unavailable</option>
                <option value="TEMPORARILY_DISABLED">Temporarily Disabled</option>
              </select>
            </FormField>
            <FormField label="Offering Notes">
              <textarea
                rows={2}
                value={editNotes}
                onChange={(e) => setEditNotes(e.target.value)}
                className={INPUT_CLASS}
              />
            </FormField>
            <FormField label="Change Reason">
              <input
                type="text"
                value={editReason}
                onChange={(e) => setEditReason(e.target.value)}
                className={INPUT_CLASS}
              />
            </FormField>
            <div className="pt-2 flex justify-end gap-2.5">
              <SecondaryButton onClick={() => setEditing(null)} disabled={savingEdit}>
                Cancel
              </SecondaryButton>
              <PrimaryButton type="submit" disabled={savingEdit}>
                {savingEdit ? 'Saving...' : 'Save Offering'}
              </PrimaryButton>
            </div>
          </form>
        )}
      </Modal>

      <SlideOver
        open={historyOpen}
        onClose={() => setHistoryOpen(false)}
        title={`Offering History · ${historyTitle}`}
        subtitle="Read-only price & availability change log."
      >
        {historyLoading ? (
          <div className="text-sm text-slate-500 py-8 text-center">Loading history...</div>
        ) : historyRows.length === 0 ? (
          <div className="text-sm text-slate-500 py-8 text-center">
            No offering history events found.
          </div>
        ) : (
          <div className="space-y-3">
            {historyRows.map((entry) => (
              <div
                key={entry.id}
                className="border border-slate-200 rounded-md p-3.5 bg-white space-y-1 text-xs"
              >
                <div className="flex items-center justify-between">
                  <StatusText value={entry.eventType} />
                  <span className="font-mono text-slate-500">{formatDateTime(entry.createdAt)}</span>
                </div>
                {(entry.previousPricePaise !== null || entry.newPricePaise !== null) && (
                  <div className="font-mono text-slate-800">
                    Price:{' '}
                    {entry.previousPricePaise !== null
                      ? formatCurrency(entry.previousPricePaise / 100)
                      : '—'}{' '}
                    →{' '}
                    {entry.newPricePaise !== null
                      ? formatCurrency(entry.newPricePaise / 100)
                      : '—'}
                  </div>
                )}
                {(entry.previousAvailability !== null || entry.newAvailability !== null) && (
                  <div className="font-mono text-slate-700">
                    Availability: {entry.previousAvailability ?? '—'} →{' '}
                    {entry.newAvailability ?? '—'}
                  </div>
                )}
                {entry.reason && <div className="text-slate-600">Reason: {entry.reason}</div>}
                <div className="text-[11px] text-slate-500">Actor: {entry.actorName}</div>
              </div>
            ))}
          </div>
        )}
      </SlideOver>
    </div>
  );
}
