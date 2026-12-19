'use client';

import React, { useEffect, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  AlertCircle,
  ChevronLeft,
  ChevronRight,
  ImageIcon,
  Inbox,
  RefreshCw,
  Search,
  Upload,
  X,
} from 'lucide-react';
import { apiFetch } from '@/lib/api-client';
import type { MediaAssetRecord, PaginatedResponse } from '@/types';

export function formatCurrency(amount: number | null | undefined): string {
  if (amount === null || amount === undefined || Number.isNaN(amount)) return '—';
  return `₹${Number(amount).toLocaleString('en-IN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

export function formatDateTime(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function formatDateShort(isoOrDate: string | null | undefined): string {
  if (!isoOrDate) return '—';
  if (/^\d{4}-\d{2}-\d{2}$/.test(isoOrDate)) return isoOrDate;
  const d = new Date(isoOrDate);
  if (Number.isNaN(d.getTime())) return isoOrDate;
  return d.toISOString().slice(0, 10);
}

const STATUS_STYLES: Record<string, string> = {
  ACTIVE: 'text-emerald-700',
  CONFIRMED: 'text-emerald-700',
  COMPLETED: 'text-emerald-700',
  DELIVERED: 'text-emerald-700',
  PAID: 'text-emerald-700',
  PUBLISHED: 'text-emerald-700',
  APPROVED: 'text-emerald-700',
  IN_STOCK: 'text-emerald-700',
  DISPATCHED: 'text-emerald-700',
  INSTANT: 'text-blue-700',
  IN_PROGRESS: 'text-blue-700',
  OUT_FOR_DELIVERY: 'text-blue-700',
  PACKED: 'text-blue-700',
  QUOTED: 'text-blue-700',
  SUPER_ADMIN: 'text-blue-700',
  PENDING: 'text-amber-700',
  PARTIALLY_PAID: 'text-amber-700',
  REQUESTED: 'text-amber-700',
  PAUSED: 'text-amber-700',
  PAUSE_REQUESTED: 'text-amber-700',
  RESUME_REQUESTED: 'text-amber-700',
  CANCEL_REQUESTED: 'text-red-700',
  SUBMITTED: 'text-amber-700',
  UNDER_REVIEW: 'text-amber-700',
  LOW_STOCK: 'text-amber-700',
  REFUND_PENDING: 'text-amber-700',
  MANUAL_REVIEW: 'text-amber-700',
  DRAFT: 'text-slate-600',
  TEMPORARILY_DISABLED: 'text-amber-700',
  NONE: 'text-slate-500',
  UNTRACKED: 'text-slate-500',
  OPERATIONS_MANAGER: 'text-slate-700',
  INACTIVE: 'text-red-700',
  REJECTED: 'text-red-700',
  CANCELLED: 'text-red-700',
  FAILED: 'text-red-700',
  OUT_OF_STOCK: 'text-red-700',
  REFUNDED: 'text-slate-700',
  AVAILABLE: 'text-emerald-700',
  VALID: 'text-emerald-700',
  UNAVAILABLE: 'text-red-700',
  EXCEEDS_MRP: 'text-red-700',
  INVALID_MRP: 'text-red-700',
  NOT_APPLICABLE: 'text-slate-500',
  CREATED: 'text-emerald-700',
  PRICE_UPDATED: 'text-blue-700',
  AVAILABILITY_UPDATED: 'text-amber-700',
  LEGACY_BACKFILLED: 'text-slate-600',
  UPDATED: 'text-slate-700',
  ACCEPTED_ACTIVE: 'text-emerald-700',
  ACCEPTED_PRIOR_VERSION: 'text-amber-700',
  LEGACY_NOT_RECORDED: 'text-slate-600',
  PENDING_ONBOARDING: 'text-amber-700',
  INACTIVE_VERSION: 'text-slate-500',
  RETAIL_ONLY: 'text-blue-700',
  SERVICE_ONLY: 'text-blue-700',
  MULTI_CATEGORY: 'text-blue-700',
  ASSIGNED: 'text-emerald-700',
  UNASSIGNED: 'text-slate-600',
  REASSIGNED: 'text-blue-700',
  SOURCE_UNAVAILABLE: 'text-red-700',
  PENDING_PRICE_APPROVAL: 'text-amber-700',
  PENDING_APPROVAL: 'text-amber-700',
  PENDING_RECONCILIATION: 'text-amber-700',
  RECONCILED: 'text-emerald-700',
  NOT_REQUIRED: 'text-slate-500',
  EXPLICIT_INPUT: 'text-blue-700',
  UNKNOWN_DEFERRED: 'text-slate-600',
  NOT_APPLICABLE_SERVICE: 'text-slate-500',
  INITIAL_SNAPSHOT: 'text-slate-600',
  SOURCE_SWITCHED: 'text-blue-700',
  MARKED_UNAVAILABLE: 'text-red-700',
  PRICE_APPROVAL_REQUESTED: 'text-amber-700',
  PRICE_APPROVAL_APPROVED: 'text-emerald-700',
  PRICE_APPROVAL_REJECTED: 'text-red-700',
  PRICE_APPROVAL_CANCELLED: 'text-slate-600',
  LOWER: 'text-emerald-700',
  EQUAL: 'text-slate-600',
  HIGHER: 'text-amber-700',
};

export function formatStatusLabel(value: string): string {
  return value
    .replace(/_/g, ' ')
    .toLowerCase()
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

// Clean unboxed semantic status text (strict zero-pill discipline)
export function StatusText({
  value,
  label,
}: {
  value: string;
  label?: string;
}) {
  const colorClass = STATUS_STYLES[value] || 'text-slate-700';
  return (
    <span className={`text-xs font-semibold whitespace-nowrap ${colorClass}`}>
      {label ?? formatStatusLabel(value)}
    </span>
  );
}

export function PageHeader({
  title,
  description,
  actions,
}: {
  title: string;
  description?: string;
  actions?: React.ReactNode;
}) {
  return (
    <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 pb-6 border-b border-slate-200">
      <div className="min-w-0">
        <h1 className="font-display text-2xl font-semibold tracking-tight text-slate-900">
          {title}
        </h1>
        {description && (
          <p className="mt-1 text-sm text-slate-600 max-w-3xl">{description}</p>
        )}
      </div>
      {actions && (
        <div className="flex items-center gap-2.5 shrink-0 flex-wrap">{actions}</div>
      )}
    </div>
  );
}

export function PrimaryButton({
  children,
  onClick,
  type = 'button',
  disabled,
  className = '',
}: {
  children: React.ReactNode;
  onClick?: () => void;
  type?: 'button' | 'submit';
  disabled?: boolean;
  className?: string;
}) {
  return (
    <button
      type={type}
      onClick={onClick}
      disabled={disabled}
      className={`inline-flex items-center justify-center gap-2 px-4 py-2 text-sm font-medium text-white bg-[#1D4ED8] hover:bg-blue-800 disabled:opacity-50 disabled:cursor-not-allowed rounded-md transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1D4ED8] focus-visible:ring-offset-2 ${className}`}
    >
      {children}
    </button>
  );
}

