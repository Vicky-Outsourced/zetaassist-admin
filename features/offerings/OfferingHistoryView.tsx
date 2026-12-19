'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { Info } from 'lucide-react';
import { apiFetch } from '@/lib/api-client';
import {
  EmptyState,
  ErrorBanner,
  FilterSelect,
  PageHeader,
  Pagination,
  SearchInput,
  StatusText,
  TableSkeleton,
  formatCurrency,
  formatDateTime,
} from '@/components/ui/Primitives';
import type { OfferingAuditHistoryRecord, PaginatedResponse } from '@/types';

interface OfferingHistoryResponse extends PaginatedResponse<OfferingAuditHistoryRecord> {
  snapshotLimit: number;
  snapshotWindowBounded: boolean;
  options: {
    stores: Array<{ id: string; name: string; code: string }>;
    eventTypes: string[];
  };
}

export function OfferingHistoryView() {
  const [data, setData] = useState<OfferingHistoryResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const [search, setSearch] = useState('');
  const [offeringType, setOfferingType] = useState('ALL');
  const [storeId, setStoreId] = useState('ALL');
  const [eventType, setEventType] = useState('ALL');
  const [page, setPage] = useState(1);

  const loadHistory = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const qs = new URLSearchParams({
        page: String(page),
        pageSize: '25',
        offeringType,
        storeId,
        eventType,
        search,
      });
      const res = await apiFetch<OfferingHistoryResponse>(
        `/api/v1/admin/offering-history?${qs.toString()}`
      );
      setData(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load offering history.');
    } finally {
      setLoading(false);
    }
  }, [page, offeringType, storeId, eventType, search]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void loadHistory();
    }, 0);
    return () => window.clearTimeout(timer);
  }, [loadHistory]);

  return (
    <div className="space-y-6">
      <PageHeader
        title="Offering Audit History"
        description="Read-only historical record of store product & service offering creations, price adjustments, availability transitions, and legacy backfills."
      />

      {data?.snapshotWindowBounded && (
        <div className="flex items-start gap-2.5 px-4 py-3 bg-slate-50 border border-slate-200 rounded-md text-xs text-slate-700">
          <Info className="w-4 h-4 text-slate-500 shrink-0 mt-0.5" />
          <span>
            Displaying the latest <strong className="font-mono">{data.snapshotLimit}</strong>{' '}
            offering events in the live snapshot window. PostgreSQL retains full append-only
            historical records without truncation or deletion.
          </span>
        </div>
      )}

      <div className="flex flex-wrap items-center gap-3">
        <SearchInput
          value={search}
          onChange={(v) => {
            setSearch(v);
            setPage(1);
          }}
          placeholder="Search item, store code, actor, or reason"
        />
        <FilterSelect
          ariaLabel="Filter by offering type"
          value={offeringType}
          onChange={(v) => {
            setOfferingType(v);
            setPage(1);
          }}
          options={[
            { value: 'ALL', label: 'All Types' },
            { value: 'PRODUCT', label: 'Product Offerings' },
            { value: 'SERVICE', label: 'Service Offerings' },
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
            ...(data?.options.stores || []).map((s) => ({
              value: s.id,
              label: `${s.code} · ${s.name}`,
            })),
          ]}
        />
        <FilterSelect
          ariaLabel="Filter by event type"
          value={eventType}
          onChange={(v) => {
            setEventType(v);
            setPage(1);
          }}
          options={[
            { value: 'ALL', label: 'All Events' },
            ...(data?.options.eventTypes || []).map((et) => ({
              value: et,
              label: et.replace(/_/g, ' '),
            })),
          ]}
        />
      </div>

      {error && <ErrorBanner message={error} onRetry={() => void loadHistory()} />}

      {loading && !data ? (
        <TableSkeleton rows={8} cols={6} />
      ) : data && data.items.length === 0 ? (
        <EmptyState
          title="No offering history events matched"
          description="Try clearing filters or update a store product or service offering."
        />
      ) : (
        <>
          <div className="bg-white border border-slate-200 rounded-lg overflow-x-auto">
            <table className="w-full text-left border-collapse text-sm">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50/70 text-xs font-semibold text-slate-600">
                  <th className="py-3 px-4">Timestamp</th>
                  <th className="py-3 px-4">Event</th>
                  <th className="py-3 px-4">Store & Item</th>
                  <th className="py-3 px-4">Price Change</th>
                  <th className="py-3 px-4">Availability</th>
                  <th className="py-3 px-4">Actor & Reason</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {(data?.items || []).map((entry) => (
                  <tr key={entry.id} className="hover:bg-slate-50/70">
                    <td className="py-3 px-4 font-mono tabular-nums text-xs text-slate-600 whitespace-nowrap">
                      {formatDateTime(entry.createdAt)}
                    </td>
                    <td className="py-3 px-4">
                      <div>
                        <StatusText value={entry.eventType} />
                      </div>
                      <div className="font-mono text-[11px] text-slate-500">
                        {entry.offeringType}
                      </div>
                    </td>
                    <td className="py-3 px-4 text-xs">
                      <div className="font-medium text-slate-900">{entry.itemName}</div>
                      <div className="font-mono text-slate-500">{entry.storeCode}</div>
                    </td>
                    <td className="py-3 px-4 font-mono tabular-nums text-xs text-slate-800 whitespace-nowrap">
                      {entry.previousPricePaise !== null || entry.newPricePaise !== null ? (
                        <span>
                          {entry.previousPricePaise !== null
                            ? formatCurrency(entry.previousPricePaise / 100)
                            : '—'}{' '}
                          →{' '}
                          {entry.newPricePaise !== null
                            ? formatCurrency(entry.newPricePaise / 100)
                            : '—'}
                        </span>
                      ) : (
                        <span className="text-slate-400">—</span>
                      )}
                    </td>
                    <td className="py-3 px-4 font-mono text-xs text-slate-700 whitespace-nowrap">
                      {entry.previousAvailability || entry.newAvailability ? (
                        <span>
                          {entry.previousAvailability ?? '—'} → {entry.newAvailability ?? '—'}
                        </span>
                      ) : (
                        <span className="text-slate-400">—</span>
                      )}
                    </td>
                    <td className="py-3 px-4 text-xs">
                      <div className="font-medium text-slate-800">{entry.actorName}</div>
                      {entry.reason && (
                        <div className="text-slate-500 max-w-xs truncate">{entry.reason}</div>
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
    </div>
  );
}
