import crypto from 'crypto';
import {
  mapPrismaProductOfferingToRecord,
  mapPrismaProductToRecord,
  mapPrismaServiceOfferingToRecord,
  mapPrismaServiceToRecord,
  mapPrismaStoreToRecord,
  mapPrismaTermsAcceptanceToRecord,
  mapPrismaTermsVersionToRecord,
} from '@/lib/db/mappers';
import { prisma, type PrismaTransactionClient } from '@/lib/db/prisma';
import { loadEntityMetaMap } from '@/lib/db/entity-meta';
import { generateId } from '@/lib/db/store';
import type { ZetaDatabaseState } from '@/lib/db/seed-data';
import { evaluateProductOfferingMrpCompliance } from '@/lib/services/offerings';
import { findStoreByQrIdentifier, validateQrIdentifier } from '@/lib/services/store-qr';
import type {
  StoreActivationCheckResult,
  StoreActivationEvaluation,
  StoreCatalogCoverageMode,
  StoreRecord,
  StoreTermsAcceptanceRecord,
  StoreTermsComplianceState,
  StoreTermsVersionRecord,
} from '@/types';

declare global {
  var __zetaStoreTermsLockQueue: Promise<void> | undefined;
}

export class StoreTermsDomainError extends Error {
  httpStatus: number;
  constructor(message: string, httpStatus: number) {
    super(message);
    this.name = 'StoreTermsDomainError';
    this.httpStatus = httpStatus;
  }
}

/**
 * Process-local critical-section lock serializing operations that mutate or depend on
 * the currently active Store Terms version (Terms version activation, manual Terms
 * acceptance recording, onboarding Store activation, and operational Store reactivation).
 *
 * Deployment Limitation: This lock coordinates concurrent requests within a single
 * Node.js process only and does not provide cross-instance distributed coordination.
 */
