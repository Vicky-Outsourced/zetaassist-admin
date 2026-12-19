'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { apiFetch } from '@/lib/api-client';
import {
  EmptyState,
  ErrorBanner,
  FilterSelect,
  formatDateTime,
  PageHeader,
  Pagination,
  SearchInput,
  SlideOver,
  StatusText,
  TableSkeleton,
} from '@/components/ui/Primitives';
import type { AuditLogRecord, PaginatedResponse } from '@/types';

interface AuditLogsResponse extends PaginatedResponse<AuditLogRecord> {
  modules: string[];
}

export function AuditLogsView() {
  const [data, setData] = useState<AuditLogsResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const [search, setSearch] = useState('');
  const [moduleFilter, setModuleFilter] = useState('ALL');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [page, setPage] = useState(1);

  const [selected, setSelected] = useState<AuditLogRecord | null>(null);

  const loadLogs = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const qs = new URLSearchParams({
        page: String(page),
        pageSize: '20',
        module: moduleFilter,
        search,
        ...(from ? { from } : {}),
        ...(to ? { to } : {}),
      });
      const res = await apiFetch<AuditLogsResponse>(`/api/v1/admin/audit-logs?${qs.toString()}`);
      setData(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load audit logs.');
    } finally {
      setLoading(false);
    }
  }, [page, moduleFilter, search, from, to]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void loadLogs();
    }, 0);
    return () => window.clearTimeout(timer);
  }, [loadLogs]);

  return (
    <div className="space-y-6">
      <PageHeader
        title="Audit Logs"
        description="Read-only server-recorded history of administrative authentication, account changes, operational status transitions, inventory movements, and configuration updates."
      />

      <div className="flex flex-wrap items-center gap-3">
        <SearchInput
          value={search}
          onChange={(v) => {
            setSearch(v);
            setPage(1);
          }}
          placeholder="Search actor, action, record ID, or remarks"
        />
        <FilterSelect
          ariaLabel="Filter by module"
          value={moduleFilter}
          onChange={(v) => {
            setModuleFilter(v);
            setPage(1);
          }}
          options={[
            { value: 'ALL', label: 'All Modules' },
            ...(data?.modules || []).map((m) => ({ value: m, label: m })),
          ]}
        />
        <input
          type="date"
          aria-label="From date"
          value={from}
          onChange={(e) => {
            setFrom(e.target.value);
            setPage(1);
          }}
          className="px-3 py-2 text-sm bg-white border border-slate-300 rounded-md text-slate-800"
        />
        <span className="text-xs text-slate-500">to</span>
        <input
          type="date"
          aria-label="To date"
          value={to}
          onChange={(e) => {
            setTo(e.target.value);
            setPage(1);
          }}
          className="px-3 py-2 text-sm bg-white border border-slate-300 rounded-md text-slate-800"
        />
      </div>

      {error && <ErrorBanner message={error} onRetry={() => void loadLogs()} />}

      {loading && !data ? (
        <TableSkeleton rows={8} cols={6} />
      ) : data && data.items.length === 0 ? (
        <EmptyState
          title="No audit entries matched"
          description="Try widening the date range or clearing search filters."
        />
      ) : (
        <>
          <div className="bg-white border border-slate-200 rounded-lg overflow-x-auto">
            <table className="w-full text-left border-collapse text-sm">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50/70 text-xs font-semibold text-slate-600">
                  <th className="py-3 px-4">Timestamp</th>
                  <th className="py-3 px-4">Administrator</th>
                  <th className="py-3 px-4">Module</th>
                  <th className="py-3 px-4">Action</th>
                  <th className="py-3 px-4">Record ID</th>
                  <th className="py-3 px-4 text-right">Details</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {(data?.items || []).map((log) => (
                  <tr key={log.id} className="hover:bg-slate-50/70">
                    <td className="py-3 px-4 font-mono tabular-nums text-xs text-slate-500 whitespace-nowrap">
                      {formatDateTime(log.createdAt)}
                    </td>
                    <td className="py-3 px-4">
                      <div className="font-medium text-slate-900">{log.actorName}</div>
                      <StatusText value={log.actorRole} />
                    </td>
                    <td className="py-3 px-4 text-xs text-slate-700 whitespace-nowrap">
                      {log.module}
                    </td>
                    <td className="py-3 px-4 font-mono text-xs text-slate-900 whitespace-nowrap">
                      {log.action}
                    </td>
                    <td className="py-3 px-4 font-mono text-xs text-slate-700 whitespace-nowrap">
                      {log.recordId}
                    </td>
                    <td className="py-3 px-4 text-right">
                      <button
                        type="button"
                        onClick={() => setSelected(log)}
                        className="text-xs font-medium text-[#1D4ED8] hover:underline whitespace-nowrap"
                      >
                        Inspect Diff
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

      <SlideOver
        open={Boolean(selected)}
        onClose={() => setSelected(null)}
        title={selected?.action || 'Audit Entry'}
        subtitle={selected ? `${selected.module} · ${selected.recordId}` : undefined}
      >
        {selected && (
          <div className="space-y-5 text-xs">
            <div className="grid grid-cols-2 gap-4 pb-4 border-b border-slate-200">
              <div>
                <div className="text-slate-500">Acting Administrator</div>
                <div className="mt-1 font-semibold text-slate-900">{selected.actorName}</div>
                <StatusText value={selected.actorRole} />
              </div>
              <div>
                <div className="text-slate-500">Recorded At</div>
                <div className="mt-1 font-mono text-slate-900">
                  {formatDateTime(selected.createdAt)}
                </div>
              </div>
              <div className="col-span-2">
                <div className="text-slate-500">Remarks</div>
                <div className="mt-1 text-slate-800">{selected.remarks || '—'}</div>
              </div>
            </div>

            <div className="space-y-2">
              <h3 className="font-semibold text-slate-800">Previous Values</h3>
              <pre className="p-3 bg-slate-50 border border-slate-200 rounded-md overflow-x-auto font-mono text-[11px] text-slate-700">
                {selected.previousValue
                  ? JSON.stringify(selected.previousValue, null, 2)
                  : 'None recorded'}
              </pre>
            </div>

            <div className="space-y-2">
              <h3 className="font-semibold text-slate-800">Updated Values</h3>
              <pre className="p-3 bg-slate-50 border border-slate-200 rounded-md overflow-x-auto font-mono text-[11px] text-slate-700">
                {selected.updatedValue
                  ? JSON.stringify(selected.updatedValue, null, 2)
                  : 'None recorded'}
              </pre>
            </div>
          </div>
        )}
      </SlideOver>
    </div>
  );
}
