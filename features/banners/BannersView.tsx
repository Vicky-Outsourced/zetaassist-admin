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
import type { BannerRecord, PaginatedResponse, PublicationStatus } from '@/types';

export function BannersView() {
  const { notify } = useToast();
  const [data, setData] = useState<PaginatedResponse<BannerRecord> | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('ALL');
  const [page, setPage] = useState(1);

  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<BannerRecord | null>(null);
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [imageUrl, setImageUrl] = useState('');
  const [destination, setDestination] = useState('/');
  const [displayOrder, setDisplayOrder] = useState('1');
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [pubStatus, setPubStatus] = useState<PublicationStatus>('DRAFT');
  const [saving, setSaving] = useState(false);

  const [confirmAction, setConfirmAction] = useState<{
    banner: BannerRecord;
    kind: 'toggle' | 'delete';
  } | null>(null);
  const [busy, setBusy] = useState(false);

  const loadBanners = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const qs = new URLSearchParams({
        page: String(page),
        pageSize: '12',
        status,
        search,
      });
      const res = await apiFetch<PaginatedResponse<BannerRecord>>(
        `/api/v1/admin/banners?${qs.toString()}`
      );
      setData(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load banners.');
    } finally {
      setLoading(false);
    }
  }, [page, status, search]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void loadBanners();
    }, 0);
    return () => window.clearTimeout(timer);
  }, [loadBanners]);

  const openCreate = () => {
    const today = new Date().toISOString().slice(0, 10);
    setEditing(null);
    setTitle('');
    setDescription('');
    setImageUrl('');
    setDestination('/categories/dairy');
    setDisplayOrder(String((data?.total || 0) + 1));
    setStartDate(today);
    setEndDate(today);
    setPubStatus('DRAFT');
    setModalOpen(true);
  };

  const openEdit = (b: BannerRecord) => {
    setEditing(b);
    setTitle(b.title);
    setDescription(b.description);
    setImageUrl(b.imageUrl);
    setDestination(b.destination);
    setDisplayOrder(String(b.displayOrder));
    setStartDate(b.startDate);
    setEndDate(b.endDate);
    setPubStatus(b.status);
    setModalOpen(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!imageUrl) {
      notify('Please select or upload a banner image.', 'error');
      return;
    }
    setSaving(true);
    const payload = {
      title: title.trim(),
      description: description.trim(),
      imageUrl,
      destination: destination.trim(),
      displayOrder: Number(displayOrder) || 0,
      startDate,
      endDate,
      status: pubStatus,
    };
    try {
      if (editing) {
        await apiFetch(`/api/v1/admin/banners/${editing.id}`, {
          method: 'PATCH',
          body: JSON.stringify(payload),
        });
        notify('Banner updated.');
      } else {
        await apiFetch('/api/v1/admin/banners', {
          method: 'POST',
          body: JSON.stringify(payload),
        });
        notify('Banner created.');
      }
      setModalOpen(false);
      await loadBanners();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to save banner.', 'error');
    } finally {
      setSaving(false);
    }
  };

  const executeConfirm = async () => {
    if (!confirmAction) return;
    setBusy(true);
    try {
      if (confirmAction.kind === 'delete') {
        await apiFetch(`/api/v1/admin/banners/${confirmAction.banner.id}`, {
          method: 'DELETE',
        });
        notify('Banner removed.');
      } else {
        const nextStatus =
          confirmAction.banner.status === 'PUBLISHED' ? 'DRAFT' : 'PUBLISHED';
        await apiFetch(`/api/v1/admin/banners/${confirmAction.banner.id}`, {
          method: 'PATCH',
          body: JSON.stringify({ status: nextStatus }),
        });
        notify(nextStatus === 'PUBLISHED' ? 'Banner published.' : 'Banner unpublished.');
      }
      setConfirmAction(null);
      await loadBanners();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Action failed.', 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="Homepage & Banner Management"
        description="Manage promotional homepage banners, display order, and scheduled validity windows. Only published and currently valid banners are exposed to the customer application."
        actions={
          <PrimaryButton onClick={openCreate}>
            <Plus className="w-4 h-4" />
            Create Banner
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
          placeholder="Search banner title or destination"
        />
        <FilterSelect
          ariaLabel="Filter by publication status"
          value={status}
          onChange={(v) => {
            setStatus(v);
            setPage(1);
          }}
          options={[
            { value: 'ALL', label: 'All Statuses' },
            { value: 'PUBLISHED', label: 'Published' },
            { value: 'DRAFT', label: 'Draft' },
          ]}
        />
      </div>

      {error && <ErrorBanner message={error} onRetry={() => void loadBanners()} />}

      {loading && !data ? (
        <TableSkeleton rows={4} cols={6} />
      ) : data && data.items.length === 0 ? (
        <EmptyState
          title="No banners found"
          description="Create your first homepage banner to promote services or products."
          action={<PrimaryButton onClick={openCreate}>Create Banner</PrimaryButton>}
        />
      ) : (
        <>
          <div className="bg-white border border-slate-200 rounded-lg overflow-x-auto">
            <table className="w-full text-left border-collapse text-sm">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50/70 text-xs font-semibold text-slate-600">
                  <th className="py-3 px-4">Order</th>
                  <th className="py-3 px-4">Banner</th>
                  <th className="py-3 px-4">Destination</th>
                  <th className="py-3 px-4">Validity Schedule</th>
                  <th className="py-3 px-4">Status</th>
                  <th className="py-3 px-4 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {(data?.items || []).map((b) => (
                  <tr key={b.id} className="hover:bg-slate-50/70">
                    <td className="py-3 px-4 font-mono tabular-nums text-xs text-slate-600">
                      {b.displayOrder}
                    </td>
                    <td className="py-3 px-4">
                      <div className="flex items-center gap-3">
                        <img
                          src={b.imageUrl}
                          alt={b.title}
                          referrerPolicy="no-referrer"
                          className="w-16 h-10 rounded object-cover border border-slate-200 shrink-0"
                        />
                        <div>
                          <div className="font-medium text-slate-900">{b.title}</div>
                          <div className="text-xs text-slate-500 max-w-xs truncate">
                            {b.description}
                          </div>
                        </div>
                      </div>
                    </td>
                    <td className="py-3 px-4 font-mono text-xs text-slate-700">{b.destination}</td>
                    <td className="py-3 px-4 font-mono tabular-nums text-xs text-slate-600 whitespace-nowrap">
                      {b.startDate} → {b.endDate}
                    </td>
                    <td className="py-3 px-4">
                      <StatusText value={b.status} />
                    </td>
                    <td className="py-3 px-4 text-right whitespace-nowrap space-x-2">
                      <button
                        type="button"
                        onClick={() => openEdit(b)}
                        className="text-xs font-medium text-[#1D4ED8] hover:underline"
                      >
                        Edit
                      </button>
                      <span className="text-slate-300">·</span>
                      <button
                        type="button"
                        onClick={() => setConfirmAction({ banner: b, kind: 'toggle' })}
                        className="text-xs font-medium text-slate-700 hover:underline"
                      >
                        {b.status === 'PUBLISHED' ? 'Unpublish' : 'Publish'}
                      </button>
                      <span className="text-slate-300">·</span>
                      <button
                        type="button"
                        onClick={() => setConfirmAction({ banner: b, kind: 'delete' })}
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
        title={editing ? 'Edit Banner' : 'Create Banner'}
        maxWidth="max-w-xl"
      >
        <form onSubmit={handleSave} className="space-y-4">
          <FormField label="Banner Title" required>
            <input
              type="text"
              required
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              className={INPUT_CLASS}
            />
          </FormField>
          <FormField label="Description">
            <textarea
              rows={2}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              className={INPUT_CLASS}
            />
          </FormField>
          <MediaPickerField value={imageUrl} onChange={setImageUrl} label="Banner Image" />
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <FormField label="Destination / Action Route" required>
              <input
                type="text"
                required
                value={destination}
                onChange={(e) => setDestination(e.target.value)}
                placeholder="/categories/dairy"
                className={INPUT_CLASS}
              />
            </FormField>
            <FormField label="Display Order">
              <input
                type="number"
                min="0"
                value={displayOrder}
                onChange={(e) => setDisplayOrder(e.target.value)}
                className={INPUT_CLASS}
              />
            </FormField>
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
          <FormField label="Publication Status" required>
            <select
              value={pubStatus}
              onChange={(e) => setPubStatus(e.target.value as PublicationStatus)}
              className={INPUT_CLASS}
            >
              <option value="DRAFT">Draft (Hidden from customers)</option>
              <option value="PUBLISHED">Published</option>
            </select>
          </FormField>
          <div className="pt-2 flex justify-end gap-2.5">
            <SecondaryButton onClick={() => setModalOpen(false)} disabled={saving}>
              Cancel
            </SecondaryButton>
            <PrimaryButton type="submit" disabled={saving}>
              {saving ? 'Saving...' : 'Save Banner'}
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
            ? 'Delete Banner'
            : confirmAction?.banner.status === 'PUBLISHED'
            ? 'Unpublish Banner'
            : 'Publish Banner'
        }
        message={
          confirmAction?.kind === 'delete'
            ? `Permanently delete banner "${confirmAction.banner.title}"?`
            : confirmAction?.banner.status === 'PUBLISHED'
            ? `Unpublishing "${confirmAction.banner.title}" removes it from the customer homepage immediately.`
            : `Publishing "${confirmAction?.banner.title}" makes it live during its scheduled dates.`
        }
        confirmLabel={
          confirmAction?.kind === 'delete'
            ? 'Delete'
            : confirmAction?.banner.status === 'PUBLISHED'
            ? 'Unpublish'
            : 'Publish'
        }
        danger={confirmAction?.kind === 'delete' || confirmAction?.banner.status === 'PUBLISHED'}
        loading={busy}
      />
    </div>
  );
}