export async function loadStoreActivationContextFromPrisma(
  tx: PrismaTransactionClient,
  storeId?: string,
  options?: { preloadedStoreMeta?: Record<string, unknown> }
): Promise<ZetaDatabaseState> {
  const [
    stores,
    spo,
    sso,
    products,
    prodExts,
    productCats,
    services,
    srvExts,
    serviceCats,
    versions,
    acceptances,
    storeMetas,
  ] = await Promise.all([
    tx.store.findMany(),
    storeId
      ? tx.storeProductOffering.findMany({ where: { storeId } })
      : tx.storeProductOffering.findMany(),
    storeId
      ? tx.storeServiceOffering.findMany({ where: { storeId } })
      : tx.storeServiceOffering.findMany(),
    tx.product.findMany(),
    tx.adminProductCatalogExt.findMany(),
    tx.productCategory.findMany(),
    tx.service.findMany(),
    tx.adminServiceCatalogExt.findMany(),
    tx.serviceCategory.findMany(),
    tx.adminStoreTermsVersion.findMany({ orderBy: { createdAt: 'desc' } }),
    storeId
      ? tx.adminStoreTermsAcceptance.findMany({ where: { storeId }, orderBy: { acceptedAt: 'desc' } })
      : tx.adminStoreTermsAcceptance.findMany({ orderBy: { acceptedAt: 'desc' } }),
    storeId && options?.preloadedStoreMeta
      ? Promise.resolve(new Map([[storeId, options.preloadedStoreMeta]]))
      : loadEntityMetaMap(tx, 'STORE', storeId ? [storeId] : undefined),
  ]);

  const [prodOfferingMetas, srvOfferingMetas] = await Promise.all([
    loadEntityMetaMap(
      tx,
      'STORE_PRODUCT_OFFERING',
      storeId ? spo.map((o) => o.id) : undefined
    ),
    loadEntityMetaMap(
      tx,
      'STORE_SERVICE_OFFERING',
      storeId ? sso.map((o) => o.id) : undefined
    ),
  ]);

  const prodExtMap = new Map(prodExts.map((e) => [e.productId, e]));
  const srvExtMap = new Map(srvExts.map((e) => [e.serviceId, e]));

  return {
    adminUsers: [],
    auditLogs: [],
    productCategories: productCats.map((c) => ({
      id: c.id,
      name: c.name,
      description: c.description ?? '',
      imageUrl: c.imageAssetId ?? null,
      displayOrder: c.displayOrder,
      isActive: c.isActive,
      createdAt: c.createdAt.toISOString(),
      updatedAt: c.updatedAt.toISOString(),
    })),
    serviceCategories: serviceCats.map((c) => ({
      id: c.id,
      name: c.name,
      description: c.description ?? '',
      imageUrl: c.imageAssetId ?? null,
      displayOrder: c.displayOrder,
      isActive: c.isActive,
      createdAt: c.createdAt.toISOString(),
      updatedAt: c.updatedAt.toISOString(),
    })),
    stores: stores.map((s) => mapPrismaStoreToRecord(s, [], [], storeMetas.get(s.id))),
    storeProductOfferings: spo.map((o) =>
      mapPrismaProductOfferingToRecord(o, prodOfferingMetas.get(o.id))
    ),
    storeServiceOfferings: sso.map((o) =>
      mapPrismaServiceOfferingToRecord(o, srvOfferingMetas.get(o.id))
    ),
    offeringAuditHistory: [],
    purchaseItemSources: [],
    orderPriceApprovals: [],
    orderSourcingHistory: [],
    products: products.map((p) => mapPrismaProductToRecord(p, prodExtMap.get(p.id))),
    services: services.map((s) => mapPrismaServiceToRecord(s, srvExtMap.get(s.id))),
    storeTermsVersions: versions.map(mapPrismaTermsVersionToRecord),
    storeTermsAcceptances: acceptances.map(mapPrismaTermsAcceptanceToRecord),
    customers: [],
    bookings: [],
    purchases: [],
    recurringOrders: [],
    customRequests: [],
    offers: [],
    notifications: [],
    faqs: [],
    banners: [],
    stockAdjustments: [],
    meta: { version: 1, superAdminClaimed: true, dataSourceMode: 'POSTGRESQL_LIVE' },
    adminSessions: [],
    contactInfo: {
      phone: '',
      email: '',
      supportHours: '',
      supportNote: '',
      status: 'PUBLISHED',
      updatedAt: '',
    },
    mediaAssets: [],
    settings: {
      deliveryWindowStart: '07:00',
      deliveryWindowEnd: '21:00',
      perishableCutoffTime: '18:00',
      defaultLowStockThreshold: 5,
      sessionExpiryHours: 12,
      maxLoginAttempts: 5,
      rateLimitWindowMinutes: 15,
      maintenanceBannerEnabled: false,
      maintenanceBannerText: '',
      updatedAt: new Date().toISOString(),
      updatedBy: 'System',
    },
  };
}

export const STORE_TERMS_TX_OPTIONS = { maxWait: 10_000, timeout: 30_000 } as const;

export async function runWithStoreTermsCriticalSection<T>(
  operation: (tx: PrismaTransactionClient) => Promise<T>
): Promise<T> {
  return prisma.$transaction((tx) => operation(tx), STORE_TERMS_TX_OPTIONS);
}

export function normalizeTermsMarkdown(contentMarkdown: string): string {
  return contentMarkdown.replace(/\r\n/g, '\n').trim();
}

export function computeTermsContentChecksum(contentMarkdown: string): string {
  return crypto
    .createHash('sha256')
    .update(normalizeTermsMarkdown(contentMarkdown), 'utf8')
    .digest('hex');
}

export function getActiveStoreTermsVersion(
  versions: readonly StoreTermsVersionRecord[] = []
): StoreTermsVersionRecord | null {
  return (versions ?? []).find((v) => v.isActive) ?? null;
}

