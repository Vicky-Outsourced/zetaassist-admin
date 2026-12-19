'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { Plus } from 'lucide-react';
import { apiFetch } from '@/lib/api-client';
import { useToast } from '@/components/ui/ToastProvider';
import {
  ConfirmDialog,
  EmptyState,
  ErrorBanner,
  FilterSelect,
  FormField,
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
import type { ContactInfoRecord, FaqEntryRecord, PaginatedResponse, PublicationStatus } from '@/types';

interface FaqsResponse extends PaginatedResponse<FaqEntryRecord> {
  contactInfo: ContactInfoRecord;
}

export function FaqsView() {
  const { notify } = useToast();
  const [tab, setTab] = useState<'faqs' | 'contact'>('faqs');
  const [data, setData] = useState<FaqsResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('ALL');
  const [page, setPage] = useState(1);

  // FAQ form
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<FaqEntryRecord | null>(null);
  const [question, setQuestion] = useState('');
  const [answer, setAnswer] = useState('');
  const [displayOrder, setDisplayOrder] = useState('1');
  const [pubStatus, setPubStatus] = useState<PublicationStatus>('DRAFT');
  const [savingFaq, setSavingFaq] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState<FaqEntryRecord | null>(null);
  const [deleting, setDeleting] = useState(false);

  // Contact form
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [supportHours, setSupportHours] = useState('');
  const [supportNote, setSupportNote] = useState('');
  const [contactStatus, setContactStatus] = useState<PublicationStatus>('PUBLISHED');
  const [savingContact, setSavingContact] = useState(false);

  const loadData = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const qs = new URLSearchParams({
        page: String(page),
        pageSize: '15',
        status,
        search,
      });
      const res = await apiFetch<FaqsResponse>(`/api/v1/admin/faqs?${qs.toString()}`);
      setData(res);
      setPhone(res.contactInfo.phone);
      setEmail(res.contactInfo.email);
      setSupportHours(res.contactInfo.supportHours);
      setSupportNote(res.contactInfo.supportNote);
      setContactStatus(res.contactInfo.status);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load FAQs and contact info.');
    } finally {
      setLoading(false);
    }
  }, [page, status, search]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void loadData();
    }, 0);
    return () => window.clearTimeout(timer);
  }, [loadData]);

  const openCreate = () => {
    setEditing(null);
    setQuestion('');
    setAnswer('');
    setDisplayOrder(String((data?.total || 0) + 1));
    setPubStatus('DRAFT');
    setModalOpen(true);
  };

  const openEdit = (f: FaqEntryRecord) => {
    setEditing(f);
    setQuestion(f.question);
    setAnswer(f.answer);
    setDisplayOrder(String(f.displayOrder));
    setPubStatus(f.status);
    setModalOpen(true);
  };

  const handleSaveFaq = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingFaq(true);
    const payload = {
      question: question.trim(),
      answer: answer.trim(),
      displayOrder: Number(displayOrder) || 0,
      status: pubStatus,
    };
    try {
      if (editing) {
        await apiFetch(`/api/v1/admin/faqs/${editing.id}`, {
          method: 'PATCH',
          body: JSON.stringify(payload),
        });
        notify('FAQ entry updated.');
      } else {
        await apiFetch('/api/v1/admin/faqs', {
          method: 'POST',
          body: JSON.stringify(payload),
        });
        notify('FAQ entry created.');
      }
      setModalOpen(false);
      await loadData();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to save FAQ.', 'error');
    } finally {
      setSavingFaq(false);
    }
  };

  const handleToggleFaq = async (f: FaqEntryRecord) => {
    const nextStatus = f.status === 'PUBLISHED' ? 'DRAFT' : 'PUBLISHED';
    try {
      await apiFetch(`/api/v1/admin/faqs/${f.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ status: nextStatus }),
      });
      notify(nextStatus === 'PUBLISHED' ? 'FAQ published.' : 'FAQ moved to draft.');
      await loadData();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Update failed.', 'error');
    }
  };

  const handleDeleteFaq = async () => {
    if (!confirmDelete) return;
    setDeleting(true);
    try {
      await apiFetch(`/api/v1/admin/faqs/${confirmDelete.id}`, { method: 'DELETE' });
      notify('FAQ entry deleted.');
      setConfirmDelete(null);
      await loadData();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Delete failed.', 'error');
    } finally {
      setDeleting(false);
    }
  };

  const handleSaveContact = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingContact(true);
    try {
      await apiFetch('/api/v1/admin/faqs', {
        method: 'PUT',
        body: JSON.stringify({
          phone: phone.trim(),
          email: email.trim(),
          supportHours: supportHours.trim(),
          supportNote: supportNote.trim(),
          status: contactStatus,
        }),
      });
      notify('Customer contact information saved.');
      await loadData();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to save contact info.', 'error');
    } finally {
      setSavingContact(false);
    }
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="FAQ & Contact Information Management"
        description="Manage customer-facing help entries and official support contact details. Only published records are returned to the customer application."
        actions={
          tab === 'faqs' ? (
            <PrimaryButton onClick={openCreate}>
              <Plus className="w-4 h-4" />
              Add FAQ
            </PrimaryButton>
          ) : undefined
        }
      />

      <div className="inline-flex items-center gap-1 p-1 bg-slate-100 rounded-lg border border-slate-200">
        <button
          type="button"
          onClick={() => setTab('faqs')}
          className={`px-3.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
            tab === 'faqs' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
          }`}
        >
          FAQ Entries
        </button>
        <button
          type="button"
          onClick={() => setTab('contact')}
          className={`px-3.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
            tab === 'contact' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
          }`}
        >
          Support Contact Information
        </button>
      </div>

      {error && <ErrorBanner message={error} onRetry={() => void loadData()} />}

      {tab === 'faqs' ? (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center gap-3">
            <SearchInput
              value={search}
              onChange={(v) => {
                setSearch(v);
                setPage(1);
              }}
              placeholder="Search questions or answers"
            />
            <FilterSelect
              ariaLabel="Filter by FAQ publication status"
              value={status}
              onChange={(v) => {
                setStatus(v);
                setPage(1);
              }}
              options={[
                { value: 'ALL', label: 'All Statuses' },
                { value: 'PUBLISHED', label: 'Published' },
                { value: 'DRAFT', label: 'Draft' },
              ]}
            />
          </div>

          {loading && !data ? (
            <TableSkeleton rows={4} cols={4} />
          ) : data && data.items.length === 0 ? (
            <EmptyState
              title="No FAQ entries found"
              description="Add helpful answers for common customer questions."
              action={<PrimaryButton onClick={openCreate}>Add FAQ</PrimaryButton>}
            />
          ) : (
            <>
              <div className="bg-white border border-slate-200 rounded-lg overflow-x-auto">
                <table className="w-full text-left border-collapse text-sm">
                  <thead>
                    <tr className="border-b border-slate-200 bg-slate-50/70 text-xs font-semibold text-slate-600">
                      <th className="py-3 px-4">Order</th>
                      <th className="py-3 px-4">Question & Answer</th>
                      <th className="py-3 px-4">Status</th>
                      <th className="py-3 px-4 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {(data?.items || []).map((f) => (
                      <tr key={f.id} className="hover:bg-slate-50/70">
                        <td className="py-3 px-4 font-mono tabular-nums text-xs text-slate-600 align-top">
                          {f.displayOrder}
                        </td>
                        <td className="py-3 px-4 max-w-2xl">
                          <div className="font-medium text-slate-900">{f.question}</div>
                          <p className="mt-1 text-xs text-slate-600 leading-relaxed">{f.answer}</p>
                        </td>
                        <td className="py-3 px-4 align-top">
                          <StatusText value={f.status} />
                        </td>
                        <td className="py-3 px-4 text-right align-top whitespace-nowrap space-x-2">
                          <button
                            type="button"
                            onClick={() => openEdit(f)}
                            className="text-xs font-medium text-[#1D4ED8] hover:underline"
                          >
                            Edit
                          </button>
                          <span className="text-slate-300">·</span>
                          <button
                            type="button"
                            onClick={() => void handleToggleFaq(f)}
                            className="text-xs font-medium text-slate-700 hover:underline"
                          >
                            {f.status === 'PUBLISHED' ? 'Unpublish' : 'Publish'}
                          </button>
                          <span className="text-slate-300">·</span>
                          <button
                            type="button"
                            onClick={() => setConfirmDelete(f)}
                            className="text-xs font-medium text-red-700 hover:underline"
                          >
                            Delete
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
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
        </div>
      ) : (
        <div className="max-w-xl bg-white border border-slate-200 rounded-lg p-6">
          <form onSubmit={handleSaveContact} className="space-y-4">
            <FormField label="Support Phone Number" required>
              <input
                type="text"
                required
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                className={INPUT_CLASS}
              />
            </FormField>
            <FormField label="Support Email Address" required>
              <input
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className={INPUT_CLASS}
              />
            </FormField>
            <FormField label="Support Hours" required>
              <input
                type="text"
                required
                value={supportHours}
                onChange={(e) => setSupportHours(e.target.value)}
                className={INPUT_CLASS}
              />
            </FormField>
            <FormField label="Additional Support Guidance">
              <textarea
                rows={3}
                value={supportNote}
                onChange={(e) => setSupportNote(e.target.value)}
                className={INPUT_CLASS}
              />
            </FormField>
            <FormField label="Publication Status" required>
              <select
                value={contactStatus}
                onChange={(e) => setContactStatus(e.target.value as PublicationStatus)}
                className={INPUT_CLASS}
              >
                <option value="PUBLISHED">Published (Visible in Customer App)</option>
                <option value="DRAFT">Draft (Hidden)</option>
              </select>
            </FormField>
            <PrimaryButton type="submit" disabled={savingContact}>
              {savingContact ? 'Saving...' : 'Save Contact Information'}
            </PrimaryButton>
          </form>
        </div>
      )}

      <Modal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title={editing ? 'Edit FAQ Entry' : 'Add FAQ Entry'}
        maxWidth="max-w-xl"
      >
        <form onSubmit={handleSaveFaq} className="space-y-4">
          <FormField label="Question" required>
            <input
              type="text"
              required
              value={question}
              onChange={(e) => setQuestion(e.target.value)}
              className={INPUT_CLASS}
            />
          </FormField>
          <FormField label="Answer" required>
            <textarea
              rows={4}
              required
              value={answer}
              onChange={(e) => setAnswer(e.target.value)}
              className={INPUT_CLASS}
            />
          </FormField>
          <div className="grid grid-cols-2 gap-3">
            <FormField label="Display Order">
              <input
                type="number"
                min="0"
                value={displayOrder}
                onChange={(e) => setDisplayOrder(e.target.value)}
                className={INPUT_CLASS}
              />
            </FormField>
            <FormField label="Status" required>
              <select
                value={pubStatus}
                onChange={(e) => setPubStatus(e.target.value as PublicationStatus)}
                className={INPUT_CLASS}
              >
                <option value="DRAFT">Draft</option>
                <option value="PUBLISHED">Published</option>
              </select>
            </FormField>
          </div>
          <div className="pt-2 flex justify-end gap-2.5">
            <SecondaryButton onClick={() => setModalOpen(false)} disabled={savingFaq}>
              Cancel
            </SecondaryButton>
            <PrimaryButton type="submit" disabled={savingFaq}>
              {savingFaq ? 'Saving...' : 'Save FAQ'}
            </PrimaryButton>
          </div>
        </form>
      </Modal>

      <ConfirmDialog
        open={Boolean(confirmDelete)}
        onClose={() => setConfirmDelete(null)}
        onConfirm={() => void handleDeleteFaq()}
        title="Delete FAQ Entry"
        message={`Permanently delete FAQ "${confirmDelete?.question}"?`}
        confirmLabel="Delete FAQ"
        danger
        loading={deleting}
      />
    </div>
  );
}