export function SecondaryButton({
  children,
  onClick,
  type = 'button',
  disabled,
  className = '',
}: {
  children: React.ReactNode;
  onClick?: () => void;
  type?: 'button' | 'submit';
  disabled?: boolean;
  className?: string;
}) {
  return (
    <button
      type={type}
      onClick={onClick}
      disabled={disabled}
      className={`inline-flex items-center justify-center gap-2 px-3.5 py-2 text-sm font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 disabled:opacity-50 disabled:cursor-not-allowed rounded-md transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1D4ED8] focus-visible:ring-offset-1 ${className}`}
    >
      {children}
    </button>
  );
}

export function DangerButton({
  children,
  onClick,
  type = 'button',
  disabled,
  className = '',
}: {
  children: React.ReactNode;
  onClick?: () => void;
  type?: 'button' | 'submit';
  disabled?: boolean;
  className?: string;
}) {
  return (
    <button
      type={type}
      onClick={onClick}
      disabled={disabled}
      className={`inline-flex items-center justify-center gap-2 px-3.5 py-2 text-sm font-medium text-white bg-red-700 hover:bg-red-800 disabled:opacity-50 disabled:cursor-not-allowed rounded-md transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-red-700 focus-visible:ring-offset-1 ${className}`}
    >
      {children}
    </button>
  );
}

