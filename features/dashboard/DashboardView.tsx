'use client';

import React, { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { ArrowRight, RefreshCw } from 'lucide-react';
import { apiFetch } from '@/lib/api-client';
import {
  ErrorBanner,
  formatDateTime,
  PageHeader,
  SecondaryButton,
  StatusText,
  TableSkeleton,
} from '@/components/ui/Primitives';
import type { DashboardSummary } from '@/types';

interface MetricCard {
  label: string;
  key: keyof Omit<DashboardSummary, 'recentActivity'>;
  href: string;
  helper: string;
  alertThreshold?: boolean;
}

const METRIC_CARDS: MetricCard[] = [
  {
    label: 'Pending Bookings',
    key: 'pendingBookings',
    href: '/bookings?status=PENDING',
    helper: 'Awaiting manual review or confirmation',
    alertThreshold: true,
  },
  {
    label: 'Pending Purchases',
    key: 'pendingPurchases',
    href: '/purchases?pending=true',
    helper: 'Pending fulfilment or offline payment',
    alertThreshold: true,
  },
  {
    label: 'Cancellation Requests',
    key: 'cancellationRequests',
    href: '/bookings?cancellation=REQUESTED',
    helper: 'Bookings & purchases awaiting decision',
    alertThreshold: true,
  },
  {
    label: 'Custom Requests',
    key: 'pendingCustomRequests',
    href: '/custom-requests?pending=true',
    helper: 'Submitted or under operational review',
  },
  {
    label: 'Recurring-Order Requests',
    key: 'recurringOrderRequests',
    href: '/recurring-orders?pendingRequest=true',
    helper: 'Pause, resume, or cancel requests',
  },
  {
    label: 'Low-Stock Products',
    key: 'lowStockProducts',
    href: '/inventory?filter=LOW_STOCK',
    helper: 'Tracked items at or below threshold',
    alertThreshold: true,
  },
  {
    label: 'Sourcing Exceptions',
    key: 'sourcingExceptions',
    href: '/sourcing',
    helper: 'Unavailable sources & pending reconciliations',
    alertThreshold: true,
  },
  {
    label: 'Pending Price Approvals',
    key: 'pendingPriceApprovals',
    href: '/sourcing?tab=approvals',
    helper: 'Higher-price switches awaiting customer approval',
    alertThreshold: true,
  },
];

export function DashboardView() {
  const [data, setData] = useState<DashboardSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const loadDashboard = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const res = await apiFetch<DashboardSummary>('/api/v1/admin/dashboard');
      setData(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load dashboard data.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void loadDashboard();
    }, 0);
    return () => window.clearTimeout(timer);
  }, [loadDashboard]);

  return (
    <div className="space-y-8">
      <PageHeader
        title="Operational Dashboard"
        description="Live operational summary of pending queues, customer requests, inventory alerts, and recent administrative activity."
        actions={
          <SecondaryButton onClick={() => void loadDashboard()} disabled={loading}>
            <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </SecondaryButton>
        }
      />

      {error && <ErrorBanner message={error} onRetry={() => void loadDashboard()} />}

      {/* 6 Actionable Operational Summary Cards */}
      <section aria-label="Operational counts">
        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-4">
          {METRIC_CARDS.map((card) => {
            const count = data ? data[card.key] : 0;
            const isElevated = card.alertThreshold && count > 0;
            return (
              <Link
                key={card.key}
                href={card.href}
                className="group bg-white border border-slate-200 hover:border-[#1D4ED8] rounded-lg p-5 transition-colors flex flex-col justify-between"
              >
                <div className="flex items-start justify-between gap-4">
                  <span className="text-sm font-medium text-slate-600 group-hover:text-slate-900">
                    {card.label}
                  </span>
                  <ArrowRight className="w-4 h-4 text-slate-400 group-hover:text-[#1D4ED8] group-hover:translate-x-0.5 transition-all shrink-0" />
                </div>
                <div className="mt-4 flex items-baseline justify-between gap-2">
                  <span
                    className={`font-mono tabular-nums text-3xl font-semibold tracking-tight ${
                      loading
                        ? 'text-slate-300'
                        : isElevated
                        ? 'text-amber-700'
                        : 'text-slate-900'
                    }`}
                  >
                    {loading ? '—' : count}
                  </span>
                  <span className="text-xs text-slate-500 text-right">{card.helper}</span>
                </div>
              </Link>
            );
          })}
        </div>
      </section>

      {/* Recent Operational Activity */}
      <section className="space-y-3">
        <div className="flex items-center justify-between">
          <div>
            <h2 className="font-display text-base font-semibold text-slate-900">
              Recent Operational Activity
            </h2>
            <p className="text-xs text-slate-500">
              Latest administrative and operational actions recorded on the server.
            </p>
          </div>
          <Link
            href="/audit-logs"
            className="text-xs font-medium text-[#1D4ED8] hover:underline whitespace-nowrap"
          >
            View All Audit Logs
          </Link>
        </div>

        {loading && !data ? (
          <TableSkeleton rows={5} cols={5} />
        ) : (
          <div className="bg-white border border-slate-200 rounded-lg overflow-x-auto">
            <table className="w-full text-left border-collapse text-sm">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50/70 text-xs font-semibold text-slate-600">
                  <th className="py-3 px-4">Timestamp</th>
                  <th className="py-3 px-4">Administrator</th>
                  <th className="py-3 px-4">Module</th>
                  <th className="py-3 px-4">Action</th>
                  <th className="py-3 px-4">Record</th>
                  <th className="py-3 px-4">Remarks</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {(data?.recentActivity || []).map((entry) => (
                  <tr key={entry.id} className="hover:bg-slate-50/70">
                    <td className="py-3 px-4 font-mono tabular-nums text-xs text-slate-500 whitespace-nowrap">
                      {formatDateTime(entry.createdAt)}
                    </td>
                    <td className="py-3 px-4">
                      <div className="font-medium text-slate-900">{entry.actorName}</div>
                      <StatusText value={entry.actorRole} />
                    </td>
                    <td className="py-3 px-4 text-slate-700 whitespace-nowrap">{entry.module}</td>
                    <td className="py-3 px-4 font-mono text-xs text-slate-800 whitespace-nowrap">
                      {entry.action}
                    </td>
                    <td className="py-3 px-4 font-mono text-xs text-slate-700 whitespace-nowrap">
                      {entry.recordId}
                    </td>
                    <td className="py-3 px-4 text-xs text-slate-600 max-w-xs truncate">
                      {entry.remarks || '—'}
                    </td>
                  </tr>
                ))}
                {data && data.recentActivity.length === 0 && (
                  <tr>
                    <td colSpan={6} className="py-10 text-center text-sm text-slate-500">
                      No operational activity recorded yet.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
