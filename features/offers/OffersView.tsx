'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { Plus } from 'lucide-react';
import { apiFetch } from '@/lib/api-client';
import { useToast } from '@/components/ui/ToastProvider';
import {
  ConfirmDialog,
  EmptyState,
  ErrorBanner,
  FilterSelect,
  FormField,
  INPUT_CLASS,
  MediaPickerField,
  Modal,
  PageHeader,
  Pagination,
  PrimaryButton,
  SearchInput,
  SecondaryButton,
  StatusText,
  TableSkeleton,
} from '@/components/ui/Primitives';
import type { OfferRecord, PaginatedResponse } from '@/types';

type OfferRow = OfferRecord & {
  isExpired: boolean;
  isCurrentlyValid: boolean;
};

interface OffersResponse extends PaginatedResponse<OfferRow> {
  options: {
    products: Array<{ id: string; name: string }>;
    services: Array<{ id: string; name: string }>;
  };
}

export function OffersView() {
  const { notify } = useToast();
  const [data, setData] = useState<OffersResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('ALL');
  const [page, setPage] = useState(1);

  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<OfferRow | null>(null);
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [imageUrl, setImageUrl] = useState('');
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [eligibility, setEligibility] = useState('');
  const [productIds, setProductIds] = useState<string[]>([]);
  const [serviceIds, setServiceIds] = useState<string[]>([]);
  const [isActive, setIsActive] = useState(true);
  const [saving, setSaving] = useState(false);

  const [confirmAction, setConfirmAction] = useState<{
    offer: OfferRow;
    kind: 'toggle' | 'delete';
  } | null>(null);
  const [busy, setBusy] = useState(false);

  const loadOffers = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const qs = new URLSearchParams({
        page: String(page),
        pageSize: '12',
        status,
        search,
      });
      const res = await apiFetch<OffersResponse>(`/api/v1/admin/offers?${qs.toString()}`);
      setData(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load offers.');
    } finally {
      setLoading(false);
    }
  }, [page, status, search]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void loadOffers();
    }, 0);
    return () => window.clearTimeout(timer);
  }, [loadOffers]);

  const openCreate = () => {
    const today = new Date().toISOString().slice(0, 10);
    setEditing(null);
    setName('');
    setDescription('');
    setImageUrl('');
    setStartDate(today);
    setEndDate(today);
    setEligibility('');
    setProductIds([]);
    setServiceIds([]);
    setIsActive(false);
    setModalOpen(true);
  };

  const openEdit = (o: OfferRow) => {
    setEditing(o);
    setName(o.name);
    setDescription(o.description);
    setImageUrl(o.imageUrl || '');
    setStartDate(o.startDate);
    setEndDate(o.endDate);
    setEligibility(o.eligibility);
    setProductIds([...o.applicableProductIds]);
    setServiceIds([...o.applicableServiceIds]);
    setIsActive(o.isActive);
    setModalOpen(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    const payload = {
      name: name.trim(),
      description: description.trim(),
      imageUrl: imageUrl || null,
      startDate,
      endDate,
      eligibility: eligibility.trim(),
      applicableProductIds: productIds,
      applicableServiceIds: serviceIds,
      isActive,
    };
    try {
      if (editing) {
        await apiFetch(`/api/v1/admin/offers/${editing.id}`, {
          method: 'PATCH',
          body: JSON.stringify(payload),
        });
        notify('Offer updated.');
      } else {
        await apiFetch('/api/v1/admin/offers', {
          method: 'POST',
          body: JSON.stringify(payload),
        });
        notify('Offer created.');
      }
      setModalOpen(false);
      await loadOffers();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to save offer.', 'error');
    } finally {
      setSaving(false);
    }
  };

  const executeConfirm = async () => {
    if (!confirmAction) return;
    setBusy(true);
    try {
      if (confirmAction.kind === 'delete') {
        await apiFetch(`/api/v1/admin/offers/${confirmAction.offer.id}`, { method: 'DELETE' });
        notify('Offer deleted.');
      } else {
        await apiFetch(`/api/v1/admin/offers/${confirmAction.offer.id}`, {
          method: 'PATCH',
          body: JSON.stringify({ isActive: !confirmAction.offer.isActive }),
        });
        notify(confirmAction.offer.isActive ? 'Offer deactivated.' : 'Offer activated.');
      }
      setConfirmAction(null);
      await loadOffers();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Action failed.', 'error');
    } finally {
      setBusy(false);
    }
  };

  const toggleItem = (list: string[], id: string, setter: (v: string[]) => void) => {
    setter(list.includes(id) ? list.filter((x) => x !== id) : [...list, id]);
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="Offers & Promotions Management"
        description="Configure promotional offers, validity dates, customer eligibility criteria, and applicable products or services."
        actions={
          <PrimaryButton onClick={openCreate}>
            <Plus className="w-4 h-4" />
            Create Offer
          </PrimaryButton>
        }
      />

      <div className="flex flex-wrap items-center gap-3">
        <SearchInput
          value={search}
          onChange={(v) => {
            setSearch(v);
            setPage(1);
          }}
          placeholder="Search offer name or eligibility"
        />
        <FilterSelect
          ariaLabel="Filter by offer status"
          value={status}
          onChange={(v) => {
            setStatus(v);
            setPage(1);
          }}
          options={[
            { value: 'ALL', label: 'All Offers' },
            { value: 'ACTIVE', label: 'Active' },
            { value: 'INACTIVE', label: 'Inactive' },
          ]}
        />
      </div>

      {error && <ErrorBanner message={error} onRetry={() => void loadOffers()} />}

      {loading && !data ? (
        <TableSkeleton rows={4} cols={6} />
      ) : data && data.items.length === 0 ? (
        <EmptyState
          title="No offers configured"
          description="Create a promotional offer to highlight eligible products or services."
          action={<PrimaryButton onClick={openCreate}>Create Offer</PrimaryButton>}
        />
      ) : (
        <>
          <div className="bg-white border border-slate-200 rounded-lg overflow-x-auto">
            <table className="w-full text-left border-collapse text-sm">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50/70 text-xs font-semibold text-slate-600">
                  <th className="py-3 px-4">Offer</th>
                  <th className="py-3 px-4">Eligibility</th>
                  <th className="py-3 px-4">Validity Period</th>
                  <th className="py-3 px-4">Scope</th>
                  <th className="py-3 px-4">Status</th>
                  <th className="py-3 px-4 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {(data?.items || []).map((o) => (
                  <tr key={o.id} className="hover:bg-slate-50/70">
                    <td className="py-3 px-4">
                      <div className="font-medium text-slate-900">{o.name}</div>
                      <div className="text-xs text-slate-500 max-w-xs truncate">{o.description}</div>
                    </td>
                    <td className="py-3 px-4 text-xs text-slate-700 max-w-xs">
                      <p className="line-clamp-2">{o.eligibility}</p>
                    </td>
                    <td className="py-3 px-4 font-mono tabular-nums text-xs text-slate-600 whitespace-nowrap">
                      {o.startDate} → {o.endDate}
                    </td>
                    <td className="py-3 px-4 font-mono text-xs text-slate-600 whitespace-nowrap">
                      {o.applicableProductIds.length} prod · {o.applicableServiceIds.length} svc
                    </td>
                    <td className="py-3 px-4">
                      <div>
                        <StatusText value={o.isActive ? 'ACTIVE' : 'INACTIVE'} />
                      </div>
                      {o.isExpired && (
                        <div className="text-[11px] text-red-700 font-medium">Expired</div>
                      )}
                    </td>
                    <td className="py-3 px-4 text-right whitespace-nowrap space-x-2">
                      <button
                        type="button"
                        onClick={() => openEdit(o)}
                        className="text-xs font-medium text-[#1D4ED8] hover:underline"
                      >
                        Edit
                      </button>
                      <span className="text-slate-300">·</span>
                      <button
                        type="button"
                        onClick={() => setConfirmAction({ offer: o, kind: 'toggle' })}
                        className="text-xs font-medium text-slate-700 hover:underline"
                      >
                        {o.isActive ? 'Deactivate' : 'Activate'}
                      </button>
                      <span className="text-slate-300">·</span>
                      <button
                        type="button"
                        onClick={() => setConfirmAction({ offer: o, kind: 'delete' })}
                        className="text-xs font-medium text-red-700 hover:underline"
                      >
                        Delete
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

      <Modal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title={editing ? 'Edit Offer' : 'Create Offer'}
        maxWidth="max-w-2xl"
      >
        <form onSubmit={handleSave} className="space-y-4">
          <FormField label="Offer Name" required>
            <input
              type="text"
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
              className={INPUT_CLASS}
            />
          </FormField>
          <FormField label="Description" required>
            <textarea
              rows={2}
              required
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              className={INPUT_CLASS}
            />
          </FormField>
          <MediaPickerField value={imageUrl} onChange={setImageUrl} label="Offer Image (Optional)" />
          <div className="grid grid-cols-2 gap-3">
            <FormField label="Start Date" required>
              <input
                type="date"
                required
                value={startDate}
                onChange={(e) => setStartDate(e.target.value)}
                className={INPUT_CLASS}
              />
            </FormField>
            <FormField label="End Date" required>
              <input
                type="date"
                required
                value={endDate}
                onChange={(e) => setEndDate(e.target.value)}
                className={INPUT_CLASS}
              />
            </FormField>
          </div>
          <FormField label="Eligibility Criteria" required>
            <input
              type="text"
              required
              value={eligibility}
              onChange={(e) => setEligibility(e.target.value)}
              placeholder="e.g. Valid on orders above ₹1,000"
              className={INPUT_CLASS}
            />
          </FormField>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-2 border-t border-slate-200">
            <div className="space-y-1.5">
              <div className="text-xs font-semibold text-slate-700">Applicable Products</div>
              <div className="max-h-36 overflow-y-auto border border-slate-200 rounded p-2 space-y-1.5">
                {(data?.options.products || []).map((p) => (
                  <label key={p.id} className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={productIds.includes(p.id)}
                      onChange={() => toggleItem(productIds, p.id, setProductIds)}
                      className="rounded border-slate-300"
                    />
                    <span className="truncate">{p.name}</span>
                  </label>
                ))}
              </div>
            </div>
            <div className="space-y-1.5">
              <div className="text-xs font-semibold text-slate-700">Applicable Services</div>
              <div className="max-h-36 overflow-y-auto border border-slate-200 rounded p-2 space-y-1.5">
                {(data?.options.services || []).map((s) => (
                  <label key={s.id} className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={serviceIds.includes(s.id)}
                      onChange={() => toggleItem(serviceIds, s.id, setServiceIds)}
                      className="rounded border-slate-300"
                    />
                    <span className="truncate">{s.name}</span>
                  </label>
                ))}
              </div>
            </div>
          </div>

          <label className="flex items-center gap-2 text-sm text-slate-800 cursor-pointer">
            <input
              type="checkbox"
              checked={isActive}
              onChange={(e) => setIsActive(e.target.checked)}
              className="rounded border-slate-300"
            />
            Active (exposed to customers during validity dates)
          </label>

          <div className="pt-2 flex justify-end gap-2.5">
            <SecondaryButton onClick={() => setModalOpen(false)} disabled={saving}>
              Cancel
            </SecondaryButton>
            <PrimaryButton type="submit" disabled={saving}>
              {saving ? 'Saving...' : 'Save Offer'}
            </PrimaryButton>
          </div>
        </form>
      </Modal>

      <ConfirmDialog
        open={Boolean(confirmAction)}
        onClose={() => setConfirmAction(null)}
        onConfirm={() => void executeConfirm()}
        title={
          confirmAction?.kind === 'delete'
            ? 'Delete Offer'
            : confirmAction?.offer.isActive
            ? 'Deactivate Offer'
            : 'Activate Offer'
        }
        message={
          confirmAction?.kind === 'delete'
            ? `Delete promotional offer "${confirmAction.offer.name}"?`
            : confirmAction?.offer.isActive
            ? `Deactivating "${confirmAction.offer.name}" removes it from active customer promotions.`
            : `Activating "${confirmAction?.offer.name}" exposes it during its validity period.`
        }
        confirmLabel={
          confirmAction?.kind === 'delete'
            ? 'Delete'
            : confirmAction?.offer.isActive
            ? 'Deactivate'
            : 'Activate'
        }
        danger={confirmAction?.kind === 'delete' || Boolean(confirmAction?.offer.isActive)}
        loading={busy}
      />
    </div>
  );
}
