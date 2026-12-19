'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { Download } from 'lucide-react';
import { apiFetch, getInMemoryAuthToken } from '@/lib/api-client';
import { useToast } from '@/components/ui/ToastProvider';
import {
  EmptyState,
  ErrorBanner,
  FilterSelect,
  formatCurrency,
  PageHeader,
  Pagination,
  PrimaryButton,
  SearchInput,
  TableSkeleton,
} from '@/components/ui/Primitives';
import type { PaginatedResponse } from '@/types';

type ReportType =
  | 'bookings'
  | 'purchases'
  | 'payments'
  | 'recurring-orders'
  | 'inventory'
  | 'custom-requests'
  | 'fulfilment';

const REPORT_TABS: Array<{ id: ReportType; label: string; statuses: string[] }> = [
  {
    id: 'bookings',
    label: 'Bookings',
    statuses: ['PENDING', 'CONFIRMED', 'IN_PROGRESS', 'COMPLETED', 'REJECTED', 'CANCELLED'],
  },
  {
    id: 'purchases',
    label: 'Purchases',
    statuses: ['PENDING', 'PACKED', 'OUT_FOR_DELIVERY', 'DELIVERED', 'FAILED', 'CANCELLED'],
  },
  {
    id: 'payments',
    label: 'Payments',
    statuses: ['PENDING', 'PARTIALLY_PAID', 'PAID', 'REFUND_PENDING', 'REFUNDED'],
  },
  {
    id: 'recurring-orders',
    label: 'Recurring Orders',
    statuses: ['ACTIVE', 'PAUSED', 'CANCELLED', 'COMPLETED'],
  },
  {
    id: 'inventory',
    label: 'Inventory',
    statuses: ['IN_STOCK', 'LOW_STOCK', 'OUT_OF_STOCK', 'UNTRACKED'],
  },
  {
    id: 'custom-requests',
    label: 'Custom Requests',
    statuses: ['SUBMITTED', 'UNDER_REVIEW', 'QUOTED', 'APPROVED', 'COMPLETED', 'REJECTED'],
  },
  {
    id: 'fulfilment',
    label: 'Fulfilment',
    statuses: ['PENDING', 'PACKED', 'OUT_FOR_DELIVERY', 'DELIVERED', 'FAILED', 'CANCELLED'],
  },
];

interface ReportResponse extends PaginatedResponse<Record<string, string | number | null>> {
  type: ReportType;
  columns: string[];
  summary: Record<string, string | number>;
}

function formatColHeader(key: string): string {
  return key
    .replace(/([A-Z])/g, ' $1')
    .replace(/^./, (s) => s.toUpperCase());
}

