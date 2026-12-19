import crypto from 'crypto';
import { normalizeEnvPasswordToHash, stripWrappingQuotes } from '@/lib/auth/crypto';
import { prisma, type PrismaTransactionClient } from '@/lib/db/prisma';
import type { PaginatedResponse } from '@/types';

export { mapPostgresError, isPostgresConfigured } from './postgres';
export { prisma, type PrismaTransactionClient } from './prisma';

export function getConfiguredEnvSuperAdmin(): { email: string; passwordHash: string } | null {
  const rawEmail = process.env.ADMIN_SUPER_EMAIL;
  const rawSecret = process.env.ADMIN_SUPER_PASSWORD_HASH || process.env.ADMIN_SUPER_PASSWORD;
  if (!rawEmail || !rawSecret) return null;

  const email = stripWrappingQuotes(rawEmail).toLowerCase();
  const passwordHash = normalizeEnvPasswordToHash(rawSecret);

  if (!email || !email.includes('@') || !passwordHash) {
    return null;
  }

  return { email, passwordHash };
}

export async function runInTransaction<T>(
  fn: (tx: PrismaTransactionClient) => Promise<T>
): Promise<T> {
  return prisma.$transaction((tx) => fn(tx));
}

export function generateId(_prefix?: string): string {
  void _prefix;
  return crypto.randomUUID();
}

export function paginateList<T>(
  items: T[],
  pageParam: string | null,
  pageSizeParam: string | null
): PaginatedResponse<T> {
  const page = Math.max(1, Number.parseInt(pageParam ?? '1', 10) || 1);
  const pageSize = Math.min(100, Math.max(1, Number.parseInt(pageSizeParam ?? '15', 10) || 15));
  const total = items.length;
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const safePage = Math.min(page, totalPages);
  const start = (safePage - 1) * pageSize;
  return {
    items: items.slice(start, start + pageSize),
    total,
    page: safePage,
    pageSize,
    totalPages,
  };
}
