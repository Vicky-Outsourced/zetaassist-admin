import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { normalizeEnvPasswordToHash, stripWrappingQuotes } from '@/lib/auth/crypto';
import {
  backfillLegacyStoreStatus,
  syncStoreIsActive,
} from '@/lib/services/store-lifecycle';
import {
  isPostgresConfigured,
  loadStateFromPostgres,
  syncStateToPostgres,
} from './postgres';
import {
  OFFERING_HISTORY_SNAPSHOT_LIMIT,
  ensureLocalStageCOfferingsBackfilled,
  trimOfferingHistorySnapshot,
} from '@/lib/services/offerings';
import {
  ORDER_SOURCING_HISTORY_SNAPSHOT_LIMIT,
  ensureLocalStageESourcingBackfilled,
  ensureOrderSourcingInitialized,
  trimOrderSourcingHistorySnapshot,
} from '@/lib/services/order-sourcing';
import { createInitialSeedState, type ZetaDatabaseState } from './seed-data';
import type { PaginatedResponse, PostgresErrorMappingResult, StoreLifecycleStatus } from '@/types';

const STORE_FILE = path.join('/tmp', 'zetaassist-admin-v1-store.json');

declare global {
  var __zetaDbState: ZetaDatabaseState | undefined;
  var __zetaDbSnapshot: ZetaDatabaseState | undefined;
  var __zetaLoadInFlight: Promise<ZetaDatabaseState> | undefined;
  var __zetaPgWriteQueue: Promise<void> | undefined;
  var __zetaPgWriteSeq: number | undefined;
}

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

function syncEnvSuperAdmin(state: ZetaDatabaseState): boolean {
  const envAdmin = getConfiguredEnvSuperAdmin();
  if (!envAdmin) return false;

  let changed = false;
  const existing = state.adminUsers.find(
    (u) => u.id === 'adm_super' || u.email.toLowerCase() === envAdmin.email
  );
  if (existing) {
    if (
      existing.email !== envAdmin.email ||
      existing.passwordHash !== envAdmin.passwordHash ||
      existing.role !== 'SUPER_ADMIN' ||
      existing.status !== 'ACTIVE'
    ) {
      existing.email = envAdmin.email;
      existing.passwordHash = envAdmin.passwordHash;
      existing.role = 'SUPER_ADMIN';
      existing.status = 'ACTIVE';
      existing.updatedAt = new Date().toISOString();
      changed = true;
    }
  } else {
    const now = new Date().toISOString();
    state.adminUsers.unshift({
      id: 'adm_super',
      name: 'Super Admin',
      email: envAdmin.email,
      passwordHash: envAdmin.passwordHash,
      role: 'SUPER_ADMIN',
      status: 'ACTIVE',
      lastLoginAt: null,
      createdAt: now,
      updatedAt: now,
    });
    changed = true;
  }
  if (!state.meta.superAdminClaimed) {
    state.meta.superAdminClaimed = true;
    changed = true;
  }
  return changed;
}

/**
 * Loads fresh live state from PostgreSQL when DATABASE_URL is configured.
 * Falls back to the local development snapshot only when DATABASE_URL is unset.
 */
export async function ensureStoreLoaded(): Promise<ZetaDatabaseState> {
  if (isPostgresConfigured()) {
    if (globalThis.__zetaLoadInFlight) {
      return globalThis.__zetaLoadInFlight;
    }
    const loadPromise = (async () => {
      // Wait for any in-flight write to commit before reading fresh state
      if (globalThis.__zetaPgWriteQueue) {
        await globalThis.__zetaPgWriteQueue.catch(() => {});
      }
      const fresh = await loadStateFromPostgres();
      const prevSnapshot = structuredClone(fresh);
      const envChanged = syncEnvSuperAdmin(fresh);
      ensureOrderSourcingInitialized(fresh, { emitHistory: true });
      globalThis.__zetaDbState = fresh;
      globalThis.__zetaDbSnapshot = prevSnapshot;
      if (envChanged) {
        await persistStore();
      }
      return fresh;
    })().finally(() => {
      globalThis.__zetaLoadInFlight = undefined;
    });
    globalThis.__zetaLoadInFlight = loadPromise;
    return loadPromise;
  }
  return getStore();
}

