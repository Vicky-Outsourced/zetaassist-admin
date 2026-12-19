'use client';

import React, { useState } from 'react';
import { AlertTriangle, ArrowLeftRight, CheckCircle2, ShieldAlert } from 'lucide-react';
import { apiFetch } from '@/lib/api-client';
import { useToast } from '@/components/ui/ToastProvider';
import {
  DangerButton,
  FormField,
  formatCurrency,
  formatDateTime,
  INPUT_CLASS,
  PrimaryButton,
  SecondaryButton,
  StatusText,
} from '@/components/ui/Primitives';
import { OrderSourceComparisonModal } from '@/components/sourcing/OrderSourceComparisonModal';
import type {
  BookingRecord,
  CustomerApprovalMethod,
  OrderPriceApprovalRecord,
  PurchaseItemSourceRecord,
  PurchaseRecord,
  SourcingEntityType,
} from '@/types';

function formatPaise(paise: number | null | undefined): string {
  if (paise === null || paise === undefined) return '—';
  return formatCurrency(paise / 100);
}

function ApprovalDecisionBox({
  approval,
  onDecided,
}: {
  approval: OrderPriceApprovalRecord;
  onDecided: () => Promise<void> | void;
}) {
  const { notify } = useToast();
  const [method, setMethod] = useState<CustomerApprovalMethod>('PHONE_CALL');
  const [refCode, setRefCode] = useState('');
  const [notes, setNotes] = useState('');
  const [busy, setBusy] = useState(false);

  const submitDecision = async (decision: 'APPROVE' | 'REJECT' | 'CANCEL') => {
    setBusy(true);
    try {
      await apiFetch(`/api/v1/admin/sourcing/approvals/${approval.id}/decision`, {
        method: 'POST',
        body: JSON.stringify({
          decision,
          customerApprovalMethod: decision === 'CANCEL' ? null : method,
          customerApprovalReference: decision === 'APPROVE' ? refCode.trim() : refCode.trim() || null,
          decisionNotes: notes.trim(),
        }),
      });
      notify(
        decision === 'APPROVE'
          ? 'Price approval committed and store switched.'
          : decision === 'REJECT'
            ? 'Price approval rejected.'
            : 'Price approval cancelled.'
      );
      await onDecided();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Unable to decide price approval.', 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="p-3.5 bg-amber-50 border border-amber-200 rounded-md space-y-3">
      <div className="flex items-start justify-between gap-2">
        <div>
          <div className="text-xs font-semibold text-amber-950">
            Pending Customer Price Approval · {approval.itemName}
          </div>
          <div className="text-[11px] text-amber-900 mt-0.5 font-mono tabular-nums">
            Target: {approval.targetStoreCode} ({approval.targetStoreName}) ·{' '}
            {formatPaise(approval.acceptedUnitPricePaise)} →{' '}
            {formatPaise(approval.proposedUnitPricePaise)} (+{formatPaise(approval.deltaPaise)})
          </div>
        </div>
        <StatusText value={approval.status} />
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
        <FormField label="Customer Contact Method">
          <select
            value={method}
            onChange={(e) => setMethod(e.target.value as CustomerApprovalMethod)}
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
            value={refCode}
            onChange={(e) => setRefCode(e.target.value)}
            placeholder="e.g. CALL-2026-881"
            className={INPUT_CLASS}
          />
        </FormField>
      </div>

      <FormField label="Decision Notes" required>
        <input
          type="text"
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
          placeholder="Record customer confirmation or rejection notes"
          className={INPUT_CLASS}
        />
      </FormField>

      <div className="flex flex-wrap gap-2">
        <PrimaryButton
          disabled={busy || notes.trim().length < 3 || refCode.trim().length < 2}
          onClick={() => void submitDecision('APPROVE')}
        >
          Approve &amp; Switch
        </PrimaryButton>
        <DangerButton
          disabled={busy || notes.trim().length < 3}
          onClick={() => void submitDecision('REJECT')}
        >
          Reject
        </DangerButton>
        <SecondaryButton
          disabled={busy || notes.trim().length < 3}
          onClick={() => void submitDecision('CANCEL')}
        >
          Cancel Request
        </SecondaryButton>
      </div>
    </div>
  );
}

export function PurchaseOrderSourcePanel({
  purchase,
  itemSources,
  priceApprovals,
  onChanged,
}: {
  purchase: PurchaseRecord;
  itemSources: PurchaseItemSourceRecord[];
  priceApprovals: OrderPriceApprovalRecord[];
  onChanged: () => Promise<void> | void;
}) {
  const { notify } = useToast();
  const [compareItemRef, setCompareItemRef] = useState<string | null>(null);
  const [unavailableItemRef, setUnavailableItemRef] = useState<string | null>(null);
  const [unavailableReason, setUnavailableReason] = useState('');
  const [busy, setBusy] = useState(false);

  // Overpayment reconciliation state
  const [reconRef, setReconRef] = useState('');
  const [reconNotes, setReconNotes] = useState('');
  const [confirmManualSettlement, setConfirmManualSettlement] = useState(false);

  const recon = purchase.paymentReconciliation;
  const isRefunded = purchase.refundStatus === 'REFUNDED' || purchase.paymentStatus === 'REFUNDED';
  const pendingApprovals = priceApprovals.filter((a) => a.status === 'PENDING_APPROVAL');

  const markUnavailable = async (itemRef: string) => {
    if (unavailableReason.trim().length < 3) return;
    setBusy(true);
    try {
      await apiFetch(
        `/api/v1/admin/sourcing/purchases/${encodeURIComponent(purchase.id)}/items/${encodeURIComponent(itemRef)}/unavailable`,
        {
          method: 'POST',
          body: JSON.stringify({ reason: unavailableReason.trim() }),
        }
      );
      notify('Purchase line source marked unavailable.');
      setUnavailableItemRef(null);
      setUnavailableReason('');
      await onChanged();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Unable to mark source unavailable.', 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleReconcile = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      await apiFetch(
        `/api/v1/admin/sourcing/purchases/${encodeURIComponent(purchase.id)}/reconcile`,
        {
          method: 'POST',
          body: JSON.stringify({
            reconciliationReference: reconRef.trim(),
            reconciliationNotes: reconNotes.trim(),
            confirmManualSettlement,
          }),
        }
      );
      notify('Overpayment reconciliation settled.');
      setReconRef('');
      setReconNotes('');
      setConfirmManualSettlement(false);
      await onChanged();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to reconcile overpayment.', 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-4 pb-5 border-b border-slate-200">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-xs font-semibold text-slate-800">
            Item-Level Order Sourcing &amp; Reconciliation
          </h3>
          <p className="text-[11px] text-slate-500">
            Original order total ({formatCurrency(purchase.originalTotalAmount ?? purchase.totalAmount)}) remains immutable. Revised accepted total:{' '}
            <span className="font-mono font-semibold text-slate-800">
              {formatCurrency(purchase.revisedAcceptedTotalAmount ?? purchase.totalAmount)}
            </span>
          </p>
        </div>
        {recon && <StatusText value={recon.status} />}
      </div>

      {isRefunded && (
        <div className="flex items-start gap-2 p-3 bg-red-50 border border-red-200 rounded-md text-xs text-red-900">
          <ShieldAlert className="w-4 h-4 text-red-700 shrink-0 mt-0.5" />
          <span>
            Full refund recorded. Further sourcing switches and higher-price approval commits are blocked on this purchase.
          </span>
        </div>
      )}

      {recon && recon.additionalAmountDuePaise > 0 && (
        <div className="flex items-start gap-2 p-3 bg-amber-50 border border-amber-200 rounded-md text-xs text-amber-900">
          <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
          <span>
            Additional offline collection due: <span className="font-mono font-semibold">{formatPaise(recon.additionalAmountDuePaise)}</span> (net collected after prior refund reconciliation: {formatPaise(recon.effectiveNetCollectedPaise)}).
          </span>
        </div>
      )}

      {/* Line Item Sourcing Table */}
      <div className="border border-slate-200 rounded-md divide-y divide-slate-200">
        {purchase.items.map((item) => {
          const src = itemSources.find((s) => s.purchaseItemRef === item.itemRef);
          const itemRef = item.itemRef ?? '';
          const isUnavailableOpen = unavailableItemRef === itemRef;
          const canEdit = !isRefunded && purchase.fulfilmentStatus !== 'CANCELLED';
          return (
            <div key={itemRef || item.productId} className="p-3 space-y-2.5 text-xs">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <div className="font-medium text-slate-900">
                    {item.productName} × {item.quantity}
                  </div>
                  <div className="text-[11px] font-mono text-slate-500">
                    Ref: {itemRef || '—'} · Store: {src?.currentStoreCode || 'Unassigned'}
                    {src?.currentStoreName ? ` (${src.currentStoreName})` : ''}
                  </div>
                </div>
                <div className="text-right">
                  <div>
                    <StatusText value={src?.sourcingStatus ?? item.sourcingStatus ?? 'UNASSIGNED'} />
                  </div>
                  <div className="font-mono tabular-nums text-[11px] text-slate-700 mt-0.5">
                    Accepted: {formatPaise(src?.acceptedUnitPricePaise ?? Math.round(item.unitPrice * 100))} / unit
                  </div>
                </div>
              </div>

              {src?.unavailabilityReason && (
                <div className="text-[11px] text-red-700">
                  Unavailable reason: {src.unavailabilityReason}
                </div>
              )}

              {canEdit && itemRef && (
                <div className="flex flex-wrap items-center gap-2">
                  <SecondaryButton onClick={() => setCompareItemRef(itemRef)}>
                    <ArrowLeftRight className="w-3.5 h-3.5" />
                    Compare / Switch Store
                  </SecondaryButton>
                  {src?.sourcingStatus !== 'SOURCE_UNAVAILABLE' && (
                    <SecondaryButton
                      onClick={() => {
                        setUnavailableItemRef(isUnavailableOpen ? null : itemRef);
                        setUnavailableReason('');
                      }}
                    >
                      Mark Source Unavailable
                    </SecondaryButton>
                  )}
                </div>
              )}

              {isUnavailableOpen && (
                <div className="pt-2 space-y-2 border-t border-slate-100">
                  <input
                    type="text"
                    value={unavailableReason}
                    onChange={(e) => setUnavailableReason(e.target.value)}
                    placeholder="Reason assigned store cannot fulfil item"
                    className={INPUT_CLASS}
                  />
                  <div className="flex gap-2">
                    <DangerButton
                      disabled={busy || unavailableReason.trim().length < 3}
                      onClick={() => void markUnavailable(itemRef)}
                    >
                      Confirm Unavailable
                    </DangerButton>
                    <SecondaryButton
                      disabled={busy}
                      onClick={() => setUnavailableItemRef(null)}
                    >
                      Cancel
                    </SecondaryButton>
                  </div>
                </div>
              )}
            </div>
          );
        })}
      </div>

      {/* Pending Customer Price Approvals */}
      {pendingApprovals.map((app) => (
        <ApprovalDecisionBox key={app.id} approval={app} onDecided={onChanged} />
      ))}

      {/* D4 Option A Overpayment Reconciliation Form */}
      {recon && recon.status === 'PENDING_RECONCILIATION' && recon.remainingUnreconciledPaise > 0 && (
        <form
          onSubmit={handleReconcile}
          className="p-3.5 bg-amber-50 border border-amber-200 rounded-md space-y-3"
        >
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-amber-950">
              Offline Overpayment Reconciliation Required
            </span>
            <span className="font-mono tabular-nums text-xs font-semibold text-amber-900">
              Overpaid: {formatPaise(recon.remainingUnreconciledPaise)}
            </span>
          </div>
          <p className="text-[11px] text-amber-900">
            Collected offline: {formatPaise(recon.collectedAmountPaise)} vs revised accepted total:{' '}
            {formatPaise(recon.revisedAcceptedTotalPaise)}. Record manual offline refund/adjustment settlement below (historical payment amount is preserved).
          </p>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <FormField label="Settlement Reference" required>
              <input
                type="text"
                value={reconRef}
                onChange={(e) => setReconRef(e.target.value)}
                placeholder="e.g. UPI-REFUND-402"
                className={INPUT_CLASS}
                required
              />
            </FormField>
            <FormField label="Reconciliation Notes" required>
              <input
                type="text"
                value={reconNotes}
                onChange={(e) => setReconNotes(e.target.value)}
                placeholder="Cash / UPI overpayment settled"
                className={INPUT_CLASS}
                required
              />
            </FormField>
          </div>
          <label className="flex items-start gap-2 text-xs text-amber-950 cursor-pointer">
            <input
              type="checkbox"
              checked={confirmManualSettlement}
              onChange={(e) => setConfirmManualSettlement(e.target.checked)}
              className="mt-0.5 rounded border-amber-400"
            />
            <span>
              I confirm manual offline overpayment settlement of{' '}
              {formatPaise(recon.remainingUnreconciledPaise)} has been completed outside the system.
            </span>
          </label>
          <PrimaryButton
            type="submit"
            disabled={
              busy ||
              !confirmManualSettlement ||
              reconRef.trim().length < 2 ||
              reconNotes.trim().length < 3
            }
          >
            <CheckCircle2 className="w-4 h-4" />
            Record Manual Reconciliation
          </PrimaryButton>
        </form>
      )}

      {recon && recon.status === 'RECONCILED' && recon.settledOverpaymentPaise > 0 && (
        <div className="p-3 bg-emerald-50 border border-emerald-200 rounded-md text-xs text-emerald-900 space-y-1">
          <div className="font-semibold">
            Overpayment Reconciled ({formatPaise(recon.settledOverpaymentPaise)} via{' '}
            {recon.reconciledVia === 'RECORD_REFUND' ? 'Record Refund' : 'Manual Settlement'})
          </div>
          <div className="text-[11px] font-mono">
            Ref: {recon.reconciliationReference || '—'} · Net Effective Collected:{' '}
            {formatPaise(recon.effectiveNetCollectedPaise)}
            {recon.reconciledAt ? ` · ${formatDateTime(recon.reconciledAt)}` : ''}
          </div>
        </div>
      )}

      <OrderSourceComparisonModal
        open={Boolean(compareItemRef)}
        onClose={() => setCompareItemRef(null)}
        entityType={'PURCHASE_ITEM' as SourcingEntityType}
        orderId={purchase.id}
        itemRef={compareItemRef}
        onSwitched={onChanged}
      />
    </div>
  );
}

export function BookingOrderSourcePanel({
  booking,
  storeCode,
  storeName,
  pendingApproval,
  onChanged,
}: {
  booking: BookingRecord;
  storeCode?: string | null;
  storeName?: string;
  pendingApproval?: OrderPriceApprovalRecord | null;
  onChanged: () => Promise<void> | void;
}) {
  const { notify } = useToast();
  const [compareOpen, setCompareOpen] = useState(false);
  const [unavailableOpen, setUnavailableOpen] = useState(false);
  const [unavailableReason, setUnavailableReason] = useState('');
  const [busy, setBusy] = useState(false);

  const isTerminal = ['COMPLETED', 'REJECTED', 'CANCELLED'].includes(booking.status);

  const handleMarkUnavailable = async () => {
    if (unavailableReason.trim().length < 3) return;
    setBusy(true);
    try {
      await apiFetch(
        `/api/v1/admin/sourcing/bookings/${encodeURIComponent(booking.id)}/unavailable`,
        {
          method: 'POST',
          body: JSON.stringify({ reason: unavailableReason.trim() }),
        }
      );
      notify('Booking store source marked unavailable.');
      setUnavailableOpen(false);
      setUnavailableReason('');
      await onChanged();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Unable to mark booking source unavailable.', 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-3 pb-5 border-b border-slate-200">
      <div className="flex items-start justify-between gap-2">
        <div>
          <h3 className="text-xs font-semibold text-slate-800">
            Service Store Sourcing
          </h3>
          <p className="text-[11px] text-slate-500 font-mono">
            Assigned: {storeCode ? `${storeCode} (${storeName ?? ''})` : storeName || 'Unassigned'} · Accepted:{' '}
            {formatPaise(booking.acceptedPricePaise)}
          </p>
        </div>
        <StatusText value={booking.sourcingStatus ?? (booking.storeId ? 'ASSIGNED' : 'UNASSIGNED')} />
      </div>

      {!isTerminal && (
        <div className="flex flex-wrap gap-2">
          <SecondaryButton onClick={() => setCompareOpen(true)}>
            <ArrowLeftRight className="w-3.5 h-3.5" />
            Compare / Switch Service Store
          </SecondaryButton>
          {booking.sourcingStatus !== 'SOURCE_UNAVAILABLE' && (
            <SecondaryButton
              onClick={() => {
                setUnavailableOpen((prev) => !prev);
                setUnavailableReason('');
              }}
            >
              Mark Source Unavailable
            </SecondaryButton>
          )}
        </div>
      )}

      {unavailableOpen && (
        <div className="space-y-2 pt-2 border-t border-slate-100">
          <input
            type="text"
            value={unavailableReason}
            onChange={(e) => setUnavailableReason(e.target.value)}
            placeholder="Reason service store cannot fulfil booking"
            className={INPUT_CLASS}
          />
          <div className="flex gap-2">
            <DangerButton
              disabled={busy || unavailableReason.trim().length < 3}
              onClick={() => void handleMarkUnavailable()}
            >
              Confirm Unavailable
            </DangerButton>
            <SecondaryButton disabled={busy} onClick={() => setUnavailableOpen(false)}>
              Cancel
            </SecondaryButton>
          </div>
        </div>
      )}

      {pendingApproval && pendingApproval.status === 'PENDING_APPROVAL' && (
        <ApprovalDecisionBox approval={pendingApproval} onDecided={onChanged} />
      )}

      <OrderSourceComparisonModal
        open={compareOpen}
        onClose={() => setCompareOpen(false)}
        entityType="BOOKING"
        orderId={booking.id}
        onSwitched={onChanged}
      />
    </div>
  );
}
