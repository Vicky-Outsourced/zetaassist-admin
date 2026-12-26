export type AdminRole = 'SUPER_ADMIN' | 'OPERATIONS_MANAGER';

export type AccountStatus = 'ACTIVE' | 'INACTIVE';

export type BookingStatus =
  | 'PENDING_CONFIRMATION'
  | 'CONFIRMED'
  | 'IN_PROGRESS'
  | 'COMPLETED'
  | 'DECLINED'
  | 'CANCELLED';

export type CancellationRequestStatus = 'NONE' | 'PENDING' | 'APPROVED' | 'DECLINED';

export type PaymentStatus =
  | 'PENDING'
  | 'PARTIALLY_PAID'
  | 'PAID'
  | 'REFUND_PENDING'
  | 'REFUNDED';

export type OfflinePaymentMethod =
  | 'CASH'
  | 'UPI'
  | 'BANK_TRANSFER'
  | 'CARD_ON_DELIVERY'
  | 'CHEQUE';

export type FulfilmentStatus =
  | 'PENDING'
  | 'PACKED'
  | 'OUT_FOR_DELIVERY'
  | 'DELIVERED'
  | 'FAILED'
  | 'CANCELLED';

export type RecurringSchedule = 'DAILY' | 'WEEKLY' | 'MONTHLY';

export type RecurringStatus = 'ACTIVE' | 'PAUSED' | 'CANCELLED' | 'COMPLETED';

export type RecurringRequestType =
  | 'NONE'
  | 'PAUSE_REQUESTED'
  | 'RESUME_REQUESTED'
  | 'CANCEL_REQUESTED';

export type CustomRequestStatus =
  | 'PENDING_CONFIRMATION'
  | 'CONFIRMED'
  | 'IN_PROGRESS'
  | 'COMPLETED'
  | 'DECLINED'
  | 'CANCELLED';

export type ServiceConfirmationMode = 'INSTANT' | 'MANUAL_REVIEW';

export type ProductUnitType = 'FIXED_UNIT' | 'QUANTITY_BASED';

export type PublicationStatus = 'DRAFT' | 'PUBLISHED';

export type StockAdjustmentType =
  | 'ADDITION'
  | 'REDUCTION'
  | 'PURCHASE_DEDUCTION'
  | 'CANCELLATION_RESTORATION';

