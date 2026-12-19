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
import type { PaginatedResponse, ProductCategoryRecord } from '@/types';

type CategoryRow = ProductCategoryRecord & {
  productCount?: number;
  serviceCount?: number;
};

export function CategoriesView({ kind }: { kind: 'product' | 'service' }) {
  const { notify } = useToast();
  const isProduct = kind === 'product';
  const endpoint = isProduct
    ? '/api/v1/admin/product-categories'
    : '/api/v1/admin/service-categories';

  const [data, setData] = useState<PaginatedResponse<CategoryRow> | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('ALL');
  const [page, setPage] = useState(1);

  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<CategoryRow | null>(null);
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [imageUrl, setImageUrl] = useState('');
  const [displayOrder, setDisplayOrder] = useState('0');
  const [isActive, setIsActive] = useState(true);
  const [saving, setSaving] = useState(false);

  const [confirmToggle, setConfirmToggle] = useState<CategoryRow | null>(null);
  const [toggling, setToggling] = useState(false);

  const loadCategories = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const qs = new URLSearchParams({
        page: String(page),
        pageSize: '15',
        status,
        search,
      });
      const res = await apiFetch<PaginatedResponse<CategoryRow>>(`${endpoint}?${qs.toString()}`);
      setData(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load categories.');
    } finally {
      setLoading(false);
    }
  }, [endpoint, page, status, search]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void loadCategories();
    }, 0);
    return () => window.clearTimeout(timer);
  }, [loadCategories]);

  const openCreate = () => {
    setEditing(null);
    setName('');
    setDescription('');
    setImageUrl('');
    setDisplayOrder(String((data?.total || 0) + 1));
    setIsActive(true);
    setModalOpen(true);
  };

  const openEdit = (cat: CategoryRow) => {
    setEditing(cat);
    setName(cat.name);
    setDescription(cat.description);
    setImageUrl(cat.imageUrl || '');
    setDisplayOrder(String(cat.displayOrder));
    setIsActive(cat.isActive);
    setModalOpen(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    const payload = {
      name: name.trim(),
      description: description.trim(),
      imageUrl: imageUrl || null,
      displayOrder: Number(displayOrder) || 0,
      isActive,
    };
    try {
      if (editing) {
        await apiFetch(`${endpoint}/${editing.id}`, {
          method: 'PATCH',
          body: JSON.stringify(payload),
        });
        notify('Category updated.');
      } else {
        await apiFetch(endpoint, {
          method: 'POST',
          body: JSON.stringify(payload),
        });
        notify('Category created.');
      }
      setModalOpen(false);
      await loadCategories();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to save category.', 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleToggle = async () => {
    if (!confirmToggle) return;
    setToggling(true);
    try {
      await apiFetch(`${endpoint}/${confirmToggle.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ isActive: !confirmToggle.isActive }),
      });
      notify(confirmToggle.isActive ? 'Category deactivated.' : 'Category activated.');
      setConfirmToggle(null);
      await loadCategories();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Status toggle failed.', 'error');
    } finally {
      setToggling(false);
    }
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title={isProduct ? 'Product Category Management' : 'Service Category Management'}
        description={
          isProduct
            ? 'Organize customer-facing product categories, display order, imagery, and active visibility.'
            : 'Organize customer-facing service categories, display order, imagery, and active visibility.'
        }
        actions={
          <PrimaryButton onClick={openCreate}>
            <Plus className="w-4 h-4" />
            Add Category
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
          placeholder="Search category name or description"
        />
        <FilterSelect
          ariaLabel="Filter by category status"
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

      {error && <ErrorBanner message={error} onRetry={() => void loadCategories()} />}

      {loading && !data ? (
        <TableSkeleton rows={5} cols={5} />
      ) : data && data.items.length === 0 ? (
        <EmptyState
          title="No categories found"
          description="Add a category to organize catalogue items."
          action={<PrimaryButton onClick={openCreate}>Add Category</PrimaryButton>}
        />
      ) : (
        <>
          <div className="bg-white border border-slate-200 rounded-lg overflow-x-auto">
            <table className="w-full text-left border-collapse text-sm">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50/70 text-xs font-semibold text-slate-600">
                  <th className="py-3 px-4">Order</th>
                  <th className="py-3 px-4">Category</th>
                  <th className="py-3 px-4">Description</th>
                  <th className="py-3 px-4 text-right">{isProduct ? 'Products' : 'Services'}</th>
                  <th className="py-3 px-4">Status</th>
                  <th className="py-3 px-4 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {(data?.items || []).map((cat) => (
                  <tr key={cat.id} className="hover:bg-slate-50/70">
                    <td className="py-3 px-4 font-mono tabular-nums text-xs text-slate-600">
                      {cat.displayOrder}
                    </td>
                    <td className="py-3 px-4">
                      <div className="flex items-center gap-3">
                        {cat.imageUrl && (
                          <img
                            src={cat.imageUrl}
                            alt={cat.name}
                            referrerPolicy="no-referrer"
                            className="w-10 h-7 rounded object-cover border border-slate-200 shrink-0"
                          />
                        )}
                        <span className="font-medium text-slate-900">{cat.name}</span>
                      </div>
                    </td>
                    <td className="py-3 px-4 text-xs text-slate-600 max-w-md">
                      <p className="line-clamp-2">{cat.description || '—'}</p>
                    </td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-700">
                      {isProduct ? cat.productCount ?? 0 : cat.serviceCount ?? 0}
                    </td>
                    <td className="py-3 px-4">
                      <StatusText value={cat.isActive ? 'ACTIVE' : 'INACTIVE'} />
                    </td>
                    <td className="py-3 px-4 text-right whitespace-nowrap space-x-2">
                      <button
                        type="button"
                        onClick={() => openEdit(cat)}
                        className="text-xs font-medium text-[#1D4ED8] hover:underline"
                      >
                        Edit
                      </button>
                      <span className="text-slate-300">·</span>
                      <button
                        type="button"
                        onClick={() => setConfirmToggle(cat)}
                        className={`text-xs font-medium hover:underline ${
                          cat.isActive ? 'text-red-700' : 'text-emerald-700'
                        }`}
                      >
                        {cat.isActive ? 'Deactivate' : 'Activate'}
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
        title={editing ? 'Edit Category' : 'Create Category'}
      >
        <form onSubmit={handleSave} className="space-y-4">
          <FormField label="Category Name" required>
            <input
              type="text"
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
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
          <MediaPickerField value={imageUrl} onChange={setImageUrl} label="Category Image" />
          <div className="grid grid-cols-2 gap-3">
            <FormField label="Display Order">
              <input
                type="number"
                min="0"
                value={displayOrder}
                onChange={(e) => setDisplayOrder(e.target.value)}
                className={INPUT_CLASS}
              />
            </FormField>
            <div className="flex items-end pb-2">
              <label className="flex items-center gap-2 text-sm text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={isActive}
                  onChange={(e) => setIsActive(e.target.checked)}
                  className="rounded border-slate-300"
                />
                Active (visible to customers)
              </label>
            </div>
          </div>
          <div className="pt-2 flex justify-end gap-2.5">
            <SecondaryButton onClick={() => setModalOpen(false)} disabled={saving}>
              Cancel
            </SecondaryButton>
            <PrimaryButton type="submit" disabled={saving}>
              {saving ? 'Saving...' : 'Save Category'}
            </PrimaryButton>
          </div>
        </form>
      </Modal>

      <ConfirmDialog
        open={Boolean(confirmToggle)}
        onClose={() => setConfirmToggle(null)}
        onConfirm={() => void handleToggle()}
        title={confirmToggle?.isActive ? 'Deactivate Category' : 'Activate Category'}
        message={
          confirmToggle?.isActive
            ? `Deactivating "${confirmToggle.name}" hides it from customer-facing APIs while preserving existing relationships.`
            : `Activating "${confirmToggle?.name}" makes it eligible for customer-facing catalogue APIs.`
        }
        confirmLabel={confirmToggle?.isActive ? 'Deactivate' : 'Activate'}
        danger={Boolean(confirmToggle?.isActive)}
        loading={toggling}
      />
    </div>
  );
}