export function ReportsView() {
  const { notify } = useToast();
  const [reportType, setReportType] = useState<ReportType>('bookings');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [status, setStatus] = useState('ALL');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);

  const [data, setData] = useState<ReportResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [exporting, setExporting] = useState(false);

  const activeTab = REPORT_TABS.find((t) => t.id === reportType) || REPORT_TABS[0];

  const loadReport = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const qs = new URLSearchParams({
        type: reportType,
        page: String(page),
        pageSize: '15',
        status,
        search,
        ...(from ? { from } : {}),
        ...(to ? { to } : {}),
      });
      const res = await apiFetch<ReportResponse>(`/api/v1/admin/reports?${qs.toString()}`);
      setData(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load report.');
    } finally {
      setLoading(false);
    }
  }, [reportType, page, status, search, from, to]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void loadReport();
    }, 0);
    return () => window.clearTimeout(timer);
  }, [loadReport]);

  const handleExportCsv = async () => {
    setExporting(true);
    try {
      const qs = new URLSearchParams({
        type: reportType,
        status,
        search,
        format: 'csv',
        ...(from ? { from } : {}),
        ...(to ? { to } : {}),
      });
      const headers = new Headers({ 'X-Requested-With': 'ZetaAssist-Admin' });
      const token = getInMemoryAuthToken();
      if (token) headers.set('Authorization', `Bearer ${token}`);
      const res = await fetch(`/api/v1/admin/reports?${qs.toString()}`, {
        headers,
        credentials: 'include',
      });
      if (!res.ok) throw new Error('CSV export failed.');
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `zetaassist-${reportType}-report.csv`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(url);
      notify(`Exported ${activeTab.label} report as CSV.`);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'CSV export failed.', 'error');
    } finally {
      setExporting(false);
    }
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="Operational Reports"
        description="Generate exact operational reports from stored records across bookings, purchases, offline payments, recurring orders, inventory, custom requests, and fulfilment, with CSV export."
        actions={
          <PrimaryButton onClick={() => void handleExportCsv()} disabled={exporting || loading}>
            <Download className="w-4 h-4" />
            {exporting ? 'Exporting CSV...' : 'Export CSV'}
          </PrimaryButton>
        }
      />

      {/* 7 Report Type Tabs */}
      <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 border border-slate-200 rounded-lg">
        {REPORT_TABS.map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => {
              setReportType(t.id);
              setStatus('ALL');
              setPage(1);
            }}
            className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
              reportType === t.id
                ? 'bg-white text-slate-900 shadow-sm'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {/* Filters */}
      <div className="flex flex-wrap items-center gap-3">
        <SearchInput
          value={search}
          onChange={(v) => {
            setSearch(v);
            setPage(1);
          }}
          placeholder={`Search ${activeTab.label.toLowerCase()} records...`}
        />
        <FilterSelect
          ariaLabel="Filter by status"
          value={status}
          onChange={(v) => {
            setStatus(v);
            setPage(1);
          }}
          options={[
            { value: 'ALL', label: 'All Statuses' },
            ...activeTab.statuses.map((s) => ({
              value: s,
              label: s.replace(/_/g, ' '),
            })),
          ]}
        />
        {reportType !== 'inventory' && (
          <>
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
          </>
        )}
      </div>

      {/* Summary Strip */}
      {data?.summary && (
        <div className="flex flex-wrap items-center gap-6 px-4 py-3 bg-white border border-slate-200 rounded-md text-xs text-slate-700">
          <div>
            Records Matched:{' '}
            <strong className="font-mono tabular-nums text-slate-900">
              {data.summary.recordCount}
            </strong>
          </div>
          {data.summary.totalOrderValue !== undefined && (
            <div>
              Total Order Value:{' '}
              <strong className="font-mono tabular-nums text-slate-900">
                {formatCurrency(Number(data.summary.totalOrderValue))}
              </strong>
            </div>
          )}
          {data.summary.totalRecordedPayments !== undefined && (
            <div>
              Total Recorded Offline Payments:{' '}
              <strong className="font-mono tabular-nums text-emerald-700">
                {formatCurrency(Number(data.summary.totalRecordedPayments))}
              </strong>
            </div>
          )}
        </div>
      )}

      {error && <ErrorBanner message={error} onRetry={() => void loadReport()} />}

      {loading && !data ? (
        <TableSkeleton rows={6} cols={6} />
      ) : data && data.items.length === 0 ? (
        <EmptyState
          title={`No ${activeTab.label.toLowerCase()} matched`}
          description="Try widening the date range or clearing filters."
        />
      ) : (
        <>
          <div className="bg-white border border-slate-200 rounded-lg overflow-x-auto">
            <table className="w-full text-left border-collapse text-sm">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50/70 text-xs font-semibold text-slate-600">
                  {(data?.columns || []).map((col) => (
                    <th key={col} className="py-3 px-4 whitespace-nowrap">
                      {formatColHeader(col)}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {(data?.items || []).map((row, idx) => (
                  <tr key={idx} className="hover:bg-slate-50/70">
                    {(data?.columns || []).map((col) => {
                      const val = row[col];
                      const isMoney =
                        col === 'totalAmount' ||
                        col === 'paymentAmount' ||
                        (col === 'proposedPrice' && typeof val === 'number');
                      return (
                        <td
                          key={col}
                          className={`py-3 px-4 text-xs text-slate-700 max-w-xs truncate ${
                            typeof val === 'number' || col.toLowerCase().includes('date') || col === 'reference'
                              ? 'font-mono tabular-nums whitespace-nowrap'
                              : ''
                          }`}
                        >
                          {isMoney
                            ? formatCurrency(Number(val))
                            : val === null || val === undefined
                            ? '—'
                            : String(val)}
                        </td>
                      );
                    })}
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
