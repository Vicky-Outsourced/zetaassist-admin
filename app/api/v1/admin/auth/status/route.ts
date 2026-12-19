import { NextRequest, NextResponse } from 'next/server';
import {
  hasEnvSuperAdminConfigured,
  isBootstrapRequired,
  requireAdmin,
  toPublicAdmin,
} from '@/lib/auth/session';

export async function GET(req: NextRequest) {
  const auth = await await requireAdmin(req);
  if (auth.ok) {
    return NextResponse.json({
      authenticated: true,
      user: toPublicAdmin(auth.admin),
      bootstrapRequired: false,
      envConfigured: hasEnvSuperAdminConfigured(),
    });
  }

  return NextResponse.json({
    authenticated: false,
    user: null,
    bootstrapRequired: isBootstrapRequired(),
    envConfigured: hasEnvSuperAdminConfigured(),
  });
}