export function getStoreTermsAcceptances(
  db: Pick<ZetaDatabaseState, 'storeTermsAcceptances'>,
  storeId: string
): StoreTermsAcceptanceRecord[] {
  return (db.storeTermsAcceptances ?? [])
    .filter((a) => a.storeId === storeId)
    .sort((a, b) => b.acceptedAt.localeCompare(a.acceptedAt));
}

export function classifyStoreTermsCompliance(
  db: Pick<ZetaDatabaseState, 'storeTermsVersions' | 'storeTermsAcceptances'>,
  store: Pick<StoreRecord, 'id' | 'status'>
): {
  state: StoreTermsComplianceState;
  label: string;
  activeVersion: StoreTermsVersionRecord | null;
  acceptances: StoreTermsAcceptanceRecord[];
} {
  const activeVersion = getActiveStoreTermsVersion(db.storeTermsVersions ?? []);
  const acceptances = getStoreTermsAcceptances(db, store.id);

  if (activeVersion && acceptances.some((a) => a.termsVersionId === activeVersion.id)) {
    return {
      state: 'ACCEPTED_ACTIVE',
      label: `Accepted (Active ${activeVersion.versionCode})`,
      activeVersion,
      acceptances,
    };
  }

  if (acceptances.length > 0) {
    return {
      state: 'ACCEPTED_PRIOR_VERSION',
      label: activeVersion
        ? `Active Terms Pending Acceptance (Prior ${acceptances[0].termsVersionCodeSnapshot} Accepted)`
        : `Accepted (${acceptances[0].termsVersionCodeSnapshot}; No Active Terms Set)`,
      activeVersion,
      acceptances,
    };
  }

  if (store.status === 'DRAFT') {
    return {
      state: 'PENDING_ONBOARDING',
      label: 'Pending Acceptance (Onboarding Step 5)',
      activeVersion,
      acceptances,
    };
  }

  return {
    state: 'LEGACY_NOT_RECORDED',
    label: 'Legacy — Acceptance Not Recorded',
    activeVersion,
    acceptances,
  };
}

export function createStoreTermsVersionRecord(
  db: ZetaDatabaseState,
  input: {
    versionCode: string;
    title: string;
    contentMarkdown: string;
    effectiveDate: string;
    activateImmediately: boolean;
    actorAdminId: string;
    actorName: string;
    now?: string;
  }
): { version: StoreTermsVersionRecord; deactivatedVersionId: string | null } {
  if (!db.storeTermsVersions) {
    db.storeTermsVersions = [];
  }
  const normalizedCode = input.versionCode.trim();
  if (
    db.storeTermsVersions.some(
      (v) => v.versionCode.toLowerCase() === normalizedCode.toLowerCase()
    )
  ) {
    throw new StoreTermsDomainError(
      `Terms version code "${normalizedCode}" already exists.`,
      409
    );
  }

  const now = input.now ?? new Date().toISOString();
  const normalizedMarkdown = normalizeTermsMarkdown(input.contentMarkdown);
  const checksum = computeTermsContentChecksum(normalizedMarkdown);

  let deactivatedVersionId: string | null = null;
  if (input.activateImmediately) {
    for (const existing of db.storeTermsVersions) {
      if (existing.isActive) {
        existing.isActive = false;
        existing.updatedAt = now;
        deactivatedVersionId = existing.id;
      }
    }
  }

  const created: StoreTermsVersionRecord = {
    id: generateId('trm'),
    versionCode: normalizedCode,
    title: input.title.trim(),
    contentMarkdown: normalizedMarkdown,
    contentChecksum: checksum,
    effectiveDate: input.effectiveDate,
    isActive: input.activateImmediately,
    createdByAdminId: input.actorAdminId,
    createdByAdminName: input.actorName,
    createdAt: now,
    updatedAt: now,
  };

  db.storeTermsVersions.unshift(created);
  return { version: created, deactivatedVersionId };
}

