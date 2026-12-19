import { generateId, getStore, persistStore } from '@/lib/db/store';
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

/**
 * Builds and queues a sanitized audit log entry in the current live state without triggering
 * a separate persistStore() commit, allowing callers to persist business changes and the
 * corresponding audit event atomically in a single persistStore() transaction.
 */
export function appendAuditLogEntry(params: RecordAuditParams): AuditLogRecord {
  const store = getStore();
  const entry: AuditLogRecord = {
    id: generateId('aud'),
    actorAdminId: params.actorAdminId,
    actorName: params.actorName,
    actorRole: params.actorRole,
    action: params.action,
    module: params.module,
    recordId: params.recordId,
    previousValue: sanitizePayload(params.previousValue),
    updatedValue: sanitizePayload(params.updatedValue),
    remarks: params.remarks ?? null,
    createdAt: new Date().toISOString(),
  };
  store.auditLogs.unshift(entry);
  return entry;
}

export async function recordAuditLog(params: RecordAuditParams): Promise<AuditLogRecord> {
  const entry = appendAuditLogEntry(params);
  await persistStore();
  return entry;
}