export function getStore(): ZetaDatabaseState {
  if (!globalThis.__zetaDbState) {
    let loaded: ZetaDatabaseState | null = null;
    try {
      if (fs.existsSync(STORE_FILE)) {
        const raw = fs.readFileSync(STORE_FILE, 'utf8');
        const parsed = JSON.parse(raw) as ZetaDatabaseState;
        if (parsed && parsed.meta?.version === 1 && Array.isArray(parsed.adminUsers)) {
          loaded = parsed;
        }
      }
    } catch {
      loaded = null;
    }
    globalThis.__zetaDbState = loaded ?? createInitialSeedState();
    globalThis.__zetaDbState.stores = globalThis.__zetaDbState.stores.map((s) => {
      const validStatuses: StoreLifecycleStatus[] = [
        'DRAFT',
        'ACTIVE',
        'TEMPORARILY_DISABLED',
        'INACTIVE',
      ];
      const status: StoreLifecycleStatus = validStatuses.includes(s.status)
        ? s.status
        : backfillLegacyStoreStatus(Boolean(s.isActive));
      return {
        ...s,
        branchIdentifier: s.branchIdentifier ?? '',
        ownerContactName: s.ownerContactName ?? '',
        storeType: s.storeType ?? '',
        registrationType: s.registrationType ?? null,
        registrationNumber: s.registrationNumber ?? null,
        status,
        statusReason: s.statusReason ?? null,
        statusUpdatedAt: s.statusUpdatedAt ?? null,
        statusUpdatedBy: s.statusUpdatedBy ?? null,
        activatedAt: s.activatedAt ?? null,
        activatedBy: s.activatedBy ?? null,
        onboardedByAdminId: s.onboardedByAdminId ?? null,
        qrIdentifier: s.qrIdentifier ?? null,
        isActive: syncStoreIsActive(status),
      };
    });
    globalThis.__zetaDbState.products = globalThis.__zetaDbState.products.map((p) => ({
      ...p,
      imageUrls:
        Array.isArray(p.imageUrls) && p.imageUrls.length > 0
          ? p.imageUrls
          : p.imageUrl
            ? [p.imageUrl]
            : [],
      brand: p.brand ?? '',
      variant: p.variant ?? '',
      packSize: p.packSize ?? p.unitLabel ?? '',
      mrpApplicable: Boolean(p.mrpApplicable),
      mrpValue: p.mrpApplicable ? p.mrpValue ?? null : null,
      attributes: p.attributes && typeof p.attributes === 'object' ? p.attributes : {},
    }));
    globalThis.__zetaDbState.services = globalThis.__zetaDbState.services.map((s) => ({
      ...s,
      imageUrls:
        Array.isArray(s.imageUrls) && s.imageUrls.length > 0
          ? s.imageUrls
          : s.imageUrl
            ? [s.imageUrl]
            : [],
      scope: s.scope ?? '',
      inclusions: Array.isArray(s.inclusions) ? s.inclusions : [],
      exclusions: Array.isArray(s.exclusions) ? s.exclusions : [],
      conditions: s.conditions ?? null,
      attributes: s.attributes && typeof s.attributes === 'object' ? s.attributes : {},
    }));
    globalThis.__zetaDbState.storeTermsVersions = Array.isArray(
      globalThis.__zetaDbState.storeTermsVersions
    )
      ? globalThis.__zetaDbState.storeTermsVersions
      : [];
    globalThis.__zetaDbState.storeTermsAcceptances = Array.isArray(
      globalThis.__zetaDbState.storeTermsAcceptances
    )
      ? globalThis.__zetaDbState.storeTermsAcceptances
      : [];
    globalThis.__zetaDbState.purchaseItemSources = Array.isArray(
      globalThis.__zetaDbState.purchaseItemSources
    )
      ? globalThis.__zetaDbState.purchaseItemSources
      : [];
    globalThis.__zetaDbState.orderPriceApprovals = Array.isArray(
      globalThis.__zetaDbState.orderPriceApprovals
    )
      ? globalThis.__zetaDbState.orderPriceApprovals
      : [];
    globalThis.__zetaDbState.orderSourcingHistory = Array.isArray(
      globalThis.__zetaDbState.orderSourcingHistory
    )
      ? globalThis.__zetaDbState.orderSourcingHistory
      : [];
    ensureLocalStageCOfferingsBackfilled(globalThis.__zetaDbState);
    ensureLocalStageESourcingBackfilled(globalThis.__zetaDbState);
    syncEnvSuperAdmin(globalThis.__zetaDbState);
  } else {
    globalThis.__zetaDbState.storeTermsVersions = Array.isArray(
      globalThis.__zetaDbState.storeTermsVersions
    )
      ? globalThis.__zetaDbState.storeTermsVersions
      : [];
    globalThis.__zetaDbState.storeTermsAcceptances = Array.isArray(
      globalThis.__zetaDbState.storeTermsAcceptances
    )
      ? globalThis.__zetaDbState.storeTermsAcceptances
      : [];
    globalThis.__zetaDbState.purchaseItemSources = Array.isArray(
      globalThis.__zetaDbState.purchaseItemSources
    )
      ? globalThis.__zetaDbState.purchaseItemSources
      : [];
    globalThis.__zetaDbState.orderPriceApprovals = Array.isArray(
      globalThis.__zetaDbState.orderPriceApprovals
    )
      ? globalThis.__zetaDbState.orderPriceApprovals
      : [];
    globalThis.__zetaDbState.orderSourcingHistory = Array.isArray(
      globalThis.__zetaDbState.orderSourcingHistory
    )
      ? globalThis.__zetaDbState.orderSourcingHistory
      : [];
    ensureLocalStageESourcingBackfilled(globalThis.__zetaDbState);
    syncEnvSuperAdmin(globalThis.__zetaDbState);
  }
  return globalThis.__zetaDbState;
}

