'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { ShieldAlert } from 'lucide-react';
import { apiFetch } from '@/lib/api-client';
import { useAuth } from '@/components/providers/AuthProvider';
import { useToast } from '@/components/ui/ToastProvider';
import {
  EmptyState,
  ErrorBanner,
  FilterSelect,
  FormField,
  formatDateShort,
  formatDateTime,
  INPUT_CLASS,
  PageHeader,
  Pagination,
  PrimaryButton,
  SearchInput,
  SecondaryButton,
  SlideOver,
  StatusText,
  TableSkeleton,
} from '@/components/ui/Primitives';
import type { AdminRole, AccountStatus, PaginatedResponse, PublicAdminUser } from '@/types';

type AdminListRow = PublicAdminUser & { hasPasswordConfigured: boolean };

export function AdminUsersView() {
  const { user: currentUser } = useAuth();
  const { notify } = useToast();

  const [data, setData] = useState<PaginatedResponse<AdminListRow> | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [search, setSearch] = useState('');
  const [roleFilter, setRoleFilter] = useState('ALL');
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [page, setPage] = useState(1);

  const [editing, setEditing] = useState<AdminListRow | null>(null);
  const [editName, setEditName] = useState('');
  const [editRole, setEditRole] = useState<AdminRole>('OPERATIONS_MANAGER');
  const [editStatus, setEditStatus] = useState<AccountStatus>('ACTIVE');
  const [newPassword, setNewPassword] = useState('');
  const [saving, setSaving] = useState(false);

  const isSuperAdmin = currentUser?.role === 'SUPER_ADMIN';

  const loadUsers = useCallback(async () => {
    if (!isSuperAdmin) {
      setLoading(false);
      return;
    }
    setLoading(true);
    setError('');
    try {
      const qs = new URLSearchParams({
        page: String(page),
        pageSize: '12',
        role: roleFilter,
        status: statusFilter,
        search,
      });
      const res = await apiFetch<PaginatedResponse<AdminListRow>>(
        `/api/v1/admin/users?${qs.toString()}`
      );
      setData(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load administrative users.');
    } finally {
      setLoading(false);
    }
  }, [isSuperAdmin, page, roleFilter, statusFilter, search]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void loadUsers();
    }, 0);
    return () => window.clearTimeout(timer);
  }, [loadUsers]);

  if (!isSuperAdmin) {
    return (
      <div className="space-y-6">
        <PageHeader
          title="Admin User Management"
          description="Restricted to Super Admin accounts."
        />
        <div className="bg-white border border-slate-200 rounded-lg p-8 flex items-start gap-4">
          <ShieldAlert className="w-6 h-6 text-red-700 shrink-0 mt-0.5" />
          <div>
            <h2 className="text-sm font-semibold text-slate-900">Access Restricted</h2>
            <p className="mt-1 text-sm text-slate-600">
              Operations Managers cannot view or manage administrative accounts, roles, or passwords.
              This restriction is enforced on both the interface and backend APIs.
            </p>
          </div>
        </div>
      </div>
    );
  }

  const openEdit = (row: AdminListRow) => {
    setEditing(row);
    setEditName(row.name);
    setEditRole(row.role);
    setEditStatus(row.status);
    setNewPassword('');
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editing) return;
    setSaving(true);
    try {
      await apiFetch(`/api/v1/admin/users/${editing.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          name: editName.trim(),
          role: editRole,
          status: editStatus,
          ...(newPassword.trim() ? { newPassword: newPassword.trim() } : {}),
        }),
      });
      notify(
        newPassword.trim()
          ? 'Administrative user details and password updated.'
          : 'Administrative user updated.'
      );
      setEditing(null);
      await loadUsers();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to update admin user.', 'error');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="Admin User Management"
        description="Manage existing administrative accounts, role assignments, account status, and password updates. Provisioning of new admin accounts is handled outside the public UI."
      />

      <div className="flex flex-wrap items-center gap-3">
        <SearchInput
          value={search}
          onChange={(v) => {
            setSearch(v);
            setPage(1);
          }}
          placeholder="Search admin name or email"
        />
        <FilterSelect
          ariaLabel="Filter by role"
          value={roleFilter}
          onChange={(v) => {
            setRoleFilter(v);
            setPage(1);
          }}
          options={[
            { value: 'ALL', label: 'All Roles' },
            { value: 'SUPER_ADMIN', label: 'Super Admin' },
            { value: 'OPERATIONS_MANAGER', label: 'Operations Manager' },
          ]}
        />
        <FilterSelect
          ariaLabel="Filter by status"
          value={statusFilter}
          onChange={(v) => {
            setStatusFilter(v);
            setPage(1);
          }}
          options={[
            { value: 'ALL', label: 'All Statuses' },
            { value: 'ACTIVE', label: 'Active' },
            { value: 'INACTIVE', label: 'Inactive' },
          ]}
        />
      </div>

      {error && <ErrorBanner message={error} onRetry={() => void loadUsers()} />}

      {loading && !data ? (
        <TableSkeleton rows={4} cols={6} />
      ) : data && data.items.length === 0 ? (
        <EmptyState
          title="No administrative users found"
          description="Adjust your search or role filters to view existing administrators."
        />
      ) : (
        <>
          <div className="bg-white border border-slate-200 rounded-lg overflow-x-auto">
            <table className="w-full text-left border-collapse text-sm">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50/70 text-xs font-semibold text-slate-600">
                  <th className="py-3 px-4">Administrator</th>
                  <th className="py-3 px-4">Assigned Role</th>
                  <th className="py-3 px-4">Status</th>
                  <th className="py-3 px-4">Credentials</th>
                  <th className="py-3 px-4">Last Login</th>
                  <th className="py-3 px-4">Created</th>
                  <th className="py-3 px-4 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {(data?.items || []).map((row) => (
                  <tr key={row.id} className="hover:bg-slate-50/70">
                    <td className="py-3 px-4">
                      <div className="font-medium text-slate-900">{row.name}</div>
                      <div className="text-xs font-mono text-slate-500">{row.email}</div>
                    </td>
                    <td className="py-3 px-4">
                      <StatusText value={row.role} />
                    </td>
                    <td className="py-3 px-4">
                      <StatusText value={row.status} />
                    </td>
                    <td className="py-3 px-4 text-xs text-slate-600">
                      {row.hasPasswordConfigured ? 'Password set' : 'Not set yet'}
                    </td>
                    <td className="py-3 px-4 font-mono tabular-nums text-xs text-slate-600 whitespace-nowrap">
                      {formatDateTime(row.lastLoginAt)}
                    </td>
                    <td className="py-3 px-4 font-mono tabular-nums text-xs text-slate-600 whitespace-nowrap">
                      {formatDateShort(row.createdAt)}
                    </td>
                    <td className="py-3 px-4 text-right">
                      <button
                        type="button"
                        onClick={() => openEdit(row)}
                        className="text-xs font-medium text-[#1D4ED8] hover:underline whitespace-nowrap"
                      >
                        Edit User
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

      {/* Edit User Screen (SlideOver) */}
      <SlideOver
        open={Boolean(editing)}
        onClose={() => setEditing(null)}
        title="Edit Administrative User"
        subtitle={editing?.email}
      >
        {editing && (
          <form onSubmit={handleSave} className="space-y-5">
            <FormField label="Full Name" required>
              <input
                type="text"
                required
                value={editName}
                onChange={(e) => setEditName(e.target.value)}
                className={INPUT_CLASS}
              />
            </FormField>

            <FormField label="Email Address" hint="Managed via server provisioning.">
              <input type="email" value={editing.email} disabled className={INPUT_CLASS} />
            </FormField>

            <FormField label="Assigned Role" required>
              <select
                value={editRole}
                onChange={(e) => setEditRole(e.target.value as AdminRole)}
                className={INPUT_CLASS}
              >
                <option value="SUPER_ADMIN">Super Admin</option>
                <option value="OPERATIONS_MANAGER">Operations Manager</option>
              </select>
            </FormField>

            <FormField
              label="Account Status"
              required
              hint="Deactivating an account immediately revokes all active sessions."
            >
              <select
                value={editStatus}
                onChange={(e) => setEditStatus(e.target.value as AccountStatus)}
                className={INPUT_CLASS}
              >
                <option value="ACTIVE">Active</option>
                <option value="INACTIVE">Inactive</option>
              </select>
            </FormField>

            <div className="pt-4 border-t border-slate-200 space-y-3">
              <h3 className="text-xs font-semibold text-slate-800">Update Password</h3>
              <FormField
                label="New Password (Optional)"
                hint="Leave blank to keep existing password. Updating the password hashes it with scrypt and revokes active sessions."
              >
                <input
                  type="password"
                  minLength={8}
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  placeholder="Enter new password (min 8 characters)"
                  className={INPUT_CLASS}
                  autoComplete="new-password"
                />
              </FormField>
            </div>

            <div className="pt-4 flex items-center justify-end gap-2.5">
              <SecondaryButton onClick={() => setEditing(null)} disabled={saving}>
                Cancel
              </SecondaryButton>
              <PrimaryButton type="submit" disabled={saving}>
                {saving ? 'Saving Changes...' : 'Save User Changes'}
              </PrimaryButton>
            </div>
          </form>
        )}
      </SlideOver>
    </div>
  );
}
