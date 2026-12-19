'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { AlertTriangle, ArrowLeftRight, CheckCircle2, Info, RefreshCw } from 'lucide-react';
import { apiFetch } from '@/lib/api-client';
import { useToast } from '@/components/ui/ToastProvider';
import {
  ErrorBanner,
  FormField,
  formatCurrency,
  INPUT_CLASS,
  Modal,
  PrimaryButton,
  SecondaryButton,
  StatusText,
} from '@/components/ui/Primitives';
import type {
  SourcingComparisonCandidate,
  SourcingComparisonResult,
  SourcingEntityType,
} from '@/types';

function formatPaiseCurrency(paise: number | null | undefined): string {
  if (paise === null || paise === undefined) return '—';
  return formatCurrency(paise / 100);
}

export function OrderSourceComparisonModal({
  open,
  onClose,
  entityType,
  orderId,
  itemRef,
  onSwitched,
}: {
  open: boolean;
  onClose: () => void;
  entityType: SourcingEntityType;
  orderId: string;
  itemRef?: string | null;
  onSwitched: () => Promise<void> | void;
}) {
  const { notify } = useToast();
  const [isConnectedStore, setIsConnectedStore] = useState(false);
  const [comparison, setComparison] = useState<SourcingComparisonResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [selectedOfferingId, setSelectedOfferingId] = useState<string | null>(null);
  const [reason, setReason] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const loadComparison = useCallback(async () => {
    if (!open || !orderId) return;
    if (entityType === 'PURCHASE_ITEM' && !itemRef) return;
    setLoading(true);
    setError('');
    try {
      const url =
        entityType === 'PURCHASE_ITEM'
          ? `/api/v1/admin/sourcing/purchases/${encodeURIComponent(orderId)}/items/${encodeURIComponent(itemRef!)}/compare?isConnectedStore=${String(isConnectedStore)}`
          : `/api/v1/admin/sourcing/bookings/${encodeURIComponent(orderId)}/compare`;
      const res = await apiFetch<{ comparison: SourcingComparisonResult }>(url);
      setComparison(res.comparison);
      const defaultCandidate =
        res.comparison.eligibleAlternatives.find((c) => !c.isCurrentSource) ??
        res.comparison.eligibleAlternatives[0] ??
        null;
      setSelectedOfferingId((prev) =>
        prev && res.comparison.eligibleAlternatives.some((c) => c.offeringId === prev)
          ? prev
          : defaultCandidate?.offeringId ?? null
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to compare eligible store offerings.');
    } finally {
      setLoading(false);
    }
  }, [open, entityType, orderId, itemRef, isConnectedStore]);

  useEffect(() => {
    if (!open) return;
    const timer = window.setTimeout(() => {
      void loadComparison();
    }, 0);
    return () => window.clearTimeout(timer);
  }, [open, loadComparison]);

  const selectedCandidate: SourcingComparisonCandidate | null =
    comparison?.eligibleAlternatives.find((c) => c.offeringId === selectedOfferingId) ?? null;

  const isHigherPrice = selectedCandidate?.priceDirection === 'HIGHER';
  const isActionBlocked =
    Boolean(comparison?.isPurchaseRefunded) ||
    Boolean(comparison?.isBookingTerminal) ||
    Boolean(comparison?.pendingApproval);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!comparison || !selectedCandidate) return;
    if (reason.trim().length < 3) {
      setError('Enter a reason of at least 3 characters.');
      return;
    }
    setSubmitting(true);
    setError('');
    try {
      const url =
        entityType === 'PURCHASE_ITEM'
          ? `/api/v1/admin/sourcing/purchases/${encodeURIComponent(orderId)}/items/${encodeURIComponent(itemRef!)}/switch`
          : `/api/v1/admin/sourcing/bookings/${encodeURIComponent(orderId)}/switch`;
      const payload =
        entityType === 'PURCHASE_ITEM'
          ? {
              targetOfferingId: selectedCandidate.offeringId,
              reason: reason.trim(),
              isConnectedStore,
              requestPriceApproval: isHigherPrice,
            }
          : {
              targetOfferingId: selectedCandidate.offeringId,
              reason: reason.trim(),
              requestPriceApproval: isHigherPrice,
            };

      const res = await apiFetch<{
        outcome: 'SWITCHED' | 'PENDING_PRICE_APPROVAL';
        overpaymentFlagged?: boolean;
      }>(url, {
        method: 'POST',
        body: JSON.stringify(payload),
      });

      if (res.outcome === 'PENDING_PRICE_APPROVAL') {
        notify('Higher-price customer approval request created.');
      } else if (res.overpaymentFlagged) {
        notify('Source switched. Lower price created a pending overpayment reconciliation.');
      } else {
        notify('Order source switched successfully.');
      }
      setReason('');
      await onSwitched();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to switch order source.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={
        comparison
          ? `Compare Eligible Stores · ${comparison.orderReference}`
          : 'Compare Eligible Store Offerings'
      }
      description={
        comparison
          ? `${comparison.itemName}${comparison.quantity > 1 ? ` (Qty ${comparison.quantity})` : ''} · Accepted unit price: ${formatPaiseCurrency(comparison.acceptedUnitPricePaise)}`
          : 'Evaluate active store offerings ordered by customer-facing price and deterministic tie-breaking.'
      }
      maxWidth="max-w-3xl"
    >
      <div className="space-y-5">
        {entityType === 'PURCHASE_ITEM' && (
          <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-md space-y-2.5">
            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
              <div>
                <div className="text-xs font-semibold text-slate-800">
                  Store Pricing Membership Context
                </div>
                <p className="text-[11px] text-slate-600 mt-0.5">
                  {comparison?.membershipDeferredNotice ??
                    'Specify whether the target order uses Connected Store (0% markup) or Standard Store (+5% markup capped at MRP).'}
                </p>
              </div>
              <div className="inline-flex rounded-md border border-slate-300 bg-white overflow-hidden shrink-0">
                <button
                  type="button"
                  onClick={() => setIsConnectedStore(false)}
                  className={`px-3 py-1.5 text-xs font-medium transition-colors ${
                    !isConnectedStore
                      ? 'bg-[#1D4ED8] text-white'
                      : 'text-slate-700 hover:bg-slate-50'
                  }`}
                >
                  Standard (+5% MRP-capped)
                </button>
                <button
                  type="button"
                  onClick={() => setIsConnectedStore(true)}
                  className={`px-3 py-1.5 text-xs font-medium border-l border-slate-300 transition-colors ${
                    isConnectedStore
                      ? 'bg-[#1D4ED8] text-white'
                      : 'text-slate-700 hover:bg-slate-50'
                  }`}
                >
                  Connected Store (0%)
                </button>
              </div>
            </div>
          </div>
        )}

        {comparison?.isPurchaseRefunded && (
          <div className="flex items-start gap-2.5 p-3 bg-red-50 border border-red-200 rounded-md text-xs text-red-900">
            <AlertTriangle className="w-4 h-4 text-red-700 shrink-0 mt-0.5" />
            <span>
              This purchase is fully refunded and locked against further sourcing switches or price-approval requests.
            </span>
          </div>
        )}

        {comparison?.isBookingTerminal && (
          <div className="flex items-start gap-2.5 p-3 bg-amber-50 border border-amber-200 rounded-md text-xs text-amber-900">
            <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
            <span>
              This booking is in a terminal status and cannot be reassigned.
            </span>
          </div>
        )}

        {comparison?.pendingApproval && (
          <div className="flex items-start gap-2.5 p-3 bg-amber-50 border border-amber-200 rounded-md text-xs text-amber-900">
            <Info className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
            <span>
              A higher-price customer approval request to{' '}
              <span className="font-semibold">{comparison.pendingApproval.targetStoreCode}</span> (
              {formatPaiseCurrency(comparison.pendingApproval.proposedUnitPricePaise)}) is currently pending. Decide or cancel it in the order panel before switching again.
            </span>
          </div>
        )}

        {error && <ErrorBanner message={error} onRetry={() => void loadComparison()} />}

        {loading && !comparison ? (
          <div className="py-10 text-center text-xs text-slate-500 flex items-center justify-center gap-2">
            <RefreshCw className="w-4 h-4 animate-spin" />
            Evaluating eligible store offerings...
          </div>
        ) : comparison ? (
          <>
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <h3 className="text-xs font-semibold text-slate-800">
                  Eligible Store Offerings ({comparison.eligibleAlternatives.length})
                </h3>
                <span className="text-[11px] text-slate-500 font-mono tabular-nums">
                  Current Store: {comparison.currentStoreCode || 'Unassigned'}
                </span>
              </div>

              {comparison.eligibleAlternatives.length === 0 ? (
                <div className="p-4 border border-slate-200 rounded-md text-xs text-slate-600 bg-slate-50">
                  No eligible active store offerings are currently available for this item.
                </div>
              ) : (
                <div className="border border-slate-200 rounded-md overflow-x-auto">
                  <table className="w-full text-left text-xs border-collapse">
                    <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                      <tr>
                        <th className="py-2 px-3">Select</th>
                        <th className="py-2 px-3">Store</th>
                        <th className="py-2 px-3 text-right">Store Base</th>
                        <th className="py-2 px-3 text-right">Customer Unit</th>
                        <th className="py-2 px-3 text-right">Line Delta</th>
                        <th className="py-2 px-3">Direction / Notes</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {comparison.eligibleAlternatives.map((cand) => {
                        const checked = selectedOfferingId === cand.offeringId;
                        const disabled = cand.isCurrentSource && comparison.sourcingStatus !== 'SOURCE_UNAVAILABLE';
                        return (
                          <tr
                            key={cand.offeringId}
                            onClick={() => {
                              if (!disabled) setSelectedOfferingId(cand.offeringId);
                            }}
                            className={`${
                              disabled
                                ? 'bg-slate-50/70 text-slate-400 cursor-not-allowed'
                                : checked
                                  ? 'bg-blue-50/60 cursor-pointer'
                                  : 'hover:bg-slate-50 cursor-pointer'
                            }`}
                          >
                            <td className="py-2.5 px-3">
                              <input
                                type="radio"
                                name="sourcingTargetOffering"
                                checked={checked}
                                disabled={disabled}
                                onChange={() => setSelectedOfferingId(cand.offeringId)}
                              />
                            </td>
                            <td className="py-2.5 px-3">
                              <div className="font-medium text-slate-900">
                                {cand.storeCode} · {cand.storeName}
                              </div>
                              <div className="text-[11px] text-slate-500 space-x-2">
                                {cand.isRecommendedTieBreakWinner && (
                                  <span className="font-semibold text-emerald-700">
                                    Recommended (Lowest / Tie-Break)
                                  </span>
                                )}
                                {cand.isCurrentSource && (
                                  <span className="font-semibold text-slate-600">
                                    Current Source
                                  </span>
                                )}
                              </div>
                            </td>
                            <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                              {formatPaiseCurrency(cand.storeBaseUnitPaise)}
                            </td>
                            <td className="py-2.5 px-3 text-right font-mono tabular-nums font-medium text-slate-900">
                              <div>{formatPaiseCurrency(cand.customerFacingUnitPaise)}</div>
                              {cand.wasCappedAtMrp && (
                                <div className="text-[10px] text-blue-700">MRP-capped</div>
                              )}
                            </td>
                            <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                              {cand.deltaLinePaise === null
                                ? '—'
                                : cand.deltaLinePaise > 0
                                  ? `+${formatPaiseCurrency(cand.deltaLinePaise)}`
                                  : cand.deltaLinePaise < 0
                                    ? `-${formatPaiseCurrency(Math.abs(cand.deltaLinePaise))}`
                                    : '₹0.00'}
                            </td>
                            <td className="py-2.5 px-3">
                              {cand.priceDirection && <StatusText value={cand.priceDirection} />}
                              {cand.blockedByPostReconciliationShortfall && (
                                <div className="text-[11px] text-red-700 mt-0.5">
                                  Shortfall due: {formatPaiseCurrency(cand.projectedAdditionalAmountDuePaise)}
                                </div>
                              )}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </div>

            {comparison.ineligibleAlternatives.length > 0 && (
              <div className="space-y-1.5">
                <div className="text-xs font-semibold text-slate-700">
                  Ineligible Store Offerings ({comparison.ineligibleAlternatives.length})
                </div>
                <div className="border border-slate-200 rounded-md divide-y divide-slate-100 bg-slate-50/50">
                  {comparison.ineligibleAlternatives.map((cand) => (
                    <div key={cand.offeringId} className="px-3 py-2 text-xs flex items-start justify-between gap-4">
                      <div>
                        <span className="font-medium text-slate-700">
                          {cand.storeCode} · {cand.storeName}
                        </span>
                        <span className="ml-2 text-slate-500">
                          ({formatPaiseCurrency(cand.storeBaseUnitPaise)})
                        </span>
                      </div>
                      <div className="text-[11px] text-red-700 text-right">
                        {cand.ineligibleReasons.join(' ')}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {selectedCandidate && !isActionBlocked && !(selectedCandidate.isCurrentSource && comparison.sourcingStatus !== 'SOURCE_UNAVAILABLE') && (
              <form onSubmit={handleSubmit} className="pt-4 border-t border-slate-200 space-y-3">
                {selectedCandidate.blockedByPostReconciliationShortfall && (
                  <div className="p-3 bg-amber-50 border border-amber-200 rounded-md text-xs text-amber-900">
                    Because an earlier overpayment refund was already settled on this purchase, an additional offline payment of{' '}
                    <span className="font-mono font-semibold">
                      {formatPaiseCurrency(selectedCandidate.projectedAdditionalAmountDuePaise)}
                    </span>{' '}
                    must be recorded before approving a higher-price switch. You may still create the customer approval request first.
                  </div>
                )}

                {isHigherPrice ? (
                  <div className="p-3 bg-amber-50 border border-amber-200 rounded-md text-xs text-amber-900">
                    Higher-price guard: target unit price ({formatPaiseCurrency(selectedCandidate.customerFacingUnitPaise)}) exceeds accepted unit price ({formatPaiseCurrency(comparison.acceptedUnitPricePaise)}). This creates a pending customer price approval request instead of switching immediately.
                  </div>
                ) : (
                  <div className="flex items-start gap-2 p-3 bg-emerald-50 border border-emerald-200 rounded-md text-xs text-emerald-900">
                    <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0 mt-0.5" />
                    <span>
                      Target price is lower than or equal to the accepted price and will switch immediately
                      {entityType === 'PURCHASE_ITEM' &&
                      selectedCandidate.priceDirection === 'LOWER' &&
                      comparison.effectiveNetCollectedPaise >
                        (selectedCandidate.projectedOrderTotalPaise ?? 0)
                        ? ' and flag the overpayment difference for offline reconciliation.'
                        : '.'}
                    </span>
                  </div>
                )}

                <FormField label="Operational Sourcing Switch Reason" required>
                  <input
                    type="text"
                    value={reason}
                    onChange={(e) => setReason(e.target.value)}
                    placeholder="e.g. Original store stock exhausted; customer contacted"
                    className={INPUT_CLASS}
                    required
                  />
                </FormField>

                <div className="flex items-center justify-end gap-2">
                  <SecondaryButton onClick={onClose} disabled={submitting}>
                    Cancel
                  </SecondaryButton>
                  <PrimaryButton type="submit" disabled={submitting || reason.trim().length < 3}>
                    <ArrowLeftRight className="w-4 h-4" />
                    {submitting
                      ? 'Submitting...'
                      : isHigherPrice
                        ? 'Request Customer Price Approval'
                        : 'Confirm Immediate Switch'}
                  </PrimaryButton>
                </div>
              </form>
            )}
          </>
        ) : null}
      </div>
    </Modal>
  );
}
