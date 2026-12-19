import { Prisma } from '@/lib/generated/prisma';
import { prisma, type PrismaTransactionClient } from '@/lib/db/prisma';
import type { AdminRole, AuditLogRecord } from '@/types';

const SENSITIVE_KEYS = new Set([
  'password',
  'newPassword',
  'passwordHash',
  'token',
  'tokenHash',
  'rawToken',
  'qrToken',
  'sessionSecret',
  'secret',
]);

function sanitizeValue(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map((item) => sanitizeValue(item));
  }
  if (value && typeof value === 'object') {
    return sanitizePayload(value as Record<string, unknown>);
  }
  return value;
}

function sanitizePayload(
  input: Record<string, unknown> | null | undefined
): Record<string, unknown> | null {
  if (!input) return null;
  const clean: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(input)) {
    if (SENSITIVE_KEYS.has(k)) {
      clean[k] = '[REDACTED]';
    } else {
      clean[k] = sanitizeValue(v);
    }
  }
  return clean;
}

export function sanitizeAuditPayload(
  input: Record<string, unknown> | null | undefined
): Record<string, unknown> | null {
  return sanitizePayload(input);
}

export interface RecordAuditParams {
  actorAdminId: string;
  actorName: string;
  actorRole: AdminRole;
  action: string;
  module: string;
  recordId: string;
  previousValue?: Record<string, unknown> | null;
  updatedValue?: Record<string, unknown> | null;
  remarks?: string | null;
}

export async function recordAuditLog(
  params: RecordAuditParams,
  tx: PrismaTransactionClient = prisma
): Promise<AuditLogRecord> {
  const prev = sanitizePayload(params.previousValue);
  const next = sanitizePayload(params.updatedValue);

  const created = await tx.adminAuditLog.create({
    data: {
      actorAdminId: params.actorAdminId,
      actorName: params.actorName,
      actorRole: params.actorRole,
      action: params.action,
      module: params.module,
      recordId: params.recordId,
      previousValue: prev === null ? Prisma.JsonNull : (prev as Prisma.InputJsonValue),
      updatedValue: next === null ? Prisma.JsonNull : (next as Prisma.InputJsonValue),
      remarks: params.remarks ?? null,
    },
  });

  return {
    id: created.id,
    actorAdminId: created.actorAdminId,
    actorName: created.actorName,
    actorRole: created.actorRole as AdminRole,
    action: created.action,
    module: created.module,
    recordId: created.recordId,
    previousValue: prev,
    updatedValue: next,
    remarks: created.remarks,
    createdAt: created.createdAt.toISOString(),
  };
}