export function SearchInput({
  value,
  onChange,
  placeholder = 'Search...',
}: {
  value: string;
  onChange: (val: string) => void;
  placeholder?: string;
}) {
  return (
    <div className="relative flex-1 min-w-[220px] max-w-sm">
      <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
      <input
        type="text"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        className="w-full pl-9 pr-3 py-2 text-sm bg-white border border-slate-300 rounded-md text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-[#1D4ED8] focus:ring-1 focus:ring-[#1D4ED8]"
      />
    </div>
  );
}

export function FilterSelect({
  value,
  onChange,
  options,
  ariaLabel,
}: {
  value: string;
  onChange: (val: string) => void;
  options: Array<{ value: string; label: string }>;
  ariaLabel: string;
}) {
  return (
    <select
      aria-label={ariaLabel}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      className="px-3 py-2 text-sm bg-white border border-slate-300 rounded-md text-slate-800 focus:outline-none focus:border-[#1D4ED8] focus:ring-1 focus:ring-[#1D4ED8]"
    >
      {options.map((opt) => (
        <option key={opt.value} value={opt.value}>
          {opt.label}
        </option>
      ))}
    </select>
  );
}

export function ErrorBanner({
  message,
  onRetry,
}: {
  message: string;
  onRetry?: () => void;
}) {
  return (
    <div className="flex items-center justify-between gap-4 px-4 py-3 bg-red-50 border border-red-200 rounded-md text-sm text-red-800">
      <div className="flex items-center gap-2.5">
        <AlertCircle className="w-4 h-4 text-red-700 shrink-0" />
        <span>{message}</span>
      </div>
      {onRetry && (
        <button
          type="button"
          onClick={onRetry}
          className="inline-flex items-center gap-1.5 text-xs font-medium text-red-800 hover:text-red-950 underline whitespace-nowrap"
        >
          <RefreshCw className="w-3.5 h-3.5" />
          Retry
        </button>
      )}
    </div>
  );
}

