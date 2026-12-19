import { describe, expect, it, vi } from 'vitest';
import { Prisma } from '@/lib/generated/prisma';

vi.mock('@/lib/db/prisma', () => ({
  isPrismaConfigured: vi.fn(() => true),
}));

import { isPostgresConfigured, mapPostgresError } from '@/lib/db/postgres';

describe('postgres Prisma error mapping & configuration check', () => {
  it('reports configured when Prisma datasource is configured', () => {
    expect(isPostgresConfigured()).toBe(true);
  });

  it('maps Prisma P2002 qr_identifier unique violation to 409', () => {
    const err = new Prisma.PrismaClientKnownRequestError('Unique constraint failed', {
      code: 'P2002',
      clientVersion: '7.10.1',
      meta: { target: ['qr_identifier'] },
    });
    expect(mapPostgresError(err)).toEqual({
      httpStatus: 409,
      code: 'P2002',
      error: 'This QR identifier is already assigned to another Store.',
    });
  });

  it('maps Prisma P2003 foreign key violation to 409 and P2025 missing record to 422', () => {
    const fkErr = new Prisma.PrismaClientKnownRequestError('FK failed', {
      code: 'P2003',
      clientVersion: '7.10.1',
    });
    expect(mapPostgresError(fkErr)).toEqual({
      httpStatus: 409,
      code: 'P2003',
      error: 'Operation blocked by a related database record constraint.',
    });

    const notFoundErr = new Prisma.PrismaClientKnownRequestError('Record not found', {
      code: 'P2025',
      clientVersion: '7.10.1',
    });
    expect(mapPostgresError(notFoundErr)).toEqual({
      httpStatus: 422,
      code: 'P2025',
      error: 'The requested record could not be found.',
    });
  });
});
