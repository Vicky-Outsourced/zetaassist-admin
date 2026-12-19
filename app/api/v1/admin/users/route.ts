import { NextRequest, NextResponse } from 'next/server';
import { requireAdmin, toPublicAdmin } from '@/lib/auth/session';
import { getStore, paginateList } from '@/lib/db/store';

export async function GET(req: NextRequest) {
  const auth = await requireAdmin(req, { requireSuperAdmin: true });
  if (!auth.ok) return auth.response;

  const store = getStore();
  const { searchParams } = new URL(req.url);
  const search = (searchParams.get('search') || '').trim().toLowerCase();
  const role = searchParams.get('role') || '';
  const status = searchParams.get('status') || '';

  const filtered = store.adminUsers
    .filter((u) => {
      if (role && role !== 'ALL' && u.role !== role) return false;
      if (status && status !== 'ALL' && u.status !== status) return false;
      if (!search) return true;
      return (
        u.name.toLowerCase().includes(search) ||
        u.email.toLowerCase().includes(search)
      );
    })
    .map((u) => ({
      ...toPublicAdmin(u),
      hasPasswordConfigured: Boolean(u.passwordHash),
    }));

  return NextResponse.json(
    paginateList(filtered, searchParams.get('page'), searchParams.get('pageSize'))
  );
}