export function activateStoreTermsVersionRecord(
  db: ZetaDatabaseState,
  versionId: string,
  now = new Date().toISOString()
): {
  activated: StoreTermsVersionRecord;
  previousActiveVersionId: string | null;
} {
  const target = db.storeTermsVersions.find((v) => v.id === versionId);
  if (!target) {
    throw new StoreTermsDomainError('Store Terms version not found.', 404);
  }

  let previousActiveVersionId: string | null = null;
  for (const v of db.storeTermsVersions) {
    if (v.id !== target.id && v.isActive) {
      v.isActive = false;
      v.updatedAt = now;
      previousActiveVersionId = v.id;
    }
  }

  if (!target.isActive) {
    target.isActive = true;
    target.updatedAt = now;
  }

  return { activated: target, previousActiveVersionId };
}

export function appendStoreTermsAcceptanceRecord(
  db: ZetaDatabaseState,
  input: {
    storeId: string;
    termsVersion: StoreTermsVersionRecord;
    authorizedPersonName: string;
    authorizedPersonRole?: string | null;
    remarks?: string | null;
    actorAdminId: string;
    actorName: string;
    now?: string;
  }
): StoreTermsAcceptanceRecord {
  if (!input.termsVersion.isActive) {
    throw new StoreTermsDomainError(
      `Terms version ${input.termsVersion.versionCode} is not active.`,
      422
    );
  }

  const record: StoreTermsAcceptanceRecord = {
    id: generateId('tac'),
    storeId: input.storeId,
    termsVersionId: input.termsVersion.id,
    termsVersionCodeSnapshot: input.termsVersion.versionCode,
    termsChecksumSnapshot: input.termsVersion.contentChecksum,
    authorizedPersonName: input.authorizedPersonName.trim(),
    authorizedPersonRole: input.authorizedPersonRole?.trim() || null,
    acceptedManually: true,
    acceptanceMethod: 'MANUAL_ADMIN_ASSISTED',
    acceptedAt: input.now ?? new Date().toISOString(),
    recordedByAdminId: input.actorAdminId,
    recordedByAdminName: input.actorName,
    remarks: input.remarks?.trim() || null,
  };

  if (!db.storeTermsAcceptances) {
    db.storeTermsAcceptances = [];
  }
  db.storeTermsAcceptances.unshift(record);
  return record;
}

export interface EvaluateActivationOptions {
  mode?: 'ONBOARDING_ACTIVATE' | 'OPERATIONAL_REACTIVATE';
  candidateAcceptance?: {
    termsVersionId: string;
    authorizedPersonName: string;
    acceptedManually: boolean;
  };
}

/**
 * Evaluates all 6 server-side activation prerequisites for a Store:
 * 1. Exactly one valid QR identifier assigned on stores.
 * 2. Required Store profile/location details complete.
 * 3. Every mapped Product Offering passes positive price + MRP validation regardless of availability.
 * 4. Every mapped Service Offering has positive price AND >= 1 AVAILABLE & eligible offering
 *    exists across either Product or Service catalogue (retail-only, service-only, or multi-category).
 * 5. Active Terms version exists and is manually accepted.
 * 6. Final lifecycle gate and aggregate prerequisite pass.
 */
