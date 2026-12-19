import { describe, expect, it } from 'vitest';
import {
  mapPrismaTermsAcceptanceToRecord,
  mapPrismaTermsVersionToRecord,
} from '@/lib/db/mappers';
import { computeTermsContentChecksum } from '@/lib/services/store-terms';

describe('Stage D Prisma store terms mappers', () => {
  it('maps AdminStoreTermsVersion and AdminStoreTermsAcceptance rows cleanly', () => {
    const checksum = computeTermsContentChecksum('# Store Terms\r\nLine 2');
    const ver = mapPrismaTermsVersionToRecord({
      id: 'tv-1',
      versionCode: 'v1.0',
      title: 'Standard Partner Terms',
      contentMarkdown: '# Store Terms\nLine 2',
      contentChecksum: checksum,
      effectiveDate: new Date('2026-12-15T00:00:00.000Z'),
      isActive: true,
      createdByAdminId: 'adm-1',
      createdByAdminName: 'Super Admin',
      createdAt: new Date('2026-12-15T00:00:00.000Z'),
      updatedAt: new Date('2026-12-15T00:00:00.000Z'),
    });

    expect(ver.versionCode).toBe('v1.0');
    expect(ver.isActive).toBe(true);
    expect(ver.contentChecksum).toBe(checksum);

    const acc = mapPrismaTermsAcceptanceToRecord({
      id: 'ta-1',
      storeId: 'str-1',
      termsVersionId: 'tv-1',
      termsVersionCodeSnapshot: 'v1.0',
      termsChecksumSnapshot: checksum,
      authorizedPersonName: 'Karthik Rao',
      authorizedPersonRole: 'Owner',
      acceptedManually: true,
      acceptanceMethod: 'MANUAL_ADMIN_ASSISTED',
      acceptedAt: new Date('2026-12-15T00:00:00.000Z'),
      recordedByAdminId: 'adm-1',
      recordedByAdminName: 'Super Admin',
      remarks: 'Signed in person',
    });

    expect(acc.storeId).toBe('str-1');
    expect(acc.termsVersionId).toBe('tv-1');
  });
});
