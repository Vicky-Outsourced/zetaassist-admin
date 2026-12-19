import { describe, expect, it, vi } from 'vitest';

const prismaMocks = vi.hoisted(() => ({
  $transaction: vi.fn(async (fn: (tx: unknown) => Promise<unknown>) => fn({ mockedTx: true })),
}));

vi.mock('@/lib/db/prisma', () => ({
  prisma: prismaMocks,
  isPrismaConfigured: vi.fn(() => true),
}));

import { generateId, mapPostgresError, paginateList, runInTransaction } from '@/lib/db/store';

function makePgError(code: string, detail = 'internal table detail should stay private') {
  return Object.assign(new Error(`postgres error ${code}: ${detail}`), {
    code,
    detail,
  });
}

describe('store helpers, transaction wrapper & PostgreSQL error mapping', () => {
  it('generates UUID identifiers and paginates lists safely', () => {
    const id = generateId('str');
    expect(id).toMatch(/^[0-9a-f-]{36}$/i);

    const paged = paginateList([1, 2, 3, 4, 5], '2', '2');
    expect(paged.items).toEqual([3, 4]);
    expect(paged.total).toBe(5);
    expect(paged.page).toBe(2);
    expect(paged.totalPages).toBe(3);
  });

  it('delegates runInTransaction to prisma.$transaction', async () => {
    const result = await runInTransaction(async (tx) => {
      expect(tx).toEqual({ mockedTx: true });
      return 'ok';
    });
    expect(result).toBe('ok');
    expect(prismaMocks.$transaction).toHaveBeenCalledTimes(1);
  });

  it('maps PostgreSQL error codes into safe HTTP error responses without leaking internals', () => {
    expect(mapPostgresError(makePgError('23505'))).toEqual({
      httpStatus: 409,
      code: '23505',
      error: 'A conflicting unique record already exists.',
    });
    expect(mapPostgresError(makePgError('23503'))).toEqual({
      httpStatus: 409,
      code: '23503',
      error: 'Operation blocked by a related database record constraint.',
    });
    expect(mapPostgresError(makePgError('22P02'))).toEqual({
      httpStatus: 422,
      code: '22P02',
      error: 'Invalid identifier or value format.',
    });
    expect(mapPostgresError(makePgError('23514'))).toEqual({
      httpStatus: 422,
      code: '23514',
      error: 'Submitted value violates a database validation rule.',
    });
  });
});
