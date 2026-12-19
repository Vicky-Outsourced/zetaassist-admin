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
  formatDateTime,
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
import type { PaginatedResponse, ProductRecord, StockAdjustmentRecord } from '@/types';

type InventoryRow = ProductRecord & {
  categoryName: string;
  stockState: 'UNTRACKED' | 'OUT_OF_STOCK' | 'LOW_STOCK' | 'IN_STOCK';
};

interface InventoryResponse extends PaginatedResponse<InventoryRow> {
  history: StockAdjustmentRecord[];
}

export function InventoryView() {
  const searchParams = useSearchParams();
  const { notify } = useToast();

  const [data, setData] = useState<InventoryResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState(searchParams.get('filter') || 'ALL');
  const [page, setPage] = useState(1);

  const [adjusting, setAdjusting] = useState<InventoryRow | null>(null);
  const [adjType, setAdjType] = useState<'ADDITION' | 'REDUCTION'>('ADDITION');
  const [adjQty, setAdjQty] = useState('10');
  const [adjReason, setAdjReason] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const loadInventory = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const qs = new URLSearchParams({
        page: String(page),
        pageSize: '15',
        filter,
        search,
      });
      const res = await apiFetch<InventoryResponse>(`/api/v1/admin/inventory?${qs.toString()}`);
      setData(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load inventory.');
    } finally {
      setLoading(false);
    }
  }, [page, filter, search]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void loadInventory();
    }, 0);
    return () => window.clearTimeout(timer);
  }, [loadInventory]);

  const openAdjust = (row: InventoryRow) => {
    setAdjusting(row);
    setAdjType('ADDITION');
    setAdjQty('10');
    setAdjReason('');
  };

  const handleAdjust = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!adjusting) return;
    setSubmitting(true);
    try {
      await apiFetch('/api/v1/admin/inventory', {
        method: 'POST',
        body: JSON.stringify({
          productId: adjusting.id,
          type: adjType,
          quantity: Number(adjQty),
          reason: adjReason.trim(),
        }),
      });
      notify('Stock adjustment recorded and audited.');
      setAdjusting(null);
      await loadInventory();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Stock adjustment failed.', 'error');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="space-y-8">
      <PageHeader
        title="Inventory Management"
        description="Monitor tracked product stock levels, adjust quantities with mandatory audit reasons, and enforce automatic out-of-stock unavailability without overriding manual product deactivation."
      />

      <div className="flex flex-wrap items-center gap-3">
        <SearchInput
          value={search}
          onChange={(v) => {
            setSearch(v);
            setPage(1);
          }}
          placeholder="Search product or category"
        />
        <FilterSelect
          ariaLabel="Filter inventory state"
          value={filter}
          onChange={(v) => {
            setFilter(v);
            setPage(1);
          }}
          options={[
            { value: 'ALL', label: 'All Products' },
            { value: 'TRACKED', label: 'Inventory Tracked' },
            { value: 'LOW_STOCK', label: 'Low & Out of Stock Alerts' },
            { value: 'OUT_OF_STOCK', label: 'Out of Stock Only' },
            { value: 'UNTRACKED', label: 'Tracking Disabled' },
          ]}
        />
      </div>

      {error && <ErrorBanner message={error} onRetry={() => void loadInventory()} />}

      {loading && !data ? (
        <TableSkeleton rows={6} cols={6} />
      ) : data && data.items.length === 0 ? (
        <EmptyState
          title="No inventory records matched"
          description="Try selecting a different inventory filter."
        />
      ) : (
        <>
          <div className="bg-white border border-slate-200 rounded-lg overflow-x-auto">
            <table className="w-full text-left border-collapse text-sm">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50/70 text-xs font-semibold text-slate-600">
                  <th className="py-3 px-4">Product</th>
                  <th className="py-3 px-4">Tracking</th>
                  <th className="py-3 px-4 text-right">Available Stock</th>
                  <th className="py-3 px-4 text-right">Low Threshold</th>
                  <th className="py-3 px-4">Stock State</th>
                  <th className="py-3 px-4">Product Visibility</th>
                  <th className="py-3 px-4 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {(data?.items || []).map((p) => (
                  <tr key={p.id} className="hover:bg-slate-50/70">
                    <td className="py-3 px-4">
                      <div className="font-medium text-slate-900">{p.name}</div>
                      <div className="text-xs text-slate-500">
                        {p.categoryName} · {p.unitLabel}
                      </div>
                    </td>
                    <td className="py-3 px-4 text-xs text-slate-700">
                      {p.trackInventory ? 'Enabled' : 'Disabled'}
                    </td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums font-semibold text-slate-900">
                      {p.trackInventory ? p.stockQuantity : '—'}
                    </td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums text-xs text-slate-600">
                      {p.trackInventory ? p.lowStockThreshold : '—'}
                    </td>
                    <td className="py-3 px-4">
                      <StatusText value={p.stockState} />
                    </td>
                    <td className="py-3 px-4 text-xs">
                      <div>
                        <StatusText value={p.isActive ? 'ACTIVE' : 'INACTIVE'} />
                      </div>
                      <div className="text-slate-500">
                        {p.isAvailable ? 'Available' : 'Unavailable'}
                      </div>
                    </td>
                    <td className="py-3 px-4 text-right">
                      {p.trackInventory ? (
                        <button
                          type="button"
                          onClick={() => openAdjust(p)}
                          className="text-xs font-medium text-[#1D4ED8] hover:underline whitespace-nowrap"
                        >
                          Adjust Stock
                        </button>
                      ) : (
                        <span className="text-xs text-slate-400">Untracked</span>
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

      {/* Stock Adjustment History */}
      <section className="space-y-3">
        <div>
          <h2 className="font-display text-base font-semibold text-slate-900">
            Stock Adjustment History
          </h2>
          <p className="text-xs text-slate-500">
            Immutable server-recorded stock additions, reductions, purchase deductions, and cancellation restorations.
          </p>
        </div>
        <div className="bg-white border border-slate-200 rounded-lg overflow-x-auto">
          <table className="w-full text-left border-collapse text-sm">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50/70 text-xs font-semibold text-slate-600">
                <th className="py-3 px-4">Timestamp</th>
                <th className="py-3 px-4">Product</th>
                <th className="py-3 px-4">Type</th>
                <th className="py-3 px-4 text-right">Delta</th>
                <th className="py-3 px-4 text-right">Before → After</th>
                <th className="py-3 px-4">Actor & Reason</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {(data?.history || []).map((h) => (
                <tr key={h.id} className="hover:bg-slate-50/70">
                  <td className="py-3 px-4 font-mono tabular-nums text-xs text-slate-500 whitespace-nowrap">
                    {formatDateTime(h.createdAt)}
                  </td>
                  <td className="py-3 px-4 font-medium text-slate-900">{h.productName}</td>
                  <td className="py-3 px-4 text-xs text-slate-700 whitespace-nowrap">
                    {h.type.replace(/_/g, ' ')}
                  </td>
                  <td
                    className={`py-3 px-4 text-right font-mono tabular-nums font-semibold ${
                      h.quantityDelta > 0 ? 'text-emerald-700' : 'text-red-700'
                    }`}
                  >
                    {h.quantityDelta > 0 ? `+${h.quantityDelta}` : h.quantityDelta}
                  </td>
                  <td className="py-3 px-4 text-right font-mono tabular-nums text-xs text-slate-700 whitespace-nowrap">
                    {h.previousStock} → {h.newStock}
                  </td>
                  <td className="py-3 px-4 text-xs">
                    <div className="text-slate-800">{h.reason}</div>
                    <div className="text-slate-500">By {h.actorName}</div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <Modal
        open={Boolean(adjusting)}
        onClose={() => setAdjusting(null)}
        title={`Adjust Stock · ${adjusting?.name || ''}`}
        description={
          adjusting
            ? `Current stock: ${adjusting.stockQuantity} · Status: ${
                adjusting.isActive ? 'Active' : 'Manually Deactivated (remains inactive after restock)'
              }`
            : undefined
        }
      >
        <form onSubmit={handleAdjust} className="space-y-4">
          <div className="grid grid-cols-2 gap-3">
            <FormField label="Adjustment Type" required>
              <select
                value={adjType}
                onChange={(e) => setAdjType(e.target.value as 'ADDITION' | 'REDUCTION')}
                className={INPUT_CLASS}
              >
                <option value="ADDITION">Stock Addition (+)</option>
                <option value="REDUCTION">Stock Reduction (-)</option>
              </select>
            </FormField>
            <FormField label="Quantity" required>
              <input
                type="number"
                min="1"
                required
                value={adjQty}
                onChange={(e) => setAdjQty(e.target.value)}
                className={INPUT_CLASS}
              />
            </FormField>
          </div>
          <FormField
            label="Adjustment Reason"
            required
            hint="Negative stock is prevented automatically. Zero stock marks the product unavailable."
          >
            <input
              type="text"
              required
              minLength={3}
              value={adjReason}
              onChange={(e) => setAdjReason(e.target.value)}
              placeholder="e.g. Morning supplier intake / Damaged units write-off"
              className={INPUT_CLASS}
            />
          </FormField>
          <div className="pt-2 flex justify-end gap-2.5">
            <SecondaryButton onClick={() => setAdjusting(null)} disabled={submitting}>
              Cancel
            </SecondaryButton>
            <PrimaryButton type="submit" disabled={submitting}>
              {submitting ? 'Recording...' : 'Confirm Stock Adjustment'}
            </PrimaryButton>
          </div>
        </form>
      </Modal>
    </div>
  );
}
