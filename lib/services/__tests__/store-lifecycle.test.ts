import { describe, expect, it } from 'vitest';
import {
  backfillLegacyStoreStatus,
  syncStoreIsActive,
  validateStageBStatusTransition,
} from '@/lib/services/store-lifecycle';

describe('store-lifecycle helpers', () => {
  it('synchronizes isActive strictly with status === ACTIVE', () => {
    expect(syncStoreIsActive('ACTIVE')).toBe(true);
    expect(syncStoreIsActive('DRAFT')).toBe(false);
    expect(syncStoreIsActive('TEMPORARILY_DISABLED')).toBe(false);
    expect(syncStoreIsActive('INACTIVE')).toBe(false);
  });

  it('maps legacy isActive booleans accurately during backfill without using DRAFT', () => {
    expect(backfillLegacyStoreStatus(true)).toBe('ACTIVE');
    expect(backfillLegacyStoreStatus(false)).toBe('INACTIVE');
  });

  it('enforces Stage B transition guardrails', () => {
    expect(validateStageBStatusTransition('DRAFT', 'DRAFT').valid).toBe(true);
    expect(validateStageBStatusTransition('DRAFT', 'INACTIVE').valid).toBe(true);
    expect(validateStageBStatusTransition('DRAFT', 'ACTIVE').valid).toBe(false);
    expect(validateStageBStatusTransition('DRAFT', 'TEMPORARILY_DISABLED').valid).toBe(false);

    expect(validateStageBStatusTransition('ACTIVE', 'TEMPORARILY_DISABLED').valid).toBe(true);
    expect(validateStageBStatusTransition('ACTIVE', 'INACTIVE').valid).toBe(true);
    expect(validateStageBStatusTransition('INACTIVE', 'ACTIVE').valid).toBe(true);
    expect(validateStageBStatusTransition('ACTIVE', 'DRAFT').valid).toBe(false);
    expect(validateStageBStatusTransition('INACTIVE', 'DRAFT').valid).toBe(false);
  });
});
