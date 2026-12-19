'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { Send } from 'lucide-react';
import { apiFetch } from '@/lib/api-client';
import { useToast } from '@/components/ui/ToastProvider';
import {
  EmptyState,
  ErrorBanner,
  FormField,
  formatDateTime,
  INPUT_CLASS,
  PageHeader,
  Pagination,
  PrimaryButton,
  SearchInput,
  StatusText,
  TableSkeleton,
} from '@/components/ui/Primitives';
import type { NotificationRecord, PaginatedResponse } from '@/types';

interface NotificationsResponse extends PaginatedResponse<NotificationRecord> {
  customers: Array<{ id: string; name: string; mobile: string; status: string }>;
}

export function NotificationsView() {
  const { notify } = useToast();
  const [data, setData] = useState<NotificationsResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);

  const [title, setTitle] = useState('');
  const [message, setMessage] = useState('');
  const [targetAudience, setTargetAudience] = useState<'ALL_CUSTOMERS' | 'SELECTED_CUSTOMERS'>(
    'ALL_CUSTOMERS'
  );
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [sending, setSending] = useState(false);

  const loadNotifications = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const qs = new URLSearchParams({
        page: String(page),
        pageSize: '10',
        search,
      });
      const res = await apiFetch<NotificationsResponse>(
        `/api/v1/admin/notifications?${qs.toString()}`
      );
      setData(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load notifications.');
    } finally {
      setLoading(false);
    }
  }, [page, search]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void loadNotifications();
    }, 0);
    return () => window.clearTimeout(timer);
  }, [loadNotifications]);

  const toggleCustomer = (id: string) => {
    setSelectedIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

  const handleSend = async (e: React.FormEvent) => {
    e.preventDefault();
    setSending(true);
    try {
      await apiFetch('/api/v1/admin/notifications', {
        method: 'POST',
        body: JSON.stringify({
          title: title.trim(),
          message: message.trim(),
          targetAudience,
          targetCustomerIds: targetAudience === 'SELECTED_CUSTOMERS' ? selectedIds : [],
        }),
      });
      notify('Manual notification dispatched and logged.');
      setTitle('');
      setMessage('');
      setSelectedIds([]);
      await loadNotifications();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to send notification.', 'error');
    } finally {
      setSending(false);
    }
  };

  return (
    <div className="space-y-8">
      <PageHeader
        title="Notification Management"
        description="Send manual announcements to all active customers or targeted customers. Automatic transactional alerts continue to trigger from backend booking and purchase workflows."
      />

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Compose Form */}
        <section className="lg:col-span-5 bg-white border border-slate-200 rounded-lg p-5">
          <h2 className="font-display text-base font-semibold text-slate-900 mb-4">
            Send Manual Notification
          </h2>
          <form onSubmit={handleSend} className="space-y-4">
            <FormField label="Notification Title" required>
              <input
                type="text"
                required
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="e.g. Weekend Delivery Slot Update"
                className={INPUT_CLASS}
              />
            </FormField>

            <FormField label="Message" required>
              <textarea
                rows={4}
                required
                value={message}
                onChange={(e) => setMessage(e.target.value)}
                placeholder="Write a clear announcement for customers..."
                className={INPUT_CLASS}
              />
            </FormField>

            <FormField label="Target Audience" required>
              <select
                value={targetAudience}
                onChange={(e) =>
                  setTargetAudience(e.target.value as 'ALL_CUSTOMERS' | 'SELECTED_CUSTOMERS')
                }
                className={INPUT_CLASS}
              >
                <option value="ALL_CUSTOMERS">All Active Customers</option>
                <option value="SELECTED_CUSTOMERS">Selected Customers</option>
              </select>
            </FormField>

            {targetAudience === 'SELECTED_CUSTOMERS' && (
              <div className="space-y-1.5">
                <div className="text-xs font-semibold text-slate-700">
                  Select Target Customers ({selectedIds.length} selected)
                </div>
                <div className="max-h-44 overflow-y-auto border border-slate-200 rounded-md divide-y divide-slate-100">
                  {(data?.customers || []).map((c) => (
                    <label
                      key={c.id}
                      className="flex items-center justify-between px-3 py-2 text-xs hover:bg-slate-50 cursor-pointer"
                    >
                      <div className="flex items-center gap-2">
                        <input
                          type="checkbox"
                          checked={selectedIds.includes(c.id)}
                          onChange={() => toggleCustomer(c.id)}
                          className="rounded border-slate-300"
                        />
                        <span className="font-medium text-slate-900">{c.name}</span>
                      </div>
                      <span className="font-mono text-slate-500">{c.mobile}</span>
                    </label>
                  ))}
                </div>
              </div>
            )}

            <PrimaryButton type="submit" disabled={sending} className="w-full">
              <Send className="w-4 h-4" />
              {sending ? 'Dispatching...' : 'Send Notification'}
            </PrimaryButton>
          </form>
        </section>

        {/* History Table */}
        <section className="lg:col-span-7 space-y-4">
          <div className="flex items-center justify-between gap-3 flex-wrap">
            <h2 className="font-display text-base font-semibold text-slate-900">
              Notification History
            </h2>
            <SearchInput
              value={search}
              onChange={(v) => {
                setSearch(v);
                setPage(1);
              }}
              placeholder="Search title, message, or sender"
            />
          </div>

          {error && <ErrorBanner message={error} onRetry={() => void loadNotifications()} />}

          {loading && !data ? (
            <TableSkeleton rows={4} cols={4} />
          ) : data && data.items.length === 0 ? (
            <EmptyState
              title="No manual notifications sent yet"
              description="Dispatched announcements and delivery counts will appear here."
            />
          ) : (
            <>
              <div className="bg-white border border-slate-200 rounded-lg divide-y divide-slate-200">
                {(data?.items || []).map((n) => (
                  <div key={n.id} className="p-4 space-y-1.5">
                    <div className="flex items-start justify-between gap-3">
                      <h3 className="text-sm font-semibold text-slate-900">{n.title}</h3>
                      <StatusText value={n.deliveryStatus} />
                    </div>
                    <p className="text-xs text-slate-600 leading-relaxed">{n.message}</p>
                    <div className="pt-1 flex flex-wrap items-center gap-2 text-[11px] text-slate-500 font-mono">
                      <span>
                        {n.targetAudience === 'ALL_CUSTOMERS'
                          ? 'All Active Customers'
                          : 'Selected Customers'}
                      </span>
                      <span>·</span>
                      <span>{n.recipientCount} recipient(s)</span>
                      <span>·</span>
                      <span>Sent by {n.sentByName}</span>
                      <span>·</span>
                      <span>{formatDateTime(n.createdAt)}</span>
                    </div>
                  </div>
                ))}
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
        </section>
      </div>
    </div>
  );
}
