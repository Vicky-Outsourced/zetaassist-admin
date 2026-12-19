import { NextRequest, NextResponse } from 'next/server';
import {
  clearSessionCookie,
  extractTokenFromRequest,
  requireAdmin,
  revokeSessionByRawToken,
} from '@/lib/auth/session';
import { persistStore } from '@/lib/db/store';
import { recordAuditLog } from '@/lib/services/audit';

export async function POST(req: NextRequest) {
  const auth = await await requireAdmin(req);
  const { token } = extractTokenFromRequest(req);

  if (token) {
    await revokeSessionByRawToken(token);
  }

  if (auth.ok) {
    await recordAuditLog({
      actorAdminId: auth.admin.id,
      actorName: auth.admin.name,
      actorRole: auth.admin.role,
      action: 'ADMIN_LOGOUT',
      module: 'Authentication',
      recordId: auth.admin.id,
      remarks: 'Administrator signed out.',
    });
    await await persistStore();
  }

  const res = NextResponse.json({ success: true });
  clearSessionCookie(res, req);
  return res;
}
