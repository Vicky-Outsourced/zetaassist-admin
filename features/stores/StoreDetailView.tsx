'use client';

import React, { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import {
  AlertTriangle,
  ArrowLeft,
  Check,
  Copy,
  Edit3,
  FileText,
  QrCode,
  ShieldCheck,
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
  Modal,
  PageHeader,
  PrimaryButton,
  SecondaryButton,
  SlideOver,
  StatusText,
  TableSkeleton,
  formatDateShort,
  formatDateTime,
} from '@/components/ui/Primitives';
import type {
  StoreActivationEvaluation,
  StoreLifecycleStatus,
  StoreRecord,
  StoreTermsAcceptanceRecord,
  StoreTermsComplianceState,
  StoreTermsVersionRecord,
} from '@/types';

interface StoreDetailResponse {
  store: StoreRecord;
  canonicalQrUrl: string | null;
  activeTermsVersion: StoreTermsVersionRecord | null;
  termsAcceptances: StoreTermsAcceptanceRecord[];
  termsComplianceState: StoreTermsComplianceState;
  termsComplianceLabel: string;
  activationEvaluation: StoreActivationEvaluation;
  catalogOptions: {
    products: Array<{ id: string; name: string; isActive: boolean }>;
    services: Array<{ id: string; name: string; isActive: boolean }>;
  };
}

export function StoreDetailView() {
  const params = useParams<{ id: string }>();
  const storeId = typeof params?.id === 'string' ? params.id : '';
  const { notify } = useToast();

  const [data, setData] = useState<StoreDetailResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  // QR edit modal
  const [qrModalOpen, setQrModalOpen] = useState(false);
  const [validatedQr, setValidatedQr] = useState<ValidatedQrSelection | null>(null);
  const [savingQr, setSavingQr] = useState(false);
  const [qrSaveError, setQrSaveError] = useState('');
  const [copiedUrl, setCopiedUrl] = useState(false);

  // Edit details modal
  const [editModalOpen, setEditModalOpen] = useState(false);
  const [editForm, setEditForm] = useState({
    name: '',
    code: '',
    branchIdentifier: '',
    ownerContactName: '',
    phone: '',
    email: '',
    address: '',
    latitude: '12.9716',
    longitude: '77.5946',
    storeType: '',
    registrationType: '',
    registrationNumber: '',
    description: '',
  });
  const [editError, setEditError] = useState('');
  const [savingEdit, setSavingEdit] = useState(false);

  // Operational status change & confirmation modal
  const [nextStatus, setNextStatus] = useState<StoreLifecycleStatus>('ACTIVE');
  const [statusReason, setStatusReason] = useState('');
  const [statusModalOpen, setStatusModalOpen] = useState(false);
  const [statusError, setStatusError] = useState('');
  const [savingStatus, setSavingStatus] = useState(false);

  // Record Manual Terms Acceptance modal & DRAFT Step 5 Activation modal
  const [acceptModalOpen, setAcceptModalOpen] = useState(false);
  const [activateDraftModalOpen, setActivateDraftModalOpen] = useState(false);
  const [termsPersonName, setTermsPersonName] = useState('');
  const [termsPersonRole, setTermsPersonRole] = useState('Proprietor / Store Manager');
  const [termsRemarks, setTermsRemarks] = useState('');
  const [termsChecked, setTermsChecked] = useState(false);
  const [termsActionError, setTermsActionError] = useState('');
  const [savingTermsAction, setSavingTermsAction] = useState(false);

  // Assignments SlideOver
  const [assignOpen, setAssignOpen] = useState(false);
  const [selectedProductIds, setSelectedProductIds] = useState<string[]>([]);
  const [selectedServiceIds, setSelectedServiceIds] = useState<string[]>([]);
  const [savingAssign, setSavingAssign] = useState(false);

  const loadDetail = useCallback(async () => {
    if (!storeId) return;
    setLoading(true);
    setError('');
    try {
      const res = await apiFetch<StoreDetailResponse>(`/api/v1/admin/stores/${storeId}`);
      setData(res);
      setNextStatus(res.store.status);
      setStatusReason('');
      setTermsPersonName((prev) => (prev.trim() ? prev : res.store.ownerContactName || ''));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load store details.');
    } finally {
      setLoading(false);
    }
  }, [storeId]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void loadDetail();
    }, 0);
    return () => window.clearTimeout(timer);
  }, [loadDetail]);

  const handleCopyQrUrl = async (url: string) => {
    try {
      await navigator.clipboard.writeText(url);
      setCopiedUrl(true);
      notify('QR URL copied to clipboard.');
      window.setTimeout(() => setCopiedUrl(false), 1800);
    } catch {
      notify('Unable to copy QR URL.', 'error');
    }
  };

  const openQrEdit = () => {
    setValidatedQr(null);
    setQrSaveError('');
    setQrModalOpen(true);
  };

  const handleSaveQr = async () => {
    if (!data || !validatedQr) return;
    setSavingQr(true);
    setQrSaveError('');
    try {
      await apiFetch(`/api/v1/admin/stores/${data.store.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ qrIdentifier: validatedQr.identifier }),
      });
      notify('Store QR identifier updated.');
      setQrModalOpen(false);
      await loadDetail();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to update QR identifier.';
      setQrSaveError(msg);
      notify(msg, 'error');
    } finally {
      setSavingQr(false);
    }
  };

  const openEditDetails = () => {
    if (!data) return;
    const st = data.store;
    setEditForm({
      name: st.name,
      code: st.code,
      branchIdentifier: st.branchIdentifier,
      ownerContactName: st.ownerContactName,
      phone: st.phone,
      email: st.email,
      address: st.address,
      latitude: String(st.latitude),
      longitude: String(st.longitude),
      storeType: st.storeType,
      registrationType: st.registrationType || '',
      registrationNumber: st.registrationNumber || '',
      description: st.description,
    });
    setEditError('');
    setEditModalOpen(true);
  };

  const handleSaveDetails = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!data) return;
    setSavingEdit(true);
    setEditError('');
    try {
      await apiFetch(`/api/v1/admin/stores/${data.store.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          name: editForm.name,
          code: editForm.code,
          branchIdentifier: editForm.branchIdentifier,
          ownerContactName: editForm.ownerContactName,
          phone: editForm.phone,
          email: editForm.email,
          address: editForm.address,
          latitude: Number(editForm.latitude),
          longitude: Number(editForm.longitude),
          storeType: editForm.storeType,
          registrationType: editForm.registrationType.trim() || null,
          registrationNumber: editForm.registrationNumber.trim() || null,
          description: editForm.description,
        }),
      });
      notify('Store details updated.');
      setEditModalOpen(false);
      await loadDetail();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to update store details.';
      setEditError(msg);
      notify(msg, 'error');
    } finally {
      setSavingEdit(false);
    }
  };

  const openStatusConfirmation = () => {
    if (!data) return;
    setStatusError('');
    setStatusModalOpen(true);
  };

  const handleUpdateOperationalStatus = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!data) return;
    const trimmedReason = statusReason.trim();
    if (trimmedReason.length < 3) {
      setStatusError('An operational reason (at least 3 characters) is required.');
      return;
    }

    setSavingStatus(true);
    setStatusError('');
    try {
      await apiFetch(`/api/v1/admin/stores/${data.store.id}/status`, {
        method: 'PATCH',
        body: JSON.stringify({
          status: nextStatus,
          reason: trimmedReason,
        }),
      });
      notify(`Store status updated to ${nextStatus}.`);
      setStatusModalOpen(false);
      await loadDetail();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Operational status update failed.';
      setStatusError(msg);
      notify(msg, 'error');
    } finally {
      setSavingStatus(false);
    }
  };

  const openManualAcceptanceModal = () => {
    if (!data) return;
    setTermsPersonName(data.store.ownerContactName || '');
    setTermsPersonRole('Proprietor / Store Manager');
    setTermsRemarks('');
    setTermsChecked(false);
    setTermsActionError('');
    setAcceptModalOpen(true);
  };

  const openActivateDraftModal = () => {
    if (!data) return;
    setTermsPersonName(data.store.ownerContactName || '');
    setTermsPersonRole('Proprietor / Store Manager');
    setTermsRemarks('');
    setTermsChecked(false);
    setTermsActionError('');
    setActivateDraftModalOpen(true);
  };

  const handleRecordManualAcceptance = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!data || !data.activeTermsVersion) return;

    setSavingTermsAction(true);
    setTermsActionError('');
    try {
      await apiFetch(`/api/v1/admin/stores/${data.store.id}/terms-acceptances`, {
        method: 'POST',
        body: JSON.stringify({
          termsVersionId: data.activeTermsVersion.id,
          authorizedPersonName: termsPersonName.trim(),
          authorizedPersonRole: termsPersonRole.trim() || null,
          remarks: termsRemarks.trim() || null,
          acceptedManually: termsChecked,
        }),
      });
      notify(`Manual Terms acceptance recorded for ${data.activeTermsVersion.versionCode}.`);
      setAcceptModalOpen(false);
      await loadDetail();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to record Terms acceptance.';
      setTermsActionError(msg);
      notify(msg, 'error');
    } finally {
      setSavingTermsAction(false);
    }
  };

  const handleActivateDraftStore = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!data || !data.activeTermsVersion) return;

    setSavingTermsAction(true);
    setTermsActionError('');
    try {
      await apiFetch('/api/v1/admin/stores/onboarding/activate', {
        method: 'POST',
        body: JSON.stringify({
          storeId: data.store.id,
          termsVersionId: data.activeTermsVersion.id,
          authorizedPersonName: termsPersonName.trim(),
          authorizedPersonRole: termsPersonRole.trim() || null,
          remarks: termsRemarks.trim() || null,
          acceptedManually: termsChecked,
        }),
      });
      notify(`Store ${data.store.name} activated and live on storefront.`);
      setActivateDraftModalOpen(false);
      await loadDetail();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Store activation failed.';
      setTermsActionError(msg);
      notify(msg, 'error');
    } finally {
      setSavingTermsAction(false);
    }
  };

  const openAssignments = () => {
    if (!data) return;
    setSelectedProductIds([...data.store.productIds]);
    setSelectedServiceIds([...data.store.serviceIds]);
    setAssignOpen(true);
  };

  const toggleId = (list: string[], id: string, setter: (v: string[]) => void) => {
    if (list.includes(id)) setter(list.filter((x) => x !== id));
    else setter([...list, id]);
  };

  const handleSaveAssignments = async () => {
    if (!data) return;
    setSavingAssign(true);
    try {
      await apiFetch(`/api/v1/admin/stores/${data.store.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          productIds: selectedProductIds,
          serviceIds: selectedServiceIds,
        }),
      });
      notify('Store product & service availability updated.');
      setAssignOpen(false);
      await loadDetail();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to save assignments.', 'error');
    } finally {
      setSavingAssign(false);
    }
  };

  if (loading && !data) {
    return (
      <div className="space-y-6">
        <PageHeader title="Store Details" description="Loading store configuration..." />
        <TableSkeleton rows={4} cols={3} />
      </div>
    );
  }

  if (error || !data) {
    return (
      <div className="space-y-6">
        <PageHeader
          title="Store Details"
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
        <ErrorBanner message={error || 'Store not found.'} onRetry={() => void loadDetail()} />
      </div>
    );
  }

  const {
    store,
    canonicalQrUrl,
    activeTermsVersion,
    termsAcceptances,
    termsComplianceState,
    termsComplianceLabel,
    activationEvaluation,
    catalogOptions,
  } = data;

  const resolvedQrUrl =
    canonicalQrUrl || (store.qrIdentifier ? formatStoreQrUrl(store.qrIdentifier) : null);

  const firstFourDraftChecksPassed = activationEvaluation.checks
    .slice(0, 4)
    .every((c) => c.passed);

  return (
    <div className="space-y-6">
      <PageHeader
        title={`${store.name} (${store.code})`}
        description="Inspect store metadata, pre-generated QR URL association, activation prerequisites, Terms compliance history, and operational lifecycle status."
        actions={
          <>
            <Link
              href="/stores"
              className="inline-flex items-center gap-2 px-3.5 py-2 text-sm font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-md"
            >
              <ArrowLeft className="w-4 h-4" />
              Back to Stores
            </Link>
            <SecondaryButton onClick={openEditDetails}>
              <Edit3 className="w-4 h-4" />
              Edit Details
            </SecondaryButton>
            <PrimaryButton onClick={openQrEdit}>
              <QrCode className="w-4 h-4" />
              Edit QR Identifier
            </PrimaryButton>
          </>
        }
      />

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Left 2 columns: Metadata, Offerings, Activation & Terms */}
        <div className="lg:col-span-2 space-y-6">
          {/* Identity & Location */}
          <section className="bg-white border border-slate-200 rounded-lg p-6 space-y-5">
            <div className="flex items-center justify-between gap-4 pb-3 border-b border-slate-200">
              <h2 className="font-display text-base font-semibold text-slate-900">
                Store Identity & Location
              </h2>
              <StatusText value={store.status} />
            </div>

            <dl className="grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-4 text-sm">
              <div>
                <dt className="text-xs font-medium text-slate-500">Store Name</dt>
                <dd className="mt-0.5 text-slate-900 font-medium">{store.name}</dd>
              </div>
              <div>
                <dt className="text-xs font-medium text-slate-500">Store Code</dt>
                <dd className="mt-0.5 font-mono text-slate-900">{store.code}</dd>
              </div>
              <div>
                <dt className="text-xs font-medium text-slate-500">Branch / Area</dt>
                <dd className="mt-0.5 text-slate-900">{store.branchIdentifier || '—'}</dd>
              </div>
              <div>
                <dt className="text-xs font-medium text-slate-500">Store Type</dt>
                <dd className="mt-0.5 text-slate-900">{store.storeType || '—'}</dd>
              </div>
              <div>
                <dt className="text-xs font-medium text-slate-500">Owner / Manager Contact</dt>
                <dd className="mt-0.5 text-slate-900">{store.ownerContactName || '—'}</dd>
              </div>
              <div>
                <dt className="text-xs font-medium text-slate-500">Phone & Email</dt>
                <dd className="mt-0.5 text-slate-900">
                  <span className="font-mono">{store.phone}</span> · {store.email}
                </dd>
              </div>
              <div className="sm:col-span-2">
                <dt className="text-xs font-medium text-slate-500">Street Address</dt>
                <dd className="mt-0.5 text-slate-900">{store.address}</dd>
              </div>
              <div>
                <dt className="text-xs font-medium text-slate-500">Coordinates</dt>
                <dd className="mt-0.5 font-mono tabular-nums text-slate-900">
                  {store.latitude.toFixed(4)}, {store.longitude.toFixed(4)}
                </dd>
              </div>
              <div>
                <dt className="text-xs font-medium text-slate-500">Registration</dt>
                <dd className="mt-0.5 text-slate-900">
                  {store.registrationType || store.registrationNumber ? (
                    <span>
                      {store.registrationType || 'ID'}:{' '}
                      <span className="font-mono">{store.registrationNumber || '—'}</span>
                    </span>
                  ) : (
                    '—'
                  )}
                </dd>
              </div>
              <div className="sm:col-span-2">
                <dt className="text-xs font-medium text-slate-500">Description</dt>
                <dd className="mt-0.5 text-slate-700">{store.description || '—'}</dd>
              </div>
              <div>
                <dt className="text-xs font-medium text-slate-500">Created At</dt>
                <dd className="mt-0.5 font-mono tabular-nums text-xs text-slate-700">
                  {formatDateTime(store.createdAt)}
                </dd>
              </div>
              <div>
                <dt className="text-xs font-medium text-slate-500">Activated At</dt>
                <dd className="mt-0.5 font-mono tabular-nums text-xs text-slate-700">
                  {formatDateTime(store.activatedAt)}
                </dd>
              </div>
            </dl>
          </section>

          {/* DRAFT Activation Readiness Panel */}
          {store.status === 'DRAFT' && (
            <section className="bg-white border border-slate-200 rounded-lg p-6 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-slate-200">
                <div>
                  <h2 className="font-display text-base font-semibold text-slate-900">
                    Stage D · Store Activation Checklist
                  </h2>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Complete all six server-side prerequisites before transitioning this DRAFT
                    store to ACTIVE.
                  </p>
                </div>
                <div className="flex items-center gap-2 flex-wrap">
                  <Link
                    href={`/stores/onboarding?storeId=${store.id}&step=5`}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-md"
                  >
                    Open Step 5 Wizard
                  </Link>
                  <PrimaryButton
                    onClick={openActivateDraftModal}
                    disabled={!activeTermsVersion || !firstFourDraftChecksPassed}
                    className="text-xs py-1.5 px-3"
                  >
                    <ShieldCheck className="w-3.5 h-3.5" />
                    Accept Terms & Activate
                  </PrimaryButton>
                </div>
              </div>

              <StoreActivationChecklist evaluation={activationEvaluation} />
            </section>
          )}

          {/* Store Offerings & Catalog Mapping */}
          <section className="bg-white border border-slate-200 rounded-lg p-6 space-y-5">
            <div className="flex items-center justify-between gap-4 pb-3 border-b border-slate-200 flex-wrap">
              <div>
                <h2 className="font-display text-base font-semibold text-slate-900">
                  Store Offerings & Catalog Mapping
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  Configure store-specific product selling prices (subject to Master MRP) and direct
                  store service prices, or inspect offering audit history.
                </p>
              </div>
              <SecondaryButton onClick={openAssignments}>Quick Availability Drawer</SecondaryButton>
            </div>

            <StoreOfferingsManager storeId={store.id} onChanged={() => void loadDetail()} />
          </section>

          {/* Store Terms Compliance & Acceptance History */}
          <section className="bg-white border border-slate-200 rounded-lg p-6 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-slate-200">
              <div>
                <div className="flex items-center gap-2.5 flex-wrap">
                  <h2 className="font-display text-base font-semibold text-slate-900">
                    Store Terms & Acceptance History
                  </h2>
                  <StatusText value={termsComplianceState} label={termsComplianceLabel} />
                </div>
                <p className="text-xs text-slate-500 mt-0.5">
                  Immutable admin-assisted acceptance ledger linked to published Terms versions and
                  SHA-256 content checksums.
                </p>
              </div>
              {activeTermsVersion ? (
                <PrimaryButton
                  onClick={openManualAcceptanceModal}
                  className="text-xs py-1.5 px-3"
                >
                  <FileText className="w-3.5 h-3.5" />
                  Record Manual Acceptance ({activeTermsVersion.versionCode})
                </PrimaryButton>
              ) : (
                <Link
                  href="/store-terms"
                  className="text-xs font-semibold text-[#1D4ED8] hover:underline"
                >
                  Publish Active Terms Version →
                </Link>
              )}
            </div>

            {termsComplianceState === 'LEGACY_NOT_RECORDED' && (
              <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-md text-xs text-slate-700">
                <strong className="text-slate-900">Legacy — Acceptance Not Recorded:</strong>{' '}
                This operational store predates Stage D Terms versioning. No synthetic acceptance
                record was fabricated; if deactivated, reactivating it will require manual
                acceptance of the currently active Terms version.
              </div>
            )}

            {termsAcceptances.length === 0 ? (
              <p className="text-xs text-slate-500 py-2">
                No manual Terms acceptance records have been captured for this store yet.
              </p>
            ) : (
              <div className="overflow-x-auto border border-slate-200 rounded-md">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="bg-slate-50 border-b border-slate-200 font-semibold text-slate-600">
                      <th className="py-2.5 px-3">Terms Version</th>
                      <th className="py-2.5 px-3">Authorized Representative</th>
                      <th className="py-2.5 px-3">Recorded By</th>
                      <th className="py-2.5 px-3">Checksum</th>
                      <th className="py-2.5 px-3">Accepted At</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {termsAcceptances.map((acc) => (
                      <tr key={acc.id}>
                        <td className="py-2.5 px-3 font-mono font-semibold text-slate-900">
                          {acc.termsVersionCodeSnapshot}
                        </td>
                        <td className="py-2.5 px-3 text-slate-800">
                          <div className="font-medium">{acc.authorizedPersonName}</div>
                          {acc.authorizedPersonRole && (
                            <div className="text-[11px] text-slate-500">
                              {acc.authorizedPersonRole}
                            </div>
                          )}
                          {acc.remarks && (
                            <div className="text-[11px] text-slate-500 italic mt-0.5">
                              {acc.remarks}
                            </div>
                          )}
                        </td>
                        <td className="py-2.5 px-3 text-slate-600">{acc.recordedByAdminName}</td>
                        <td className="py-2.5 px-3 font-mono text-slate-500">
                          {acc.termsChecksumSnapshot.slice(0, 12)}…
                        </td>
                        <td className="py-2.5 px-3 font-mono tabular-nums text-slate-600">
                          {formatDateTime(acc.acceptedAt)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </div>

        {/* Right column: QR Mapping & Operational Lifecycle Controls */}
        <div className="space-y-6">
          {/* QR Mapping Card */}
          <section className="bg-white border border-slate-200 rounded-lg p-6 space-y-4">
            <div className="flex items-center justify-between gap-2 pb-3 border-b border-slate-200">
              <h2 className="font-display text-base font-semibold text-slate-900">
                Store QR Association
              </h2>
              <QrCode className="w-4 h-4 text-slate-500" />
            </div>

            {store.qrIdentifier && resolvedQrUrl ? (
              <div className="space-y-3">
                <div>
                  <p className="text-xs font-medium text-slate-500">Current QR Identifier</p>
                  <p className="mt-1 font-mono text-sm font-semibold text-slate-900 break-all">
                    {store.qrIdentifier}
                  </p>
                </div>
                <div>
                  <p className="text-xs font-medium text-slate-500">Complete Store QR URL</p>
                  <div className="mt-1 p-2.5 bg-slate-50 border border-slate-200 rounded font-mono text-xs text-slate-800 break-all">
                    {resolvedQrUrl}
                  </div>
                </div>
                <div className="flex items-center gap-2 pt-1">
                  <SecondaryButton
                    onClick={() => void handleCopyQrUrl(resolvedQrUrl)}
                    className="text-xs py-1.5 px-3"
                  >
                    {copiedUrl ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                    {copiedUrl ? 'Copied' : 'Copy URL'}
                  </SecondaryButton>
                  <PrimaryButton onClick={openQrEdit} className="text-xs py-1.5 px-3">
                    Edit QR Identifier
                  </PrimaryButton>
                </div>
              </div>
            ) : (
              <div className="space-y-3">
                <p className="text-xs text-slate-600">
                  No pre-generated QR identifier is currently assigned to this store.
                </p>
                <PrimaryButton onClick={openQrEdit} className="text-xs py-1.5 px-3">
                  Assign QR Identifier
                </PrimaryButton>
              </div>
            )}

            <p className="text-[11px] text-slate-500 leading-relaxed pt-2 border-t border-slate-100">
              Pre-generated QR labels use{' '}
              <span className="font-mono">https://zetaassist.in/store/&#123;identifier&#125;</span>.
              Each store holds a single active QR mapping.
            </p>
          </section>

          {/* Operational Lifecycle Card */}
          <section className="bg-white border border-slate-200 rounded-lg p-6 space-y-4">
            <div className="flex items-center justify-between gap-2 pb-3 border-b border-slate-200">
              <h2 className="font-display text-base font-semibold text-slate-900">
                Operational Lifecycle Control
              </h2>
              <StatusText value={store.status} />
            </div>

            <dl className="space-y-2.5 text-xs">
              <div className="flex items-center justify-between">
                <dt className="text-slate-500">Customer Storefront Visible</dt>
                <dd className="font-semibold text-slate-900">
                  {store.isActive ? 'Yes (Active)' : 'No (Hidden)'}
                </dd>
              </div>
              <div className="flex items-center justify-between">
                <dt className="text-slate-500">Status Updated</dt>
                <dd className="font-mono tabular-nums text-slate-700">
                  {formatDateTime(store.statusUpdatedAt)}
                </dd>
              </div>
              {store.statusReason && (
                <div>
                  <dt className="text-slate-500">Latest Operational Reason</dt>
                  <dd className="mt-0.5 text-slate-700">{store.statusReason}</dd>
                </div>
              )}
            </dl>

            {store.status === 'DRAFT' ? (
              <div className="p-3 bg-slate-50 border border-slate-200 rounded-md text-xs text-slate-700 space-y-2.5">
                <p>
                  <strong>DRAFT Store:</strong> Operational lifecycle transitions are disabled until
                  Step 5 onboarding activation completes cleanly.
                </p>
                <Link
                  href={`/stores/onboarding?storeId=${store.id}&step=5`}
                  className="inline-block text-xs font-semibold text-[#1D4ED8] hover:underline"
                >
                  Proceed to Step 5 Activation →
                </Link>
              </div>
            ) : (
              <div className="space-y-3 pt-2 border-t border-slate-100">
                <FormField label="Target Operational Status">
                  <select
                    aria-label="Change store operational status"
                    value={nextStatus}
                    onChange={(e) => setNextStatus(e.target.value as StoreLifecycleStatus)}
                    className={INPUT_CLASS}
                  >
                    <option value="ACTIVE">Active (Storefront Visible)</option>
                    <option value="TEMPORARILY_DISABLED">Temporarily Disabled</option>
                    <option value="INACTIVE">Inactive</option>
                  </select>
                </FormField>

                {nextStatus === 'ACTIVE' &&
                  store.status !== 'ACTIVE' &&
                  !activationEvaluation.readyForActivation && (
                    <div className="p-3 bg-amber-50 border border-amber-200 rounded-md text-xs text-amber-900 space-y-1.5">
                      <p className="font-semibold">Reactivation Prerequisites Incomplete</p>
                      <ul className="list-disc pl-4 space-y-0.5">
                        {activationEvaluation.checks
                          .filter((c) => !c.passed)
                          .slice(0, 3)
                          .map((c) => (
                            <li key={c.key}>{c.blockingReasons[0] || c.message}</li>
                          ))}
                      </ul>
                    </div>
                  )}

                <PrimaryButton
                  onClick={openStatusConfirmation}
                  disabled={nextStatus === store.status}
                  className="w-full"
                >
                  Review & Change Status
                </PrimaryButton>
              </div>
            )}
          </section>
        </div>
      </div>

      {/* Operational Status Confirmation Modal with Mandatory Reason */}
      <Modal
        open={statusModalOpen}
        onClose={() => setStatusModalOpen(false)}
        title={`Confirm Status Change · ${store.code}`}
        description={`Transitioning lifecycle state from ${store.status} to ${nextStatus}.`}
        maxWidth="max-w-lg"
      >
        <form onSubmit={handleUpdateOperationalStatus} className="space-y-4">
          {statusError && <ErrorBanner message={statusError} />}
          <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-md text-xs text-slate-700 space-y-1">
            <p>
              <strong>Storefront Impact:</strong>{' '}
              {nextStatus === 'ACTIVE'
                ? 'This store will become visible to customers on the storefront (isActive = true) after verifying QR, offering MRP compliance, active eligible offerings, and manual acceptance of the active Store Terms.'
                : 'This store will immediately hide from the customer storefront (isActive = false) while preserving all catalogue mappings and acceptance history.'}
            </p>
          </div>
          <FormField
            label="Mandatory Operational Reason"
            required
            hint="Minimum 3 characters; logged immutably in Admin Audit Logs."
          >
            <textarea
              rows={3}
              required
              value={statusReason}
              onChange={(e) => setStatusReason(e.target.value)}
              placeholder={
                nextStatus === 'ACTIVE'
                  ? 'e.g. Compliance verified and Terms accepted for store reopening'
                  : 'e.g. Temporary stock audit / maintenance window'
              }
              className={INPUT_CLASS}
            />
          </FormField>
          <div className="flex justify-end gap-2.5 pt-2">
            <SecondaryButton onClick={() => setStatusModalOpen(false)} disabled={savingStatus}>
              Cancel
            </SecondaryButton>
            <PrimaryButton type="submit" disabled={savingStatus || statusReason.trim().length < 3}>
              {savingStatus ? 'Updating...' : `Confirm ${nextStatus}`}
            </PrimaryButton>
          </div>
        </form>
      </Modal>

      {/* Record Manual Terms Acceptance Modal */}
      <Modal
        open={acceptModalOpen}
        onClose={() => setAcceptModalOpen(false)}
        title={`Record Manual Terms Acceptance · ${store.code}`}
        description={
          activeTermsVersion
            ? `Active Version ${activeTermsVersion.versionCode} · Effective ${formatDateShort(activeTermsVersion.effectiveDate)}`
            : undefined
        }
        maxWidth="max-w-2xl"
      >
        {activeTermsVersion ? (
          <form onSubmit={handleRecordManualAcceptance} className="space-y-4">
            {termsActionError && <ErrorBanner message={termsActionError} />}
            <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-md max-h-60 overflow-y-auto">
              <MarkdownTermsPreview markdown={activeTermsVersion.contentMarkdown} />
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <FormField label="Authorized Representative Name" required>
                <input
                  type="text"
                  required
                  value={termsPersonName}
                  onChange={(e) => setTermsPersonName(e.target.value)}
                  className={INPUT_CLASS}
                />
              </FormField>
              <FormField label="Role / Designation">
                <input
                  type="text"
                  value={termsPersonRole}
                  onChange={(e) => setTermsPersonRole(e.target.value)}
                  className={INPUT_CLASS}
                />
              </FormField>
            </div>
            <FormField label="Remarks (Optional)">
              <input
                type="text"
                value={termsRemarks}
                onChange={(e) => setTermsRemarks(e.target.value)}
                className={INPUT_CLASS}
              />
            </FormField>
            <label className="flex items-start gap-2.5 p-3 bg-blue-50/50 border border-blue-200 rounded-md cursor-pointer">
              <input
                type="checkbox"
                checked={termsChecked}
                onChange={(e) => setTermsChecked(e.target.checked)}
                className="mt-0.5 rounded border-slate-300"
              />
              <span className="text-xs text-slate-800">
                I confirm that the authorized representative above reviewed and manually accepted
                Store Terms <strong className="font-mono">{activeTermsVersion.versionCode}</strong>.
              </span>
            </label>
            <div className="flex justify-end gap-2.5 pt-2">
              <SecondaryButton
                onClick={() => setAcceptModalOpen(false)}
                disabled={savingTermsAction}
              >
                Cancel
              </SecondaryButton>
              <PrimaryButton
                type="submit"
                disabled={
                  savingTermsAction || !termsChecked || termsPersonName.trim().length < 2
                }
              >
                {savingTermsAction ? 'Recording...' : 'Record Acceptance'}
              </PrimaryButton>
            </div>
          </form>
        ) : (
          <p className="text-sm text-slate-600">No active Store Terms version available.</p>
        )}
      </Modal>

      {/* Complete DRAFT Step 5 Activation Modal */}
      <Modal
        open={activateDraftModalOpen}
        onClose={() => setActivateDraftModalOpen(false)}
        title={`Complete Onboarding Step 5 · ${store.code}`}
        description={
          activeTermsVersion
            ? `Active Version ${activeTermsVersion.versionCode} · Transitions Store DRAFT → ACTIVE`
            : undefined
        }
        maxWidth="max-w-2xl"
      >
        {activeTermsVersion ? (
          <form onSubmit={handleActivateDraftStore} className="space-y-4">
            {termsActionError && <ErrorBanner message={termsActionError} />}
            <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-md max-h-60 overflow-y-auto">
              <MarkdownTermsPreview markdown={activeTermsVersion.contentMarkdown} />
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <FormField label="Authorized Representative Name" required>
                <input
                  type="text"
                  required
                  value={termsPersonName}
                  onChange={(e) => setTermsPersonName(e.target.value)}
                  className={INPUT_CLASS}
                />
              </FormField>
              <FormField label="Role / Designation">
                <input
                  type="text"
                  value={termsPersonRole}
                  onChange={(e) => setTermsPersonRole(e.target.value)}
                  className={INPUT_CLASS}
                />
              </FormField>
            </div>
            <FormField label="Activation Remarks (Optional)">
              <input
                type="text"
                value={termsRemarks}
                onChange={(e) => setTermsRemarks(e.target.value)}
                className={INPUT_CLASS}
              />
            </FormField>
            <label className="flex items-start gap-2.5 p-3 bg-blue-50/50 border border-blue-200 rounded-md cursor-pointer">
              <input
                type="checkbox"
                checked={termsChecked}
                onChange={(e) => setTermsChecked(e.target.checked)}
                className="mt-0.5 rounded border-slate-300"
              />
              <span className="text-xs text-slate-800">
                I confirm manual acceptance of Store Terms{' '}
                <strong className="font-mono">{activeTermsVersion.versionCode}</strong> and
                authorize activating this store on the customer storefront.
              </span>
            </label>
            <div className="flex justify-end gap-2.5 pt-2">
              <SecondaryButton
                onClick={() => setActivateDraftModalOpen(false)}
                disabled={savingTermsAction}
              >
                Cancel
              </SecondaryButton>
              <PrimaryButton
                type="submit"
                disabled={
                  savingTermsAction || !termsChecked || termsPersonName.trim().length < 2
                }
              >
                <ShieldCheck className="w-4 h-4" />
                {savingTermsAction ? 'Activating Store...' : 'Accept Terms & Activate Store'}
              </PrimaryButton>
            </div>
          </form>
        ) : (
          <p className="text-sm text-slate-600">No active Store Terms version available.</p>
        )}
      </Modal>

      {/* Edit QR Identifier Modal */}
      <Modal
        open={qrModalOpen}
        onClose={() => setQrModalOpen(false)}
        title="Edit Store QR Identifier"
        description={`Update the pre-generated QR mapped to ${store.name} (${store.code}).`}
        maxWidth="max-w-xl"
      >
        <div className="space-y-4">
          {store.qrIdentifier && (
            <div className="flex items-start gap-2.5 p-3.5 bg-amber-50 border border-amber-200 rounded-md text-xs text-amber-900">
              <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
              <div className="space-y-1">
                <p className="font-semibold">
                  Replacing the QR identifier invalidates the previous QR mapping
                </p>
                <p>
                  Current URL:{' '}
                  <span className="font-mono">{formatStoreQrUrl(store.qrIdentifier)}</span>. Once
                  saved, that previously printed QR URL will no longer map to this store.
                </p>
              </div>
            </div>
          )}

          {qrSaveError && <ErrorBanner message={qrSaveError} />}

          <StoreQrScannerPanel
            initialUrl={resolvedQrUrl || ''}
            excludeStoreId={store.id}
            allowIdentifierInManualInput={true}
            validatedSelection={validatedQr}
            onValidated={(selection) => {
              setValidatedQr(selection);
              setQrSaveError('');
            }}
            onClear={() => setValidatedQr(null)}
          />

          <div className="pt-2 flex justify-end gap-2.5">
            <SecondaryButton onClick={() => setQrModalOpen(false)} disabled={savingQr}>
              Cancel
            </SecondaryButton>
            <PrimaryButton
              onClick={() => void handleSaveQr()}
              disabled={savingQr || !validatedQr || validatedQr.identifier === store.qrIdentifier}
            >
              {savingQr ? 'Saving QR Mapping...' : 'Save New QR Identifier'}
            </PrimaryButton>
          </div>
        </div>
      </Modal>

      {/* Edit Details Modal */}
      <Modal
        open={editModalOpen}
        onClose={() => setEditModalOpen(false)}
        title={`Edit Store · ${store.code}`}
        maxWidth="max-w-2xl"
      >
        <form onSubmit={handleSaveDetails} className="space-y-4">
          {editError && <ErrorBanner message={editError} />}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <FormField label="Store Name" required>
              <input
                type="text"
                required
                value={editForm.name}
                onChange={(e) => setEditForm({ ...editForm, name: e.target.value })}
                className={INPUT_CLASS}
              />
            </FormField>
            <FormField label="Unique Store Code" required>
              <input
                type="text"
                required
                value={editForm.code}
                onChange={(e) => setEditForm({ ...editForm, code: e.target.value.toUpperCase() })}
                className={INPUT_CLASS}
              />
            </FormField>
            <FormField label="Branch / Area Identifier">
              <input
                type="text"
                value={editForm.branchIdentifier}
                onChange={(e) => setEditForm({ ...editForm, branchIdentifier: e.target.value })}
                className={INPUT_CLASS}
              />
            </FormField>
            <FormField label="Owner / Manager Name">
              <input
                type="text"
                value={editForm.ownerContactName}
                onChange={(e) => setEditForm({ ...editForm, ownerContactName: e.target.value })}
                className={INPUT_CLASS}
              />
            </FormField>
            <FormField label="Contact Number" required>
              <input
                type="text"
                required
                value={editForm.phone}
                onChange={(e) => setEditForm({ ...editForm, phone: e.target.value })}
                className={INPUT_CLASS}
              />
            </FormField>
            <FormField label="Email Address" required>
              <input
                type="email"
                required
                value={editForm.email}
                onChange={(e) => setEditForm({ ...editForm, email: e.target.value })}
                className={INPUT_CLASS}
              />
            </FormField>
          </div>
          <FormField label="Street Address" required>
            <input
              type="text"
              required
              value={editForm.address}
              onChange={(e) => setEditForm({ ...editForm, address: e.target.value })}
              className={INPUT_CLASS}
            />
          </FormField>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <FormField label="Latitude" required>
              <input
                type="number"
                step="0.0001"
                required
                value={editForm.latitude}
                onChange={(e) => setEditForm({ ...editForm, latitude: e.target.value })}
                className={INPUT_CLASS}
              />
            </FormField>
            <FormField label="Longitude" required>
              <input
                type="number"
                step="0.0001"
                required
                value={editForm.longitude}
                onChange={(e) => setEditForm({ ...editForm, longitude: e.target.value })}
                className={INPUT_CLASS}
              />
            </FormField>
            <FormField label="Store Type">
              <input
                type="text"
                value={editForm.storeType}
                onChange={(e) => setEditForm({ ...editForm, storeType: e.target.value })}
                className={INPUT_CLASS}
              />
            </FormField>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <FormField label="Registration Type">
              <input
                type="text"
                value={editForm.registrationType}
                onChange={(e) => setEditForm({ ...editForm, registrationType: e.target.value })}
                className={INPUT_CLASS}
              />
            </FormField>
            <FormField label="Registration Number">
              <input
                type="text"
                value={editForm.registrationNumber}
                onChange={(e) => setEditForm({ ...editForm, registrationNumber: e.target.value })}
                className={INPUT_CLASS}
              />
            </FormField>
          </div>
          <FormField label="Description">
            <textarea
              rows={2}
              value={editForm.description}
              onChange={(e) => setEditForm({ ...editForm, description: e.target.value })}
              className={INPUT_CLASS}
            />
          </FormField>
          <div className="pt-2 flex justify-end gap-2.5">
            <SecondaryButton onClick={() => setEditModalOpen(false)} disabled={savingEdit}>
              Cancel
            </SecondaryButton>
            <PrimaryButton type="submit" disabled={savingEdit}>
              {savingEdit ? 'Saving...' : 'Save Store Details'}
            </PrimaryButton>
          </div>
        </form>
      </Modal>

      {/* Availability Assignments Drawer */}
      <SlideOver
        open={assignOpen}
        onClose={() => setAssignOpen(false)}
        title={`Availability Assignments · ${store.code}`}
        subtitle="Assignments control store availability only. Pricing and inventory stay global."
      >
        <div className="space-y-6">
          <div className="space-y-2">
            <h3 className="text-xs font-semibold text-slate-800">
              Assigned Products ({selectedProductIds.length})
            </h3>
            <div className="divide-y divide-slate-200 border border-slate-200 rounded-md max-h-64 overflow-y-auto">
              {catalogOptions.products.map((p) => (
                <label
                  key={p.id}
                  className="flex items-center justify-between px-3 py-2.5 text-sm hover:bg-slate-50 cursor-pointer"
                >
                  <div className="flex items-center gap-2.5">
                    <input
                      type="checkbox"
                      checked={selectedProductIds.includes(p.id)}
                      onChange={() => toggleId(selectedProductIds, p.id, setSelectedProductIds)}
                      className="rounded border-slate-300"
                    />
                    <span className="text-slate-900">{p.name}</span>
                  </div>
                  <StatusText value={p.isActive ? 'ACTIVE' : 'INACTIVE'} />
                </label>
              ))}
            </div>
          </div>

          <div className="space-y-2">
            <h3 className="text-xs font-semibold text-slate-800">
              Assigned Services ({selectedServiceIds.length})
            </h3>
            <div className="divide-y divide-slate-200 border border-slate-200 rounded-md max-h-64 overflow-y-auto">
              {catalogOptions.services.map((s) => (
                <label
                  key={s.id}
                  className="flex items-center justify-between px-3 py-2.5 text-sm hover:bg-slate-50 cursor-pointer"
                >
                  <div className="flex items-center gap-2.5">
                    <input
                      type="checkbox"
                      checked={selectedServiceIds.includes(s.id)}
                      onChange={() => toggleId(selectedServiceIds, s.id, setSelectedServiceIds)}
                      className="rounded border-slate-300"
                    />
                    <span className="text-slate-900">{s.name}</span>
                  </div>
                  <StatusText value={s.isActive ? 'ACTIVE' : 'INACTIVE'} />
                </label>
              ))}
            </div>
          </div>

          <div className="flex justify-end gap-2.5 pt-2">
            <SecondaryButton onClick={() => setAssignOpen(false)} disabled={savingAssign}>
              Cancel
            </SecondaryButton>
            <PrimaryButton onClick={() => void handleSaveAssignments()} disabled={savingAssign}>
              {savingAssign ? 'Saving Assignments...' : 'Save Store Assignments'}
            </PrimaryButton>
          </div>
        </div>
      </SlideOver>
    </div>
  );
}
