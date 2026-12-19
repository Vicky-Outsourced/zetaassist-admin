import { describe, expect, it } from 'vitest';
import { createInitialSeedState, type ZetaDatabaseState } from '@/lib/db/seed-data';
import {
  activateStoreTermsVersionRecord,
  appendStoreTermsAcceptanceRecord,
  classifyStoreTermsCompliance,
  computeTermsContentChecksum,
  createStoreTermsVersionRecord,
  evaluateStoreActivationPrerequisites,
} from '@/lib/services/store-terms';
import { validateOperationalStatusTransition } from '@/lib/services/store-lifecycle';
import type { StoreRecord } from '@/types';

function makeDraftStore(db: ZetaDatabaseState, overrides: Partial<StoreRecord> = {}): StoreRecord {
  const store: StoreRecord = {
    id: 'str_draft_test',
    name: 'ZetaAssist Malleswaram Test Store',
    code: 'BLR-MAL-90',
    branchIdentifier: 'Malleswaram 8th Cross',
    ownerContactName: 'Deepak Nair',
    phone: '+91 98450 55566',
    email: 'mal@zetaassist.in',
    address: '8th Cross Rd, Malleswaram, Bengaluru 560003',
    latitude: 13.0035,
    longitude: 77.571,
    storeType: 'Neighbourhood Hub',
    registrationType: 'GSTIN',
    registrationNumber: '29ABCDE9999F1Z2',
    description: 'Stage D test draft store',
    isActive: false,
    status: 'DRAFT',
    qrIdentifier: 'malleswaramTestQr1',
    statusReason: null,
    statusUpdatedAt: '2026-03-01T00:00:00.000Z',
    statusUpdatedBy: 'adm_super',
    activatedAt: null,
    activatedBy: null,
    onboardedByAdminId: 'adm_super',
    productIds: [],
    serviceIds: [],
    createdAt: '2026-03-01T00:00:00.000Z',
    updatedAt: '2026-03-01T00:00:00.000Z',
    ...overrides,
  };
  db.stores.push(store);
  return store;
}

