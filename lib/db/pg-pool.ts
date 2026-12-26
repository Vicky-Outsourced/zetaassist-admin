import { Pool } from 'pg';

const globalForPg = globalThis as unknown as {
  __zetaAdminPgPool?: Pool;
};

export function getPgPool(): Pool {
  if (!globalForPg.__zetaAdminPgPool) {
    const databaseUrl = process.env.DATABASE_URL?.trim();
    if (!databaseUrl) {
      throw new Error('DATABASE_URL is required to initialize PostgreSQL pool.');
    }
    globalForPg.__zetaAdminPgPool = new Pool({
      connectionString: databaseUrl,
      max: 10,
      idleTimeoutMillis: 30_000,
    });
  }
  return globalForPg.__zetaAdminPgPool;
}