function extractPostgresSqlState(error: unknown): string | null {
  if (!error || typeof error !== 'object') return null;
  const record = error as { code?: unknown; cause?: unknown };
  if (typeof record.code === 'string' && /^[0-9A-Z]{5}$/.test(record.code)) {
    return record.code;
  }
  if (record.cause && typeof record.cause === 'object') {
    const causeRecord = record.cause as { code?: unknown };
    if (typeof causeRecord.code === 'string' && /^[0-9A-Z]{5}$/.test(causeRecord.code)) {
      return causeRecord.code;
    }
  }
  return null;
}

/**
 * Maps PostgreSQL database error SQLSTATE codes into safe client-facing HTTP statuses
 * and generic error messages without exposing SQL, schema names, credentials, or stack traces.
 */
export function mapPostgresError(error: unknown): PostgresErrorMappingResult {
  const code = extractPostgresSqlState(error);
  if (code === '23505') {
    return {
      httpStatus: 409,
      code,
      error: 'A conflicting record already exists.',
    };
  }
  if (code === '23514') {
    return {
      httpStatus: 422,
      code,
      error: 'The submitted values violate data validation constraints.',
    };
  }
  return {
    httpStatus: 500,
    code,
    error: 'Unable to save changes. Please try again.',
  };
}

export async function persistStore(): Promise<void> {
  if (!globalThis.__zetaDbState) return;

  if (isPostgresConfigured()) {
    const next = structuredClone(globalThis.__zetaDbState);
    const nextSerialized = JSON.stringify(next);
    const writeId = (globalThis.__zetaPgWriteSeq ?? 0) + 1;
    globalThis.__zetaPgWriteSeq = writeId;

    const prior = globalThis.__zetaPgWriteQueue ?? Promise.resolve();
    const writeOp = prior
      .catch(() => {})
      .then(async () => {
        // Read the committed baseline inside the serialized queue so overlapping writes
        // always diff against the latest actually-committed PostgreSQL snapshot.
        const committedBase = globalThis.__zetaDbSnapshot
          ? structuredClone(globalThis.__zetaDbSnapshot)
          : structuredClone(next);

        try {
          await syncStateToPostgres(committedBase, next);
          // Only advance and bound the committed snapshot after PostgreSQL COMMIT succeeds
          // so 100% of newly generated offering history rows reach PostgreSQL first.
          const committedSnapshot = structuredClone(next);
          trimOfferingHistorySnapshot(committedSnapshot, OFFERING_HISTORY_SNAPSHOT_LIMIT);
          trimOrderSourcingHistorySnapshot(
            committedSnapshot,
            ORDER_SOURCING_HISTORY_SNAPSHOT_LIMIT
          );
          globalThis.__zetaDbSnapshot = committedSnapshot;
          if (
            globalThis.__zetaPgWriteSeq === writeId &&
            JSON.stringify(globalThis.__zetaDbState) === nextSerialized
          ) {
            globalThis.__zetaDbState = structuredClone(committedSnapshot);
          }
        } catch (error) {
          // On rollback, __zetaDbSnapshot stays untouched at `committedBase`.
          // Restore __zetaDbState only when no newer write is queued and no subsequent
          // in-memory mutation has occurred since this write was captured.
          if (
            globalThis.__zetaPgWriteSeq === writeId &&
            globalThis.__zetaDbSnapshot &&
            JSON.stringify(globalThis.__zetaDbState) === nextSerialized
          ) {
            globalThis.__zetaDbState = structuredClone(globalThis.__zetaDbSnapshot);
          }
          throw error;
        }
      });

    // Keep the shared queue head settled so a rejected write does not poison subsequent writes
    // or emit unhandled rejections, while still propagating the exact error to `await writeOp`.
    globalThis.__zetaPgWriteQueue = writeOp.catch(() => {});
    await writeOp;
    return;
  }

  trimOfferingHistorySnapshot(globalThis.__zetaDbState, OFFERING_HISTORY_SNAPSHOT_LIMIT);
  trimOrderSourcingHistorySnapshot(
    globalThis.__zetaDbState,
    ORDER_SOURCING_HISTORY_SNAPSHOT_LIMIT
  );
  try {
    const tmpPath = `${STORE_FILE}.${process.pid}.tmp`;
    fs.writeFileSync(tmpPath, JSON.stringify(globalThis.__zetaDbState), 'utf8');
    fs.renameSync(tmpPath, STORE_FILE);
  } catch (error) {
    console.error('Unable to write local persistence snapshot:', error);
  }
}

export function generateId(prefix: string): string {
  if (isPostgresConfigured()) {
    return crypto.randomUUID();
  }
  return `${prefix}_${crypto.randomBytes(6).toString('hex')}`;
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
