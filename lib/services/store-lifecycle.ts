import type { StoreLifecycleStatus } from '@/types';

/**
 * Keeps boolean V1 `isActive` strictly synchronized with the Phase 2 Store lifecycle status.
 */
export function syncStoreIsActive(status: StoreLifecycleStatus): boolean {
  return status === 'ACTIVE';
}

/**
 * Maps legacy V1 `is_active` boolean rows during backfill without ever marking existing stores as DRAFT.
 */
export function backfillLegacyStoreStatus(isActive: boolean): 'ACTIVE' | 'INACTIVE' {
  return isActive ? 'ACTIVE' : 'INACTIVE';
}

export type StatusTransitionResult =
  | { valid: true }
  | { valid: false; error: string };

/**
 * Enforces Stage B Store lifecycle rules:
 * - DRAFT stores cannot become ACTIVE or TEMPORARILY_DISABLED during Stage B.
 * - Operational stores (ACTIVE / TEMPORARILY_DISABLED / INACTIVE) cannot revert to DRAFT.
 */
export function validateStageBStatusTransition(
  currentStatus: StoreLifecycleStatus,
  targetStatus: StoreLifecycleStatus
): StatusTransitionResult {
  if (currentStatus === targetStatus) {
    return { valid: true };
  }

  if (currentStatus === 'DRAFT') {
    if (targetStatus === 'INACTIVE') {
      return { valid: true };
    }
    return {
      valid: false,
      error:
        'Draft stores cannot be activated in Stage B. Store activation is unlocked after future catalogue and terms onboarding stages.',
    };
  }

  if (targetStatus === 'DRAFT') {
    return {
      valid: false,
      error: 'An existing operational store cannot transition back to DRAFT status.',
    };
  }

  return { valid: true };
}

/**
 * Enforces Stage D operational status transitions on `/api/v1/admin/stores/[id]/status`:
 * - DRAFT stores cannot bypass `/api/v1/admin/stores/onboarding/activate` to become ACTIVE or TEMPORARILY_DISABLED.
 * - Operational stores (ACTIVE / TEMPORARILY_DISABLED / INACTIVE) cannot revert to DRAFT.
 */
export function validateOperationalStatusTransition(
  currentStatus: StoreLifecycleStatus,
  targetStatus: StoreLifecycleStatus
): StatusTransitionResult {
  if (targetStatus === 'DRAFT') {
    return {
      valid: false,
      error: 'An existing operational store cannot transition back to DRAFT status.',
    };
  }

  if (currentStatus === 'DRAFT') {
    if (targetStatus === 'INACTIVE') {
      return { valid: true };
    }
    return {
      valid: false,
      error:
        'Draft stores must complete Step 5 onboarding activation via /api/v1/admin/stores/onboarding/activate.',
    };
  }

  return { valid: true };
}
