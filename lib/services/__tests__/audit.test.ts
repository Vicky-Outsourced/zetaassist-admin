import { beforeEach, describe, expect, it, vi } from 'vitest';

const auditCreateMock = vi.hoisted(() =>
  vi.fn(async ({ data }: { data: Record<string, unknown> }) => ({
    id: data.id,
    actorAdminId: data.actorAdminId,
    actorName: data.actorName,
    actorRole: data.actorRole,
    action: data.action,
    module: data.module,
    recordId: data.recordId,
    previousValue: data.previousValue ?? null,
    updatedValue: data.updatedValue ?? null,
    remarks: data.remarks ?? null,
    createdAt: new Date('2026-12-15T10:00:00.000Z'),
  }))
);

vi.mock('@/lib/db/prisma', () => ({
  prisma: {
    adminAuditLog: {
      create: auditCreateMock,
    },
  },
}));

import { recordAuditLog, sanitizeAuditPayload } from '@/lib/services/audit';

describe('audit secret redaction', () => {
  beforeEach(() => {
    auditCreateMock.mockClear();
  });

  it('redacts rawToken and qrToken alongside existing sensitive keys at top level', () => {
    const sanitized = sanitizeAuditPayload({
      labelCode: 'ZETA-QR-001',
      rawToken: 'raw-secret-token-1234',
      qrToken: 'qr-secret-token-5678',
      token: 'session-tok',
      tokenHash: 'sha256-hash',
      password: 'plain-password',
      newPassword: 'new-password',
      passwordHash: 'bcrypt-hash',
      sessionSecret: 'hmac-secret',
      secret: 'top-secret',
      status: 'AVAILABLE',
    });

    expect(sanitized).toEqual({
      labelCode: 'ZETA-QR-001',
      rawToken: '[REDACTED]',
      qrToken: '[REDACTED]',
      token: '[REDACTED]',
      tokenHash: '[REDACTED]',
      password: '[REDACTED]',
      newPassword: '[REDACTED]',
      passwordHash: '[REDACTED]',
      sessionSecret: '[REDACTED]',
      secret: '[REDACTED]',
      status: 'AVAILABLE',
    });
  });

  it('redacts rawToken and qrToken inside nested objects and arrays', () => {
    const sanitized = sanitizeAuditPayload({
      storeId: 'str_01',
      qrAssignment: {
        qrId: 'qr_01',
        qrToken: 'nested-qr-secret',
        metadata: {
          rawToken: 'deeply-nested-raw-secret',
        },
      },
      registeredBatch: [
        { labelCode: 'QR-01', rawToken: 'batch-raw-1', status: 'AVAILABLE' },
        { labelCode: 'QR-02', qrToken: 'batch-qr-2', status: 'AVAILABLE' },
      ],
    });

    expect(sanitized).toEqual({
      storeId: 'str_01',
      qrAssignment: {
        qrId: 'qr_01',
        qrToken: '[REDACTED]',
        metadata: {
          rawToken: '[REDACTED]',
        },
      },
      registeredBatch: [
        { labelCode: 'QR-01', rawToken: '[REDACTED]', status: 'AVAILABLE' },
        { labelCode: 'QR-02', qrToken: '[REDACTED]', status: 'AVAILABLE' },
      ],
    });
  });

  it('automatically redacts rawToken and qrToken when recording an audit log entry via Prisma', async () => {
    const entry = await recordAuditLog({
      actorAdminId: 'adm_super',
      actorName: 'Super Admin',
      actorRole: 'SUPER_ADMIN',
      action: 'QR_REGISTERED',
      module: 'QR Codes',
      recordId: 'batch_01',
      previousValue: {
        qrToken: 'old-sensitive-qr-token',
      },
      updatedValue: {
        labelCode: 'ZETA-QR-101',
        rawToken: 'live-raw-qr-token-do-not-leak',
        batchItems: [{ labelCode: 'ZETA-QR-101', rawToken: 'batch-item-secret' }],
      },
    });

    expect(auditCreateMock).toHaveBeenCalledTimes(1);
    const serialized = JSON.stringify(entry);
    expect(serialized).not.toContain('old-sensitive-qr-token');
    expect(serialized).not.toContain('live-raw-qr-token-do-not-leak');
    expect(serialized).not.toContain('batch-item-secret');
    expect(entry.previousValue?.qrToken).toBe('[REDACTED]');
    expect(entry.updatedValue?.rawToken).toBe('[REDACTED]');
    expect(
      (entry.updatedValue?.batchItems as Array<Record<string, unknown>>)[0].rawToken
    ).toBe('[REDACTED]');
  });
});
