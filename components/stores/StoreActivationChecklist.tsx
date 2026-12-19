'use client';

import React from 'react';
import { AlertTriangle, CheckCircle2, XCircle } from 'lucide-react';
import { StatusText } from '@/components/ui/Primitives';
import type { StoreActivationEvaluation } from '@/types';

const COVERAGE_LABELS: Record<StoreActivationEvaluation['catalogCoverageMode'], string> = {
  RETAIL_ONLY: 'Retail-Only (Products)',
  SERVICE_ONLY: 'Service-Only (Services)',
  MULTI_CATEGORY: 'Multi-Category (Products + Services)',
  NONE: 'No Offerings Mapped',
};

export function StoreActivationChecklist({
  evaluation,
  pendingManualTermsConfirmation,
}: {
  evaluation: StoreActivationEvaluation;
  pendingManualTermsConfirmation?: {
    hasActiveTerms: boolean;
    activeVersionCode: string | null;
    authorizedPersonReady: boolean;
    checkboxChecked: boolean;
  };
}) {
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 bg-slate-50 border border-slate-200 rounded-md p-3.5 text-xs">
        <div>
          <span className="text-slate-500 block">Catalog Mode</span>
          <span className="font-semibold text-slate-900">
            {COVERAGE_LABELS[evaluation.catalogCoverageMode]}
          </span>
        </div>
        <div>
          <span className="text-slate-500 block">Eligible Available</span>
          <span className="font-mono tabular-nums font-semibold text-slate-900">
            {evaluation.metrics.totalEligibleAvailableOfferings}
          </span>
          <span className="text-slate-500 ml-1">
            ({evaluation.metrics.eligibleAvailableProductCount}P /{' '}
            {evaluation.metrics.eligibleAvailableServiceCount}S)
          </span>
        </div>
        <div>
          <span className="text-slate-500 block">MRP Issues</span>
          <span
            className={`font-mono tabular-nums font-semibold ${
              evaluation.metrics.mrpInvalidProductCount > 0 ? 'text-red-700' : 'text-emerald-700'
            }`}
          >
            {evaluation.metrics.mrpInvalidProductCount}
          </span>
        </div>
        <div>
          <span className="text-slate-500 block">Terms Compliance</span>
          <StatusText
            value={evaluation.termsComplianceState}
            label={evaluation.termsComplianceLabel}
          />
        </div>
      </div>

      <ul className="divide-y divide-slate-200 border border-slate-200 rounded-md bg-white">
        {evaluation.checks.map((check) => {
          let passed = check.passed;
          let message = check.message;
          let blockingReasons = check.blockingReasons;

          if (
            check.key === 'ACTIVE_TERMS_ACCEPTED' &&
            pendingManualTermsConfirmation &&
            !passed
          ) {
            if (!pendingManualTermsConfirmation.hasActiveTerms) {
              passed = false;
            } else if (
              pendingManualTermsConfirmation.checkboxChecked &&
              pendingManualTermsConfirmation.authorizedPersonReady
            ) {
              passed = true;
              message = `Ready to record manual acceptance for ${pendingManualTermsConfirmation.activeVersionCode ?? 'active Terms'} upon activation.`;
              blockingReasons = [];
            } else {
              message = `Complete authorized representative name and manual acceptance checkbox below for ${pendingManualTermsConfirmation.activeVersionCode ?? 'active Terms'}.`;
            }
          }

          if (check.key === 'FINAL_ACTIVATION_READY' && pendingManualTermsConfirmation) {
            const firstFourPassed = evaluation.checks
              .slice(0, 4)
              .every((prior) => prior.passed);
            const termsWillPass =
              pendingManualTermsConfirmation.hasActiveTerms &&
              (evaluation.checks[4]?.passed ||
                (pendingManualTermsConfirmation.checkboxChecked &&
                  pendingManualTermsConfirmation.authorizedPersonReady));
            if (firstFourPassed && termsWillPass && evaluation.storeStatus === 'DRAFT') {
              passed = true;
              message = 'All prerequisites satisfied for DRAFT -> ACTIVE transition.';
              blockingReasons = [];
            }
          }

          return (
            <li key={check.key} className="px-4 py-3 flex items-start gap-3">
              {passed ? (
                <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0 mt-0.5" />
              ) : check.key === 'ACTIVE_TERMS_ACCEPTED' && pendingManualTermsConfirmation?.hasActiveTerms ? (
                <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
              ) : (
                <XCircle className="w-4 h-4 text-red-700 shrink-0 mt-0.5" />
              )}
              <div className="min-w-0 flex-1 space-y-1">
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <p className="text-xs font-semibold text-slate-900">{check.label}</p>
                  <StatusText
                    value={passed ? 'VALID' : 'UNAVAILABLE'}
                    label={passed ? 'Passed' : 'Blocked'}
                  />
                </div>
                <p className="text-xs text-slate-600">{message}</p>
                {!passed && blockingReasons.length > 1 && (
                  <ul className="list-disc pl-4 space-y-0.5 text-[11px] text-red-700 pt-0.5">
                    {blockingReasons.map((reason, idx) => (
                      <li key={idx}>{reason}</li>
                    ))}
                  </ul>
                )}
              </div>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