export interface AdminUserRecord {
  id: string;
  name: string;
  email: string;
  passwordHash: string;
  role: AdminRole;
  status: AccountStatus;
  lastLoginAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export type PublicAdminUser = Omit<AdminUserRecord, 'passwordHash'>;

export interface AdminSessionRecord {
  id: string;
  adminUserId: string;
  tokenHash: string;
  expiresAt: string;
  revokedAt: string | null;
  createdAt: string;
}

export interface CustomerAddress {
  id: string;
  label: string;
  line1: string;
  line2?: string;
  city: string;
  state: string;
  postalCode: string;
  isDefault: boolean;
}

export interface CustomerRecord {
  id: string;
  name: string;
  mobile: string;
  email: string | null;
  status: AccountStatus;
  registeredAt: string;
  updatedAt: string;
  addresses: CustomerAddress[];
}

export interface StoreRecord {
  id: string;
  name: string;
  code: string;
  branchIdentifier: string;
  ownerContactName: string;
  phone: string;
  email: string;
  address: string;
  latitude: number;
  longitude: number;
  storeType: string;
  registrationType: string | null;
  registrationNumber: string | null;
  description: string;
  status: StoreLifecycleStatus;
  statusReason: string | null;
  statusUpdatedAt: string | null;
  statusUpdatedBy: string | null;
  activatedAt: string | null;
  activatedBy: string | null;
  onboardedByAdminId: string | null;
  qrIdentifier: string | null;
  isActive: boolean;
  productIds: string[];
  serviceIds: string[];
  createdAt: string;
  updatedAt: string;
}

export interface ProductCategoryRecord {
  id: string;
  name: string;
  description: string;
  imageAssetId?: string | null;
  imageUrl: string | null;
  displayOrder: number;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface ProductRecord {
  id: string;
  name: string;
  description: string;
  imageAssetId?: string | null;
  imageAssetIds?: string[];
  imageUrl: string | null;
  imageUrls?: string[];
  categoryId: string;
  price: number;
  unitType: ProductUnitType;
  unitLabel: string;
  quantityStep: number;
  isAvailable: boolean;
  isActive: boolean;
  isPerishable: boolean;
  trackInventory: boolean;
  stockQuantity: number;
  lowStockThreshold: number;
  brand?: string;
  variant?: string;
  packSize?: string;
  mrpApplicable?: boolean;
  mrpValue?: number | null;
  attributes?: Record<string, string>;
  createdAt: string;
  updatedAt: string;
}

export interface ServiceCategoryRecord {
  id: string;
  name: string;
  description: string;
  imageAssetId?: string | null;
  imageUrl: string | null;
  displayOrder: number;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface ServiceRecord {
  id: string;
  name: string;
  description: string;
  imageAssetId?: string | null;
  imageAssetIds?: string[];
  imageUrl: string | null;
  imageUrls?: string[];
  categoryId: string;
  price: number;
  durationMinutes: number;
  isAvailable: boolean;
  isActive: boolean;
  confirmationMode: ServiceConfirmationMode;
  scope?: string;
  inclusions?: string[];
  exclusions?: string[];
  conditions?: string | null;
  attributes?: Record<string, string>;
  createdAt: string;
  updatedAt: string;
}

export interface StatusHistoryEntry {
  status: string;
  timestamp: string;
  actorName: string;
  note?: string;
}

export interface BookingRecord {
  id: string;
  reference: string;
  customerId: string;
  serviceId: string;
  storeId: string | null;
  originalStoreId?: string | null;
  currentOfferingId?: string | null;
  acceptedPricePaise?: number;
  originalAcceptedPricePaise?: number;
  currentPricePaise?: number;
  sourcingStatus?: OrderSourcingStatus;
  pendingApprovalId?: string | null;
  bookingDate: string;
  preferredTime: string;
  previousPreferredTime: string | null;
  addressSnapshot: string;
  status: BookingStatus;
  cancellationRequest: CancellationRequestStatus;
  cancellationReason: string | null;
  rejectionReason: string | null;
  customerNotes: string;
  internalNotes: string;
  statusHistory: StatusHistoryEntry[];
  createdAt: string;
  updatedAt: string;
}

export interface PurchaseItem {
  itemRef?: string;
  productId: string;
  productName: string;
  quantity: number;
  unitPrice: number;
  unitLabel: string;
  subtotal: number;
  revisedAcceptedUnitPrice?: number;
  revisedAcceptedSubtotal?: number;
  sourcingStatus?: OrderSourcingStatus;
  currentStoreId?: string | null;
  currentStoreCode?: string | null;
  currentStoreName?: string | null;
  currentOfferingId?: string | null;
  lastPricingContextStatus?: SourcingPricingContextStatus;
}

export interface PurchaseRecord {
  id: string;
  reference: string;
  customerId: string;
  recurringOrderId: string | null;
  items: PurchaseItem[];
  totalAmount: number;
  originalTotalAmount?: number;
  revisedAcceptedTotalAmount?: number;
  paymentReconciliation?: PurchasePaymentReconciliation;
  deliveryAddress: string;
  preferredSlot: string;
  paymentStatus: PaymentStatus;
  paymentMethod: OfflinePaymentMethod | null;
  paymentAmount: number | null;
  paymentReference: string | null;
  paymentDate: string | null;
  paymentUpdatedBy: string | null;
  refundStatus: string | null;
  refundNotes: string | null;
  fulfilmentStatus: FulfilmentStatus;
  deliveryNotes: string;
  failedReason: string | null;
  cancellationRequest: CancellationRequestStatus;
  cancellationReason: string | null;
  stockRestored: boolean;
  internalNotes: string;
  createdAt: string;
  updatedAt: string;
}

export interface RecurringDeliveryEntry {
  id: string;
  scheduledDate: string;
  purchaseId: string;
  purchaseReference: string;
  status: string;
  createdAt: string;
}

export interface RecurringOrderRecord {
  id: string;
  reference: string;
  customerId: string;
  items: PurchaseItem[];
  schedule: RecurringSchedule;
  startDate: string;
  endDate: string | null;
  nextDeliveryDate: string | null;
  status: RecurringStatus;
  pendingRequest: RecurringRequestType;
  requestReason: string | null;
  deliveryHistory: RecurringDeliveryEntry[];
  internalNotes: string;
  createdAt: string;
  updatedAt: string;
}

export interface CommunicationEntry {
  id: string;
  sender: 'CUSTOMER' | 'ADMIN';
  senderName: string;
  message: string;
  timestamp: string;
}

export interface CustomRequestRecord {
  id: string;
  reference: string;
  customerId: string;
  description: string;
  status: CustomRequestStatus;
  proposedPrice: number | null;
  rejectionReason: string | null;
  internalNotes: string;
  communications: CommunicationEntry[];
  createdAt: string;
  updatedAt: string;
}

export interface StockAdjustmentRecord {
  id: string;
  productId: string;
  productName: string;
  type: StockAdjustmentType;
  quantityDelta: number;
  previousStock: number;
  newStock: number;
  reason: string;
  actorAdminId: string;
  actorName: string;
  createdAt: string;
}

export interface BannerRecord {
  id: string;
  title: string;
  description: string;
  imageAssetId?: string | null;
  imageUrl: string;
  destination: string;
  displayOrder: number;
  startDate: string;
  endDate: string;
  status: PublicationStatus;
  createdAt: string;
  updatedAt: string;
}

export interface OfferRecord {
  id: string;
  name: string;
  description: string;
  imageAssetId?: string | null;
  imageUrl: string | null;
  startDate: string;
  endDate: string;
  eligibility: string;
  applicableProductIds: string[];
  applicableServiceIds: string[];
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface NotificationRecord {
  id: string;
  title: string;
  message: string;
  targetAudience: 'ALL_CUSTOMERS' | 'SELECTED_CUSTOMERS';
  targetCustomerIds: string[];
  recipientCount: number;
  sentByAdminId: string;
  sentByName: string;
  deliveryStatus: string;
  createdAt: string;
}

export interface FaqEntryRecord {
  id: string;
  question: string;
  answer: string;
  displayOrder: number;
  status: PublicationStatus;
  createdAt: string;
  updatedAt: string;
}

export interface ContactInfoRecord {
  phone: string;
  email: string;
  supportHours: string;
  supportNote: string;
  status: PublicationStatus;
  updatedAt: string;
}

export interface MediaAssetRecord {
  id: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  width?: number;
  height?: number;
  url: string;
  checksum: string;
  uploadedById: string;
  uploadedByName: string;
  createdAt: string;
}

export interface AuditLogRecord {
  id: string;
  actorAdminId: string;
  actorName: string;
  actorRole: AdminRole;
  action: string;
  module: string;
  recordId: string;
  previousValue: Record<string, unknown> | null;
  updatedValue: Record<string, unknown> | null;
  remarks: string | null;
  createdAt: string;
}

export interface SystemSettingsRecord {
  deliveryWindowStart: string;
  deliveryWindowEnd: string;
  perishableCutoffTime: string;
  defaultLowStockThreshold: number;
  // Critical settings — Super Admin only
  sessionExpiryHours: number;
  maxLoginAttempts: number;
  rateLimitWindowMinutes: number;
  maintenanceBannerEnabled: boolean;
  maintenanceBannerText: string;
  updatedAt: string;
  updatedBy: string;
}

export interface PaginatedResponse<T> {
  items: T[];
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
}

export interface DashboardSummary {
  pendingBookings: number;
  pendingPurchases: number;
  cancellationRequests: number;
  pendingCustomRequests: number;
  recurringOrderRequests: number;
  lowStockProducts: number;
  sourcingExceptions: number;
  pendingPriceApprovals: number;
  recentActivity: AuditLogRecord[];
}

// ============================================================================
// Phase 2 — Stage A Shared Domain Types (No DB Persistence Added in Stage A)
// ============================================================================

export type StoreLifecycleStatus =
  | 'DRAFT'
  | 'ACTIVE'
  | 'TEMPORARILY_CLOSED'
  | 'INACTIVE';

export type OfferingAvailabilityStatus =
  | 'AVAILABLE'
  | 'UNAVAILABLE'
  | 'TEMPORARILY_DISABLED';

export type MrpComplianceStatus =
  | 'VALID'
  | 'EXCEEDS_MRP'
  | 'NOT_APPLICABLE'
  | 'INVALID_MRP';

export interface ProductOfferingMrpValidationResult {
  valid: boolean;
  status: MrpComplianceStatus;
  mrpApplicable: boolean;
  storeBaseUnitPaise: number;
  mrpPaise: number | null;
  reason: string | null;
}

export interface ResolvedProductPriceResult {
  eligible: boolean;
  isConnectedStore: boolean;
  storeBaseUnitPaise: number;
  markedUpUnitPaise: number;
  customerFacingUnitPaise: number | null;
  markupBps: number;
  mrpApplicable: boolean;
  mrpPaise: number | null;
  wasCappedAtMrp: boolean;
  mrpCompliance: ProductOfferingMrpValidationResult;
  ineligibleReason: string | null;
}

export interface ProductOfferingCandidateInput {
  offeringId: string;
  storeId: string;
  storeCode?: string;
  productId: string;
  storeStatus: StoreLifecycleStatus;
  availabilityStatus: OfferingAvailabilityStatus;
  isMasterProductActive: boolean;
  isProductCategoryActive: boolean;
  storeBaseUnitRupees: string | number;
  mrpApplicable: boolean;
  mrpRupees: string | number | null;
}

export interface EvaluatedProductOfferingCandidate {
  offeringId: string;
  storeId: string;
  storeCode?: string;
  productId: string;
  eligible: boolean;
  ineligibleReasons: string[];
  pricing: ResolvedProductPriceResult | null;
  customerFacingUnitPaise: number | null;
}

export interface CheapestProductOfferingSelectionResult {
  hasEligibleOffering: boolean;
  lowestPricePaise: number | null;
  lowestPriceRupees: string | null;
  hasTie: boolean;
  winner: EvaluatedProductOfferingCandidate | null;
  lowestPriceCandidates: EvaluatedProductOfferingCandidate[];
  eligibleCandidates: EvaluatedProductOfferingCandidate[];
  rejectedCandidates: EvaluatedProductOfferingCandidate[];
}

export interface PostgresErrorMappingResult {
  httpStatus: 409 | 422 | 500;
  code: string | null;
  error: string;
}

// ============================================================================
// Phase 2 — Stage C Master Catalogue & Store Offerings Domain Types
// ============================================================================

export interface ServicePriceResolutionResult {
  eligible: boolean;
  storePricePaise: number;
  customerFacingUnitPaise: number;
  markupBps: 0;
}

export interface StoreProductOfferingRecord {
  id: string;
  storeId: string;
  productId: string;
  storeSellingPricePaise: number;
  storeSellingPrice: number;
  availabilityStatus: OfferingAvailabilityStatus;
  storeAttributes: Record<string, string>;
  createdAt: string;
  updatedAt: string;
}

export interface StoreProductOfferingView extends StoreProductOfferingRecord {
  productName: string;
  productBrand: string;
  productVariant: string;
  unitLabel: string;
  categoryId: string;
  categoryName: string;
  isMasterProductActive: boolean;
  isProductCategoryActive: boolean;
  mrpApplicable: boolean;
  mrpPaise: number | null;
  mrpValue: number | null;
  mrpCompliance: ProductOfferingMrpValidationResult;
  mrpCompliant: boolean;
  isEligibleForPublication: boolean;
  blockedReason: string | null;
  storeName: string;
  storeCode: string;
  storeStatus: StoreLifecycleStatus;
}

export interface StoreServiceOfferingRecord {
  id: string;
  storeId: string;
  serviceId: string;
  storePricePaise: number;
  storePrice: number;
  availabilityStatus: OfferingAvailabilityStatus;
  offeringNotes: string;
  serviceConfig: Record<string, unknown>;
  createdAt: string;
  updatedAt: string;
}

export interface StoreServiceOfferingView extends StoreServiceOfferingRecord {
  serviceName: string;
  serviceScope: string;
  durationMinutes: number;
  categoryId: string;
  categoryName: string;
  isMasterServiceActive: boolean;
  isServiceCategoryActive: boolean;
  confirmationMode: ServiceConfirmationMode;
  isEligibleForPublication: boolean;
  blockedReason: string | null;
  storeName: string;
  storeCode: string;
  storeStatus: StoreLifecycleStatus;
}

export type OfferingType = 'PRODUCT' | 'SERVICE';

export type OfferingAuditEventType =
  | 'CREATED'
  | 'PRICE_UPDATED'
  | 'AVAILABILITY_UPDATED'
  | 'UPDATED'
  | 'LEGACY_BACKFILLED';

export interface OfferingAuditHistoryRecord {
  id: string;
  offeringType: OfferingType;
  offeringId: string;
  storeId: string;
  storeCode: string;
  itemId: string;
  itemName: string;
  eventType: OfferingAuditEventType;
  previousPricePaise: number | null;
  newPricePaise: number | null;
  previousAvailability: OfferingAvailabilityStatus | null;
  newAvailability: OfferingAvailabilityStatus | null;
  reason: string | null;
  actorAdminId: string;
  actorName: string;
  createdAt: string;
}

export interface ProductDuplicateMatch {
  productId: string;
  name: string;
  categoryId: string;
  categoryName: string;
  brand: string;
  variant: string;
  unitLabel: string;
  packSize: string;
  mrpApplicable: boolean;
  mrpValue: number | null;
  price: number;
  isActive: boolean;
  matchScore: number;
  matchingAttributes: string[];
  differingAttributes: string[];
}

export interface ServiceDuplicateMatch {
  serviceId: string;
  name: string;
  categoryId: string;
  categoryName: string;
  scope: string;
  inclusions: string[];
  exclusions: string[];
  conditions: string | null;
  durationMinutes: number;
  price: number;
  isActive: boolean;
  similarityLevel: 'HIGH' | 'MODERATE' | 'LOW';
  matchScore: number;
  matchingDimensions: string[];
  differingDimensions: string[];
}

// ============================================================================
// Phase 2 — Stage D Store Terms, Activation Prerequisites & Operational Controls
// ============================================================================

export type StoreAcceptanceMethod = 'MANUAL_ADMIN_ASSISTED';

export interface StoreTermsVersionRecord {
  id: string;
  versionCode: string;
  title: string;
  contentMarkdown: string;
  contentChecksum: string;
  effectiveDate: string; // YYYY-MM-DD
  isActive: boolean;
  createdByAdminId: string;
  createdByAdminName: string;
  createdAt: string;
  updatedAt: string;
}

export interface StoreTermsAcceptanceRecord {
  id: string;
  storeId: string;
  termsVersionId: string;
  termsVersionCodeSnapshot: string;
  termsChecksumSnapshot: string;
  authorizedPersonName: string;
  authorizedPersonRole: string | null;
  acceptedManually: boolean;
  acceptanceMethod: StoreAcceptanceMethod;
  acceptedAt: string;
  recordedByAdminId: string;
  recordedByAdminName: string;
  remarks: string | null;
}

export type StoreTermsComplianceState =
  | 'ACCEPTED_ACTIVE'
  | 'ACCEPTED_PRIOR_VERSION'
  | 'LEGACY_NOT_RECORDED'
  | 'PENDING_ONBOARDING';

export type StoreActivationCheckKey =
  | 'QR_ASSIGNED'
  | 'STORE_DETAILS_COMPLETE'
  | 'PRODUCT_MAPPING_MRP_VALID'
  | 'SERVICE_AND_ELIGIBLE_OFFERING'
  | 'ACTIVE_TERMS_ACCEPTED'
  | 'FINAL_ACTIVATION_READY';

export type StoreCatalogCoverageMode =
  | 'RETAIL_ONLY'
  | 'SERVICE_ONLY'
  | 'MULTI_CATEGORY'
  | 'NONE';

export interface StoreActivationCheckResult {
  key: StoreActivationCheckKey;
  label: string;
  passed: boolean;
  message: string;
  blockingReasons: string[];
}

export interface StoreActivationMetrics {
  mappedProductCount: number;
  eligibleAvailableProductCount: number;
  mrpInvalidProductCount: number;
  mappedServiceCount: number;
  eligibleAvailableServiceCount: number;
  invalidServicePriceCount: number;
  totalEligibleAvailableOfferings: number;
}

export interface StoreActivationEvaluation {
  storeId: string;
  storeStatus: StoreLifecycleStatus;
  readyForActivation: boolean;
  catalogCoverageMode: StoreCatalogCoverageMode;
  metrics: StoreActivationMetrics;
  activeTermsVersionId: string | null;
  activeTermsVersionCode: string | null;
  termsComplianceState: StoreTermsComplianceState;
  termsComplianceLabel: string;
  checks: StoreActivationCheckResult[];
}

// ============================================================================
// Phase 2 — Stage E Internal Order & Sourcing Operations
// ============================================================================

export type SourcingEntityType = 'PURCHASE_ITEM' | 'BOOKING';

export type OrderSourcingStatus =
  | 'UNASSIGNED'
  | 'ASSIGNED'
  | 'SOURCE_UNAVAILABLE'
  | 'REASSIGNED'
  | 'PENDING_PRICE_APPROVAL';

export type OrderPriceApprovalStatus =
  | 'PENDING_APPROVAL'
  | 'APPROVED'
  | 'REJECTED'
  | 'CANCELLED';

export type CustomerApprovalMethod =
  | 'PHONE_CALL'
  | 'WHATSAPP'
  | 'EMAIL'
  | 'IN_PERSON';

export type SourcingPricingContextStatus =
  | 'EXPLICIT_INPUT'
  | 'UNKNOWN_DEFERRED'
  | 'NOT_APPLICABLE_SERVICE';

export type SourcingPriceDirection = 'LOWER' | 'EQUAL' | 'HIGHER';

export type PurchaseReconciliationStatus =
  | 'NOT_REQUIRED'
  | 'PENDING_RECONCILIATION'
  | 'RECONCILED';

export type PurchaseReconciliationHistoryEventType =
  | 'OVERPAYMENT_FLAGGED'
  | 'RECONCILED_MANUALLY'
  | 'RECONCILED_VIA_REFUND';

export interface PurchaseReconciliationHistoryEntry {
  id: string;
  eventType: PurchaseReconciliationHistoryEventType;
  amountPaise: number;
  method: string | null;
  reference: string | null;
  notes: string | null;
  actorAdminId: string;
  actorName: string;
  createdAt: string;
}

export interface PurchasePaymentReconciliation {
  status: PurchaseReconciliationStatus;
  originalTotalPaise: number;
  revisedAcceptedTotalPaise: number;
  collectedAmountPaise: number;
  overpaymentDeltaPaise: number;
  settledOverpaymentPaise: number;
  reconciledOverpaymentPaise: number;
  remainingUnreconciledPaise: number;
  effectiveNetCollectedPaise: number;
  additionalAmountDuePaise: number;
  reconciledVia: 'MANUAL_SETTLEMENT' | 'RECORD_REFUND' | null;
  reconciliationReference: string | null;
  reconciliationNotes: string | null;
  flaggedAt: string | null;
  flaggedByAdminId: string | null;
  flaggedByAdminName: string | null;
  reconciledAt: string | null;
  reconciledByAdminId: string | null;
  reconciledByAdminName: string | null;
  history: PurchaseReconciliationHistoryEntry[];
}

export interface PurchaseItemSourceRecord {
  id: string;
  purchaseId: string;
  purchaseReference: string;
  purchaseItemRef: string;
  productId: string;
  productName: string;
  quantity: number;
  unitLabel: string;
  sourcingStatus: OrderSourcingStatus;
  originalStoreId: string | null;
  originalStoreCode: string | null;
  originalStoreName: string | null;
  originalOfferingId: string | null;
  currentStoreId: string | null;
  currentStoreCode: string | null;
  currentStoreName: string | null;
  currentOfferingId: string | null;
  acceptedUnitPricePaise: number;
  acceptedLineTotalPaise: number;
  currentUnitPricePaise: number;
  currentLineTotalPaise: number;
  pendingApprovalId: string | null;
  lastPricingContextStatus: SourcingPricingContextStatus;
  isConnectedStoreContext: boolean;
  unavailabilityReason: string | null;
  lastSwitchedAt: string | null;
  lastSwitchedByAdminId: string | null;
  lastSwitchedByAdminName: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface OrderPriceApprovalRecord {
  id: string;
  entityType: SourcingEntityType;
  purchaseId: string | null;
  purchaseItemRef: string | null;
  bookingId: string | null;
  orderReference: string;
  productId: string | null;
  serviceId: string | null;
  itemName: string;
  quantity: number;
  status: OrderPriceApprovalStatus;
  previousStoreId: string | null;
  previousStoreCode: string | null;
  previousStoreName: string | null;
  previousOfferingId: string | null;
  targetStoreId: string;
  targetStoreCode: string;
  targetStoreName: string;
  targetOfferingId: string;
  acceptedUnitPricePaise: number;
  proposedUnitPricePaise: number;
  acceptedTotalPaise: number;
  proposedTotalPaise: number;
  deltaPaise: number;
  orderTotalBeforePaise: number;
  orderTotalAfterPaise: number;
  isConnectedStore: boolean;
  pricingContextStatus: SourcingPricingContextStatus;
  reason: string;
  customerApprovalMethod: CustomerApprovalMethod | null;
  customerApprovalReference: string | null;
  decisionNotes: string | null;
  requestedByAdminId: string;
  requestedByAdminName: string;
  requestedAt: string;
  decidedByAdminId: string | null;
  decidedByAdminName: string | null;
  decidedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export type OrderSourcingHistoryEventType =
  | 'INITIAL_SNAPSHOT'
  | 'MARKED_UNAVAILABLE'
  | 'SOURCE_SWITCHED'
  | 'PRICE_APPROVAL_REQUESTED'
  | 'PRICE_APPROVAL_APPROVED'
  | 'PRICE_APPROVAL_REJECTED'
  | 'PRICE_APPROVAL_CANCELLED';

export interface OrderSourcingHistoryRecord {
  id: string;
  entityType: SourcingEntityType;
  purchaseId: string | null;
  purchaseItemRef: string | null;
  bookingId: string | null;
  orderReference: string;
  eventType: OrderSourcingHistoryEventType;
  previousStoreId: string | null;
  previousStoreCode: string | null;
  newStoreId: string | null;
  newStoreCode: string | null;
  previousOfferingId: string | null;
  newOfferingId: string | null;
  acceptedUnitPricePaise: number;
  acceptedLineTotalPaise: number;
  currentUnitPricePaise: number;
  currentLineTotalPaise: number;
  quantity: number;
  orderTotalBeforePaise: number;
  orderTotalAfterPaise: number;
  isConnectedStore: boolean;
  pricingContextStatus: SourcingPricingContextStatus;
  approvalId: string | null;
  reason: string | null;
  actorAdminId: string;
  actorName: string;
  createdAt: string;
}

export interface SourcingComparisonCandidate {
  offeringId: string;
  storeId: string;
  storeCode: string;
  storeName: string;
  storeStatus: StoreLifecycleStatus;
  availabilityStatus: OfferingAvailabilityStatus;
  eligible: boolean;
  ineligibleReasons: string[];
  isCurrentSource: boolean;
  isRecommendedTieBreakWinner: boolean;
  storeBaseUnitPaise: number;
  customerFacingUnitPaise: number | null;
  lineTotalPaise: number | null;
  deltaUnitPaise: number | null;
  deltaLinePaise: number | null;
  priceDirection: SourcingPriceDirection | null;
  markupBps: number;
  mrpApplicable: boolean;
  mrpPaise: number | null;
  wasCappedAtMrp: boolean;
  projectedOrderTotalPaise: number | null;
  projectedAdditionalAmountDuePaise: number;
  blockedByPostReconciliationShortfall: boolean;
}

export interface SourcingComparisonResult {
  entityType: SourcingEntityType;
  orderId: string;
  orderReference: string;
  itemRef: string | null;
  itemName: string;
  quantity: number;
  sourcingStatus: OrderSourcingStatus;
  isPurchaseRefunded: boolean;
  isBookingTerminal: boolean;
  pendingApproval: OrderPriceApprovalRecord | null;
  currentStoreId: string | null;
  currentStoreCode: string | null;
  currentStoreName: string | null;
  currentOfferingId: string | null;
  acceptedUnitPricePaise: number;
  acceptedLineTotalPaise: number;
  isConnectedStore: boolean;
  pricingContextStatus: SourcingPricingContextStatus;
  membershipDeferredNotice: string;
  orderOriginalTotalPaise: number;
  orderRevisedAcceptedTotalPaise: number;
  collectedAmountPaise: number;
  settledOverpaymentPaise: number;
  effectiveNetCollectedPaise: number;
  eligibleAlternatives: SourcingComparisonCandidate[];
  ineligibleAlternatives: SourcingComparisonCandidate[];
}

export interface SourcingQueueItem {
  entityType: SourcingEntityType;
  orderId: string;
  orderReference: string;
  itemRef: string | null;
  productId: string | null;
  serviceId: string | null;
  itemName: string;
  quantity: number;
  customerName: string;
  customerMobile: string;
  orderStatus: string;
  paymentStatus: PaymentStatus | null;
  refundStatus: string | null;
  sourcingStatus: OrderSourcingStatus;
  currentStoreId: string | null;
  currentStoreCode: string | null;
  currentStoreName: string | null;
  currentOfferingId: string | null;
  acceptedUnitPricePaise: number;
  acceptedLineTotalPaise: number;
  orderTotalPaise: number;
  orderRevisedTotalPaise: number;
  reconciliationStatus: PurchaseReconciliationStatus | null;
  remainingUnreconciledPaise: number;
  additionalAmountDuePaise: number;
  pendingApprovalId: string | null;
  eligibleAlternativeCount: number;
  updatedAt: string;
}