export function EmptyState({
  title,
  description,
  action,
}: {
  title: string;
  description: string;
  action?: React.ReactNode;
}) {
  return (
    <div className="flex flex-col items-center justify-center py-14 px-6 text-center bg-white border border-slate-200 rounded-lg">
      <Inbox className="w-8 h-8 text-slate-400 mb-3" />
      <h3 className="text-sm font-semibold text-slate-900">{title}</h3>
      <p className="mt-1 text-sm text-slate-500 max-w-md">{description}</p>
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}

export function TableSkeleton({ rows = 5, cols = 5 }: { rows?: number; cols?: number }) {
  return (
    <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
      <div className="divide-y divide-slate-100">
        {Array.from({ length: rows }).map((_, rIdx) => (
          <div key={rIdx} className="flex items-center gap-4 px-4 py-3.5 animate-pulse">
            {Array.from({ length: cols }).map((__, cIdx) => (
              <div
                key={cIdx}
                className="h-4 bg-slate-200 rounded flex-1"
                style={{ maxWidth: cIdx === 0 ? '140px' : undefined }}
              />
            ))}
          </div>
        ))}
      </div>
    </div>
  );
}

export function Pagination({
  page,
  totalPages,
  total,
  pageSize,
  onPageChange,
}: {
  page: number;
  totalPages: number;
  total: number;
  pageSize: number;
  onPageChange: (nextPage: number) => void;
}) {
  const start = total === 0 ? 0 : (page - 1) * pageSize + 1;
  const end = Math.min(total, page * pageSize);

  return (
    <div className="flex items-center justify-between gap-4 pt-4 text-xs text-slate-600">
      <span className="font-mono tabular-nums">
        Showing {start}–{end} of {total}
      </span>
      <div className="flex items-center gap-1.5">
        <button
          type="button"
          onClick={() => onPageChange(page - 1)}
          disabled={page <= 1}
          className="inline-flex items-center gap-1 px-2.5 py-1.5 bg-white border border-slate-300 rounded text-slate-700 hover:bg-slate-50 disabled:opacity-40 disabled:cursor-not-allowed whitespace-nowrap"
        >
          <ChevronLeft className="w-3.5 h-3.5" />
          Previous
        </button>
        <span className="px-2 font-mono tabular-nums text-slate-700">
          Page {page} / {totalPages}
        </span>
        <button
          type="button"
          onClick={() => onPageChange(page + 1)}
          disabled={page >= totalPages}
          className="inline-flex items-center gap-1 px-2.5 py-1.5 bg-white border border-slate-300 rounded text-slate-700 hover:bg-slate-50 disabled:opacity-40 disabled:cursor-not-allowed whitespace-nowrap"
        >
          Next
          <ChevronRight className="w-3.5 h-3.5" />
        </button>
      </div>
    </div>
  );
}

export function Modal({
  open,
  onClose,
  title,
  description,
  children,
  maxWidth = 'max-w-lg',
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  description?: string;
  children: React.ReactNode;
  maxWidth?: string;
}) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  return (
    <AnimatePresence>
      {open && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.15 }}
            onClick={onClose}
            className="fixed inset-0 bg-slate-950/45"
          />
          <motion.div
            initial={{ opacity: 0, scale: 0.98 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={{ opacity: 0, scale: 0.98 }}
            transition={{ duration: 0.15 }}
            className={`relative z-10 w-full ${maxWidth} bg-white border border-slate-200 rounded-lg shadow-xl max-h-[90vh] flex flex-col`}
          >
            <div className="flex items-start justify-between gap-4 px-6 py-4 border-b border-slate-200">
              <div>
                <h2 className="font-display text-lg font-semibold text-slate-900">{title}</h2>
                {description && <p className="mt-0.5 text-xs text-slate-500">{description}</p>}
              </div>
              <button
                type="button"
                onClick={onClose}
                className="p-1 text-slate-400 hover:text-slate-700 rounded transition-colors"
                aria-label="Close modal"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-6 overflow-y-auto">{children}</div>
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
}

export function SlideOver({
  open,
  onClose,
  title,
  subtitle,
  children,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  subtitle?: string;
  children: React.ReactNode;
}) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  return (
    <AnimatePresence>
      {open && (
        <div className="fixed inset-0 z-50 flex justify-end">
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.16 }}
            onClick={onClose}
            className="fixed inset-0 bg-slate-950/40"
          />
          <motion.div
            initial={{ x: '100%' }}
            animate={{ x: 0 }}
            exit={{ x: '100%' }}
            transition={{ duration: 0.2, ease: [0.16, 1, 0.3, 1] }}
            className="relative z-10 w-full max-w-2xl bg-white border-l border-slate-200 shadow-2xl h-full flex flex-col"
          >
            <div className="flex items-start justify-between gap-4 px-6 py-4 border-b border-slate-200 bg-slate-50/70">
              <div className="min-w-0">
                <h2 className="font-display text-lg font-semibold text-slate-900 truncate">
                  {title}
                </h2>
                {subtitle && <p className="mt-0.5 text-xs text-slate-500">{subtitle}</p>}
              </div>
              <button
                type="button"
                onClick={onClose}
                className="p-1.5 text-slate-500 hover:text-slate-900 rounded transition-colors"
                aria-label="Close panel"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="flex-1 overflow-y-auto p-6 space-y-6">{children}</div>
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
}

export function ConfirmDialog({
  open,
  onClose,
  onConfirm,
  title,
  message,
  confirmLabel = 'Confirm',
  danger = false,
  loading = false,
}: {
  open: boolean;
  onClose: () => void;
  onConfirm: () => void;
  title: string;
  message: string;
  confirmLabel?: string;
  danger?: boolean;
  loading?: boolean;
}) {
  return (
    <Modal open={open} onClose={onClose} title={title} maxWidth="max-w-md">
      <p className="text-sm text-slate-600 leading-relaxed">{message}</p>
      <div className="mt-6 flex items-center justify-end gap-2.5">
        <SecondaryButton onClick={onClose} disabled={loading}>
          Cancel
        </SecondaryButton>
        {danger ? (
          <DangerButton onClick={onConfirm} disabled={loading}>
            {loading ? 'Processing...' : confirmLabel}
          </DangerButton>
        ) : (
          <PrimaryButton onClick={onConfirm} disabled={loading}>
            {loading ? 'Processing...' : confirmLabel}
          </PrimaryButton>
        )}
      </div>
    </Modal>
  );
}

export function FormField({
  label,
  required,
  hint,
  children,
}: {
  label: string;
  required?: boolean;
  hint?: string;
  children: React.ReactNode;
}) {
  return (
    <div className="space-y-1.5">
      <label className="block text-xs font-semibold text-slate-700">
        {label}
        {required && <span className="text-red-600 ml-0.5">*</span>}
      </label>
      {children}
      {hint && <p className="text-xs text-slate-500">{hint}</p>}
    </div>
  );
}

export const INPUT_CLASS =
  'w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-md text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-[#1D4ED8] focus:ring-1 focus:ring-[#1D4ED8] disabled:bg-slate-100 disabled:text-slate-500';

export function MediaPickerField({
  value,
  onChange,
  label = 'Image Asset',
}: {
  value: string;
  onChange: (url: string) => void;
  label?: string;
}) {
  const [open, setOpen] = useState(false);
  const [assets, setAssets] = useState<MediaAssetRecord[]>([]);
  const [loading, setLoading] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState('');

  const loadAssets = async () => {
    setLoading(true);
    setError('');
    try {
      const data = await apiFetch<PaginatedResponse<MediaAssetRecord>>(
        '/api/v1/admin/media?pageSize=50'
      );
      setAssets(data.items);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load media library');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (!open) return;
    const timer = window.setTimeout(() => {
      void loadAssets();
    }, 0);
    return () => window.clearTimeout(timer);
  }, [open]);

  const handleUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploading(true);
    setError('');
    try {
      const formData = new FormData();
      formData.append('file', file);
      const res = await apiFetch<{ asset: MediaAssetRecord }>('/api/v1/admin/media', {
        method: 'POST',
        body: formData,
      });
      onChange(res.asset.url);
      setOpen(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Upload failed');
    } finally {
      setUploading(false);
      e.target.value = '';
    }
  };

  return (
    <FormField label={label}>
      <div className="flex items-center gap-3">
        <div className="w-16 h-12 rounded border border-slate-200 bg-slate-50 overflow-hidden flex items-center justify-center shrink-0">
          {value ? (
            <img
              src={value}
              alt="Selected media preview"
              referrerPolicy="no-referrer"
              className="w-full h-full object-cover"
            />
          ) : (
            <ImageIcon className="w-4 h-4 text-slate-400" />
          )}
        </div>
        <div className="flex items-center gap-2 flex-wrap">
          <SecondaryButton onClick={() => setOpen(true)}>
            Select or Upload Image
          </SecondaryButton>
          {value && (
            <button
              type="button"
              onClick={() => onChange('')}
              className="text-xs text-slate-500 hover:text-red-700 underline"
            >
              Remove
            </button>
          )}
        </div>
      </div>

      <Modal
        open={open}
        onClose={() => setOpen(false)}
        title="Media Library"
        description="Reuse an existing uploaded asset or upload a new PNG, JPEG, WEBP, or GIF (max 3 MB)."
        maxWidth="max-w-2xl"
      >
        <div className="space-y-4">
          <div className="flex items-center justify-between gap-3">
            <label className="inline-flex items-center gap-2 px-3.5 py-2 text-sm font-medium text-white bg-[#1D4ED8] hover:bg-blue-800 rounded-md cursor-pointer transition-colors">
              <Upload className="w-4 h-4" />
              {uploading ? 'Uploading...' : 'Upload New Image'}
              <input
                type="file"
                accept="image/png,image/jpeg,image/webp,image/gif"
                onChange={handleUpload}
                disabled={uploading}
                className="hidden"
              />
            </label>
          </div>
          {error && <ErrorBanner message={error} />}
          {loading ? (
            <div className="py-10 text-center text-sm text-slate-500">Loading media assets...</div>
          ) : (
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
              {assets.map((asset) => (
                <button
                  key={asset.id}
                  type="button"
                  onClick={() => {
                    onChange(asset.url);
                    setOpen(false);
                  }}
                  className={`text-left border rounded-md overflow-hidden hover:border-[#1D4ED8] transition-colors ${
                    value === asset.url ? 'border-[#1D4ED8] ring-1 ring-[#1D4ED8]' : 'border-slate-200'
                  }`}
                >
                  <div className="aspect-[16/10] bg-slate-100 overflow-hidden">
                    <img
                      src={asset.url}
                      alt={asset.fileName}
                      referrerPolicy="no-referrer"
                      className="w-full h-full object-cover"
                    />
                  </div>
                  <div className="p-2">
                    <p className="text-xs font-medium text-slate-800 truncate">{asset.fileName}</p>
                    <p className="text-[11px] font-mono text-slate-500">
                      {(asset.sizeBytes / 1024).toFixed(1)} KB
                    </p>
                  </div>
                </button>
              ))}
            </div>
          )}
        </div>
      </Modal>
    </FormField>
  );
}
