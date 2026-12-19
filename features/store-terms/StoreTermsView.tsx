'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { CheckCircle2, Eye, FileText, Plus, ShieldCheck } from 'lucide-react';
import { apiFetch } from '@/lib/api-client';
import { useToast } from '@/components/ui/ToastProvider';
import { MarkdownTermsPreview } from '@/components/terms/MarkdownTermsPreview';
import {
  ConfirmDialog,
  EmptyState,
  ErrorBanner,
  FormField,
  INPUT_CLASS,
  Modal,
  PageHeader,
  PrimaryButton,
  SecondaryButton,
  StatusText,
  TableSkeleton,
  formatDateShort,
  formatDateTime,
} from '@/components/ui/Primitives';
import type { StoreTermsVersionRecord } from '@/types';

interface StoreTermsListResponse {
  versions: StoreTermsVersionRecord[];
  activeVersion: StoreTermsVersionRecord | null;
  total: number;
}

const DEFAULT_MARKDOWN_TEMPLATE = `# ZetaAssist Store Onboarding & Marketplace Terms

## 1. Catalogue & MRP Compliance
- Store selling prices must never exceed the applicable Master Maximum Retail Price (MRP).
- Product and service availability updates must reflect actual store inventory and service readiness.

## 2. QR Mapping & Order Fulfilment
- The assigned Store QR URL maps customers exclusively to this Store's verified offerings.
- Accepted orders must be fulfilled within ZetaAssist's operational delivery windows.

## 3. Operational Status & Suspension
- Temporarily disabled or inactive stores remain hidden from customer discovery until all compliance prerequisites are re-verified.`;

