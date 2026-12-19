'use client';

import React, { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { ArrowLeftRight, ExternalLink, RefreshCw } from 'lucide-react';
import { apiFetch } from '@/lib/api-client';
import { useToast } from '@/components/ui/ToastProvider';
import {
  DangerButton,
  EmptyState,
  ErrorBanner,
  FilterSelect,
  FormField,
  formatCurrency,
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
import { OrderSourceComparisonModal } from '@/components/sourcing/OrderSourceComparisonModal';
import type {
  CustomerApprovalMethod,
  OrderPriceApprovalRecord,
  OrderSourcingHistoryRecord,
  PaginatedResponse,
  SourcingEntityType,
  SourcingQueueItem,
} from '@/types';

type ActiveTab = 'queue' | 'approvals' | 'history';

interface QueueResponse extends PaginatedResponse<SourcingQueueItem> {
  summary: {
    totalItems: number;
    unassignedCount: number;
    unavailableCount: number;
    pendingApprovalCount: number;
    pendingReconciliationCount: number;
  };
}

interface ApprovalsResponse extends PaginatedResponse<OrderPriceApprovalRecord> {
  pendingCount: number;
}

interface HistoryResponse extends PaginatedResponse<OrderSourcingHistoryRecord> {
  snapshotLimit: number;
  totalStoredCount: number;
}

function formatPaise(paise: number | null | undefined): string {
  if (paise === null || paise === undefined) return '—';
  return formatCurrency(paise / 100);
}

export function SourcingOperationsView() {
  const searchParams = useSearchParams();
  const { notify } = useToast();

  const initialTabParam = searchParams.get('tab');
  const [tab, setTab] = useState<ActiveTab>(
    initialTabParam === 'approvals' || initialTabParam === 'history'
      ? initialTabParam
      : 'queue'
  );

  // Queue state
  const [queueData, setQueueData] = useState<QueueResponse | null>(null);
  const [queueLoading, setQueueLoading] = useState(true);
  const [queueError, setQueueError] = useState('');
  const [queueSearch, setQueueSearch] = useState('');
  const [queueEntityType, setQueueEntityType] = useState('ALL');
  const [queueStatus, setQueueStatus] = useState(searchParams.get('sourcingStatus') || 'ALL');
  const [queueReconStatus, setQueueReconStatus] = useState(
    searchParams.get('reconciliationStatus') || 'ALL'
  );
  const [queuePage, setQueuePage] = useState(1);

  // Approvals state
  const [approvalsData, setApprovalsData] = useState<ApprovalsResponse | null>(null);
  const [approvalsLoading, setApprovalsLoading] = useState(true);
  const [approvalsError, setApprovalsError] = useState('');
  const [approvalStatusFilter, setApprovalStatusFilter] = useState('PENDING_APPROVAL');
  const [approvalSearch, setApprovalSearch] = useState('');
  const [approvalPage, setApprovalPage] = useState(1);

  // Approval decision modal
  const [decidingApproval, setDecidingApproval] = useState<OrderPriceApprovalRecord | null>(null);
  const [decisionMethod, setDecisionMethod] = useState<CustomerApprovalMethod>('PHONE_CALL');
  const [decisionRef, setDecisionRef] = useState('');
  const [decisionNotes, setDecisionNotes] = useState('');
  const [decisionBusy, setDecisionBusy] = useState(false);

  // History state
  const [historyData, setHistoryData] = useState<HistoryResponse | null>(null);
  const [historyLoading, setHistoryLoading] = useState(true);
  const [historyError, setHistoryError] = useState('');
  const [historyEntityType, setHistoryEntityType] = useState('ALL');
  const [historyEventType, setHistoryEventType] = useState('ALL');
  const [historySearch, setHistorySearch] = useState('');
  const [historyPage, setHistoryPage] = useState(1);

  // Comparison modal state
  const [compareTarget, setCompareTarget] = useState<{
    entityType: SourcingEntityType;
    orderId: string;
    itemRef: string | null;
  } | null>(null);

  const loadQueue = useCallback(async () => {
    setQueueLoading(true);
    setQueueError('');
    try {
      const qs = new URLSearchParams({
        page: String(queuePage),
        pageSize: '15',
        entityType: queueEntityType,
        sourcingStatus: queueStatus,
        reconciliationStatus: queueReconStatus,
        search: queueSearch,
      });
      const res = await apiFetch<QueueResponse>(`/api/v1/admin/sourcing/queue?${qs.toString()}`);
      setQueueData(res);
    } catch (err) {
      setQueueError(err instanceof Error ? err.message : 'Failed to load sourcing queue.');
    } finally {
      setQueueLoading(false);
    }
  }, [queuePage, queueEntityType, queueStatus, queueReconStatus, queueSearch]);

  const loadApprovals = useCallback(async () => {
    setApprovalsLoading(true);
    setApprovalsError('');
    try {
      const qs = new URLSearchParams({
        page: String(approvalPage),
        pageSize: '15',
        status: approvalStatusFilter,
        search: approvalSearch,
      });
      const res = await apiFetch<ApprovalsResponse>(
        `/api/v1/admin/sourcing/approvals?${qs.toString()}`
      );
      setApprovalsData(res);
    } catch (err) {
      setApprovalsError(err instanceof Error ? err.message : 'Failed to load price approvals.');
    } finally {
      setApprovalsLoading(false);
    }
  }, [approvalPage, approvalStatusFilter, approvalSearch]);

  const loadHistory = useCallback(async () => {
    setHistoryLoading(true);
    setHistoryError('');
    try {
      const qs = new URLSearchParams({
        page: String(historyPage),
        pageSize: '20',
        entityType: historyEntityType,
        eventType: historyEventType,
        search: historySearch,
      });
      const res = await apiFetch<HistoryResponse>(`/api/v1/admin/sourcing/history?${qs.toString()}`);
      setHistoryData(res);
    } catch (err) {
      setHistoryError(err instanceof Error ? err.message : 'Failed to load sourcing history.');
    } finally {
      setHistoryLoading(false);
    }
  }, [historyPage, historyEntityType, historyEventType, historySearch]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void loadQueue();
    }, 0);
    return () => window.clearTimeout(timer);
  }, [loadQueue]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void loadApprovals();
    }, 0);
    return () => window.clearTimeout(timer);
  }, [loadApprovals]);

  useEffect(() => {
    if (tab !== 'history') return;
    const timer = window.setTimeout(() => {
      void loadHistory();
    }, 0);
    return () => window.clearTimeout(timer);
  }, [tab, loadHistory]);

  const refreshAll = async () => {
    await Promise.all([loadQueue(), loadApprovals(), tab === 'history' ? loadHistory() : Promise.resolve()]);
  };

  const handleDecision = async (decision: 'APPROVE' | 'REJECT' | 'CANCEL') => {
    if (!decidingApproval) return;
    setDecisionBusy(true);
    try {
      await apiFetch(`/api/v1/admin/sourcing/approvals/${decidingApproval.id}/decision`, {
        method: 'POST',
        body: JSON.stringify({
          decision,
          customerApprovalMethod: decision === 'CANCEL' ? null : decisionMethod,
          customerApprovalReference:
            decision === 'APPROVE' ? decisionRef.trim() : decisionRef.trim() || null,
          decisionNotes: decisionNotes.trim(),
        }),
      });
      notify(
        decision === 'APPROVE'
          ? 'Price approval committed and source switched.'
          : decision === 'REJECT'
            ? 'Price approval rejected.'
            : 'Price approval cancelled.'
      );
      setDecidingApproval(null);
      setDecisionRef('');
      setDecisionNotes('');
      await refreshAll();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Approval decision failed.', 'error');
    } finally {
      setDecisionBusy(false);
    }
  };

  const summary = queueData?.summary;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Order Sourcing & Store Switching"
        description="Compare eligible active store offerings across purchase items and service bookings, process higher-price customer approvals, and track offline overpayment reconciliation."
        actions={
          <SecondaryButton onClick={() => void refreshAll()}>
            <RefreshCw className="w-4 h-4" />
            Refresh
          </SecondaryButton>
        }
      />

      {/* Summary Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white border border-slate-200 rounded-lg p-4">
          <div className="text-xs font-medium text-slate-500">Tracked Order Lines</div>
          <div className="mt-2 font-mono tabular-nums text-2xl font-semibold text-slate-900">
            {summary ? summary.totalItems : '—'}
          </div>
          <div className="mt-1 text-[11px] text-slate-500">Purchase items &amp; bookings</div>
        </div>
        <div className="bg-white border border-slate-200 rounded-lg p-4">
          <div className="text-xs font-medium text-slate-500">Unavailable / Unassigned</div>
          <div
            className={`mt-2 font-mono tabular-nums text-2xl font-semibold ${
              summary && summary.unavailableCount + summary.unassignedCount > 0
                ? 'text-red-700'
                : 'text-slate-900'
            }`}
          >
            {summary ? summary.unavailableCount + summary.unassignedCount : '—'}
          </div>
          <div className="mt-1 text-[11px] text-slate-500">
            {summary ? `${summary.unavailableCount} unavailable · ${summary.unassignedCount} unassigned` : ''}
          </div>
        </div>
        <div className="bg-white border border-slate-200 rounded-lg p-4">
          <div className="text-xs font-medium text-slate-500">Pending Price Approvals</div>
          <div
            className={`mt-2 font-mono tabular-nums text-2xl font-semibold ${
              (approvalsData?.pendingCount ?? 0) > 0 ? 'text-amber-700' : 'text-slate-900'
            }`}
          >
            {approvalsData ? approvalsData.pendingCount : '—'}
          </div>
          <div className="mt-1 text-[11px] text-slate-500">Awaiting customer confirmation</div>
        </div>
        <div className="bg-white border border-slate-200 rounded-lg p-4">
          <div className="text-xs font-medium text-slate-500">Pending Overpayment Reconciliation</div>
          <div
            className={`mt-2 font-mono tabular-nums text-2xl font-semibold ${
              (summary?.pendingReconciliationCount ?? 0) > 0 ? 'text-amber-700' : 'text-slate-900'
            }`}
          >
            {summary ? summary.pendingReconciliationCount : '—'}
          </div>
          <div className="mt-1 text-[11px] text-slate-500">Lower-price switches after payment</div>
        </div>
      </div>

      {/* Tabs */}
      <div className="border-b border-slate-200 flex items-center gap-6">
        {(
          [
            { id: 'queue', label: 'Sourcing Queue' },
            {
              id: 'approvals',
              label: `Price Approvals${approvalsData?.pendingCount ? ` (${approvalsData.pendingCount})` : ''}`,
            },
            { id: 'history', label: 'Sourcing History' },
          ] as Array<{ id: ActiveTab; label: string }>
        ).map((item) => (
          <button
            key={item.id}
            type="button"
            onClick={() => setTab(item.id)}
            className={`pb-3 text-sm font-medium border-b-2 transition-colors whitespace-nowrap ${
              tab === item.id
                ? 'border-[#1D4ED8] text-[#1D4ED8]'
                : 'border-transparent text-slate-600 hover:text-slate-900'
            }`}
          >
            {item.label}
          </button>
        ))}
      </div>

      {/* Tab 1: Queue */}
      {tab === 'queue' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center gap-3">
            <SearchInput
              value={queueSearch}
              onChange={(v) => {
                setQueueSearch(v);
                setQueuePage(1);
              }}
              placeholder="Search order ref, item, customer, or store"
            />
            <FilterSelect
              ariaLabel="Filter by entity type"
              value={queueEntityType}
              onChange={(v) => {
                setQueueEntityType(v);
                setQueuePage(1);
              }}
              options={[
                { value: 'ALL', label: 'All Order Types' },
                { value: 'PURCHASE_ITEM', label: 'Purchase Line Items' },
                { value: 'BOOKING', label: 'Service Bookings' },
              ]}
            />
            <FilterSelect
              ariaLabel="Filter by sourcing status"
              value={queueStatus}
              onChange={(v) => {
                setQueueStatus(v);
                setQueuePage(1);
              }}
              options={[
                { value: 'ALL', label: 'All Sourcing Statuses' },
                { value: 'UNASSIGNED', label: 'Unassigned' },
                { value: 'ASSIGNED', label: 'Assigned' },
                { value: 'REASSIGNED', label: 'Reassigned' },
                { value: 'SOURCE_UNAVAILABLE', label: 'Source Unavailable' },
                { value: 'PENDING_PRICE_APPROVAL', label: 'Pending Price Approval' },
              ]}
            />
            <FilterSelect
              ariaLabel="Filter by reconciliation status"
              value={queueReconStatus}
              onChange={(v) => {
                setQueueReconStatus(v);
                setQueuePage(1);
              }}
              options={[
                { value: 'ALL', label: 'All Reconciliations' },
                { value: 'PENDING_RECONCILIATION', label: 'Pending Reconciliation' },
                { value: 'RECONCILED', label: 'Reconciled' },
                { value: 'NOT_REQUIRED', label: 'Not Required' },
              ]}
            />
          </div>

          {queueError && <ErrorBanner message={queueError} onRetry={() => void loadQueue()} />}

          {queueLoading && !queueData ? (
            <TableSkeleton rows={6} cols={6} />
          ) : queueData && queueData.items.length === 0 ? (
            <EmptyState
              title="No matching order items"
              description="Adjust your sourcing or reconciliation filters to view order lines."
            />
          ) : (
            <>
              <div className="bg-white border border-slate-200 rounded-lg overflow-x-auto">
                <table className="w-full text-left border-collapse text-sm">
                  <thead>
                    <tr className="border-b border-slate-200 bg-slate-50/70 text-xs font-semibold text-slate-600">
                      <th className="py-3 px-4">Order / Item Ref</th>
                      <th className="py-3 px-4">Product / Service</th>
                      <th className="py-3 px-4">Current Store</th>
                      <th className="py-3 px-4 text-right">Accepted Price</th>
                      <th className="py-3 px-4">Sourcing Status</th>
                      <th className="py-3 px-4">Reconciliation</th>
                      <th className="py-3 px-4 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {(queueData?.items || []).map((row) => (
                      <tr
                        key={`${row.entityType}:${row.orderId}:${row.itemRef ?? 'booking'}`}
                        className="hover:bg-slate-50/70"
                      >
                        <td className="py-3 px-4">
                          <div className="font-mono text-xs font-medium text-slate-900">
                            {row.orderReference}
                          </div>
                          <div className="text-[11px] font-mono text-slate-500">
                            {row.entityType === 'PURCHASE_ITEM'
                              ? `Item ${row.itemRef}`
                              : 'Service Booking'}
                          </div>
                        </td>
                        <td className="py-3 px-4">
                          <div className="font-medium text-slate-900">
                            {row.itemName}
                            {row.quantity > 1 ? ` × ${row.quantity}` : ''}
                          </div>
                          <div className="text-xs text-slate-500">
                            {row.customerName} · <StatusText value={row.orderStatus} />
                          </div>
                        </td>
                        <td className="py-3 px-4 text-xs">
                          <div className="font-medium text-slate-900">
                            {row.currentStoreCode || 'Unassigned'}
                          </div>
                          {row.currentStoreName && (
                            <div className="text-[11px] text-slate-500">{row.currentStoreName}</div>
                          )}
                        </td>
                        <td className="py-3 px-4 text-right font-mono tabular-nums text-xs">
                          <div className="font-medium text-slate-900">
                            {formatPaise(row.acceptedUnitPricePaise)}
                          </div>
                          <div className="text-[11px] text-slate-500">
                            {row.eligibleAlternativeCount} active alt
                          </div>
                        </td>
                        <td className="py-3 px-4">
                          <StatusText value={row.sourcingStatus} />
                        </td>
                        <td className="py-3 px-4">
                          {row.reconciliationStatus ? (
                            <div>
                              <StatusText value={row.reconciliationStatus} />
                              {row.remainingUnreconciledPaise > 0 && (
                                <div className="text-[11px] font-mono text-amber-800">
                                  Due: {formatPaise(row.remainingUnreconciledPaise)}
                                </div>
                              )}
                            </div>
                          ) : (
                            <span className="text-xs text-slate-400">—</span>
                          )}
                        </td>
                        <td className="py-3 px-4 text-right space-x-3 whitespace-nowrap">
                          <button
                            type="button"
                            onClick={() =>
                              setCompareTarget({
                                entityType: row.entityType,
                                orderId: row.orderId,
                                itemRef: row.itemRef,
                              })
                            }
                            className="inline-flex items-center gap-1 text-xs font-medium text-[#1D4ED8] hover:underline"
                          >
                            <ArrowLeftRight className="w-3.5 h-3.5" />
                            Compare
                          </button>
                          <Link
                            href={
                              row.entityType === 'PURCHASE_ITEM'
                                ? `/purchases?search=${encodeURIComponent(row.orderReference)}`
                                : `/bookings?search=${encodeURIComponent(row.orderReference)}`
                            }
                            className="inline-flex items-center gap-1 text-xs font-medium text-slate-600 hover:text-slate-900 hover:underline"
                          >
                            Order
                            <ExternalLink className="w-3 h-3" />
                          </Link>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {queueData && (
                <Pagination
                  page={queueData.page}
                  totalPages={queueData.totalPages}
                  total={queueData.total}
                  pageSize={queueData.pageSize}
                  onPageChange={setQueuePage}
                />
              )}
            </>
          )}
        </div>
      )}

      {/* Tab 2: Price Approvals */}
      {tab === 'approvals' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center gap-3">
            <SearchInput
              value={approvalSearch}
              onChange={(v) => {
                setApprovalSearch(v);
                setApprovalPage(1);
              }}
              placeholder="Search order ref, item, or target store"
            />
            <FilterSelect
              ariaLabel="Filter by approval status"
              value={approvalStatusFilter}
              onChange={(v) => {
                setApprovalStatusFilter(v);
                setApprovalPage(1);
              }}
              options={[
                { value: 'PENDING_APPROVAL', label: 'Pending Approval' },
                { value: 'APPROVED', label: 'Approved' },
                { value: 'REJECTED', label: 'Rejected' },
                { value: 'CANCELLED', label: 'Cancelled' },
                { value: 'ALL', label: 'All Approvals' },
              ]}
            />
          </div>

          {approvalsError && (
            <ErrorBanner message={approvalsError} onRetry={() => void loadApprovals()} />
          )}

          {approvalsLoading && !approvalsData ? (
            <TableSkeleton rows={5} cols={6} />
          ) : approvalsData && approvalsData.items.length === 0 ? (
            <EmptyState
              title="No price approval requests found"
              description="Higher-price sourcing requests appear here until approved, rejected, or cancelled."
            />
          ) : (
            <>
              <div className="bg-white border border-slate-200 rounded-lg overflow-x-auto">
                <table className="w-full text-left border-collapse text-sm">
                  <thead>
                    <tr className="border-b border-slate-200 bg-slate-50/70 text-xs font-semibold text-slate-600">
                      <th className="py-3 px-4">Order</th>
                      <th className="py-3 px-4">Item / Service</th>
                      <th className="py-3 px-4">Target Store</th>
                      <th className="py-3 px-4 text-right">Accepted → Proposed</th>
                      <th className="py-3 px-4">Status</th>
                      <th className="py-3 px-4">Requested</th>
                      <th className="py-3 px-4 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {(approvalsData?.items || []).map((app) => (
                      <tr key={app.id} className="hover:bg-slate-50/70">
                        <td className="py-3 px-4">
                          <div className="font-mono text-xs font-medium text-slate-900">
                            {app.orderReference}
                          </div>
                          <div className="text-[11px] text-slate-500">
                            {app.entityType === 'PURCHASE_ITEM'
                              ? `Item ${app.purchaseItemRef}`
                              : 'Booking'}
                          </div>
                        </td>
                        <td className="py-3 px-4">
                          <div className="font-medium text-slate-900">{app.itemName}</div>
                          <div className="text-xs text-slate-500 truncate max-w-xs">
                            {app.reason}
                          </div>
                        </td>
                        <td className="py-3 px-4 text-xs">
                          <div className="font-medium text-slate-900">
                            {app.previousStoreCode || 'Unassigned'} → {app.targetStoreCode}
                          </div>
                          <div className="text-[11px] text-slate-500">
                            {app.isConnectedStore ? 'Connected Store (0%)' : 'Standard (+5% MRP)'}
                          </div>
                        </td>
                        <td className="py-3 px-4 text-right font-mono tabular-nums text-xs">
                          <div>
                            {formatPaise(app.acceptedUnitPricePaise)} →{' '}
                            <span className="font-semibold text-slate-900">
                              {formatPaise(app.proposedUnitPricePaise)}
                            </span>
                          </div>
                          <div className="text-[11px] text-amber-800">
                            Line delta: +{formatPaise(app.deltaPaise)}
                          </div>
                        </td>
                        <td className="py-3 px-4">
                          <StatusText value={app.status} />
                          {app.customerApprovalMethod && (
                            <div className="text-[11px] text-slate-500">
                              {app.customerApprovalMethod}
                            </div>
                          )}
                        </td>
                        <td className="py-3 px-4 text-xs text-slate-500">
                          <div>{app.requestedByAdminName}</div>
                          <div className="font-mono text-[11px]">{formatDateTime(app.requestedAt)}</div>
                        </td>
                        <td className="py-3 px-4 text-right">
                          {app.status === 'PENDING_APPROVAL' ? (
                            <button
                              type="button"
                              onClick={() => {
                                setDecidingApproval(app);
                                setDecisionMethod('PHONE_CALL');
                                setDecisionRef('');
                                setDecisionNotes('');
                              }}
                              className="text-xs font-medium text-[#1D4ED8] hover:underline whitespace-nowrap"
                            >
                              Decide
                            </button>
                          ) : (
                            <span className="text-xs text-slate-400">Closed</span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {approvalsData && (
                <Pagination
                  page={approvalsData.page}
                  totalPages={approvalsData.totalPages}
                  total={approvalsData.total}
                  pageSize={approvalsData.pageSize}
                  onPageChange={setApprovalPage}
                />
              )}
            </>
          )}
        </div>
      )}

      {/* Tab 3: History */}
      {tab === 'history' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center gap-3">
            <SearchInput
              value={historySearch}
              onChange={(v) => {
                setHistorySearch(v);
                setHistoryPage(1);
              }}
              placeholder="Search ref, store code, actor, or reason"
            />
            <FilterSelect
              ariaLabel="Filter history by entity type"
              value={historyEntityType}
              onChange={(v) => {
                setHistoryEntityType(v);
                setHistoryPage(1);
              }}
              options={[
                { value: 'ALL', label: 'All Order Types' },
                { value: 'PURCHASE_ITEM', label: 'Purchase Items' },
                { value: 'BOOKING', label: 'Bookings' },
              ]}
            />
            <FilterSelect
              ariaLabel="Filter history by event type"
              value={historyEventType}
              onChange={(v) => {
                setHistoryEventType(v);
                setHistoryPage(1);
              }}
              options={[
                { value: 'ALL', label: 'All Event Types' },
                { value: 'INITIAL_SNAPSHOT', label: 'Initial Snapshot' },
                { value: 'SOURCE_SWITCHED', label: 'Source Switched' },
                { value: 'MARKED_UNAVAILABLE', label: 'Marked Unavailable' },
                { value: 'PRICE_APPROVAL_REQUESTED', label: 'Approval Requested' },
                { value: 'PRICE_APPROVAL_APPROVED', label: 'Approval Approved' },
                { value: 'PRICE_APPROVAL_REJECTED', label: 'Approval Rejected' },
                { value: 'PRICE_APPROVAL_CANCELLED', label: 'Approval Cancelled' },
              ]}
            />
          </div>

          {historyError && <ErrorBanner message={historyError} onRetry={() => void loadHistory()} />}

          {historyLoading && !historyData ? (
            <TableSkeleton rows={6} cols={6} />
          ) : historyData && historyData.items.length === 0 ? (
            <EmptyState
              title="No sourcing history events"
              description="Append-only sourcing snapshots, switches, and approval events will appear here."
            />
          ) : (
            <>
              <div className="bg-white border border-slate-200 rounded-lg overflow-x-auto">
                <table className="w-full text-left border-collapse text-sm">
                  <thead>
                    <tr className="border-b border-slate-200 bg-slate-50/70 text-xs font-semibold text-slate-600">
                      <th className="py-3 px-4">Timestamp</th>
                      <th className="py-3 px-4">Order &amp; Ref</th>
                      <th className="py-3 px-4">Event</th>
                      <th className="py-3 px-4">Store Transition</th>
                      <th className="py-3 px-4 text-right">Accepted / Total</th>
                      <th className="py-3 px-4">Pricing Context</th>
                      <th className="py-3 px-4">Actor &amp; Reason</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {(historyData?.items || []).map((h) => (
                      <tr key={h.id} className="hover:bg-slate-50/70">
                        <td className="py-3 px-4 font-mono tabular-nums text-xs text-slate-500 whitespace-nowrap">
                          {formatDateTime(h.createdAt)}
                        </td>
                        <td className="py-3 px-4">
                          <div className="font-mono text-xs font-medium text-slate-900">
                            {h.orderReference}
                          </div>
                          <div className="text-[11px] font-mono text-slate-500">
                            {h.purchaseItemRef || 'Booking'}
                          </div>
                        </td>
                        <td className="py-3 px-4">
                          <StatusText value={h.eventType} />
                        </td>
                        <td className="py-3 px-4 font-mono text-xs text-slate-800 whitespace-nowrap">
                          {(h.previousStoreCode || 'Unassigned') +
                            ' → ' +
                            (h.newStoreCode || 'Unassigned')}
                        </td>
                        <td className="py-3 px-4 text-right font-mono tabular-nums text-xs">
                          <div>{formatPaise(h.acceptedUnitPricePaise)}</div>
                          <div className="text-[11px] text-slate-500">
                            Order: {formatPaise(h.orderTotalBeforePaise)} →{' '}
                            {formatPaise(h.orderTotalAfterPaise)}
                          </div>
                        </td>
                        <td className="py-3 px-4 text-xs">
                          <div>
                            <StatusText value={h.pricingContextStatus} />
                          </div>
                          <div className="text-[11px] text-slate-500">
                            {h.pricingContextStatus === 'EXPLICIT_INPUT'
                              ? h.isConnectedStore
                                ? 'Connected (0%)'
                                : 'Standard (+5% MRP)'
                              : h.pricingContextStatus === 'UNKNOWN_DEFERRED'
                                ? 'Membership context deferred'
                                : 'Service (0%)'}
                          </div>
                        </td>
                        <td className="py-3 px-4 text-xs text-slate-600 max-w-xs">
                          <div className="font-medium text-slate-900">{h.actorName}</div>
                          <div className="truncate">{h.reason || '—'}</div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {historyData && (
                <>
                  <p className="text-xs text-slate-500">
                    Read-only append-only ledger (showing {historyData.totalStoredCount} cached events up to {historyData.snapshotLimit} snapshot limit).
                  </p>
                  <Pagination
                    page={historyData.page}
                    totalPages={historyData.totalPages}
                    total={historyData.total}
                    pageSize={historyData.pageSize}
                    onPageChange={setHistoryPage}
                  />
                </>
              )}
            </>
          )}
        </div>
      )}

      {/* Comparison Modal */}
      {compareTarget && (
        <OrderSourceComparisonModal
          open={Boolean(compareTarget)}
          onClose={() => setCompareTarget(null)}
          entityType={compareTarget.entityType}
          orderId={compareTarget.orderId}
          itemRef={compareTarget.itemRef}
          onSwitched={refreshAll}
        />
      )}

      {/* Price Approval Decision Modal */}
      <Modal
        open={Boolean(decidingApproval)}
        onClose={() => setDecidingApproval(null)}
        title={
          decidingApproval
            ? `Customer Price Approval · ${decidingApproval.orderReference}`
            : 'Price Approval Decision'
        }
        description={
          decidingApproval
            ? `${decidingApproval.itemName} · ${decidingApproval.targetStoreCode} (${formatPaise(decidingApproval.acceptedUnitPricePaise)} → ${formatPaise(decidingApproval.proposedUnitPricePaise)})`
            : undefined
        }
      >
        {decidingApproval && (
          <div className="space-y-4">
            <div className="p-3 bg-slate-50 border border-slate-200 rounded-md text-xs space-y-1">
              <div>
                <span className="text-slate-500">Request Reason:</span>{' '}
                <span className="text-slate-900">{decidingApproval.reason}</span>
              </div>
              <div className="font-mono tabular-nums text-slate-700">
                Order Total Impact: {formatPaise(decidingApproval.orderTotalBeforePaise)} →{' '}
                {formatPaise(decidingApproval.orderTotalAfterPaise)}
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <FormField label="Customer Contact Method">
                <select
                  value={decisionMethod}
                  onChange={(e) => setDecisionMethod(e.target.value as CustomerApprovalMethod)}
                  className={INPUT_CLASS}
                >
                  <option value="PHONE_CALL">Phone Call</option>
                  <option value="WHATSAPP">WhatsApp</option>
                  <option value="EMAIL">Email</option>
                  <option value="IN_PERSON">In Person</option>
                </select>
              </FormField>
              <FormField label="Customer Confirmation Ref" hint="Required to Approve">
                <input
                  type="text"
                  value={decisionRef}
                  onChange={(e) => setDecisionRef(e.target.value)}
                  placeholder="e.g. WA-99812"
                  className={INPUT_CLASS}
                />
              </FormField>
            </div>

            <FormField label="Decision Notes" required>
              <input
                type="text"
                value={decisionNotes}
                onChange={(e) => setDecisionNotes(e.target.value)}
                placeholder="Document customer decision"
                className={INPUT_CLASS}
              />
            </FormField>

            <div className="flex flex-wrap justify-end gap-2 pt-2">
              <SecondaryButton
                disabled={decisionBusy || decisionNotes.trim().length < 3}
                onClick={() => void handleDecision('CANCEL')}
              >
                Cancel Request
              </SecondaryButton>
              <DangerButton
                disabled={decisionBusy || decisionNotes.trim().length < 3}
                onClick={() => void handleDecision('REJECT')}
              >
                Reject
              </DangerButton>
              <PrimaryButton
                disabled={
                  decisionBusy ||
                  decisionNotes.trim().length < 3 ||
                  decisionRef.trim().length < 2
                }
                onClick={() => void handleDecision('APPROVE')}
              >
                Approve &amp; Switch
              </PrimaryButton>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}