describe('Stage D store-terms domain service and activation prerequisites', () => {
  it('computes deterministic SHA-256 checksums across line endings and switches active versions cleanly', () => {
    const db = createInitialSeedState();
    expect(db.storeTermsVersions).toEqual([]);
    expect(db.storeTermsAcceptances).toEqual([]);

    const hashA = computeTermsContentChecksum('# Terms\r\nLine 2  ');
    const hashB = computeTermsContentChecksum('# Terms\nLine 2');
    expect(hashA).toBe(hashB);
    expect(hashA).toMatch(/^[a-f0-9]{64}$/);

    const v1 = createStoreTermsVersionRecord(db, {
      versionCode: 'v1.0',
      title: 'Initial Terms',
      contentMarkdown: '# Terms v1',
      effectiveDate: '2026-03-01',
      activateImmediately: true,
      actorAdminId: 'adm_super',
      actorName: 'Arjun Menon',
    });
    expect(v1.version.isActive).toBe(true);

    const v2 = createStoreTermsVersionRecord(db, {
      versionCode: 'v2.0',
      title: 'Updated Terms',
      contentMarkdown: '# Terms v2',
      effectiveDate: '2026-04-01',
      activateImmediately: false,
      actorAdminId: 'adm_super',
      actorName: 'Arjun Menon',
    });
    expect(v2.version.isActive).toBe(false);

    activateStoreTermsVersionRecord(db, v2.version.id);
    expect(v1.version.isActive).toBe(false);
    expect(v2.version.isActive).toBe(true);
    expect(db.storeTermsVersions.filter((v) => v.isActive)).toHaveLength(1);
  });

  it('classifies legacy operational stores without synthetic acceptances accurately', () => {
    const db = createInitialSeedState();
    const legacyActiveStore = db.stores.find((s) => s.status === 'ACTIVE');
    expect(legacyActiveStore).toBeDefined();

    const legacyRes = classifyStoreTermsCompliance(db, legacyActiveStore!);
    expect(legacyRes.state).toBe('LEGACY_NOT_RECORDED');
    expect(legacyRes.label).toBe('Legacy — Acceptance Not Recorded');

    const { version: v1 } = createStoreTermsVersionRecord(db, {
      versionCode: 'v1.0',
      title: 'Partner Terms',
      contentMarkdown: '# Partner Terms',
      effectiveDate: '2026-03-01',
      activateImmediately: true,
      actorAdminId: 'adm_super',
      actorName: 'Arjun Menon',
    });
    appendStoreTermsAcceptanceRecord(db, {
      storeId: legacyActiveStore!.id,
      termsVersion: v1,
      authorizedPersonName: 'Ramesh Nair',
      actorAdminId: 'adm_super',
      actorName: 'Arjun Menon',
    });
    expect(classifyStoreTermsCompliance(db, legacyActiveStore!).state).toBe('ACCEPTED_ACTIVE');

    createStoreTermsVersionRecord(db, {
      versionCode: 'v2.0',
      title: 'Partner Terms v2',
      contentMarkdown: '# Partner Terms v2',
      effectiveDate: '2026-04-01',
      activateImmediately: true,
      actorAdminId: 'adm_super',
      actorName: 'Arjun Menon',
    });
    expect(classifyStoreTermsCompliance(db, legacyActiveStore!).state).toBe(
      'ACCEPTED_PRIOR_VERSION'
    );
  });

  it('allows retail-only, service-only, and multi-category stores to pass catalog checks while blocking empty or MRP-violating offerings', () => {
    const db = createInitialSeedState();
    const { version: activeTerms } = createStoreTermsVersionRecord(db, {
      versionCode: 'v1.0',
      title: 'Terms v1',
      contentMarkdown: '# Terms v1',
      effectiveDate: '2026-03-01',
      activateImmediately: true,
      actorAdminId: 'adm_super',
      actorName: 'Arjun Menon',
    });

    const activeProduct = db.products.find((p) => p.isActive)!;
    const activeService = db.services.find((s) => s.isActive)!;

    // 1. Retail-only store (0 services) passes with candidate acceptance
    const retailStore = makeDraftStore(db, {
      id: 'str_retail_only',
      code: 'BLR-RET-01',
      qrIdentifier: 'retailOnlyQr001',
      productIds: [activeProduct.id],
    });
    db.storeProductOfferings.push({
      id: 'spo_retail_1',
      storeId: retailStore.id,
      productId: activeProduct.id,
      storeSellingPricePaise: Math.round(activeProduct.price * 100),
      storeSellingPrice: activeProduct.price,
      availabilityStatus: 'AVAILABLE',
      storeAttributes: {},
      createdAt: '2026-03-01T00:00:00.000Z',
      updatedAt: '2026-03-01T00:00:00.000Z',
    });

    const retailEval = evaluateStoreActivationPrerequisites(db, retailStore, {
      mode: 'ONBOARDING_ACTIVATE',
      candidateAcceptance: {
        termsVersionId: activeTerms.id,
        authorizedPersonName: 'Deepak Nair',
        acceptedManually: true,
      },
    });
    expect(retailEval.readyForActivation).toBe(true);
    expect(retailEval.catalogCoverageMode).toBe('RETAIL_ONLY');

    // Add an UNAVAILABLE product that exceeds MRP -> MUST fail Check 3 universally
    const mrpProduct = db.products.find((p) => p.mrpApplicable && p.mrpValue) ?? {
      ...activeProduct,
      id: 'prd_mrp_test',
      mrpApplicable: true,
      mrpValue: 50,
    };
    if (!db.products.some((p) => p.id === mrpProduct.id)) {
      db.products.push(mrpProduct);
    }
    const overMrpPrice = mrpProduct.mrpValue! + 10;
    db.storeProductOfferings.push({
      id: 'spo_bad_mrp',
      storeId: retailStore.id,
      productId: mrpProduct.id,
      storeSellingPricePaise: overMrpPrice * 100,
      storeSellingPrice: overMrpPrice,
      availabilityStatus: 'UNAVAILABLE',
      storeAttributes: {},
      createdAt: '2026-03-01T00:00:00.000Z',
      updatedAt: '2026-03-01T00:00:00.000Z',
    });
    const badMrpEval = evaluateStoreActivationPrerequisites(db, retailStore, {
      mode: 'ONBOARDING_ACTIVATE',
      candidateAcceptance: {
        termsVersionId: activeTerms.id,
        authorizedPersonName: 'Deepak Nair',
        acceptedManually: true,
      },
    });
    expect(badMrpEval.readyForActivation).toBe(false);
    expect(badMrpEval.checks.find((c) => c.key === 'PRODUCT_MAPPING_MRP_VALID')?.passed).toBe(false);

    // 2. Service-only store (0 products) passes
    const serviceStore = makeDraftStore(db, {
      id: 'str_service_only',
      code: 'BLR-SRV-01',
      qrIdentifier: 'serviceOnlyQr01',
      serviceIds: [activeService.id],
    });
    db.storeServiceOfferings.push({
      id: 'sso_service_1',
      storeId: serviceStore.id,
      serviceId: activeService.id,
      storePricePaise: Math.round(activeService.price * 100),
      storePrice: activeService.price,
      availabilityStatus: 'AVAILABLE',
      offeringNotes: '',
      serviceConfig: {},
      createdAt: '2026-03-01T00:00:00.000Z',
      updatedAt: '2026-03-01T00:00:00.000Z',
    });
    const serviceEval = evaluateStoreActivationPrerequisites(db, serviceStore, {
      mode: 'ONBOARDING_ACTIVATE',
      candidateAcceptance: {
        termsVersionId: activeTerms.id,
        authorizedPersonName: 'Deepak Nair',
        acceptedManually: true,
      },
    });
    expect(serviceEval.readyForActivation).toBe(true);
    expect(serviceEval.catalogCoverageMode).toBe('SERVICE_ONLY');

    // 3. Empty store fails Check 4
    const emptyStore = makeDraftStore(db, {
      id: 'str_empty_01',
      code: 'BLR-EMP-01',
      qrIdentifier: 'emptyStoreQr001',
    });
    const emptyEval = evaluateStoreActivationPrerequisites(db, emptyStore, {
      mode: 'ONBOARDING_ACTIVATE',
      candidateAcceptance: {
        termsVersionId: activeTerms.id,
        authorizedPersonName: 'Deepak Nair',
        acceptedManually: true,
      },
    });
    expect(emptyEval.readyForActivation).toBe(false);
    expect(emptyEval.catalogCoverageMode).toBe('NONE');
    expect(
      emptyEval.checks.find((c) => c.key === 'SERVICE_AND_ELIGIBLE_OFFERING')?.passed
    ).toBe(false);
  });

  it('enforces Stage D operational transition guardrails', () => {
    expect(validateOperationalStatusTransition('DRAFT', 'ACTIVE').valid).toBe(false);
    expect(validateOperationalStatusTransition('DRAFT', 'TEMPORARILY_DISABLED').valid).toBe(false);
    expect(validateOperationalStatusTransition('ACTIVE', 'DRAFT').valid).toBe(false);
    expect(validateOperationalStatusTransition('ACTIVE', 'TEMPORARILY_DISABLED').valid).toBe(true);
    expect(validateOperationalStatusTransition('INACTIVE', 'ACTIVE').valid).toBe(true);
    expect(validateOperationalStatusTransition('TEMPORARILY_DISABLED', 'ACTIVE').valid).toBe(true);
  });
});