export function evaluateStoreActivationPrerequisites(
  db: ZetaDatabaseState,
  store: StoreRecord,
  options: EvaluateActivationOptions = {}
): StoreActivationEvaluation {
  const mode = options.mode ?? 'ONBOARDING_ACTIVATE';
  const compliance = classifyStoreTermsCompliance(db, store);
  const activeTerms = compliance.activeVersion;

  // 1. Single valid QR assigned
  const qrBlocking: string[] = [];
  if (!store.qrIdentifier) {
    qrBlocking.push('No Store QR identifier is currently assigned.');
  } else {
    const qrValid = validateQrIdentifier(store.qrIdentifier);
    if (!qrValid.valid) {
      qrBlocking.push(qrValid.error);
    } else {
      const conflict = findStoreByQrIdentifier(db.stores, qrValid.identifier, store.id);
      if (conflict) {
        qrBlocking.push(
          `QR identifier "${qrValid.identifier}" is already assigned to ${conflict.name} (${conflict.code}).`
        );
      }
    }
  }
  const qrCheck: StoreActivationCheckResult = {
    key: 'QR_ASSIGNED',
    label: '1. Valid QR Identifier Assigned',
    passed: qrBlocking.length === 0,
    message:
      qrBlocking.length === 0
        ? `Unique QR identifier "${store.qrIdentifier}" is bound to this store.`
        : qrBlocking[0],
    blockingReasons: qrBlocking,
  };

  // 2. Required Store details complete
  const detailsBlocking: string[] = [];
  if (!store.name || store.name.trim().length < 2) {
    detailsBlocking.push('Store name is missing.');
  }
  if (!store.code || store.code.trim().length < 2) {
    detailsBlocking.push('Store code is missing.');
  }
  if (!store.branchIdentifier || store.branchIdentifier.trim().length < 1) {
    detailsBlocking.push('Branch / area identifier is required.');
  }
  if (!store.ownerContactName || store.ownerContactName.trim().length < 1) {
    detailsBlocking.push('Owner / manager contact name is required.');
  }
  if (!store.phone || store.phone.trim().length < 6) {
    detailsBlocking.push('Contact phone number is required.');
  }
  if (!store.email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(store.email.trim())) {
    detailsBlocking.push('Valid store email address is required.');
  }
  if (!store.address || store.address.trim().length < 5) {
    detailsBlocking.push('Street address is required.');
  }
  if (!store.storeType || store.storeType.trim().length < 1) {
    detailsBlocking.push('Store type is required.');
  }
  if (
    !Number.isFinite(store.latitude) ||
    store.latitude < -90 ||
    store.latitude > 90 ||
    !Number.isFinite(store.longitude) ||
    store.longitude < -180 ||
    store.longitude > 180
  ) {
    detailsBlocking.push('Valid latitude and longitude coordinates are required.');
  }
  const detailsCheck: StoreActivationCheckResult = {
    key: 'STORE_DETAILS_COMPLETE',
    label: '2. Required Store Details Complete',
    passed: detailsBlocking.length === 0,
    message:
      detailsBlocking.length === 0
        ? 'Store profile, contact, and coordinate fields are complete.'
        : `${detailsBlocking.length} required store profile field(s) incomplete.`,
    blockingReasons: detailsBlocking,
  };

  // 3. Product mapping & universal MRP validation (across all availability statuses)
  const productMap = new Map((db.products ?? []).map((p) => [p.id, p]));
  const productCatMap = new Map((db.productCategories ?? []).map((c) => [c.id, c]));
  const mappedProducts = (db.storeProductOfferings ?? []).filter((o) => o.storeId === store.id);
  const productBlocking: string[] = [];
  let eligibleAvailableProductCount = 0;
  let mrpInvalidProductCount = 0;

  for (const off of mappedProducts) {
    const product = productMap.get(off.productId);
    if (!product) {
      mrpInvalidProductCount += 1;
      productBlocking.push(`Mapped product offering ${off.id} references a missing master product.`);
      continue;
    }

    if (!Number.isSafeInteger(off.storeSellingPricePaise) || off.storeSellingPricePaise <= 0) {
      mrpInvalidProductCount += 1;
      productBlocking.push(
        `Product "${product.name}" must have a positive Store selling price.`
      );
      continue;
    }

    const mrpCompliance = evaluateProductOfferingMrpCompliance(
      product,
      off.storeSellingPricePaise
    );
    if (!mrpCompliance.valid) {
      mrpInvalidProductCount += 1;
      productBlocking.push(
        `Product "${product.name}" (${off.availabilityStatus}): ${mrpCompliance.reason || 'MRP validation failed.'}`
      );
      continue;
    }

    const category = productCatMap.get(product.categoryId);
    if (
      off.availabilityStatus === 'AVAILABLE' &&
      product.isActive &&
      Boolean(category?.isActive)
    ) {
      eligibleAvailableProductCount += 1;
    }
  }

  const productCheck: StoreActivationCheckResult = {
    key: 'PRODUCT_MAPPING_MRP_VALID',
    label: '3. Product Offerings & MRP Compliance',
    passed: productBlocking.length === 0,
    message:
      productBlocking.length > 0
        ? `${mrpInvalidProductCount} mapped product offering(s) failed MRP or pricing validation.`
        : mappedProducts.length === 0
          ? '0 product offerings mapped (MRP compliant; service-only store allowed).'
          : `All ${mappedProducts.length} mapped product offering(s) pass MRP validation (${eligibleAvailableProductCount} AVAILABLE & eligible).`,
    blockingReasons: productBlocking,
  };

  // 4. Service pricing validation & minimum 1 AVAILABLE eligible offering (Product OR Service)
  const serviceMap = new Map((db.services ?? []).map((s) => [s.id, s]));
  const serviceCatMap = new Map((db.serviceCategories ?? []).map((c) => [c.id, c]));
  const mappedServices = (db.storeServiceOfferings ?? []).filter((o) => o.storeId === store.id);
  const serviceAndEligibilityBlocking: string[] = [];
  let eligibleAvailableServiceCount = 0;
  let invalidServicePriceCount = 0;

  for (const off of mappedServices) {
    const service = serviceMap.get(off.serviceId);
    if (!service) {
      invalidServicePriceCount += 1;
      serviceAndEligibilityBlocking.push(
        `Mapped service offering ${off.id} references a missing master service.`
      );
      continue;
    }

    if (!Number.isSafeInteger(off.storePricePaise) || off.storePricePaise <= 0) {
      invalidServicePriceCount += 1;
      serviceAndEligibilityBlocking.push(
        `Service "${service.name}" must have a positive Store service price.`
      );
      continue;
    }

    const category = serviceCatMap.get(service.categoryId);
    if (
      off.availabilityStatus === 'AVAILABLE' &&
      service.isActive &&
      Boolean(category?.isActive)
    ) {
      eligibleAvailableServiceCount += 1;
    }
  }

  const totalEligibleAvailableOfferings =
    eligibleAvailableProductCount + eligibleAvailableServiceCount;

  if (totalEligibleAvailableOfferings < 1) {
    if (mappedProducts.length === 0 && mappedServices.length === 0) {
      serviceAndEligibilityBlocking.push(
        'Map at least one AVAILABLE and eligible Product Offering or Service Offering before activating this store.'
      );
    } else {
      serviceAndEligibilityBlocking.push(
        'At least one mapped Product or Service offering must be AVAILABLE with an active master item and active category.'
      );
    }
  }

  let catalogCoverageMode: StoreCatalogCoverageMode = 'NONE';
  if (mappedProducts.length > 0 && mappedServices.length > 0) {
    catalogCoverageMode = 'MULTI_CATEGORY';
  } else if (mappedProducts.length > 0) {
    catalogCoverageMode = 'RETAIL_ONLY';
  } else if (mappedServices.length > 0) {
    catalogCoverageMode = 'SERVICE_ONLY';
  }

  const serviceAndEligibilityCheck: StoreActivationCheckResult = {
    key: 'SERVICE_AND_ELIGIBLE_OFFERING',
    label: '4. Service Pricing & Eligible Catalogue Offering',
    passed: serviceAndEligibilityBlocking.length === 0,
    message:
      serviceAndEligibilityBlocking.length > 0
        ? serviceAndEligibilityBlocking[0]
        : mappedServices.length === 0
          ? `Retail-only configuration verified (${eligibleAvailableProductCount} AVAILABLE eligible product offering(s)).`
          : `All ${mappedServices.length} service offering(s) have valid positive prices (${eligibleAvailableServiceCount} service / ${totalEligibleAvailableOfferings} total AVAILABLE eligible offerings).`,
    blockingReasons: serviceAndEligibilityBlocking,
  };

  // 5. Active Terms manually accepted
  const termsBlocking: string[] = [];
  if (!activeTerms) {
    termsBlocking.push(
      'No active Store Terms version exists. Create and activate an initial Terms version on /store-terms first.'
    );
  } else if (options.candidateAcceptance) {
    const candidate = options.candidateAcceptance;
    if (candidate.termsVersionId !== activeTerms.id) {
      termsBlocking.push(
        `Submitted Terms version does not match currently active version ${activeTerms.versionCode}.`
      );
    }
    if (!candidate.acceptedManually) {
      termsBlocking.push('Manual acceptance confirmation checkbox must be checked.');
    }
    if (!candidate.authorizedPersonName || candidate.authorizedPersonName.trim().length < 2) {
      termsBlocking.push('Authorized person name is required for manual Terms acceptance.');
    }
  } else if (compliance.state !== 'ACCEPTED_ACTIVE') {
    termsBlocking.push(
      compliance.state === 'LEGACY_NOT_RECORDED'
        ? `Legacy — Acceptance Not Recorded. Record manual acceptance of active Terms ${activeTerms.versionCode} before reactivation.`
        : `Manual acceptance of active Terms version ${activeTerms.versionCode} has not been recorded for this store.`
    );
  }

  const termsCheck: StoreActivationCheckResult = {
    key: 'ACTIVE_TERMS_ACCEPTED',
    label: '5. Active Terms Manually Accepted',
    passed: termsBlocking.length === 0,
    message:
      termsBlocking.length === 0 && activeTerms
        ? `Active Terms ${activeTerms.versionCode} manually accepted.`
        : termsBlocking[0],
    blockingReasons: termsBlocking,
  };

  // 6. Final activation gate
  const finalBlocking: string[] = [];
  if (mode === 'ONBOARDING_ACTIVATE' && store.status !== 'DRAFT') {
    finalBlocking.push(
      `Store is already in ${store.status} status and cannot re-run DRAFT onboarding activation.`
    );
  }
  if (mode === 'OPERATIONAL_REACTIVATE' && store.status === 'DRAFT') {
    finalBlocking.push(
      'Draft stores must complete Step 5 onboarding activation via /api/v1/admin/stores/onboarding/activate.'
    );
  }
  const priorChecksPassed =
    qrCheck.passed &&
    detailsCheck.passed &&
    productCheck.passed &&
    serviceAndEligibilityCheck.passed &&
    termsCheck.passed;
  if (!priorChecksPassed) {
    finalBlocking.push('All five prior activation prerequisites must pass before Store activation.');
  }

  const finalCheck: StoreActivationCheckResult = {
    key: 'FINAL_ACTIVATION_READY',
    label: '6. Final Activation Validation',
    passed: finalBlocking.length === 0,
    message:
      finalBlocking.length === 0
        ? 'All six activation prerequisites passed.'
        : finalBlocking[0],
    blockingReasons: finalBlocking,
  };

  const checks = [
    qrCheck,
    detailsCheck,
    productCheck,
    serviceAndEligibilityCheck,
    termsCheck,
    finalCheck,
  ];

  return {
    storeId: store.id,
    storeStatus: store.status,
    readyForActivation: checks.every((c) => c.passed),
    catalogCoverageMode,
    metrics: {
      mappedProductCount: mappedProducts.length,
      eligibleAvailableProductCount,
      mrpInvalidProductCount,
      mappedServiceCount: mappedServices.length,
      eligibleAvailableServiceCount,
      invalidServicePriceCount,
      totalEligibleAvailableOfferings,
    },
    activeTermsVersionId: activeTerms?.id ?? null,
    activeTermsVersionCode: activeTerms?.versionCode ?? null,
    termsComplianceState: compliance.state,
    termsComplianceLabel: compliance.label,
    checks,
  };
}
