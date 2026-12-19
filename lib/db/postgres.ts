import { Prisma } from '@/lib/generated/prisma';
import { isPrismaConfigured } from '@/lib/db/prisma';
import type { PostgresErrorMappingResult } from '@/types';

export function isPostgresConfigured(): boolean {
  return isPrismaConfigured();
}

/**
 * Maps Prisma / PostgreSQL driver errors into user-friendly HTTP responses.
 */
export function mapPostgresError(error: unknown): PostgresErrorMappingResult {
  if (error instanceof Prisma.PrismaClientKnownRequestError) {
    const meta = (error.meta ?? {}) as { target?: unknown; constraint?: unknown };
    const targetStr = Array.isArray(meta.target)
      ? meta.target.join(',').toLowerCase()
      : String(meta.target ?? meta.constraint ?? '').toLowerCase();

    if (error.code === 'P2002') {
      if (targetStr.includes('qr_identifier')) {
        return {
          httpStatus: 409,
          code: error.code,
          error: 'This QR identifier is already assigned to another Store.',
        };
      }
      if (targetStr.includes('code')) {
        return {
          httpStatus: 409,
          code: error.code,
          error: 'A record with this code already exists.',
        };
      }
      if (targetStr.includes('email')) {
        return {
          httpStatus: 409,
          code: error.code,
          error: 'An account with this email already exists.',
        };
      }
      return {
        httpStatus: 409,
        code: error.code,
        error: 'A conflicting unique record already exists.',
      };
    }

    if (error.code === 'P2003') {
      return {
        httpStatus: 409,
        code: error.code,
        error: 'Operation blocked by a related database record constraint.',
      };
    }

    if (error.code === 'P2025') {
      return {
        httpStatus: 422,
        code: error.code,
        error: 'The requested record could not be found.',
      };
    }
  }

  const pgErr = error as { code?: string; constraint?: string; message?: string } | null;
  const code = pgErr?.code || null;
  const constraint = (pgErr?.constraint || '').toLowerCase();

  if (code === '23505') {
    if (constraint.includes('qr_identifier')) {
      return {
        httpStatus: 409,
        code,
        error: 'This QR identifier is already assigned to another Store.',
      };
    }
    return {
      httpStatus: 409,
      code,
      error: 'A conflicting unique record already exists.',
    };
  }

  if (code === '23503') {
    return {
      httpStatus: 409,
      code,
      error: 'Operation blocked by a related database record constraint.',
    };
  }

  if (code === '22P02') {
    return {
      httpStatus: 422,
      code,
      error: 'Invalid identifier or value format.',
    };
  }

  if (code === '23514') {
    return {
      httpStatus: 422,
      code,
      error: 'Submitted value violates a database validation rule.',
    };
  }

  return {
    httpStatus: 500,
    code,
    error: pgErr?.message || 'Unexpected database persistence error.',
  };
}