export function StoreTermsView() {
  const { notify } = useToast();

  const [data, setData] = useState<StoreTermsListResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  // Create modal state
  const [createOpen, setCreateOpen] = useState(false);
  const [versionCode, setVersionCode] = useState('');
  const [title, setTitle] = useState('');
  const [effectiveDate, setEffectiveDate] = useState(
    () => new Date().toISOString().slice(0, 10)
  );
  const [contentMarkdown, setContentMarkdown] = useState(DEFAULT_MARKDOWN_TEMPLATE);
  const [activateImmediately, setActivateImmediately] = useState(true);
  const [showLivePreview, setShowLivePreview] = useState(false);
  const [createError, setCreateError] = useState('');
  const [creating, setCreating] = useState(false);

  // Preview modal state
  const [previewTarget, setPreviewTarget] = useState<StoreTermsVersionRecord | null>(null);

  // Activate version confirmation
  const [activateTarget, setActivateTarget] = useState<StoreTermsVersionRecord | null>(null);
  const [activating, setActivating] = useState(false);

  const loadVersions = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const res = await apiFetch<StoreTermsListResponse>('/api/v1/admin/store-terms');
      setData(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load Store Terms versions.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void loadVersions();
    }, 0);
    return () => window.clearTimeout(timer);
  }, [loadVersions]);

  const openCreateModal = () => {
    const nextSuggested = data && data.versions.length > 0 ? `v${data.versions.length + 1}.0` : 'v1.0';
    setVersionCode(nextSuggested);
    setTitle('ZetaAssist Store Partner Terms & Conditions');
    setEffectiveDate(new Date().toISOString().slice(0, 10));
    setContentMarkdown(DEFAULT_MARKDOWN_TEMPLATE);
    setActivateImmediately(!data?.activeVersion);
    setShowLivePreview(false);
    setCreateError('');
    setCreateOpen(true);
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setCreating(true);
    setCreateError('');
    try {
      const res = await apiFetch<{ version: StoreTermsVersionRecord }>(
        '/api/v1/admin/store-terms',
        {
          method: 'POST',
          body: JSON.stringify({
            versionCode,
            title,
            effectiveDate,
            contentMarkdown,
            activateImmediately,
          }),
        }
      );
      notify(
        res.version.isActive
          ? `Store Terms ${res.version.versionCode} created and activated.`
          : `Store Terms ${res.version.versionCode} created as inactive draft.`
      );
      setCreateOpen(false);
      await loadVersions();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to create Store Terms version.';
      setCreateError(msg);
      notify(msg, 'error');
    } finally {
      setCreating(false);
    }
  };

  const handleActivateVersion = async () => {
    if (!activateTarget) return;
    setActivating(true);
    try {
      await apiFetch(`/api/v1/admin/store-terms/${activateTarget.id}/activate`, {
        method: 'POST',
      });
      notify(
        `Store Terms ${activateTarget.versionCode} is now active. Historical acceptance records remain preserved.`
      );
      setActivateTarget(null);
      await loadVersions();
    } catch (err) {
      notify(
        err instanceof Error ? err.message : 'Failed to activate Terms version.',
        'error'
      );
    } finally {
      setActivating(false);
    }
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="Store Terms & Conditions"
        description="Manage immutable versioned Store Partner Terms & Conditions in Markdown. Only one Terms version can be active at a time; onboarding Step 5 and deactivated store reactivations require manual acceptance of the active version."
        actions={
          <PrimaryButton onClick={openCreateModal}>
            <Plus className="w-4 h-4" />
            New Terms Version
          </PrimaryButton>
        }
      />

      {error && <ErrorBanner message={error} onRetry={() => void loadVersions()} />}

      {loading && !data ? (
        <TableSkeleton rows={4} cols={5} />
      ) : data ? (
        <>
          {/* Currently Active Version Panel */}
          {data.activeVersion ? (
            <section className="bg-white border border-slate-200 rounded-lg p-6 space-y-4">
              <div className="flex flex-wrap items-start justify-between gap-3 pb-3 border-b border-slate-200">
                <div className="flex items-start gap-3">
                  <ShieldCheck className="w-5 h-5 text-emerald-700 shrink-0 mt-0.5" />
                  <div>
                    <div className="flex items-center gap-2.5 flex-wrap">
                      <h2 className="font-display text-base font-semibold text-slate-900">
                        {data.activeVersion.title}
                      </h2>
                      <span className="font-mono text-xs font-semibold text-slate-700 bg-slate-100 border border-slate-200 px-2 py-0.5 rounded">
                        {data.activeVersion.versionCode}
                      </span>
                      <StatusText value="ACTIVE" label="Active Version" />
                    </div>
                    <p className="mt-1 text-xs text-slate-500">
                      Effective {formatDateShort(data.activeVersion.effectiveDate)} · Published by{' '}
                      {data.activeVersion.createdByAdminName} on{' '}
                      {formatDateTime(data.activeVersion.createdAt)}
                    </p>
                  </div>
                </div>
                <div className="text-right">
                  <span className="block text-[11px] font-medium text-slate-500">
                    SHA-256 Checksum
                  </span>
                  <span className="font-mono text-xs text-slate-700">
                    {data.activeVersion.contentChecksum.slice(0, 16)}…
                  </span>
                </div>
              </div>

              <div className="bg-slate-50 border border-slate-200 rounded-md p-4 max-h-80 overflow-y-auto">
                <MarkdownTermsPreview markdown={data.activeVersion.contentMarkdown} />
              </div>
            </section>
          ) : (
            <section className="bg-amber-50 border border-amber-200 rounded-lg p-5 flex flex-wrap items-center justify-between gap-4">
              <div className="space-y-1">
                <h2 className="font-display text-sm font-semibold text-amber-950">
                  No Active Store Terms Version Published
                </h2>
                <p className="text-xs text-amber-900 max-w-2xl">
                  No Store Terms version is currently active. DRAFT stores cannot complete Step 5
                  onboarding activation and deactivated stores cannot be reactivated until you
                  create and activate an initial Terms version.
                </p>
              </div>
              <PrimaryButton onClick={openCreateModal}>
                <Plus className="w-4 h-4" />
                Create & Activate Initial Terms
              </PrimaryButton>
            </section>
          )}

          {/* Version Registry Table */}
          {data.versions.length === 0 ? (
            <EmptyState
              title="No Store Terms versions yet"
              description="Create your first immutable Store Terms & Conditions version in Markdown so stores can record manual acceptance during onboarding."
              action={
                <PrimaryButton onClick={openCreateModal}>
                  <FileText className="w-4 h-4" />
                  Create First Terms Version
                </PrimaryButton>
              }
            />
          ) : (
            <section className="bg-white border border-slate-200 rounded-lg overflow-hidden">
              <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between">
                <div>
                  <h2 className="font-display text-base font-semibold text-slate-900">
                    Version History ({data.versions.length})
                  </h2>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Published Terms content is strictly immutable to preserve audit & acceptance
                    checksum integrity.
                  </p>
                </div>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-sm">
                  <thead>
                    <tr className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
                      <th className="py-3 px-4">Version</th>
                      <th className="py-3 px-4">Title</th>
                      <th className="py-3 px-4">Effective Date</th>
                      <th className="py-3 px-4">Checksum</th>
                      <th className="py-3 px-4">Created By</th>
                      <th className="py-3 px-4">Status</th>
                      <th className="py-3 px-4 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {data.versions.map((ver) => (
                      <tr key={ver.id} className="hover:bg-slate-50/70">
                        <td className="py-3 px-4 font-mono text-xs font-semibold text-slate-900">
                          {ver.versionCode}
                        </td>
                        <td className="py-3 px-4 text-slate-900 font-medium">{ver.title}</td>
                        <td className="py-3 px-4 font-mono text-xs tabular-nums text-slate-700">
                          {formatDateShort(ver.effectiveDate)}
                        </td>
                        <td className="py-3 px-4 font-mono text-xs text-slate-600">
                          {ver.contentChecksum.slice(0, 12)}…
                        </td>
                        <td className="py-3 px-4 text-xs text-slate-600">
                          <div>{ver.createdByAdminName}</div>
                          <div className="font-mono text-[11px] text-slate-400">
                            {formatDateTime(ver.createdAt)}
                          </div>
                        </td>
                        <td className="py-3 px-4">
                          <StatusText
                            value={ver.isActive ? 'ACTIVE' : 'INACTIVE_VERSION'}
                            label={ver.isActive ? 'Active' : 'Inactive'}
                          />
                        </td>
                        <td className="py-3 px-4 text-right">
                          <div className="inline-flex items-center gap-2 justify-end">
                            <SecondaryButton
                              onClick={() => setPreviewTarget(ver)}
                              className="text-xs py-1.5 px-2.5"
                            >
                              <Eye className="w-3.5 h-3.5" />
                              View
                            </SecondaryButton>
                            {!ver.isActive && (
                              <PrimaryButton
                                onClick={() => setActivateTarget(ver)}
                                className="text-xs py-1.5 px-2.5"
                              >
                                <CheckCircle2 className="w-3.5 h-3.5" />
                                Activate
                              </PrimaryButton>
                            )}
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          )}
        </>
      ) : null}

      {/* Create Immutable Terms Version Modal */}
      <Modal
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        title="Publish New Store Terms Version"
        description="Content becomes immutable immediately after saving. Create a new version to update Store Terms in the future."
        maxWidth="max-w-3xl"
      >
        <form onSubmit={handleCreate} className="space-y-4">
          {createError && <ErrorBanner message={createError} />}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <FormField label="Version Code" required hint="e.g. v1.0, v2.0">
              <input
                type="text"
                required
                value={versionCode}
                onChange={(e) => setVersionCode(e.target.value)}
                placeholder="v1.0"
                className={`${INPUT_CLASS} font-mono`}
              />
            </FormField>
            <FormField label="Effective Date" required>
              <input
                type="date"
                required
                value={effectiveDate}
                onChange={(e) => setEffectiveDate(e.target.value)}
                className={INPUT_CLASS}
              />
            </FormField>
            <FormField label="Title" required>
              <input
                type="text"
                required
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="ZetaAssist Store Partner Terms"
                className={INPUT_CLASS}
              />
            </FormField>
          </div>

          <div className="space-y-1.5">
            <div className="flex items-center justify-between">
              <label className="block text-xs font-semibold text-slate-700">
                Terms Content (Markdown) <span className="text-red-600">*</span>
              </label>
              <button
                type="button"
                onClick={() => setShowLivePreview((prev) => !prev)}
                className="text-xs font-medium text-[#1D4ED8] hover:underline"
              >
                {showLivePreview ? 'Switch to Markdown Editor' : 'Preview Rendered Markdown'}
              </button>
            </div>
            {showLivePreview ? (
              <div className="p-4 bg-slate-50 border border-slate-300 rounded-md max-h-80 overflow-y-auto">
                <MarkdownTermsPreview markdown={contentMarkdown} />
              </div>
            ) : (
              <textarea
                rows={11}
                required
                value={contentMarkdown}
                onChange={(e) => setContentMarkdown(e.target.value)}
                className={`${INPUT_CLASS} font-mono text-xs`}
                placeholder="# Store Partner Terms..."
              />
            )}
          </div>

          <label className="flex items-start gap-2.5 p-3 bg-slate-50 border border-slate-200 rounded-md cursor-pointer">
            <input
              type="checkbox"
              checked={activateImmediately}
              onChange={(e) => setActivateImmediately(e.target.checked)}
              className="mt-0.5 rounded border-slate-300"
            />
            <span className="text-xs text-slate-700">
              <strong className="text-slate-900">Activate immediately upon creation</strong> —
              automatically deactivates any currently active version while keeping all existing store
              acceptance records intact.
            </span>
          </label>

          <div className="pt-2 flex justify-end gap-2.5">
            <SecondaryButton onClick={() => setCreateOpen(false)} disabled={creating}>
              Cancel
            </SecondaryButton>
            <PrimaryButton type="submit" disabled={creating}>
              {creating ? 'Publishing...' : 'Publish Immutable Version'}
            </PrimaryButton>
          </div>
        </form>
      </Modal>

      {/* Read-Only Version Preview Modal */}
      <Modal
        open={Boolean(previewTarget)}
        onClose={() => setPreviewTarget(null)}
        title={previewTarget ? `${previewTarget.versionCode} · ${previewTarget.title}` : ''}
        description={
          previewTarget
            ? `Effective ${formatDateShort(previewTarget.effectiveDate)} · Checksum ${previewTarget.contentChecksum}`
            : ''
        }
        maxWidth="max-w-2xl"
      >
        {previewTarget && (
          <div className="space-y-4">
            <div className="p-4 bg-slate-50 border border-slate-200 rounded-md max-h-[60vh] overflow-y-auto">
              <MarkdownTermsPreview markdown={previewTarget.contentMarkdown} />
            </div>
            <div className="flex justify-end">
              <SecondaryButton onClick={() => setPreviewTarget(null)}>Close</SecondaryButton>
            </div>
          </div>
        )}
      </Modal>

      {/* Activate Version Confirmation */}
      <ConfirmDialog
        open={Boolean(activateTarget)}
        onClose={() => setActivateTarget(null)}
        onConfirm={() => void handleActivateVersion()}
        title={`Activate Terms Version ${activateTarget?.versionCode ?? ''}`}
        message="Activating this version will deactivate the currently active Terms version (if any). Previously recorded store acceptance records will remain untouched. Future Step 5 onboarding activations and deactivated store reactivations will require acceptance of this version."
        confirmLabel="Activate Version"
        loading={activating}
      />
    </div>
  );
}
