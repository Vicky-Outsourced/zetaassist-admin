'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { AlertTriangle, Plus, SearchCheck, Trash2 } from 'lucide-react';
import { apiFetch } from '@/lib/api-client';
import { useToast } from '@/components/ui/ToastProvider';
import { MultiImagePickerField } from '@/components/catalog/MultiImagePickerField';
import { ProductDuplicateWarningPanel } from '@/components/catalog/DuplicateWarningPanel';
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
  ProductDuplicateMatch,
  ProductRecord,
  ProductUnitType,
} from '@/types';

type ProductRow = ProductRecord & {
  categoryName: string;
  storeIds: string[];
  storeNames: string[];
  offeringCount?: number;
  mrpBlockedOfferingCount?: number;
};

interface ProductsResponse extends PaginatedResponse<ProductRow> {
  options: {
    categories: Array<{ id: string; name: string; isActive: boolean }>;
    stores: Array<{ id: string; name: string; code: string; isActive: boolean }>;
    brands?: string[];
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

export function ProductsView() {
  const { notify } = useToast();
  const [data, setData] = useState<ProductsResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [mrpWarningBanner, setMrpWarningBanner] = useState('');

  const [search, setSearch] = useState('');
  const [categoryId, setCategoryId] = useState('ALL');
  const [status, setStatus] = useState('ALL');
  const [mrpApplicableFilter, setMrpApplicableFilter] = useState('ALL');
  const [brandFilter, setBrandFilter] = useState('ALL');
  const [page, setPage] = useState(1);

  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<ProductRow | null>(null);
  const [saving, setSaving] = useState(false);

  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [imageUrls, setImageUrls] = useState<string[]>([]);
  const [catId, setCatId] = useState('');
  const [price, setPrice] = useState('');
  const [unitType, setUnitType] = useState<ProductUnitType>('FIXED_UNIT');
  const [unitLabel, setUnitLabel] = useState('1 Unit');
  const [quantityStep, setQuantityStep] = useState('1');
  const [brand, setBrand] = useState('');
  const [variant, setVariant] = useState('');
  const [packSize, setPackSize] = useState('');
  const [mrpApplicable, setMrpApplicable] = useState(false);
  const [mrpValue, setMrpValue] = useState('');
  const [attributeEntries, setAttributeEntries] = useState<AttributeEntry[]>([]);
  const [isAvailable, setIsAvailable] = useState(true);
  const [isActive, setIsActive] = useState(true);
  const [isPerishable, setIsPerishable] = useState(false);
  const [trackInventory, setTrackInventory] = useState(false);
  const [stockQuantity, setStockQuantity] = useState('0');
  const [lowStockThreshold, setLowStockThreshold] = useState('10');
  const [storeIds, setStoreIds] = useState<string[]>([]);

  const [duplicateMatches, setDuplicateMatches] = useState<ProductDuplicateMatch[]>([]);
  const [checkingDuplicates, setCheckingDuplicates] = useState(false);

  const [confirmToggle, setConfirmToggle] = useState<ProductRow | null>(null);
  const [toggling, setToggling] = useState(false);

  const loadProducts = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const qs = new URLSearchParams({
        page: String(page),
        pageSize: '12',
        categoryId,
        status,
        mrpApplicable: mrpApplicableFilter,
        brand: brandFilter,
        search,
      });
      const res = await apiFetch<ProductsResponse>(`/api/v1/admin/products?${qs.toString()}`);
      setData(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load products.');
    } finally {
      setLoading(false);
    }
  }, [page, categoryId, status, mrpApplicableFilter, brandFilter, search]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void loadProducts();
    }, 0);
    return () => window.clearTimeout(timer);
  }, [loadProducts]);

  const runDuplicateCheck = useCallback(async () => {
    if (name.trim().length < 2) {
      setDuplicateMatches([]);
      return;
    }
    setCheckingDuplicates(true);
    try {
      const res = await apiFetch<{ matches: ProductDuplicateMatch[] }>(
        '/api/v1/admin/products/check-duplicates',
        {
          method: 'POST',
          body: JSON.stringify({
            name: name.trim(),
            categoryId: catId || undefined,
            brand: brand.trim(),
            variant: variant.trim(),
            unitLabel: unitLabel.trim(),
            packSize: packSize.trim(),
            mrpValue: mrpApplicable && mrpValue ? Number(mrpValue) : null,
            excludeProductId: editing?.id,
          }),
        }
      );
      setDuplicateMatches(res.matches);
    } catch {
      // Advisory only — do not block form workflow on check errors
    } finally {
      setCheckingDuplicates(false);
    }
  }, [name, catId, brand, variant, unitLabel, packSize, mrpApplicable, mrpValue, editing]);

  useEffect(() => {
    if (!modalOpen || name.trim().length < 2) return;
    const timer = window.setTimeout(() => {
      void runDuplicateCheck();
    }, 450);
    return () => window.clearTimeout(timer);
  }, [modalOpen, name, catId, brand, variant, unitLabel, packSize, mrpApplicable, mrpValue, runDuplicateCheck]);

  const openCreate = () => {
    setEditing(null);
    setName('');
    setDescription('');
    setImageUrls([]);
    setCatId(data?.options.categories[0]?.id || '');
    setPrice('');
    setUnitType('FIXED_UNIT');
    setUnitLabel('1 Pack');
    setQuantityStep('1');
    setBrand('');
    setVariant('');
    setPackSize('1 Pack');
    setMrpApplicable(false);
    setMrpValue('');
    setAttributeEntries([]);
    setIsAvailable(true);
    setIsActive(true);
    setIsPerishable(false);
    setTrackInventory(true);
    setStockQuantity('20');
    setLowStockThreshold('10');
    setStoreIds([]);
    setDuplicateMatches([]);
    setModalOpen(true);
  };

  const openEdit = (p: ProductRow) => {
    const imgs =
      Array.isArray(p.imageUrls) && p.imageUrls.length > 0
        ? p.imageUrls
        : p.imageUrl
          ? [p.imageUrl]
          : [];
    setEditing(p);
    setName(p.name);
    setDescription(p.description);
    setImageUrls(imgs);
    setCatId(p.categoryId);
    setPrice(String(p.price));
    setUnitType(p.unitType);
    setUnitLabel(p.unitLabel);
    setQuantityStep(String(p.quantityStep));
    setBrand(p.brand || '');
    setVariant(p.variant || '');
    setPackSize(p.packSize || p.unitLabel);
    setMrpApplicable(Boolean(p.mrpApplicable));
    setMrpValue(p.mrpValue !== null && p.mrpValue !== undefined ? String(p.mrpValue) : '');
    setAttributeEntries(recordToAttributeEntries(p.attributes));
    setIsAvailable(p.isAvailable);
    setIsActive(p.isActive);
    setIsPerishable(p.isPerishable);
    setTrackInventory(p.trackInventory);
    setStockQuantity(String(p.stockQuantity));
    setLowStockThreshold(String(p.lowStockThreshold));
    setStoreIds([...p.storeIds]);
    setDuplicateMatches([]);
    setModalOpen(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (mrpApplicable && (!mrpValue || Number(mrpValue) <= 0)) {
      notify('Enter a positive Master MRP value when MRP Applicable is enabled.', 'error');
      return;
    }
    setSaving(true);
    const payload = {
      name: name.trim(),
      description: description.trim(),
      imageUrl: imageUrls[0] ?? null,
      imageUrls,
      categoryId: catId,
      price: Number(price),
      unitType,
      unitLabel: unitLabel.trim(),
      quantityStep: Number(quantityStep) || 1,
      brand: brand.trim(),
      variant: variant.trim(),
      packSize: (packSize || unitLabel).trim(),
      mrpApplicable,
      mrpValue: mrpApplicable ? Number(mrpValue) : null,
      attributes: attributeEntriesToRecord(attributeEntries),
      isAvailable,
      isActive,
      isPerishable,
      trackInventory,
      stockQuantity: Number(stockQuantity) || 0,
      lowStockThreshold: Number(lowStockThreshold) || 10,
      storeIds,
    };
    try {
      if (editing) {
        const res = await apiFetch<{
          product: ProductRecord;
          affectedInvalidOfferingCount?: number;
        }>(`/api/v1/admin/products/${editing.id}`, {
          method: 'PATCH',
          body: JSON.stringify(payload),
        });
        const blocked = res.affectedInvalidOfferingCount ?? 0;
        if (blocked > 0) {
          const msg = `${blocked} mapped store product offering${blocked === 1 ? ' now exceeds' : 's now exceed'} the updated MRP and ${blocked === 1 ? 'is' : 'are'} blocked from customer publication. Existing store prices were preserved without silent modification.`;
          setMrpWarningBanner(msg);
          notify(msg, 'info');
        } else {
          setMrpWarningBanner('');
          notify('Product updated.');
        }
      } else {
        await apiFetch('/api/v1/admin/products', {
          method: 'POST',
          body: JSON.stringify(payload),
        });
        notify('Product created.');
      }
      setModalOpen(false);
      await loadProducts();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to save product.', 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleToggle = async () => {
    if (!confirmToggle) return;
    setToggling(true);
    try {
      await apiFetch(`/api/v1/admin/products/${confirmToggle.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ isActive: !confirmToggle.isActive }),
      });
      notify(confirmToggle.isActive ? 'Product deactivated.' : 'Product activated.');
      setConfirmToggle(null);
      await loadProducts();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Status update failed.', 'error');
    } finally {
      setToggling(false);
    }
  };

  const toggleStore = (id: string) => {
    setStoreIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="Master Product Catalogue"
        description="Manage canonical master products, multi-image galleries, brand/variant/pack metadata, MRP ceiling rules, and store offering coverage."
        actions={
          <PrimaryButton onClick={openCreate}>
            <Plus className="w-4 h-4" />
            Add Product
          </PrimaryButton>
        }
      />

      {mrpWarningBanner && (
        <div className="flex items-start justify-between gap-4 px-4 py-3 bg-amber-50 border border-amber-200 rounded-md text-xs text-amber-950">
          <div className="flex items-start gap-2.5">
            <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
            <span>{mrpWarningBanner}</span>
          </div>
          <button
            type="button"
            onClick={() => setMrpWarningBanner('')}
            className="text-amber-800 hover:underline shrink-0"
          >
            Dismiss
          </button>
        </div>
      )}

      <div className="flex flex-wrap items-center gap-3">
        <SearchInput
          value={search}
          onChange={(v) => {
            setSearch(v);
            setPage(1);
          }}
          placeholder="Search product, brand, variant, or unit"
        />
        <FilterSelect
          ariaLabel="Filter by product category"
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
          ariaLabel="Filter by brand"
          value={brandFilter}
          onChange={(v) => {
            setBrandFilter(v);
            setPage(1);
          }}
          options={[
            { value: 'ALL', label: 'All Brands' },
            ...(data?.options.brands || []).map((b) => ({ value: b, label: b })),
          ]}
        />
        <FilterSelect
          ariaLabel="Filter by MRP applicability"
          value={mrpApplicableFilter}
          onChange={(v) => {
            setMrpApplicableFilter(v);
            setPage(1);
          }}
          options={[
            { value: 'ALL', label: 'All MRP Rules' },
            { value: 'YES', label: 'MRP Enforced' },
            { value: 'NO', label: 'No MRP Ceiling' },
          ]}
        />
        <FilterSelect
          ariaLabel="Filter by product status"
          value={status}
          onChange={(v) => {
            setStatus(v);
            setPage(1);
          }}
          options={[
            { value: 'ALL', label: 'All Statuses' },
            { value: 'ACTIVE', label: 'Active' },
            { value: 'INACTIVE', label: 'Inactive' },
            { value: 'LOW_STOCK', label: 'Low / Out of Stock' },
          ]}
        />
      </div>

      {error && <ErrorBanner message={error} onRetry={() => void loadProducts()} />}

      {loading && !data ? (
        <TableSkeleton rows={6} cols={7} />
      ) : data && data.items.length === 0 ? (
        <EmptyState
          title="No products matched"
          description="Create a new master product or clear your active filters."
          action={<PrimaryButton onClick={openCreate}>Add Product</PrimaryButton>}
        />
      ) : (
        <>
          <div className="bg-white border border-slate-200 rounded-lg overflow-x-auto">
            <table className="w-full text-left border-collapse text-sm">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50/70 text-xs font-semibold text-slate-600">
                  <th className="py-3 px-4">Product & Brand</th>
                  <th className="py-3 px-4">Category & Pack</th>
                  <th className="py-3 px-4 text-right">Base Price & MRP</th>
                  <th className="py-3 px-4">Inventory</th>
                  <th className="py-3 px-4">Store Offerings</th>
                  <th className="py-3 px-4">Status</th>
                  <th className="py-3 px-4 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {(data?.items || []).map((p) => {
                  const galleryCount = p.imageUrls?.length || (p.imageUrl ? 1 : 0);
                  const blockedOfferings = p.mrpBlockedOfferingCount ?? 0;
                  return (
                    <tr key={p.id} className="hover:bg-slate-50/70">
                      <td className="py-3 px-4">
                        <div className="flex items-center gap-3">
                          {p.imageUrl && (
                            <img
                              src={p.imageUrl}
                              alt={p.name}
                              referrerPolicy="no-referrer"
                              className="w-10 h-7 rounded object-cover border border-slate-200 shrink-0"
                            />
                          )}
                          <div>
                            <div className="font-medium text-slate-900">{p.name}</div>
                            <div className="text-[11px] text-slate-500">
                              {[p.brand, p.variant].filter(Boolean).join(' · ') ||
                                (p.isPerishable ? 'Perishable (8:30 PM cutoff)' : 'Standard item')}
                              {galleryCount > 1 ? ` · ${galleryCount} photos` : ''}
                            </div>
                          </div>
                        </div>
                      </td>
                      <td className="py-3 px-4 text-xs">
                        <div className="text-slate-800">{p.categoryName}</div>
                        <div className="text-slate-500">
                          {p.packSize || p.unitLabel} ·{' '}
                          {p.unitType === 'FIXED_UNIT' ? 'Fixed unit' : 'Quantity based'}
                        </div>
                      </td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums text-xs whitespace-nowrap">
                        <div className="font-medium text-slate-900">{formatCurrency(p.price)}</div>
                        <div className="text-slate-500">
                          {p.mrpApplicable && p.mrpValue !== null && p.mrpValue !== undefined
                            ? `MRP ${formatCurrency(p.mrpValue)}`
                            : 'No MRP'}
                        </div>
                      </td>
                      <td className="py-3 px-4 text-xs">
                        {p.trackInventory ? (
                          <div>
                            <span className="font-mono tabular-nums font-medium text-slate-900">
                              {p.stockQuantity} in stock
                            </span>
                            <div className="text-slate-500">Threshold: {p.lowStockThreshold}</div>
                          </div>
                        ) : (
                          <span className="text-slate-500">Not tracked</span>
                        )}
                      </td>
                      <td className="py-3 px-4 text-xs">
                        <div className="font-mono tabular-nums text-slate-800">
                          {p.offeringCount ?? p.storeNames.length} store
                          {(p.offeringCount ?? p.storeNames.length) === 1 ? '' : 's'}
                        </div>
                        {blockedOfferings > 0 ? (
                          <div className="text-[11px] font-medium text-red-700">
                            {blockedOfferings} exceeds MRP
                          </div>
                        ) : (
                          <div className="font-mono text-[11px] text-slate-500 truncate max-w-[150px]">
                            {p.storeNames.length > 0 ? p.storeNames.join(', ') : 'Unmapped'}
                          </div>
                        )}
                      </td>
                      <td className="py-3 px-4">
                        <div>
                          <StatusText value={p.isActive ? 'ACTIVE' : 'INACTIVE'} />
                        </div>
                        <div className="text-[11px] text-slate-500">
                          {p.isAvailable ? 'Available' : 'Unavailable'}
                        </div>
                      </td>
                      <td className="py-3 px-4 text-right whitespace-nowrap space-x-2">
                        <button
                          type="button"
                          onClick={() => openEdit(p)}
                          className="text-xs font-medium text-[#1D4ED8] hover:underline"
                        >
                          Edit
                        </button>
                        <span className="text-slate-300">·</span>
                        <button
                          type="button"
                          onClick={() => setConfirmToggle(p)}
                          className={`text-xs font-medium hover:underline ${
                            p.isActive ? 'text-red-700' : 'text-emerald-700'
                          }`}
                        >
                          {p.isActive ? 'Deactivate' : 'Activate'}
                        </button>
                      </td>
                    </tr>
                  );
                })}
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
        title={editing ? 'Edit Master Product' : 'Create Master Product'}
        maxWidth="max-w-3xl"
      >
        <form onSubmit={handleSave} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <FormField label="Product Name" required>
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
            <FormField label="Product Category" required>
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

          <ProductDuplicateWarningPanel
            matches={duplicateMatches}
            checking={checkingDuplicates}
          />

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <FormField label="Brand">
              <input
                type="text"
                value={brand}
                onChange={(e) => setBrand(e.target.value)}
                placeholder="e.g. Nandini, Ashirvaad"
                className={INPUT_CLASS}
              />
            </FormField>
            <FormField label="Variant">
              <input
                type="text"
                value={variant}
                onChange={(e) => setVariant(e.target.value)}
                placeholder="e.g. Toned, Cold-Pressed"
                className={INPUT_CLASS}
              />
            </FormField>
            <FormField label="Pack Size">
              <input
                type="text"
                value={packSize}
                onChange={(e) => setPackSize(e.target.value)}
                placeholder="e.g. 500 ml Pouch"
                className={INPUT_CLASS}
              />
            </FormField>
          </div>

          <FormField label="Description" required>
            <textarea
              rows={2}
              required
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              className={INPUT_CLASS}
            />
          </FormField>

          <MultiImagePickerField
            value={imageUrls}
            onChange={setImageUrls}
            label="Product Gallery Images"
            folder="products"
          />

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <FormField label="Base Reference Price (₹)" required>
              <input
                type="number"
                step="0.01"
                min="0.01"
                required
                value={price}
                onChange={(e) => setPrice(e.target.value)}
                className={INPUT_CLASS}
              />
            </FormField>
            <FormField label="Unit Type" required>
              <select
                value={unitType}
                onChange={(e) => setUnitType(e.target.value as ProductUnitType)}
                className={INPUT_CLASS}
              >
                <option value="FIXED_UNIT">Fixed Unit</option>
                <option value="QUANTITY_BASED">Quantity Based</option>
              </select>
            </FormField>
            <FormField label="Unit Label" required>
              <input
                type="text"
                required
                value={unitLabel}
                onChange={(e) => setUnitLabel(e.target.value)}
                placeholder="e.g. 500g Pack"
                className={INPUT_CLASS}
              />
            </FormField>
          </div>

          <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-md space-y-3">
            <div className="flex items-center justify-between gap-3 flex-wrap">
              <label className="flex items-center gap-2 text-xs font-semibold text-slate-800 cursor-pointer">
                <input
                  type="checkbox"
                  checked={mrpApplicable}
                  onChange={(e) => {
                    setMrpApplicable(e.target.checked);
                    if (!e.target.checked) setMrpValue('');
                  }}
                  className="rounded border-slate-300"
                />
                Enforce Master MRP Ceiling (Maximum Retail Price)
              </label>
              <span className="text-[11px] text-slate-500">
                Store selling prices cannot exceed applicable MRP.
              </span>
            </div>
            {mrpApplicable && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <FormField label="Applicable Master MRP (₹)" required>
                  <input
                    type="number"
                    step="0.01"
                    min="0.01"
                    required
                    value={mrpValue}
                    onChange={(e) => setMrpValue(e.target.value)}
                    placeholder="e.g. 60.00"
                    className={INPUT_CLASS}
                  />
                </FormField>
              </div>
            )}
          </div>

          <div className="space-y-2 pt-2 border-t border-slate-200">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-slate-700">
                Product Attributes (Key / Value Metadata)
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
                      placeholder="Key (e.g. shelfLife)"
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
                      placeholder="Value (e.g. 48 Hours)"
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

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-2 border-t border-slate-200">
            <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
              <input
                type="checkbox"
                checked={trackInventory}
                onChange={(e) => setTrackInventory(e.target.checked)}
                className="rounded border-slate-300"
              />
              Enable Inventory Tracking
            </label>
            <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
              <input
                type="checkbox"
                checked={isPerishable}
                onChange={(e) => setIsPerishable(e.target.checked)}
                className="rounded border-slate-300"
              />
              Perishable (8:30 PM cutoff)
            </label>
            <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
              <input
                type="checkbox"
                checked={isAvailable}
                onChange={(e) => setIsAvailable(e.target.checked)}
                className="rounded border-slate-300"
              />
              Available for ordering
            </label>
          </div>

          {trackInventory && (
            <div className="grid grid-cols-2 gap-3">
              <FormField
                label={
                  editing
                    ? 'Current Stock (Use Inventory Module for Logged Adjustments)'
                    : 'Initial Stock Quantity'
                }
              >
                <input
                  type="number"
                  min="0"
                  value={stockQuantity}
                  onChange={(e) => setStockQuantity(e.target.value)}
                  disabled={Boolean(editing)}
                  className={INPUT_CLASS}
                />
              </FormField>
              <FormField label="Low-Stock Threshold">
                <input
                  type="number"
                  min="0"
                  value={lowStockThreshold}
                  onChange={(e) => setLowStockThreshold(e.target.value)}
                  className={INPUT_CLASS}
                />
              </FormField>
            </div>
          )}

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

          <label className="flex items-center gap-2 text-sm text-slate-800 cursor-pointer pt-1">
            <input
              type="checkbox"
              checked={isActive}
              onChange={(e) => setIsActive(e.target.checked)}
              className="rounded border-slate-300"
            />
            Product is Active (manual activation independent of stock level)
          </label>

          <div className="pt-2 flex justify-end gap-2.5">
            <SecondaryButton onClick={() => setModalOpen(false)} disabled={saving}>
              Cancel
            </SecondaryButton>
            <PrimaryButton type="submit" disabled={saving}>
              {saving ? 'Saving...' : editing ? 'Save Product' : 'Create Product'}
            </PrimaryButton>
          </div>
        </form>
      </Modal>

      <ConfirmDialog
        open={Boolean(confirmToggle)}
        onClose={() => setConfirmToggle(null)}
        onConfirm={() => void handleToggle()}
        title={confirmToggle?.isActive ? 'Deactivate Product' : 'Activate Product'}
        message={
          confirmToggle?.isActive
            ? `Deactivating "${confirmToggle.name}" removes it from customer-facing APIs. Restocking inventory will not reactivate it automatically.`
            : `Activating "${confirmToggle?.name}" makes it eligible for customer purchases (subject to stock availability).`
        }
        confirmLabel={confirmToggle?.isActive ? 'Deactivate' : 'Activate'}
        danger={Boolean(confirmToggle?.isActive)}
        loading={toggling}
      />
    </div>
  );
}
