import { NextRequest, NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/auth/session';
import { getStore, paginateList } from '@/lib/db/store';

// Audit logs are strictly read-only through the application interface (PRD 25.4).
export async function GET(req: NextRequest) {
  const auth = await requireAdmin(req);
  if (!auth.ok) return auth.response;

  const db = getStore();
  const { searchParams } = new URL(req.url);
  const search = (searchParams.get('search') || '').trim().toLowerCase();
  const moduleFilter = searchParams.get('module') || '';
  const from = searchParams.get('from') || '';
  const to = searchParams.get('to') || '';

  const modules = Array.from(new Set(db.auditLogs.map((a) => a.module))).sort();

  const filtered = db.auditLogs.filter((entry) => {
    if (moduleFilter && moduleFilter !== 'ALL' && entry.module !== moduleFilter) return false;
    const d = entry.createdAt.slice(0, 10);
    if (from && d < from) return false;
    if (to && d > to) return false;
    if (!search) return true;
    return (
      entry.actorName.toLowerCase().includes(search) ||
      entry.action.toLowerCase().includes(search) ||
      entry.module.toLowerCase().includes(search) ||
      entry.recordId.toLowerCase().includes(search) ||
      (entry.remarks && entry.remarks.toLowerCase().includes(search))
    );
  });

  return NextResponse.json({
    ...paginateList(filtered, searchParams.get('page'), searchParams.get('pageSize') || '20'),
    modules,
  });
}
