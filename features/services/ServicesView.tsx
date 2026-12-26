'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { Plus, SearchCheck, Trash2 } from 'lucide-react';
import { apiFetch } from '@/lib/api-client';
import { useToast } from '@/components/ui/ToastProvider';
import { MultiImagePickerField } from '@/components/catalog/MultiImagePickerField';
import { ServiceDuplicateWarningPanel } from '@/components/catalog/DuplicateWarningPanel';
import {
  ConfirmDialog,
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
import type {
  PaginatedResponse,
  ServiceConfirmationMode,
  ServiceDuplicateMatch,
  ServiceRecord,
} from '@/types';

type ServiceRow = ServiceRecord & {
  categoryName: string;
  storeIds: string[];
  storeNames: string[];
  offeringCount?: number;
};

interface ServicesResponse extends PaginatedResponse<ServiceRow> {
  options: {
    categories: Array<{ id: string; name: string; isActive: boolean }>;
    stores: Array<{ id: string; name: string; code: string; isActive: boolean }>;
  };
}

interface AttributeEntry {
  key: string;
  value: string;
}

function recordToAttributeEntries(attrs?: Record<string, string>): AttributeEntry[] {
  if (!attrs) return [];
  return Object.entries(attrs).map(([key, value]) => ({ key, value: String(value) }));
}

function attributeEntriesToRecord(entries: AttributeEntry[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (const item of entries) {
    const k = item.key.trim();
    const v = item.value.trim();
    if (k && v) out[k] = v;
  }
  return out;
}

export function ServicesView() {
  const { notify } = useToast();
  const [data, setData] = useState<ServicesResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const [search, setSearch] = useState('');
  const [categoryId, setCategoryId] = useState('ALL');
  const [status, setStatus] = useState('ALL');
  const [page, setPage] = useState(1);

  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<ServiceRow | null>(null);
  const [saving, setSaving] = useState(false);

  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [imageUrls, setImageUrls] = useState<string[]>([]);
  const [catId, setCatId] = useState('');
  const [price, setPrice] = useState('');
  const [durationMinutes, setDurationMinutes] = useState('60');
  const [confirmationMode, setConfirmationMode] =
    useState<ServiceConfirmationMode>('MANUAL_REVIEW');
  const [scope, setScope] = useState('');
  const [inclusions, setInclusions] = useState<string[]>([]);
  const [exclusions, setExclusions] = useState<string[]>([]);
  const [newInclusion, setNewInclusion] = useState('');
  const [newExclusion, setNewExclusion] = useState('');
  const [conditions, setConditions] = useState('');
  const [attributeEntries, setAttributeEntries] = useState<AttributeEntry[]>([]);
  const [isAvailable, setIsAvailable] = useState(true);
  const [isActive, setIsActive] = useState(true);
  const [storeIds, setStoreIds] = useState<string[]>([]);

  const [duplicateMatches, setDuplicateMatches] = useState<ServiceDuplicateMatch[]>([]);
  const [checkingDuplicates, setCheckingDuplicates] = useState(false);

  const [confirmToggle, setConfirmToggle] = useState<ServiceRow | null>(null);
  const [toggling, setToggling] = useState(false);

  const loadServices = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const qs = new URLSearchParams({
        page: String(page),
        pageSize: '12',
        categoryId,
        status,
        search,
      });
      const res = await apiFetch<ServicesResponse>(`/api/v1/admin/services?${qs.toString()}`);
      setData(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load services.');
    } finally {
      setLoading(false);
    }
  }, [page, categoryId, status, search]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void loadServices();
    }, 0);
    return () => window.clearTimeout(timer);
  }, [loadServices]);

  const runDuplicateCheck = useCallback(async () => {
    if (name.trim().length < 2 && scope.trim().length < 4) {
      setDuplicateMatches([]);
      return;
    }
    setCheckingDuplicates(true);
    try {
      const res = await apiFetch<{ matches: ServiceDuplicateMatch[] }>(
        '/api/v1/admin/services/check-duplicates',
        {
          method: 'POST',
          body: JSON.stringify({
            name: name.trim(),
            categoryId: catId || undefined,
            scope: scope.trim(),
            inclusions,
            exclusions,
            durationMinutes: Number(durationMinutes) || undefined,
            conditions: conditions.trim() || null,
            excludeServiceId: editing?.id,
          }),
        }
      );
      setDuplicateMatches(res.matches);
    } catch {
      // Advisory only
    } finally {
      setCheckingDuplicates(false);
    }
  }, [name, catId, scope, inclusions, exclusions, durationMinutes, conditions, editing]);

  useEffect(() => {
    if (!modalOpen || (name.trim().length < 2 && scope.trim().length < 4)) return;
    const timer = window.setTimeout(() => {
      void runDuplicateCheck();
    }, 450);
    return () => window.clearTimeout(timer);
  }, [modalOpen, name, catId, scope, inclusions, exclusions, durationMinutes, conditions, runDuplicateCheck]);

  const openCreate = () => {
    setEditing(null);
    setName('');
    setDescription('');
    setImageUrls([]);
    setCatId(data?.options.categories[0]?.id || '');
    setPrice('');
    setDurationMinutes('60');
    setConfirmationMode('MANUAL_REVIEW');
    setScope('');
    setInclusions([]);
    setExclusions([]);
    setNewInclusion('');
    setNewExclusion('');
    setConditions('');
    setAttributeEntries([]);
    setIsAvailable(true);
    setIsActive(true);
    setStoreIds([]);
    setDuplicateMatches([]);
    setModalOpen(true);
  };

  const openEdit = (s: ServiceRow) => {
    const imgs =
      Array.isArray(s.imageUrls) && s.imageUrls.length > 0
        ? s.imageUrls
        : s.imageUrl
          ? [s.imageUrl]
          : [];
    setEditing(s);
    setName(s.name);
    setDescription(s.description);
    setImageUrls(imgs);
    setCatId(s.categoryId);
    setPrice(String(s.price));
    setDurationMinutes(String(s.durationMinutes));
    setConfirmationMode(s.confirmationMode);
    setScope(s.scope || '');
    setInclusions(Array.isArray(s.inclusions) ? [...s.inclusions] : []);
    setExclusions(Array.isArray(s.exclusions) ? [...s.exclusions] : []);
    setNewInclusion('');
    setNewExclusion('');
    setConditions(s.conditions || '');
    setAttributeEntries(recordToAttributeEntries(s.attributes));
    setIsAvailable(s.isAvailable);
    setIsActive(s.isActive);
    setStoreIds([...s.storeIds]);
    setDuplicateMatches([]);
    setModalOpen(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    const payload = {
      name: name.trim(),
      description: description.trim(),
      imageUrl: imageUrls[0] ?? null,
      imageUrls,
      categoryId: catId,
      price: Number(price),
      durationMinutes: Number(durationMinutes),
      confirmationMode,
      scope: scope.trim(),
      inclusions,
      exclusions,
      conditions: conditions.trim() || null,
      attributes: attributeEntriesToRecord(attributeEntries),
      isAvailable,
      isActive,
      storeIds,
    };
    try {
      if (editing) {
        await apiFetch(`/api/v1/admin/services/${editing.id}`, {
          method: 'PATCH',
          body: JSON.stringify(payload),
        });
        notify('Service updated.');
      } else {
        await apiFetch('/api/v1/admin/services', {
          method: 'POST',
          body: JSON.stringify(payload),
        });
        notify('Service created.');
      }
      setModalOpen(false);
      await loadServices();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to save service.', 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleToggle = async () => {
    if (!confirmToggle) return;
    setToggling(true);
    try {
      await apiFetch(`/api/v1/admin/services/${confirmToggle.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ isActive: !confirmToggle.isActive }),
      });
      notify(confirmToggle.isActive ? 'Service deactivated.' : 'Service activated.');
      setConfirmToggle(null);
      await loadServices();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Status update failed.', 'error');
    } finally {
      setToggling(false);
    }
  };

  const toggleStore = (id: string) => {
    setStoreIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

  const addInclusion = () => {
    const val = newInclusion.trim();
    if (!val) return;
    setInclusions((prev) => [...prev, val]);
    setNewInclusion('');
  };

  const addExclusion = () => {
    const val = newExclusion.trim();
    if (!val) return;
    setExclusions((prev) => [...prev, val]);
    setNewExclusion('');
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="Master Service Catalogue"
        description="Define canonical services with scope, inclusions, exclusions, operating conditions, multi-image galleries, booking modes, and store offering coverage."
        actions={
          <PrimaryButton onClick={openCreate}>
            <Plus className="w-4 h-4" />
            Add Service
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
          placeholder="Search service name, category, or scope"
        />
        <FilterSelect
          ariaLabel="Filter by service category"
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
          ariaLabel="Filter by service status"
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

      {error && <ErrorBanner message={error} onRetry={() => void loadServices()} />}

      {loading && !data ? (
        <TableSkeleton rows={5} cols={7} />
      ) : data && data.items.length === 0 ? (
        <EmptyState
          title="No services found"
          description="Add a new master service or clear filters."
          action={<PrimaryButton onClick={openCreate}>Add Service</PrimaryButton>}
        />
      ) : (
        <>
          <div className="bg-white border border-slate-200 rounded-lg overflow-x-auto">
            <table className="w-full text-left border-collapse text-sm">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50/70 text-xs font-semibold text-slate-600">
                  <th className="py-3 px-4">Service & Scope</th>
                  <th className="py-3 px-4">Category</th>
                  <th className="py-3 px-4 text-right">Base Price & Duration</th>
                  <th className="py-3 px-4">Confirmation Mode</th>
                  <th className="py-3 px-4">Store Offerings</th>
                  <th className="py-3 px-4">Status</th>
                  <th className="py-3 px-4 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {(data?.items || []).map((s) => (
                  <tr key={s.id} className="hover:bg-slate-50/70">
                    <td className="py-3 px-4">
                      <div className="flex items-center gap-3">
                        {s.imageUrl && (
                          <img
                            src={s.imageUrl}
                            alt={s.name}
                            referrerPolicy="no-referrer"
                            className="w-10 h-7 rounded object-cover border border-slate-200 shrink-0"
                          />
                        )}
                        <div className="min-w-0">
                          <div className="font-medium text-slate-900">{s.name}</div>
                          <div className="text-xs text-slate-500 max-w-xs truncate">
                            {s.scope || s.description}
                          </div>
                          {(s.inclusions?.length || s.exclusions?.length) ? (
                            <div className="text-[11px] text-slate-400 font-mono">
                              {s.inclusions?.length || 0} incl · {s.exclusions?.length || 0} excl
                            </div>
                          ) : null}
                        </div>
                      </div>
                    </td>
                    <td className="py-3 px-4 text-xs text-slate-700">{s.categoryName}</td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums text-xs whitespace-nowrap">
                      <div className="font-medium text-slate-900">{formatCurrency(s.price)}</div>
                      <div className="text-slate-500">{s.durationMinutes} min</div>
                    </td>
                    <td className="py-3 px-4">
                      <StatusText value={s.confirmationMode} />
                    </td>
                    <td className="py-3 px-4 text-xs">
                      <div className="font-mono tabular-nums text-slate-800">
                        {s.offeringCount ?? s.storeNames.length} store
                        {(s.offeringCount ?? s.storeNames.length) === 1 ? '' : 's'}
                      </div>
                      <div className="font-mono text-[11px] text-slate-500 truncate max-w-[150px]">
                        {s.storeNames.length > 0 ? s.storeNames.join(', ') : 'Unmapped'}
                      </div>
                    </td>
                    <td className="py-3 px-4">
                      <StatusText value={s.isActive ? 'ACTIVE' : 'INACTIVE'} />
                    </td>
                    <td className="py-3 px-4 text-right whitespace-nowrap space-x-2">
                      <button
                        type="button"
                        onClick={() => openEdit(s)}
                        className="text-xs font-medium text-[#1D4ED8] hover:underline"
                      >
                        Edit
                      </button>
                      <span className="text-slate-300">·</span>
                      <button
                        type="button"
                        onClick={() => setConfirmToggle(s)}
                        className={`text-xs font-medium hover:underline ${
                          s.isActive ? 'text-red-700' : 'text-emerald-700'
                        }`}
                      >
                        {s.isActive ? 'Deactivate' : 'Activate'}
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
        title={editing ? 'Edit Master Service' : 'Create Master Service'}
        maxWidth="max-w-3xl"
      >
        <form onSubmit={handleSave} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <FormField label="Service Name" required>
              <div className="flex gap-2">
                <input
                  type="text"
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  className={INPUT_CLASS}
                />
                <SecondaryButton
                  onClick={() => void runDuplicateCheck()}
                  disabled={checkingDuplicates || name.trim().length < 2}
                >
                  <SearchCheck className="w-3.5 h-3.5" />
                  Check Similar
                </SecondaryButton>
              </div>
            </FormField>
            <FormField label="Service Category" required>
              <select
                required
                value={catId}
                onChange={(e) => setCatId(e.target.value)}
                className={INPUT_CLASS}
              >
                <option value="">Select category...</option>
                {(data?.options.categories || []).map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </FormField>
          </div>

          <ServiceDuplicateWarningPanel
            matches={duplicateMatches}
            checking={checkingDuplicates}
          />

          <FormField label="Description" required>
            <textarea
              rows={2}
              required
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              className={INPUT_CLASS}
            />
          </FormField>

          <FormField label="Service Scope" hint="Summarize what tasks or coverage this service delivers.">
            <textarea
              rows={2}
              value={scope}
              onChange={(e) => setScope(e.target.value)}
              placeholder="e.g. Full indoor & outdoor AC unit cleaning, drain flush, and airflow check."
              className={INPUT_CLASS}
            />
          </FormField>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 p-3.5 bg-slate-50 border border-slate-200 rounded-md">
            <div className="space-y-2">
              <label className="block text-xs font-semibold text-slate-700">Inclusions</label>
              <div className="flex gap-1.5">
                <input
                  type="text"
                  value={newInclusion}
                  onChange={(e) => setNewInclusion(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      addInclusion();
                    }
                  }}
                  placeholder="Add included item"
                  className={INPUT_CLASS}
                />
                <SecondaryButton onClick={addInclusion}>Add</SecondaryButton>
              </div>
              {inclusions.length > 0 && (
                <ul className="space-y-1 text-xs">
                  {inclusions.map((item, idx) => (
                    <li
                      key={`${item}-${idx}`}
                      className="flex items-center justify-between gap-2 bg-white border border-slate-200 rounded px-2.5 py-1"
                    >
                      <span className="text-slate-800 truncate">{item}</span>
                      <button
                        type="button"
                        onClick={() => setInclusions((prev) => prev.filter((_, i) => i !== idx))}
                        className="text-slate-400 hover:text-red-700"
                        aria-label="Remove inclusion"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>

            <div className="space-y-2">
              <label className="block text-xs font-semibold text-slate-700">Exclusions</label>
              <div className="flex gap-1.5">
                <input
                  type="text"
                  value={newExclusion}
                  onChange={(e) => setNewExclusion(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      addExclusion();
                    }
                  }}
                  placeholder="Add excluded item"
                  className={INPUT_CLASS}
                />
                <SecondaryButton onClick={addExclusion}>Add</SecondaryButton>
              </div>
              {exclusions.length > 0 && (
                <ul className="space-y-1 text-xs">
                  {exclusions.map((item, idx) => (
                    <li
                      key={`${item}-${idx}`}
                      className="flex items-center justify-between gap-2 bg-white border border-slate-200 rounded px-2.5 py-1"
                    >
                      <span className="text-slate-800 truncate">{item}</span>
                      <button
                        type="button"
                        onClick={() => setExclusions((prev) => prev.filter((_, i) => i !== idx))}
                        className="text-slate-400 hover:text-red-700"
                        aria-label="Remove exclusion"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>

          <FormField label="Conditions & Requirements">
            <textarea
              rows={2}
              value={conditions}
              onChange={(e) => setConditions(e.target.value)}
              placeholder="e.g. Ladder and water supply access required at premises."
              className={INPUT_CLASS}
            />
          </FormField>

          <MultiImagePickerField
            value={imageUrls}
            onChange={setImageUrls}
            label="Service Gallery Images"
            folder="services"
          />

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <FormField label="Reference Price (₹)" required>
              <input
                type="number"
                step="0.01"
                min="1"
                required
                value={price}
                onChange={(e) => setPrice(e.target.value)}
                className={INPUT_CLASS}
              />
            </FormField>
            <FormField label="Duration (Minutes)" required>
              <input
                type="number"
                min="5"
                required
                value={durationMinutes}
                onChange={(e) => setDurationMinutes(e.target.value)}
                className={INPUT_CLASS}
              />
            </FormField>
            <FormField label="Booking Confirmation" required>
              <select
                value={confirmationMode}
                onChange={(e) => setConfirmationMode(e.target.value as ServiceConfirmationMode)}
                className={INPUT_CLASS}
              >
                <option value="MANUAL_REVIEW">Manual Admin Review</option>
                <option value="INSTANT">Instant Confirmation</option>
              </select>
            </FormField>
          </div>

          <div className="space-y-2 pt-2 border-t border-slate-200">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-slate-700">
                Service Attributes (Key / Value Metadata)
              </span>
              <button
                type="button"
                onClick={() => setAttributeEntries((prev) => [...prev, { key: '', value: '' }])}
                className="text-xs font-medium text-[#1D4ED8] hover:underline"
              >
                + Add Attribute
              </button>
            </div>
            {attributeEntries.length > 0 && (
              <div className="space-y-2">
                {attributeEntries.map((entry, idx) => (
                  <div key={idx} className="grid grid-cols-5 gap-2 items-center">
                    <input
                      type="text"
                      placeholder="Key (e.g. warrantyDays)"
                      value={entry.key}
                      onChange={(e) => {
                        const copy = [...attributeEntries];
                        copy[idx] = { ...copy[idx], key: e.target.value };
                        setAttributeEntries(copy);
                      }}
                      className={`col-span-2 ${INPUT_CLASS}`}
                    />
                    <input
                      type="text"
                      placeholder="Value (e.g. 30 Days)"
                      value={entry.value}
                      onChange={(e) => {
                        const copy = [...attributeEntries];
                        copy[idx] = { ...copy[idx], value: e.target.value };
                        setAttributeEntries(copy);
                      }}
                      className={`col-span-2 ${INPUT_CLASS}`}
                    />
                    <button
                      type="button"
                      onClick={() =>
                        setAttributeEntries((prev) => prev.filter((_, itemIdx) => itemIdx !== idx))
                      }
                      className="p-2 text-slate-500 hover:text-red-700 justify-self-center"
                      aria-label="Remove attribute"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="space-y-1.5 pt-2 border-t border-slate-200">
            <div className="text-xs font-semibold text-slate-700">
              Quick Store Availability Mirror (V1 Compatibility)
            </div>
            <div className="flex flex-wrap gap-3">
              {(data?.options.stores || []).map((st) => (
                <label
                  key={st.id}
                  className="flex items-center gap-1.5 text-xs text-slate-700 cursor-pointer"
                >
                  <input
                    type="checkbox"
                    checked={storeIds.includes(st.id)}
                    onChange={() => toggleStore(st.id)}
                    className="rounded border-slate-300"
                  />
                  {st.code} ({st.name})
                </label>
              ))}
            </div>
          </div>

          <div className="flex flex-wrap gap-5 pt-1">
            <label className="flex items-center gap-2 text-sm text-slate-700 cursor-pointer">
              <input
                type="checkbox"
                checked={isAvailable}
                onChange={(e) => setIsAvailable(e.target.checked)}
                className="rounded border-slate-300"
              />
              Available for booking
            </label>
            <label className="flex items-center gap-2 text-sm text-slate-700 cursor-pointer">
              <input
                type="checkbox"
                checked={isActive}
                onChange={(e) => setIsActive(e.target.checked)}
                className="rounded border-slate-300"
              />
              Service is Active
            </label>
          </div>

          <div className="pt-2 flex justify-end gap-2.5">
            <SecondaryButton onClick={() => setModalOpen(false)} disabled={saving}>
              Cancel
            </SecondaryButton>
            <PrimaryButton type="submit" disabled={saving}>
              {saving ? 'Saving...' : editing ? 'Save Service' : 'Create Service'}
            </PrimaryButton>
          </div>
        </form>
      </Modal>

      <ConfirmDialog
        open={Boolean(confirmToggle)}
        onClose={() => setConfirmToggle(null)}
        onConfirm={() => void handleToggle()}
        title={confirmToggle?.isActive ? 'Deactivate Service' : 'Activate Service'}
        message={
          confirmToggle?.isActive
            ? `Deactivating "${confirmToggle.name}" prevents new customer bookings for this service.`
            : `Activating "${confirmToggle?.name}" restores it to customer-facing service APIs.`
        }
        confirmLabel={confirmToggle?.isActive ? 'Deactivate' : 'Activate'}
        danger={Boolean(confirmToggle?.isActive)}
        loading={toggling}
      />
    </div>
  );
}
