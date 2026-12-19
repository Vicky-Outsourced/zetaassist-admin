'use client';

import React, { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { AlertTriangle, Plus, QrCode } from 'lucide-react';
import { apiFetch } from '@/lib/api-client';
import { useToast } from '@/components/ui/ToastProvider';
import { extractQrIdentifierFromInput, formatStoreQrUrl } from '@/lib/services/store-qr';
import {
  ConfirmDialog,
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
} from '@/components/ui/Primitives';
import type { PaginatedResponse, StoreLifecycleStatus, StoreRecord } from '@/types';

interface StoresResponse extends PaginatedResponse<StoreRecord> {
  catalogOptions: {
    products: Array<{ id: string; name: string; isActive: boolean }>;
    services: Array<{ id: string; name: string; isActive: boolean }>;
  };
}

interface StoreFormState {
  name: string;
  code: string;
  branchIdentifier: string;
  ownerContactName: string;
  phone: string;
  email: string;
  address: string;
  latitude: string;
  longitude: string;
  storeType: string;
  registrationType: string;
  registrationNumber: string;
  qrInput: string;
  description: string;
  status: StoreLifecycleStatus;
  statusReason: string;
}

const EMPTY_FORM: StoreFormState = {
  name: '',
  code: '',
  branchIdentifier: '',
  ownerContactName: '',
  phone: '',
  email: '',
  address: '',
  latitude: '12.9716',
  longitude: '77.5946',
  storeType: 'Neighbourhood Hub',
  registrationType: '',
  registrationNumber: '',
  qrInput: '',
  description: '',
  status: 'DRAFT',
  statusReason: '',
};

export function StoresView() {
  const { notify } = useToast();
  const [data, setData] = useState<StoresResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('ALL');
  const [page, setPage] = useState(1);

  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<StoreRecord | null>(null);
  const [form, setForm] = useState<StoreFormState>(EMPTY_FORM);
  const [formError, setFormError] = useState('');
  const [saving, setSaving] = useState(false);

  const [assignStore, setAssignStore] = useState<StoreRecord | null>(null);
  const [selectedProductIds, setSelectedProductIds] = useState<string[]>([]);
  const [selectedServiceIds, setSelectedServiceIds] = useState<string[]>([]);
  const [savingAssign, setSavingAssign] = useState(false);

  const [confirmToggle, setConfirmToggle] = useState<StoreRecord | null>(null);
  const [toggling, setToggling] = useState(false);

  const loadStores = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const qs = new URLSearchParams({
        page: String(page),
        pageSize: '12',
        status,
        search,
      });
      const res = await apiFetch<StoresResponse>(`/api/v1/admin/stores?${qs.toString()}`);
      setData(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load stores.');
    } finally {
      setLoading(false);
    }
  }, [page, status, search]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void loadStores();
    }, 0);
    return () => window.clearTimeout(timer);
  }, [loadStores]);

  const openCreate = () => {
    setEditing(null);
    setForm(EMPTY_FORM);
    setFormError('');
    setModalOpen(true);
  };

  const openEdit = (st: StoreRecord) => {
    setEditing(st);
    setForm({
      name: st.name,
      code: st.code,
      branchIdentifier: st.branchIdentifier,
      ownerContactName: st.ownerContactName,
      phone: st.phone,
      email: st.email,
      address: st.address,
      latitude: String(st.latitude),
      longitude: String(st.longitude),
      storeType: st.storeType,
      registrationType: st.registrationType || '',
      registrationNumber: st.registrationNumber || '',
      qrInput: st.qrIdentifier ? formatStoreQrUrl(st.qrIdentifier) : '',
      description: st.description,
      status: st.status,
      statusReason: st.statusReason || '',
    });
    setFormError('');
    setModalOpen(true);
  };

  const openAssignments = (st: StoreRecord) => {
    setAssignStore(st);
    setSelectedProductIds([...st.productIds]);
    setSelectedServiceIds([...st.serviceIds]);
  };

  const parsedQrDraft = form.qrInput.trim()
    ? extractQrIdentifierFromInput(form.qrInput)
    : null;

  const isReplacingExistingQr = Boolean(
    editing?.qrIdentifier &&
      parsedQrDraft?.valid &&
      parsedQrDraft.identifier !== editing.qrIdentifier
  );

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError('');

    let qrIdentifier: string | null = null;
    if (form.qrInput.trim()) {
      const parsed = extractQrIdentifierFromInput(form.qrInput);
      if (!parsed.valid) {
        setFormError(parsed.error);
        return;
      }
      qrIdentifier = parsed.identifier;
    }

    setSaving(true);
    const payload = {
      name: form.name,
      code: form.code,
      branchIdentifier: form.branchIdentifier,
      ownerContactName: form.ownerContactName,
      phone: form.phone,
      email: form.email,
      address: form.address,
      latitude: Number(form.latitude),
      longitude: Number(form.longitude),
      storeType: form.storeType,
      registrationType: form.registrationType.trim() || null,
      registrationNumber: form.registrationNumber.trim() || null,
      description: form.description,
      qrIdentifier,
      status: editing ? form.status : 'DRAFT',
      statusReason: form.statusReason.trim() || null,
    };

    try {
      if (editing) {
        await apiFetch(`/api/v1/admin/stores/${editing.id}`, {
          method: 'PATCH',
          body: JSON.stringify(payload),
        });
        notify('Store updated.');
      } else {
        await apiFetch('/api/v1/admin/stores', {
          method: 'POST',
          body: JSON.stringify(payload),
        });
        notify('Store created in DRAFT status.');
      }
      setModalOpen(false);
      await loadStores();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to save store.';
      setFormError(msg);
      notify(msg, 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleSaveAssignments = async () => {
    if (!assignStore) return;
    setSavingAssign(true);
    try {
      await apiFetch(`/api/v1/admin/stores/${assignStore.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          productIds: selectedProductIds,
          serviceIds: selectedServiceIds,
        }),
      });
      notify('Store product & service availability updated.');
      setAssignStore(null);
      await loadStores();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to update assignments.', 'error');
    } finally {
      setSavingAssign(false);
    }
  };

  const handleToggle = async () => {
    if (!confirmToggle) return;
    setToggling(true);
    const targetStatus: StoreLifecycleStatus =
      confirmToggle.status === 'ACTIVE' ? 'INACTIVE' : 'ACTIVE';
    try {
      await apiFetch(`/api/v1/admin/stores/${confirmToggle.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ status: targetStatus }),
      });
      notify(targetStatus === 'ACTIVE' ? 'Store activated.' : 'Store deactivated.');
      setConfirmToggle(null);
      await loadStores();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Status update failed.', 'error');
    } finally {
      setToggling(false);
    }
  };

  const toggleId = (list: string[], id: string, setter: (v: string[]) => void) => {
    if (list.includes(id)) setter(list.filter((x) => x !== id));
    else setter([...list, id]);
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="Store Management"
        description="Manage physical operating hubs, pre-generated QR mappings, and product/service availability assignments. Store assignments control availability only; pricing and inventory remain global."
        actions={
          <>
            <Link
              href="/stores/onboarding"
              className="inline-flex items-center justify-center gap-2 px-3.5 py-2 text-sm font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-md transition-colors whitespace-nowrap shrink-0"
            >
              <QrCode className="w-4 h-4" />
              Onboard Store
            </Link>
            <PrimaryButton onClick={openCreate}>
              <Plus className="w-4 h-4" />
              Add Store
            </PrimaryButton>
          </>
        }
      />

      <div className="flex flex-wrap items-center gap-3">
        <SearchInput
          value={search}
          onChange={(v) => {
            setSearch(v);
            setPage(1);
          }}
          placeholder="Search store, code, branch, owner, or QR ID"
        />
        <FilterSelect
          ariaLabel="Filter by store status"
          value={status}
          onChange={(v) => {
            setStatus(v);
            setPage(1);
          }}
          options={[
            { value: 'ALL', label: 'All Statuses' },
            { value: 'DRAFT', label: 'Draft' },
            { value: 'ACTIVE', label: 'Active' },
            { value: 'TEMPORARILY_DISABLED', label: 'Temporarily Disabled' },
            { value: 'INACTIVE', label: 'Inactive' },
          ]}
        />
      </div>

      {error && <ErrorBanner message={error} onRetry={() => void loadStores()} />}

      {loading && !data ? (
        <TableSkeleton rows={5} cols={7} />
      ) : data && data.items.length === 0 ? (
        <EmptyState
          title="No stores found"
          description="Onboard a store with its pre-generated QR code or create a draft store location."
          action={
            <div className="flex items-center gap-2.5">
              <Link
                href="/stores/onboarding"
                className="inline-flex items-center justify-center gap-2 px-3.5 py-2 text-sm font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-md transition-colors"
              >
                <QrCode className="w-4 h-4" />
                Onboard Store
              </Link>
              <PrimaryButton onClick={openCreate}>Add Store</PrimaryButton>
            </div>
          }
        />
      ) : (
        <>
          <div className="bg-white border border-slate-200 rounded-lg overflow-x-auto">
            <table className="w-full text-left border-collapse text-sm">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50/70 text-xs font-semibold text-slate-600">
                  <th className="py-3 px-4">Store & Code</th>
                  <th className="py-3 px-4">Branch & Owner</th>
                  <th className="py-3 px-4">Contact</th>
                  <th className="py-3 px-4">QR Mapping</th>
                  <th className="py-3 px-4 text-right">Assigned Items</th>
                  <th className="py-3 px-4">Status</th>
                  <th className="py-3 px-4 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {(data?.items || []).map((st) => (
                  <tr key={st.id} className="hover:bg-slate-50/70">
                    <td className="py-3 px-4">
                      <Link
                        href={`/stores/${st.id}`}
                        className="font-medium text-slate-900 hover:text-[#1D4ED8] hover:underline"
                      >
                        {st.name}
                      </Link>
                      <div className="text-xs font-mono text-slate-500 mt-0.5">
                        {st.code}
                        {st.storeType ? ` · ${st.storeType}` : ''}
                      </div>
                    </td>
                    <td className="py-3 px-4 text-xs">
                      <div className="text-slate-800">{st.branchIdentifier || '—'}</div>
                      <div className="text-slate-500">{st.ownerContactName || '—'}</div>
                    </td>
                    <td className="py-3 px-4 text-xs">
                      <div className="font-mono text-slate-800">{st.phone}</div>
                      <div className="text-slate-500">{st.email}</div>
                    </td>
                    <td className="py-3 px-4 text-xs">
                      {st.qrIdentifier ? (
                        <div>
                          <span className="font-mono text-slate-900">{st.qrIdentifier}</span>
                          <div className="text-[11px] font-mono text-slate-500 truncate max-w-[180px]">
                            {formatStoreQrUrl(st.qrIdentifier)}
                          </div>
                        </div>
                      ) : (
                        <span className="text-slate-400">Unassigned</span>
                      )}
                    </td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums text-xs text-slate-700 whitespace-nowrap">
                      {st.productIds.length} products · {st.serviceIds.length} services
                    </td>
                    <td className="py-3 px-4">
                      <StatusText value={st.status} />
                    </td>
                    <td className="py-3 px-4 text-right whitespace-nowrap space-x-2">
                      <Link
                        href={`/stores/${st.id}`}
                        className="text-xs font-medium text-slate-700 hover:text-[#1D4ED8] hover:underline"
                      >
                        View
                      </Link>
                      <span className="text-slate-300">·</span>
                      <button
                        type="button"
                        onClick={() => openAssignments(st)}
                        className="text-xs font-medium text-[#1D4ED8] hover:underline"
                      >
                        Assignments
                      </button>
                      <span className="text-slate-300">·</span>
                      <button
                        type="button"
                        onClick={() => openEdit(st)}
                        className="text-xs font-medium text-slate-700 hover:underline"
                      >
                        Edit
                      </button>
                      {st.status !== 'DRAFT' && (
                        <>
                          <span className="text-slate-300">·</span>
                          <button
                            type="button"
                            onClick={() => setConfirmToggle(st)}
                            className={`text-xs font-medium hover:underline ${
                              st.status === 'ACTIVE' ? 'text-red-700' : 'text-emerald-700'
                            }`}
                          >
                            {st.status === 'ACTIVE' ? 'Deactivate' : 'Activate'}
                          </button>
                        </>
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

      {/* Store Create/Edit Modal */}
      <Modal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title={editing ? 'Edit Store' : 'Create Draft Store'}
        maxWidth="max-w-2xl"
      >
        <form onSubmit={handleSubmit} className="space-y-4">
          {formError && <ErrorBanner message={formError} />}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <FormField label="Store Name" required>
              <input
                type="text"
                required
                value={form.name}
                onChange={(e) => setForm({ ...form, name: e.target.value })}
                className={INPUT_CLASS}
              />
            </FormField>
            <FormField label="Unique Store Code" required>
              <input
                type="text"
                required
                value={form.code}
                onChange={(e) => setForm({ ...form, code: e.target.value.toUpperCase() })}
                placeholder="e.g. BLR-HSR-04"
                className={INPUT_CLASS}
              />
            </FormField>
            <FormField label="Branch / Area Identifier">
              <input
                type="text"
                value={form.branchIdentifier}
                onChange={(e) => setForm({ ...form, branchIdentifier: e.target.value })}
                placeholder="e.g. HSR Layout Sector 2"
                className={INPUT_CLASS}
              />
            </FormField>
            <FormField label="Owner / Manager Name">
              <input
                type="text"
                value={form.ownerContactName}
                onChange={(e) => setForm({ ...form, ownerContactName: e.target.value })}
                className={INPUT_CLASS}
              />
            </FormField>
            <FormField label="Contact Number" required>
              <input
                type="text"
                required
                value={form.phone}
                onChange={(e) => setForm({ ...form, phone: e.target.value })}
                className={INPUT_CLASS}
              />
            </FormField>
            <FormField label="Email Address" required>
              <input
                type="email"
                required
                value={form.email}
                onChange={(e) => setForm({ ...form, email: e.target.value })}
                className={INPUT_CLASS}
              />
            </FormField>
          </div>

          <FormField label="Street Address" required>
            <input
              type="text"
              required
              value={form.address}
              onChange={(e) => setForm({ ...form, address: e.target.value })}
              className={INPUT_CLASS}
            />
          </FormField>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <FormField label="Latitude" required>
              <input
                type="number"
                step="0.0001"
                required
                value={form.latitude}
                onChange={(e) => setForm({ ...form, latitude: e.target.value })}
                className={INPUT_CLASS}
              />
            </FormField>
            <FormField label="Longitude" required>
              <input
                type="number"
                step="0.0001"
                required
                value={form.longitude}
                onChange={(e) => setForm({ ...form, longitude: e.target.value })}
                className={INPUT_CLASS}
              />
            </FormField>
            <FormField label="Store Type">
              <input
                type="text"
                value={form.storeType}
                onChange={(e) => setForm({ ...form, storeType: e.target.value })}
                placeholder="e.g. Neighbourhood Hub"
                className={INPUT_CLASS}
              />
            </FormField>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <FormField label="Registration Type (Optional)">
              <input
                type="text"
                value={form.registrationType}
                onChange={(e) => setForm({ ...form, registrationType: e.target.value })}
                placeholder="e.g. GSTIN, FSSAI, Shop Act"
                className={INPUT_CLASS}
              />
            </FormField>
            <FormField label="Registration Number (Optional)">
              <input
                type="text"
                value={form.registrationNumber}
                onChange={(e) => setForm({ ...form, registrationNumber: e.target.value })}
                className={INPUT_CLASS}
              />
            </FormField>
          </div>

          <FormField
            label="Pre-Generated QR URL or Identifier (Optional)"
            hint="Accepts https://zetaassist.in/store/{identifier} or the identifier alone. For camera QR scanning, use Store Onboarding or Store Details."
          >
            <input
              type="text"
              value={form.qrInput}
              onChange={(e) => setForm({ ...form, qrInput: e.target.value })}
              placeholder="https://zetaassist.in/store/k3FmuC7bhKud7WZ"
              className={`${INPUT_CLASS} font-mono`}
            />
          </FormField>

          {isReplacingExistingQr && (
            <div className="flex items-start gap-2.5 p-3 bg-amber-50 border border-amber-200 rounded-md text-xs text-amber-900">
              <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
              <span>
                Changing this QR identifier replaces{' '}
                <strong className="font-mono">{editing?.qrIdentifier}</strong>. The previous printed
                QR URL will no longer map to this store.
              </span>
            </div>
          )}

          <FormField label="Description">
            <textarea
              rows={2}
              value={form.description}
              onChange={(e) => setForm({ ...form, description: e.target.value })}
              className={INPUT_CLASS}
            />
          </FormField>

          {!editing ? (
            <div className="p-3 bg-slate-50 border border-slate-200 rounded-md text-xs text-slate-700">
              New stores start in <strong className="text-slate-900">DRAFT</strong> status
              (inactive on the customer storefront) until onboarding configuration is finalized.
            </div>
          ) : editing.status === 'DRAFT' ? (
            <div className="p-3 bg-slate-50 border border-slate-200 rounded-md text-xs text-slate-700">
              Current lifecycle status: <strong className="text-slate-900">DRAFT</strong>. Draft
              stores remain inactive on the storefront until onboarding activation is completed.
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <FormField label="Lifecycle Status">
                <select
                  aria-label="Store lifecycle status"
                  value={form.status}
                  onChange={(e) =>
                    setForm({ ...form, status: e.target.value as StoreLifecycleStatus })
                  }
                  className={INPUT_CLASS}
                >
                  <option value="ACTIVE">Active (Storefront Visible)</option>
                  <option value="TEMPORARILY_DISABLED">Temporarily Disabled</option>
                  <option value="INACTIVE">Inactive</option>
                </select>
              </FormField>
              <FormField label="Status Reason (Optional)">
                <input
                  type="text"
                  value={form.statusReason}
                  onChange={(e) => setForm({ ...form, statusReason: e.target.value })}
                  placeholder="Optional operational note"
                  className={INPUT_CLASS}
                />
              </FormField>
            </div>
          )}

          <div className="pt-2 flex justify-end gap-2.5">
            <SecondaryButton onClick={() => setModalOpen(false)} disabled={saving}>
              Cancel
            </SecondaryButton>
            <PrimaryButton type="submit" disabled={saving}>
              {saving ? 'Saving...' : editing ? 'Save Store' : 'Create Draft Store'}
            </PrimaryButton>
          </div>
        </form>
      </Modal>

      {/* Store Product & Service Assignments Drawer */}
      <SlideOver
        open={Boolean(assignStore)}
        onClose={() => setAssignStore(null)}
        title={`Availability Assignments · ${assignStore?.code || ''}`}
        subtitle="Assignments control store availability only. Pricing and inventory stay global."
      >
        {assignStore && (
          <div className="space-y-6">
            <div className="space-y-2">
              <h3 className="text-xs font-semibold text-slate-800">
                Assigned Products ({selectedProductIds.length})
              </h3>
              <div className="divide-y divide-slate-200 border border-slate-200 rounded-md max-h-64 overflow-y-auto">
                {(data?.catalogOptions.products || []).map((p) => (
                  <label
                    key={p.id}
                    className="flex items-center justify-between px-3 py-2.5 text-sm hover:bg-slate-50 cursor-pointer"
                  >
                    <div className="flex items-center gap-2.5">
                      <input
                        type="checkbox"
                        checked={selectedProductIds.includes(p.id)}
                        onChange={() =>
                          toggleId(selectedProductIds, p.id, setSelectedProductIds)
                        }
                        className="rounded border-slate-300"
                      />
                      <span className="text-slate-900">{p.name}</span>
                    </div>
                    <StatusText value={p.isActive ? 'ACTIVE' : 'INACTIVE'} />
                  </label>
                ))}
              </div>
            </div>

            <div className="space-y-2">
              <h3 className="text-xs font-semibold text-slate-800">
                Assigned Services ({selectedServiceIds.length})
              </h3>
              <div className="divide-y divide-slate-200 border border-slate-200 rounded-md max-h-64 overflow-y-auto">
                {(data?.catalogOptions.services || []).map((s) => (
                  <label
                    key={s.id}
                    className="flex items-center justify-between px-3 py-2.5 text-sm hover:bg-slate-50 cursor-pointer"
                  >
                    <div className="flex items-center gap-2.5">
                      <input
                        type="checkbox"
                        checked={selectedServiceIds.includes(s.id)}
                        onChange={() =>
                          toggleId(selectedServiceIds, s.id, setSelectedServiceIds)
                        }
                        className="rounded border-slate-300"
                      />
                      <span className="text-slate-900">{s.name}</span>
                    </div>
                    <StatusText value={s.isActive ? 'ACTIVE' : 'INACTIVE'} />
                  </label>
                ))}
              </div>
            </div>

            <div className="flex justify-end gap-2.5 pt-2">
              <SecondaryButton onClick={() => setAssignStore(null)} disabled={savingAssign}>
                Cancel
              </SecondaryButton>
              <PrimaryButton onClick={() => void handleSaveAssignments()} disabled={savingAssign}>
                {savingAssign ? 'Saving Assignments...' : 'Save Store Assignments'}
              </PrimaryButton>
            </div>
          </div>
        )}
      </SlideOver>

      <ConfirmDialog
        open={Boolean(confirmToggle)}
        onClose={() => setConfirmToggle(null)}
        onConfirm={() => void handleToggle()}
        title={confirmToggle?.status === 'ACTIVE' ? 'Deactivate Store' : 'Activate Store'}
        message={
          confirmToggle?.status === 'ACTIVE'
            ? `Deactivating ${confirmToggle.name} removes it from active customer-facing locations immediately.`
            : `Activating ${confirmToggle?.name} restores it as an active operating location.`
        }
        confirmLabel={confirmToggle?.status === 'ACTIVE' ? 'Deactivate' : 'Activate'}
        danger={confirmToggle?.status === 'ACTIVE'}
        loading={toggling}
      />
    </div>
  );
}
