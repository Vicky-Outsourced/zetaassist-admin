import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '@/lib/generated/prisma';

export const DEFAULT_TX_OPTIONS = {
  maxWait: 10_000,
  timeout: 30_000,
} as const;

const globalForPrisma = globalThis as unknown as {
  prisma?: PrismaClient;
  prismaTxConfigured?: boolean;
};

export function isPrismaConfigured(): boolean {
  return Boolean(process.env.DATABASE_URL?.trim());
}

function createPrismaClient(): PrismaClient {
  const databaseUrl = process.env.DATABASE_URL?.trim();
  if (!databaseUrl) {
    throw new Error('DATABASE_URL is required to initialize Admin PrismaClient');
  }
  const adapter = new PrismaPg({ connectionString: databaseUrl });
  return new PrismaClient({
    adapter,
    transactionOptions: DEFAULT_TX_OPTIONS,
  });
}

export const prisma: PrismaClient = new Proxy({} as PrismaClient, {
  get(_target, prop, receiver) {
    void receiver;
    if (!globalForPrisma.prisma || !globalForPrisma.prismaTxConfigured) {
      globalForPrisma.prisma = createPrismaClient();
      globalForPrisma.prismaTxConfigured = true;
    }
    const client = globalForPrisma.prisma;
    const value = Reflect.get(client, prop, client);
    return typeof value === 'function' ? value.bind(client) : value;
  },
});

export type PrismaTransactionClient = Parameters<Parameters<typeof prisma.$transaction>[0]>[0];
