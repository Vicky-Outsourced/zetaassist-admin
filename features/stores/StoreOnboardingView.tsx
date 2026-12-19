'use client';

import React, { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import {
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  FileText,
  QrCode,
  ShieldCheck,
  Store,
} from 'lucide-react';
import { apiFetch } from '@/lib/api-client';
import { useToast } from '@/components/ui/ToastProvider';
import {
  StoreQrScannerPanel,
  type ValidatedQrSelection,
} from '@/components/stores/StoreQrScannerPanel';
import { StoreOfferingsManager } from '@/components/stores/StoreOfferingsManager';
import { StoreActivationChecklist } from '@/components/stores/StoreActivationChecklist';
import { MarkdownTermsPreview } from '@/components/terms/MarkdownTermsPreview';
import { formatStoreQrUrl } from '@/lib/services/store-qr';
import {
  ErrorBanner,
  FormField,
  INPUT_CLASS,
  PageHeader,
  PrimaryButton,
  SecondaryButton,
  StatusText,
  formatDateShort,
} from '@/components/ui/Primitives';
import type {
  StoreActivationEvaluation,
  StoreRecord,
  StoreTermsAcceptanceRecord,
  StoreTermsVersionRecord,
} from '@/types';

const INITIAL_STEP2_FORM = {
  name: '',
  code: '',
  branchIdentifier: '',
  ownerContactName: '',
  phone: '',
  email: '',
  address: '',
  latitude: '12.9716',
  longitude: '77.5946',
  storeType: 'Neighbourhood Hub',
  registrationType: '',
  registrationNumber: '',
  description: '',
};

const ONBOARDING_STEPS = [
  { number: 1, title: 'Scan & Validate QR' },
  { number: 2, title: 'Store Details' },
  { number: 3, title: 'Product Mapping' },
  { number: 4, title: 'Service Mapping' },
  { number: 5, title: 'Terms & Activation' },
] as const;

interface StoreDetailSnapshot {
  store: StoreRecord;
  activeTermsVersion: StoreTermsVersionRecord | null;
  activationEvaluation: StoreActivationEvaluation;
}

export function StoreOnboardingView() {
  const searchParams = useSearchParams();
  const resumeStoreId = searchParams.get('storeId');
  const resumeStepParam = searchParams.get('step');
  const { notify } = useToast();

  const [step, setStep] = useState<1 | 2 | 3 | 4 | 5 | 'COMPLETE'>(1);
  const [validatedQr, setValidatedQr] = useState<ValidatedQrSelection | null>(null);
  const [form, setForm] = useState(INITIAL_STEP2_FORM);
  const [submitError, setSubmitError] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [activeStore, setActiveStore] = useState<StoreRecord | null>(null);
  const [resuming, setResuming] = useState(false);
  const [resumeError, setResumeError] = useState('');

  // Step 5 Terms & Activation state
  const [activeTerms, setActiveTerms] = useState<StoreTermsVersionRecord | null>(null);
  const [evaluation, setEvaluation] = useState<StoreActivationEvaluation | null>(null);
  const [loadingStep5, setLoadingStep5] = useState(false);
  const [step5Error, setStep5Error] = useState('');
  const [authorizedPersonName, setAuthorizedPersonName] = useState('');
  const [authorizedPersonRole, setAuthorizedPersonRole] = useState('Proprietor / Store Manager');
  const [acceptanceRemarks, setAcceptanceRemarks] = useState('');
  const [acceptedManually, setAcceptedManually] = useState(false);
  const [activating, setActivating] = useState(false);
  const [completedAcceptance, setCompletedAcceptance] =
    useState<StoreTermsAcceptanceRecord | null>(null);

  const loadStoreSnapshot = useCallback(async (storeId: string) => {
    const [detailRes, termsRes] = await Promise.all([
      apiFetch<StoreDetailSnapshot>(`/api/v1/admin/stores/${storeId}`),
      apiFetch<{ activeVersion: StoreTermsVersionRecord | null }>(
        '/api/v1/admin/store-terms/active'
      ),
    ]);
    setActiveStore(detailRes.store);
    setEvaluation(detailRes.activationEvaluation);
    setActiveTerms(termsRes.activeVersion ?? detailRes.activeTermsVersion ?? null);
    setAuthorizedPersonName((prev) =>
      prev.trim() ? prev : detailRes.store.ownerContactName || ''
    );
    return detailRes;
  }, []);

  useEffect(() => {
    if (!resumeStoreId) return;
    let cancelled = false;
    const timer = window.setTimeout(async () => {
      setResuming(true);
      setResumeError('');
      try {
        const res = await loadStoreSnapshot(resumeStoreId);
        if (cancelled) return;
        if (res.store.status !== 'DRAFT') {
          setStep('COMPLETE');
        } else if (resumeStepParam === '4') {
          setStep(4);
        } else if (resumeStepParam === '5') {
          setStep(5);
        } else {
          setStep(3);
        }
      } catch (err) {
        if (cancelled) return;
        setResumeError(
          err instanceof Error ? err.message : 'Unable to resume requested draft store.'
        );
      } finally {
        if (!cancelled) setResuming(false);
      }
    }, 0);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [resumeStoreId, resumeStepParam, loadStoreSnapshot]);

  const refreshActiveStore = useCallback(async () => {
    if (!activeStore) return;
    try {
      await loadStoreSnapshot(activeStore.id);
    } catch {
      // Non-critical refresh failure
    }
  }, [activeStore, loadStoreSnapshot]);

  const openStep5 = async () => {
    if (!activeStore) return;
    setStep(5);
    setLoadingStep5(true);
    setStep5Error('');
    try {
      await loadStoreSnapshot(activeStore.id);
    } catch (err) {
      setStep5Error(
        err instanceof Error ? err.message : 'Failed to load Step 5 activation prerequisites.'
      );
    } finally {
      setLoadingStep5(false);
    }
  };

  const activeStoreId = activeStore?.id ?? null;

  useEffect(() => {
    if (step !== 5 || !activeStoreId) return;
    const timer = window.setTimeout(async () => {
      setLoadingStep5(true);
      setStep5Error('');
      try {
        await loadStoreSnapshot(activeStoreId);
      } catch (err) {
        setStep5Error(
          err instanceof Error ? err.message : 'Failed to load Step 5 activation prerequisites.'
        );
      } finally {
        setLoadingStep5(false);
      }
    }, 0);
    return () => window.clearTimeout(timer);
  }, [step, activeStoreId, loadStoreSnapshot]);

  const handleCreateDraftStore = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!validatedQr) {
      setSubmitError('Scan and validate a pre-generated Store QR URL in Step 1 first.');
      setStep(1);
      return;
    }

    setSubmitting(true);
    setSubmitError('');
    try {
      const res = await apiFetch<{ store: StoreRecord }>('/api/v1/admin/stores', {
        method: 'POST',
        body: JSON.stringify({
          name: form.name,
          code: form.code,
          branchIdentifier: form.branchIdentifier,
          ownerContactName: form.ownerContactName,
          phone: form.phone,
          email: form.email,
          address: form.address,
          latitude: Number(form.latitude),
          longitude: Number(form.longitude),
          storeType: form.storeType,
          registrationType: form.registrationType.trim() || null,
          registrationNumber: form.registrationNumber.trim() || null,
          description: form.description,
          qrIdentifier: validatedQr.identifier,
          status: 'DRAFT',
          isActive: false,
          onboarding: true,
        }),
      });
      setActiveStore(res.store);
      setAuthorizedPersonName(res.store.ownerContactName || '');
      setStep(3);
      notify(
        `Store ${res.store.code} saved in DRAFT status. Proceed with Step 3: Product Mapping.`
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to create draft store.';
      setSubmitError(msg);
      notify(msg, 'error');
    } finally {
      setSubmitting(false);
    }
  };

  const handleActivateStore = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeStore || !activeTerms) return;

    setActivating(true);
    setStep5Error('');
    try {
      const res = await apiFetch<{
        store: StoreRecord;
        acceptance: StoreTermsAcceptanceRecord;
        evaluation: StoreActivationEvaluation;
      }>('/api/v1/admin/stores/onboarding/activate', {
        method: 'POST',
        body: JSON.stringify({
          storeId: activeStore.id,
          termsVersionId: activeTerms.id,
          authorizedPersonName: authorizedPersonName.trim(),
          authorizedPersonRole: authorizedPersonRole.trim() || null,
          remarks: acceptanceRemarks.trim() || null,
          acceptedManually,
        }),
      });
      setActiveStore(res.store);
      setCompletedAcceptance(res.acceptance);
      setEvaluation(res.evaluation);
      setStep('COMPLETE');
      notify(`Store ${res.store.name} (${res.store.code}) activated successfully!`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Store activation failed.';
      setStep5Error(msg);
      notify(msg, 'error');
      await refreshActiveStore();
    } finally {
      setActivating(false);
    }
  };

  const resetOnboarding = () => {
    setActiveStore(null);
    setValidatedQr(null);
    setForm(INITIAL_STEP2_FORM);
    setSubmitError('');
    setResumeError('');
    setEvaluation(null);
    setActiveTerms(null);
    setAuthorizedPersonName('');
    setAuthorizedPersonRole('Proprietor / Store Manager');
    setAcceptanceRemarks('');
    setAcceptedManually(false);
    setCompletedAcceptance(null);
    setStep5Error('');
    setStep(1);
  };

  const firstFourChecksPassed = Boolean(
    evaluation && evaluation.checks.slice(0, 4).every((c) => c.passed)
  );
  const canSubmitActivation = Boolean(
    activeStore &&
      activeStore.status === 'DRAFT' &&
      activeTerms &&
      firstFourChecksPassed &&
      acceptedManually &&
      authorizedPersonName.trim().length >= 2 &&
      !activating
  );

  return (
    <div className="space-y-6">
      <PageHeader
        title="Store Onboarding"
        description="Complete all 5 onboarding steps: QR validation, DRAFT Store profile creation, Product Mapping, Service Mapping, and active Store Terms acceptance & activation."
        actions={
          <Link
            href="/stores"
            className="inline-flex items-center gap-2 px-3.5 py-2 text-sm font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-md"
          >
            <ArrowLeft className="w-4 h-4" />
            Back to Stores
          </Link>
        }
      />

      {resumeError && <ErrorBanner message={resumeError} />}
      {resuming && (
        <div className="p-4 bg-white border border-slate-200 rounded-md text-sm text-slate-600">
          Loading draft store details for onboarding...
        </div>
      )}

      {/* 5-Step Guided Stepper */}
      <div className="bg-white border border-slate-200 rounded-lg p-4">
        <ol className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
          {ONBOARDING_STEPS.map((item) => {
            const isCompleted =
              (item.number === 1 &&
                (step === 2 || step === 3 || step === 4 || step === 5 || step === 'COMPLETE')) ||
              (item.number === 2 && Boolean(activeStore) && step !== 1 && step !== 2) ||
              (item.number === 3 && (step === 4 || step === 5 || step === 'COMPLETE')) ||
              (item.number === 4 && (step === 5 || step === 'COMPLETE')) ||
              (item.number === 5 && step === 'COMPLETE');
            const isCurrent = item.number === step;
            const clickable =
              Boolean(activeStore) &&
              activeStore?.status === 'DRAFT' &&
              step !== 'COMPLETE' &&
              (item.number === 3 || item.number === 4 || item.number === 5);

            return (
              <li
                key={item.number}
                className={`border rounded-md p-3 ${
                  isCurrent
                    ? 'border-[#1D4ED8] bg-blue-50/40'
                    : isCompleted
                      ? 'border-emerald-200 bg-emerald-50/40'
                      : 'border-slate-200 bg-white'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-mono text-[11px] font-semibold text-slate-500">
                    STEP {item.number}
                  </span>
                  {isCompleted && <CheckCircle2 className="w-4 h-4 text-emerald-700" />}
                </div>
                {clickable ? (
                  <button
                    type="button"
                    onClick={() => {
                      if (item.number === 5) void openStep5();
                      else setStep(item.number as 3 | 4);
                    }}
                    className="mt-1 text-left text-xs font-semibold text-[#1D4ED8] hover:underline"
                  >
                    {item.title}
                  </button>
                ) : (
                  <p className="mt-1 text-xs font-semibold text-slate-900">{item.title}</p>
                )}
              </li>
            );
          })}
        </ol>
      </div>

      {/* Step 1: QR Scan & Validation */}
      {step === 1 && (
        <section className="bg-white border border-slate-200 rounded-lg p-6 space-y-6">
          <div className="pb-3 border-b border-slate-200">
            <h2 className="font-display text-base font-semibold text-slate-900">
              Step 1 · Scan & Validate Pre-Generated QR Code
            </h2>
            <p className="mt-1 text-xs text-slate-600">
              Scan the store&apos;s pre-printed QR label or enter the URL manually. Validation
              verifies the URL format and checks live store assignments without creating any
              database record yet.
            </p>
          </div>

          <StoreQrScannerPanel
            validatedSelection={validatedQr}
            onValidated={(selection) => setValidatedQr(selection)}
            onClear={() => setValidatedQr(null)}
          />

          <div className="pt-3 border-t border-slate-200 flex items-center justify-end gap-3">
            <PrimaryButton onClick={() => setStep(2)} disabled={!validatedQr}>
              Continue to Step 2: Store Details
              <ArrowRight className="w-4 h-4" />
            </PrimaryButton>
          </div>
        </section>
      )}

      {/* Step 2: Store Details Form & Atomic DRAFT Creation */}
      {step === 2 && (
        <section className="bg-white border border-slate-200 rounded-lg p-6 space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-slate-200">
            <div>
              <h2 className="font-display text-base font-semibold text-slate-900">
                Step 2 · Store Profile & Draft Creation
              </h2>
              <p className="mt-1 text-xs text-slate-600">
                Enter the store&apos;s operating details. Submitting binds the validated QR
                identifier and creates the Store in <strong>DRAFT</strong> status before moving to
                Product Mapping.
              </p>
            </div>
            <SecondaryButton onClick={() => setStep(1)} disabled={submitting}>
              <ArrowLeft className="w-4 h-4" />
              Back to Step 1
            </SecondaryButton>
          </div>

          {validatedQr && (
            <div className="flex items-center justify-between gap-3 p-3.5 bg-slate-50 border border-slate-200 rounded-md text-xs">
              <div className="flex items-center gap-2.5 min-w-0">
                <QrCode className="w-4 h-4 text-[#1D4ED8] shrink-0" />
                <div className="min-w-0">
                  <span className="text-slate-500">Validated Store QR:</span>{' '}
                  <span className="font-mono font-semibold text-slate-900">
                    {validatedQr.identifier}
                  </span>{' '}
                  <span className="text-slate-500 font-mono truncate">
                    ({validatedQr.canonicalUrl})
                  </span>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setStep(1)}
                className="text-xs font-medium text-[#1D4ED8] hover:underline whitespace-nowrap"
              >
                Change QR
              </button>
            </div>
          )}

          {submitError && <ErrorBanner message={submitError} />}

          <form onSubmit={handleCreateDraftStore} className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <FormField label="Store Name" required>
                <input
                  type="text"
                  required
                  value={form.name}
                  onChange={(e) => setForm({ ...form, name: e.target.value })}
                  placeholder="e.g. ZetaAssist Koramangala Express"
                  className={INPUT_CLASS}
                />
              </FormField>
              <FormField label="Unique Store Code" required>
                <input
                  type="text"
                  required
                  value={form.code}
                  onChange={(e) => setForm({ ...form, code: e.target.value.toUpperCase() })}
                  placeholder="e.g. BLR-KRM-09"
                  className={INPUT_CLASS}
                />
              </FormField>
              <FormField label="Branch / Area Identifier" required>
                <input
                  type="text"
                  required
                  value={form.branchIdentifier}
                  onChange={(e) => setForm({ ...form, branchIdentifier: e.target.value })}
                  placeholder="e.g. Koramangala 4th Block"
                  className={INPUT_CLASS}
                />
              </FormField>
              <FormField label="Owner / Manager Name" required>
                <input
                  type="text"
                  required
                  value={form.ownerContactName}
                  onChange={(e) => setForm({ ...form, ownerContactName: e.target.value })}
                  placeholder="e.g. Rajesh Kulkarni"
                  className={INPUT_CLASS}
                />
              </FormField>
              <FormField label="Contact Number" required>
                <input
                  type="text"
                  required
                  value={form.phone}
                  onChange={(e) => setForm({ ...form, phone: e.target.value })}
                  placeholder="+91 98450 00000"
                  className={INPUT_CLASS}
                />
              </FormField>
              <FormField label="Email Address" required>
                <input
                  type="email"
                  required
                  value={form.email}
                  onChange={(e) => setForm({ ...form, email: e.target.value })}
                  placeholder="store@zetaassist.in"
                  className={INPUT_CLASS}
                />
              </FormField>
            </div>

            <FormField label="Street Address" required>
              <input
                type="text"
                required
                value={form.address}
                onChange={(e) => setForm({ ...form, address: e.target.value })}
                className={INPUT_CLASS}
              />
            </FormField>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <FormField label="Latitude" required>
                <input
                  type="number"
                  step="0.0001"
                  required
                  value={form.latitude}
                  onChange={(e) => setForm({ ...form, latitude: e.target.value })}
                  className={INPUT_CLASS}
                />
              </FormField>
              <FormField label="Longitude" required>
                <input
                  type="number"
                  step="0.0001"
                  required
                  value={form.longitude}
                  onChange={(e) => setForm({ ...form, longitude: e.target.value })}
                  className={INPUT_CLASS}
                />
              </FormField>
              <FormField label="Store Type">
                <input
                  type="text"
                  value={form.storeType}
                  onChange={(e) => setForm({ ...form, storeType: e.target.value })}
                  className={INPUT_CLASS}
                />
              </FormField>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <FormField label="Registration Type (Optional)">
                <input
                  type="text"
                  value={form.registrationType}
                  onChange={(e) => setForm({ ...form, registrationType: e.target.value })}
                  placeholder="e.g. GSTIN, FSSAI, Shop Act"
                  className={INPUT_CLASS}
                />
              </FormField>
              <FormField label="Registration Number (Optional)">
                <input
                  type="text"
                  value={form.registrationNumber}
                  onChange={(e) => setForm({ ...form, registrationNumber: e.target.value })}
                  className={INPUT_CLASS}
                />
              </FormField>
            </div>

            <FormField label="Operational Notes / Description">
              <textarea
                rows={2}
                value={form.description}
                onChange={(e) => setForm({ ...form, description: e.target.value })}
                className={INPUT_CLASS}
              />
            </FormField>

            <div className="pt-3 border-t border-slate-200 flex items-center justify-between gap-3 flex-wrap">
              <span className="text-xs text-slate-500">
                Status on creation: <strong className="text-slate-800">DRAFT</strong> (Storefront
                Inactive)
              </span>
              <div className="flex items-center gap-2.5">
                <SecondaryButton onClick={() => setStep(1)} disabled={submitting}>
                  Back
                </SecondaryButton>
                <PrimaryButton type="submit" disabled={submitting}>
                  {submitting ? 'Creating Draft Store...' : 'Save Draft Store & Continue to Step 3'}
                  <ArrowRight className="w-4 h-4" />
                </PrimaryButton>
              </div>
            </div>
          </form>
        </section>
      )}

      {/* Step 3: Product Mapping */}
      {step === 3 && activeStore && (
        <section className="bg-white border border-slate-200 rounded-lg p-6 space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-slate-200">
            <div>
              <h2 className="font-display text-base font-semibold text-slate-900">
                Step 3 · Store Product Mapping · {activeStore.name} ({activeStore.code})
              </h2>
              <p className="mt-1 text-xs text-slate-600">
                Map master products to this draft store and configure store selling prices
                (validated against applicable Master MRP). Retail-only or service-only setups are
                both supported.
              </p>
            </div>
            <StatusText value={activeStore.status} />
          </div>

          <StoreOfferingsManager
            storeId={activeStore.id}
            mode="PRODUCTS"
            onChanged={() => void refreshActiveStore()}
          />

          <div className="pt-4 border-t border-slate-200 flex items-center justify-between gap-3 flex-wrap">
            <Link
              href={`/stores/${activeStore.id}`}
              className="text-xs font-medium text-slate-600 hover:text-slate-900 underline"
            >
              Save & Resume Later (Open Store Profile)
            </Link>
            <PrimaryButton onClick={() => setStep(4)}>
              Continue to Step 4: Service Mapping
              <ArrowRight className="w-4 h-4" />
            </PrimaryButton>
          </div>
        </section>
      )}

      {/* Step 4: Service Mapping */}
      {step === 4 && activeStore && (
        <section className="bg-white border border-slate-200 rounded-lg p-6 space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-slate-200">
            <div>
              <h2 className="font-display text-base font-semibold text-slate-900">
                Step 4 · Store Service Mapping · {activeStore.name} ({activeStore.code})
              </h2>
              <p className="mt-1 text-xs text-slate-600">
                Map master services to this draft store and set direct Store Service Offering
                prices. Stores with eligible products only may leave services unmapped and proceed
                to Step 5.
              </p>
            </div>
            <StatusText value={activeStore.status} />
          </div>

          <StoreOfferingsManager
            storeId={activeStore.id}
            mode="SERVICES"
            onChanged={() => void refreshActiveStore()}
          />

          <div className="pt-4 border-t border-slate-200 flex items-center justify-between gap-3 flex-wrap">
            <div className="flex items-center gap-3">
              <SecondaryButton onClick={() => setStep(3)}>
                <ArrowLeft className="w-4 h-4" />
                Back to Step 3: Product Mapping
              </SecondaryButton>
              <Link
                href={`/stores/${activeStore.id}`}
                className="text-xs font-medium text-slate-600 hover:text-slate-900 underline"
              >
                Save & Remain DRAFT
              </Link>
            </div>
            <PrimaryButton onClick={() => void openStep5()}>
              Continue to Step 5: Terms & Activation
              <ArrowRight className="w-4 h-4" />
            </PrimaryButton>
          </div>
        </section>
      )}

      {/* Step 5: Store Terms & Final Onboarding Activation */}
      {step === 5 && activeStore && (
        <section className="bg-white border border-slate-200 rounded-lg p-6 space-y-6">
          <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-slate-200">
            <div>
              <h2 className="font-display text-base font-semibold text-slate-900">
                Step 5 · Review Prerequisites, Accept Terms & Activate · {activeStore.name} (
                {activeStore.code})
              </h2>
              <p className="mt-1 text-xs text-slate-600">
                Verify all six server-side activation prerequisites, review the active Store Terms &
                Conditions with the store representative, and submit manual confirmation to make
                this store LIVE on the customer storefront.
              </p>
            </div>
            <StatusText value={activeStore.status} />
          </div>

          {step5Error && (
            <ErrorBanner message={step5Error} onRetry={() => void refreshActiveStore()} />
          )}

          {loadingStep5 && !evaluation ? (
            <div className="p-4 bg-slate-50 border border-slate-200 rounded-md text-xs text-slate-600">
              Evaluating store activation prerequisites and active Terms...
            </div>
          ) : evaluation ? (
            <div className="space-y-3">
              <div className="flex items-center justify-between flex-wrap gap-2">
                <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-600">
                  Activation Readiness Verification
                </h3>
                <div className="flex items-center gap-3 text-xs">
                  <button
                    type="button"
                    onClick={() => setStep(3)}
                    className="text-[#1D4ED8] hover:underline font-medium"
                  >
                    Adjust Product Offerings
                  </button>
                  <button
                    type="button"
                    onClick={() => setStep(4)}
                    className="text-[#1D4ED8] hover:underline font-medium"
                  >
                    Adjust Service Offerings
                  </button>
                </div>
              </div>
              <StoreActivationChecklist
                evaluation={evaluation}
                pendingManualTermsConfirmation={{
                  hasActiveTerms: Boolean(activeTerms),
                  activeVersionCode: activeTerms?.versionCode ?? null,
                  authorizedPersonReady: authorizedPersonName.trim().length >= 2,
                  checkboxChecked: acceptedManually,
                }}
              />
            </div>
          ) : null}

          {/* Active Terms Display & Manual Acceptance Capture */}
          {activeTerms ? (
            <form onSubmit={handleActivateStore} className="space-y-5 pt-2 border-t border-slate-200">
              <div className="space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <FileText className="w-4 h-4 text-[#1D4ED8]" />
                    <h3 className="font-display text-sm font-semibold text-slate-900">
                      Active Store Terms · {activeTerms.title} ({activeTerms.versionCode})
                    </h3>
                  </div>
                  <div className="text-xs text-slate-500 font-mono">
                    Effective {formatDateShort(activeTerms.effectiveDate)} · Checksum{' '}
                    {activeTerms.contentChecksum.slice(0, 12)}…
                  </div>
                </div>
                <div className="p-4 bg-slate-50 border border-slate-200 rounded-md max-h-72 overflow-y-auto">
                  <MarkdownTermsPreview markdown={activeTerms.contentMarkdown} />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <FormField
                  label="Authorized Store Representative Name"
                  required
                  hint="Name of the store owner or manager confirming acceptance."
                >
                  <input
                    type="text"
                    required
                    value={authorizedPersonName}
                    onChange={(e) => setAuthorizedPersonName(e.target.value)}
                    placeholder="e.g. Rajesh Kulkarni"
                    className={INPUT_CLASS}
                  />
                </FormField>
                <FormField label="Representative Role / Designation">
                  <input
                    type="text"
                    value={authorizedPersonRole}
                    onChange={(e) => setAuthorizedPersonRole(e.target.value)}
                    placeholder="e.g. Proprietor / Store Manager"
                    className={INPUT_CLASS}
                  />
                </FormField>
              </div>

              <FormField label="Onboarding Acceptance Remarks (Optional)">
                <input
                  type="text"
                  value={acceptanceRemarks}
                  onChange={(e) => setAcceptanceRemarks(e.target.value)}
                  placeholder="Optional reference notes recorded in the immutable acceptance history"
                  className={INPUT_CLASS}
                />
              </FormField>

              <label className="flex items-start gap-2.5 p-3.5 bg-blue-50/50 border border-blue-200 rounded-md cursor-pointer">
                <input
                  type="checkbox"
                  checked={acceptedManually}
                  onChange={(e) => setAcceptedManually(e.target.checked)}
                  className="mt-0.5 rounded border-slate-300"
                />
                <span className="text-xs text-slate-800 leading-relaxed">
                  <strong>Manual Acceptance Confirmation:</strong> I confirm that the authorized
                  store representative named above has reviewed and manually accepted Store Terms{' '}
                  <strong className="font-mono">{activeTerms.versionCode}</strong> during
                  admin-assisted onboarding.
                </span>
              </label>

              <div className="pt-3 border-t border-slate-200 flex items-center justify-between gap-3 flex-wrap">
                <div className="flex items-center gap-3">
                  <SecondaryButton onClick={() => setStep(4)} disabled={activating}>
                    <ArrowLeft className="w-4 h-4" />
                    Back to Step 4
                  </SecondaryButton>
                  <Link
                    href={`/stores/${activeStore.id}`}
                    className="text-xs font-medium text-slate-600 hover:text-slate-900 underline"
                  >
                    Save as DRAFT & Exit
                  </Link>
                </div>
                <PrimaryButton type="submit" disabled={!canSubmitActivation}>
                  <ShieldCheck className="w-4 h-4" />
                  {activating ? 'Activating Store...' : 'Accept Terms & Activate Store'}
                </PrimaryButton>
              </div>
            </form>
          ) : (
            <div className="p-5 bg-amber-50 border border-amber-200 rounded-md space-y-3">
              <p className="text-sm font-semibold text-amber-950">
                No Active Store Terms Version Exists
              </p>
              <p className="text-xs text-amber-900">
                Store activation is blocked until an Admin creates and activates a Store Terms
                version. This draft store and all mapped offerings remain safely saved.
              </p>
              <div className="flex flex-wrap items-center gap-3">
                <Link
                  href="/store-terms"
                  className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-semibold text-white bg-[#1D4ED8] hover:bg-blue-800 rounded-md"
                >
                  <FileText className="w-3.5 h-3.5" />
                  Go to Store Terms Management
                </Link>
                <SecondaryButton onClick={() => void refreshActiveStore()}>
                  Re-check Active Terms
                </SecondaryButton>
              </div>
            </div>
          )}
        </section>
      )}

      {/* Completion State after Step 5 Activation */}
      {step === 'COMPLETE' && activeStore && (
        <section className="bg-white border border-slate-200 rounded-lg p-6 space-y-5">
          <div className="flex items-start gap-3 pb-4 border-b border-slate-200">
            <CheckCircle2 className="w-5 h-5 text-emerald-700 shrink-0 mt-0.5" />
            <div>
              <h2 className="font-display text-lg font-semibold text-slate-900">
                Store Onboarding Complete · Storefront Activated
              </h2>
              <p className="mt-1 text-sm text-slate-600">
                Store <strong>{activeStore.name}</strong> ({activeStore.code}) is now{' '}
                <strong>{activeStore.status}</strong>{' '}
                {activeStore.isActive
                  ? 'and live on the customer storefront.'
                  : 'in its updated lifecycle state.'}
              </p>
            </div>
          </div>

          <dl className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 text-sm bg-slate-50 border border-slate-200 rounded-md p-4">
            <div>
              <dt className="text-xs font-medium text-slate-500">Store Code</dt>
              <dd className="mt-0.5 font-mono text-slate-900">{activeStore.code}</dd>
            </div>
            <div>
              <dt className="text-xs font-medium text-slate-500">Lifecycle Status</dt>
              <dd className="mt-0.5">
                <StatusText value={activeStore.status} />
              </dd>
            </div>
            <div>
              <dt className="text-xs font-medium text-slate-500">Accepted Terms Version</dt>
              <dd className="mt-0.5 font-mono text-slate-900">
                {completedAcceptance?.termsVersionCodeSnapshot ??
                  evaluation?.activeTermsVersionCode ??
                  'Recorded'}
              </dd>
            </div>
            <div>
              <dt className="text-xs font-medium text-slate-500">Catalog Offerings</dt>
              <dd className="mt-0.5 font-mono tabular-nums text-slate-900">
                {activeStore.productIds.length}P / {activeStore.serviceIds.length}S
              </dd>
            </div>
            <div className="sm:col-span-2 lg:col-span-4">
              <dt className="text-xs font-medium text-slate-500">Canonical Store QR URL</dt>
              <dd className="mt-0.5 font-mono text-xs text-slate-800 break-all">
                {activeStore.qrIdentifier ? formatStoreQrUrl(activeStore.qrIdentifier) : '—'}
              </dd>
            </div>
          </dl>

          <div className="flex flex-wrap items-center gap-3 pt-1">
            <Link
              href={`/stores/${activeStore.id}`}
              className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-white bg-[#1D4ED8] hover:bg-blue-800 rounded-md"
            >
              <Store className="w-4 h-4" />
              Open Store Profile
            </Link>
            <Link
              href="/stores"
              className="inline-flex items-center gap-2 px-3.5 py-2 text-sm font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-md"
            >
              Return to All Stores
            </Link>
            <SecondaryButton onClick={resetOnboarding}>Onboard Another Store</SecondaryButton>
          </div>
        </section>
      )}
    </div>
  );
}
