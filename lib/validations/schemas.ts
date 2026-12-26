import { z } from 'zod';
import { parseRupeesToPaise, PricingValidationError } from '@/lib/services/pricing';
import { extractQrIdentifierFromInput } from '@/lib/services/store-qr';

export const loginSchema = z.object({
  email: z.string().trim().email('Enter a valid email address'),
  password: z.string().min(1, 'Password is required'),
});

export const bootstrapSuperAdminSchema = z.object({
  name: z.string().trim().min(2, 'Name must be at least 2 characters').max(100),
  email: z.string().trim().email('Enter a valid email address'),
  password: z
    .string()
    .min(8, 'Password must be at least 8 characters')
    .max(128),
});

export const updateAdminUserSchema = z.object({
  name: z.string().trim().min(2).max(100).optional(),
  role: z.enum(['SUPER_ADMIN', 'OPERATIONS_MANAGER']).optional(),
  status: z.enum(['ACTIVE', 'INACTIVE']).optional(),
  newPassword: z.string().min(8, 'Password must be at least 8 characters').max(128).optional().or(z.literal('')),
});

export const updateCustomerStatusSchema = z.object({
  status: z.enum(['ACTIVE', 'INACTIVE']),
  reason: z.string().trim().max(300).optional(),
});

export const bookingActionSchema = z.discriminatedUnion('action', [
  z.object({
    action: z.literal('CONFIRM'),
    internalNotes: z.string().trim().max(500).optional(),
  }),
  z.object({
    action: z.literal('REJECT'),
    reason: z.string().trim().min(3, 'Rejection reason is required').max(400),
    internalNotes: z.string().trim().max(500).optional(),
  }),
  z.object({
    action: z.literal('UPDATE_STATUS'),
    status: z.enum(['IN_PROGRESS', 'COMPLETED']),
    internalNotes: z.string().trim().max(500).optional(),
  }),
  z.object({
    action: z.literal('RESCHEDULE'),
    bookingDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD format'),
    preferredTime: z.string().trim().min(2).max(40),
    reason: z.string().trim().min(2, 'Reschedule note is required').max(300),
  }),
  z.object({
    action: z.literal('APPROVE_CANCELLATION'),
    reason: z.string().trim().max(400).optional(),
  }),
  z.object({
    action: z.literal('REJECT_CANCELLATION'),
    reason: z.string().trim().min(3, 'Reason is required').max(400),
  }),
  z.object({
    action: z.literal('UPDATE_NOTES'),
    internalNotes: z.string().trim().max(1000),
  }),
]);

export const purchaseActionSchema = z.discriminatedUnion('action', [
  z.object({
    action: z.literal('UPDATE_PAYMENT'),
    paymentStatus: z.enum(['PENDING', 'PARTIALLY_PAID', 'PAID', 'REFUND_PENDING', 'REFUNDED']),
    paymentMethod: z.enum(['CASH', 'UPI', 'BANK_TRANSFER', 'CARD_ON_DELIVERY', 'CHEQUE']).nullable().optional(),
    paymentAmount: z.number().nonnegative().nullable().optional(),
    paymentReference: z.string().trim().max(120).nullable().optional(),
    paymentDate: z.string().trim().max(30).nullable().optional(),
    reason: z.string().trim().max(400).optional(),
  }),
  z.object({
    action: z.literal('UPDATE_FULFILMENT'),
    fulfilmentStatus: z.enum(['PENDING', 'PACKED', 'OUT_FOR_DELIVERY', 'DELIVERED', 'FAILED']),
    deliveryNotes: z.string().trim().max(500).optional(),
    failedReason: z.string().trim().max(400).nullable().optional(),
  }),
  z.object({
    action: z.literal('APPROVE_CANCELLATION'),
    reason: z.string().trim().min(3, 'Cancellation confirmation reason is required').max(400),
    restoreStock: z.boolean(),
  }),
  z.object({
    action: z.literal('REJECT_CANCELLATION'),
    reason: z.string().trim().min(3, 'Reason is required').max(400),
  }),
  z.object({
    action: z.literal('RECORD_REFUND'),
    refundStatus: z.enum(['NOT_APPLICABLE', 'REFUND_PENDING', 'REFUNDED']),
    refundNotes: z.string().trim().min(2, 'Refund details are required').max(500),
  }),
  z.object({
    action: z.literal('UPDATE_NOTES'),
    internalNotes: z.string().trim().max(1000),
  }),
]);

export const recurringActionSchema = z.discriminatedUnion('action', [
  z.object({
    action: z.literal('APPROVE_REQUEST'),
    remarks: z.string().trim().max(400).optional(),
  }),
  z.object({
    action: z.literal('REJECT_REQUEST'),
    remarks: z.string().trim().min(3, 'Rejection reason is required').max(400),
  }),
  z.object({
    action: z.literal('SET_STATUS'),
    status: z.enum(['ACTIVE', 'PAUSED', 'CANCELLED']),
    remarks: z.string().trim().min(2, 'Remarks are required').max(400),
  }),
  z.object({
    action: z.literal('GENERATE_DELIVERY'),
    scheduledDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD format'),
  }),
  z.object({
    action: z.literal('UPDATE_NOTES'),
    internalNotes: z.string().trim().max(1000),
  }),
]);

export const customRequestActionSchema = z.object({
  status: z
    .enum([
      'PENDING_CONFIRMATION',
      'CONFIRMED',
      'IN_PROGRESS',
      'COMPLETED',
      'DECLINED',
      'CANCELLED',
    ])
    .optional(),
  proposedPrice: z.number().nonnegative().nullable().optional(),
  rejectionReason: z.string().trim().max(400).nullable().optional(),
  internalNotes: z.string().trim().max(1000).optional(),
  communicationMessage: z.string().trim().max(1000).optional(),
});

const optionalTrimmedString = (max: number) =>
  z.preprocess(
    (val) => (typeof val === 'string' && val.trim() === '' ? null : val),
    z.string().trim().max(max).nullable().optional()
  );

export const storeQrIdentifierSchema = z
  .string()
  .trim()
  .min(1, 'QR identifier is required.')
  .superRefine((val, ctx) => {
    const parsed = extractQrIdentifierFromInput(val);
    if (!parsed.valid) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: parsed.error,
      });
    }
  })
  .transform((val) => {
    const parsed = extractQrIdentifierFromInput(val);
    return parsed.valid ? parsed.identifier : val.trim();
  });

export const storeSchema = z.object({
  name: z.string().trim().min(2, 'Store name is required').max(120),
  code: z.string().trim().min(2, 'Store code is required').max(30),
  branchIdentifier: z.string().trim().max(120).default(''),
  ownerContactName: z.string().trim().max(120).default(''),
  phone: z.string().trim().min(6, 'Phone is required').max(30),
  email: z.string().trim().email('Valid store email is required'),
  address: z.string().trim().min(5, 'Address is required').max(300),
  latitude: z.number().min(-90).max(90),
  longitude: z.number().min(-180).max(180),
  storeType: z.string().trim().max(80).default(''),
  registrationType: optionalTrimmedString(80),
  registrationNumber: optionalTrimmedString(80),
  description: z.string().trim().max(500).default(''),
  qrIdentifier: z.preprocess(
    (val) => (typeof val === 'string' && val.trim() === '' ? null : val),
    storeQrIdentifierSchema.nullable().optional()
  ),
  status: z.enum(['DRAFT', 'ACTIVE', 'TEMPORARILY_CLOSED', 'INACTIVE']).optional(),
  statusReason: optionalTrimmedString(300),
  isActive: z.boolean().optional(),
  onboarding: z.boolean().optional(),
});

export const storeQrUpdateSchema = z.object({
  qrIdentifier: storeQrIdentifierSchema,
});

export const storeAssignmentsSchema = z.object({
  productIds: z.array(z.string()).optional(),
  serviceIds: z.array(z.string()).optional(),
});

export const categorySchema = z.object({
  name: z.string().trim().min(2, 'Category name is required').max(100),
  description: z.string().trim().max(400).default(''),
  imageAssetId: z.string().trim().nullable().optional(),
  imageUrl: z.string().trim().nullable().optional(),
  displayOrder: z.number().int().min(0).default(0),
  isActive: z.boolean().default(true),
});

const attributesMapSchema = z
  .record(z.string().trim().min(1).max(60), z.string().trim().max(200))
  .optional()
  .default({});

const imageUrlsSchema = z.array(z.string().trim().min(1)).max(10).optional();
const imageAssetIdsSchema = z.array(z.string().trim().min(1)).max(10).optional();

export const productSchema = z
  .object({
    name: z.string().trim().min(2, 'Product name is required').max(140),
    description: z.string().trim().min(2, 'Description is required').max(1000),
    imageAssetId: z.string().trim().nullable().optional(),
    imageAssetIds: imageAssetIdsSchema,
    imageUrl: z.string().trim().nullable().optional(),
    imageUrls: imageUrlsSchema,
    categoryId: z.string().min(1, 'Category is required'),
    price: z.number().positive('Price must be greater than zero'),
    unitType: z.enum(['FIXED_UNIT', 'QUANTITY_BASED']),
    unitLabel: z.string().trim().min(1, 'Unit label is required').max(40),
    quantityStep: z.number().positive().default(1),
    isAvailable: z.boolean().default(true),
    isActive: z.boolean().default(true),
    isPerishable: z.boolean().default(false),
    trackInventory: z.boolean().default(false),
    stockQuantity: z.number().int().min(0).default(0),
    lowStockThreshold: z.number().int().min(0).default(10),
    brand: z.string().trim().max(100).optional().default(''),
    variant: z.string().trim().max(100).optional().default(''),
    packSize: z.string().trim().max(80).optional().default(''),
    mrpApplicable: z.boolean().optional().default(false),
    mrpValue: z.preprocess(
      (val) => (val === '' || val === undefined ? null : val),
      z.union([z.string().trim(), z.number()]).nullable().optional()
    ),
    attributes: attributesMapSchema,
    storeIds: z.array(z.string()).optional(),
  })
  .superRefine((data, ctx) => {
    if (data.mrpApplicable) {
      if (data.mrpValue === null || data.mrpValue === undefined) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['mrpValue'],
          message: 'MRP value is required and must be greater than zero when MRP is applicable.',
        });
        return;
      }
      try {
        parseRupeesToPaise(data.mrpValue, { allowZero: false });
      } catch (error) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['mrpValue'],
          message:
            error instanceof PricingValidationError
              ? error.message
              : 'MRP value must be greater than zero.',
        });
      }
    } else if (data.mrpValue !== null && data.mrpValue !== undefined) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['mrpValue'],
        message: 'MRP value must be empty when MRP is not applicable.',
      });
    }
  });

export const serviceSchema = z.object({
  name: z.string().trim().min(2, 'Service name is required').max(140),
  description: z.string().trim().min(2, 'Description is required').max(1000),
  imageAssetId: z.string().trim().nullable().optional(),
  imageAssetIds: imageAssetIdsSchema,
  imageUrl: z.string().trim().nullable().optional(),
  imageUrls: imageUrlsSchema,
  categoryId: z.string().min(1, 'Category is required'),
  price: z.number().positive('Price must be greater than zero'),
  durationMinutes: z.number().int().min(5, 'Duration must be at least 5 minutes'),
  isAvailable: z.boolean().default(true),
  isActive: z.boolean().default(true),
  confirmationMode: z.enum(['INSTANT', 'MANUAL_REVIEW']),
  scope: z.string().trim().max(1000).optional().default(''),
  inclusions: z.array(z.string().trim().min(1).max(200)).max(30).optional().default([]),
  exclusions: z.array(z.string().trim().min(1).max(200)).max(30).optional().default([]),
  conditions: optionalTrimmedString(1000),
  attributes: attributesMapSchema,
  storeIds: z.array(z.string()).optional(),
});

export const stockAdjustmentSchema = z.object({
  productId: z.string().min(1),
  type: z.enum(['ADDITION', 'REDUCTION']),
  quantity: z.number().int().positive('Adjustment quantity must be a positive integer'),
  reason: z.string().trim().min(3, 'Adjustment reason is required').max(300),
});

export const bannerSchema = z.object({
  title: z.string().trim().min(2, 'Title is required').max(120),
  description: z.string().trim().max(400).default(''),
  imageAssetId: z.string().trim().nullable().optional(),
  imageUrl: z.string().trim().optional().default(''),
  destination: z.string().trim().min(1, 'Destination is required').max(200),
  displayOrder: z.number().int().min(0).default(0),
  startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD'),
  endDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD'),
  status: z.enum(['DRAFT', 'PUBLISHED']).default('DRAFT'),
});

export const offerSchema = z.object({
  name: z.string().trim().min(2, 'Offer name is required').max(140),
  description: z.string().trim().min(2, 'Description is required').max(600),
  imageAssetId: z.string().trim().nullable().optional(),
  imageUrl: z.string().trim().nullable().optional(),
  startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD'),
  endDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD'),
  eligibility: z.string().trim().min(2, 'Eligibility rule is required').max(400),
  applicableProductIds: z.array(z.string()).default([]),
  applicableServiceIds: z.array(z.string()).default([]),
  isActive: z.boolean().default(false),
});

export const notificationSchema = z.object({
  title: z.string().trim().min(2, 'Title is required').max(140),
  message: z.string().trim().min(5, 'Message is required').max(1000),
  targetAudience: z.enum(['ALL_CUSTOMERS', 'SELECTED_CUSTOMERS']),
  targetCustomerIds: z.array(z.string()).default([]),
});

export const faqSchema = z.object({
  question: z.string().trim().min(5, 'Question is required').max(300),
  answer: z.string().trim().min(5, 'Answer is required').max(2000),
  displayOrder: z.number().int().min(0).default(0),
  status: z.enum(['DRAFT', 'PUBLISHED']).default('DRAFT'),
});

export const contactInfoSchema = z.object({
  phone: z.string().trim().min(6, 'Phone is required').max(40),
  email: z.string().trim().email('Valid email is required'),
  supportHours: z.string().trim().min(2).max(120),
  supportNote: z.string().trim().max(400).default(''),
  status: z.enum(['DRAFT', 'PUBLISHED']),
});

export const settingsSchema = z.object({
  deliveryWindowStart: z.string().regex(/^\d{2}:\d{2}$/).optional(),
  deliveryWindowEnd: z.string().regex(/^\d{2}:\d{2}$/).optional(),
  perishableCutoffTime: z.string().regex(/^\d{2}:\d{2}$/).optional(),
  defaultLowStockThreshold: z.number().int().min(1).max(1000).optional(),
  sessionExpiryHours: z.number().int().min(1).max(168).optional(),
  maxLoginAttempts: z.number().int().min(3).max(20).optional(),
  rateLimitWindowMinutes: z.number().int().min(1).max(120).optional(),
  maintenanceBannerEnabled: z.boolean().optional(),
  maintenanceBannerText: z.string().trim().max(300).optional(),
});

// ============================================================================
// Phase 2 — Stage A Reusable Validation Primitives
// ============================================================================

export const storeLifecycleStatusSchema = z.enum([
  'DRAFT',
  'ACTIVE',
  'TEMPORARILY_CLOSED',
  'INACTIVE',
]);

export const offeringAvailabilityStatusSchema = z.enum([
  'AVAILABLE',
  'UNAVAILABLE',
  'TEMPORARILY_DISABLED',
]);

function buildCurrencyAmountSchema(allowZero: boolean) {
  return z.union([z.string().trim(), z.number()]).superRefine((val, ctx) => {
    try {
      parseRupeesToPaise(val, { allowZero });
    } catch (error) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message:
          error instanceof PricingValidationError
            ? error.message
            : 'Invalid currency amount.',
      });
    }
  });
}

/**
 * Reusable non-negative currency schema (supports up to 2 decimal places and safe integer paise).
 */
export const currencyAmountSchema = buildCurrencyAmountSchema(true);

/**
 * Reusable strictly-positive currency schema (> ₹0.00, up to 2 decimal places and safe integer paise).
 */
export const positiveCurrencyAmountSchema = buildCurrencyAmountSchema(false);

/**
 * Reusable bounded, non-empty QR token input validator that avoids leaking token values in errors.
 */
export const qrTokenInputSchema = z
  .string()
  .trim()
  .min(1, 'QR token is required.')
  .max(256, 'QR token exceeds maximum allowed length.')
  .refine(
    (val) => !/[\s\x00-\x1f\x7f]/.test(val),
    'QR token contains invalid whitespace or control characters.'
  );

// ============================================================================
// Phase 2 — Stage C Catalogue Duplicate Check & Store Offerings Schemas
// ============================================================================

export const productDuplicateCheckSchema = z.object({
  name: z.string().trim().min(2, 'Enter at least 2 characters to check duplicates').max(140),
  categoryId: z.string().trim().optional(),
  brand: z.string().trim().max(100).optional(),
  variant: z.string().trim().max(100).optional(),
  unitLabel: z.string().trim().max(40).optional(),
  packSize: z.string().trim().max(80).optional(),
  mrpValue: z.preprocess(
    (val) => (val === '' || val === undefined ? null : val),
    z.union([currencyAmountSchema, z.null()]).optional()
  ),
  excludeProductId: z.string().trim().optional(),
});

export const serviceDuplicateCheckSchema = z.object({
  name: z.string().trim().min(2, 'Enter at least 2 characters to check duplicates').max(140),
  categoryId: z.string().trim().optional(),
  scope: z.string().trim().max(1000).optional(),
  inclusions: z.array(z.string().trim()).max(30).optional(),
  exclusions: z.array(z.string().trim()).max(30).optional(),
  durationMinutes: z.number().int().positive().optional(),
  conditions: optionalTrimmedString(1000),
  excludeServiceId: z.string().trim().optional(),
});

export const storeProductOfferingCreateSchema = z.object({
  productId: z.string().trim().min(1, 'Master product is required.'),
  storeSellingPrice: positiveCurrencyAmountSchema,
  availabilityStatus: offeringAvailabilityStatusSchema.default('AVAILABLE'),
  storeAttributes: attributesMapSchema,
  reason: optionalTrimmedString(300),
});

export const storeProductOfferingUpdateSchema = z
  .object({
    storeSellingPrice: positiveCurrencyAmountSchema.optional(),
    availabilityStatus: offeringAvailabilityStatusSchema.optional(),
    storeAttributes: z
      .record(z.string().trim().min(1).max(60), z.string().trim().max(200))
      .optional(),
    reason: optionalTrimmedString(300),
  })
  .refine(
    (d) =>
      d.storeSellingPrice !== undefined ||
      d.availabilityStatus !== undefined ||
      d.storeAttributes !== undefined,
    { message: 'Provide at least one field to update.' }
  );

export const storeServiceOfferingCreateSchema = z.object({
  serviceId: z.string().trim().min(1, 'Master service is required.'),
  storePrice: positiveCurrencyAmountSchema,
  availabilityStatus: offeringAvailabilityStatusSchema.default('AVAILABLE'),
  offeringNotes: z.string().trim().max(500).optional().default(''),
  serviceConfig: z.record(z.string(), z.unknown()).optional().default({}),
  reason: optionalTrimmedString(300),
});

export const storeServiceOfferingUpdateSchema = z
  .object({
    storePrice: positiveCurrencyAmountSchema.optional(),
    availabilityStatus: offeringAvailabilityStatusSchema.optional(),
    offeringNotes: z.string().trim().max(500).optional(),
    serviceConfig: z.record(z.string(), z.unknown()).optional(),
    reason: optionalTrimmedString(300),
  })
  .refine(
    (d) =>
      d.storePrice !== undefined ||
      d.availabilityStatus !== undefined ||
      d.offeringNotes !== undefined ||
      d.serviceConfig !== undefined,
    { message: 'Provide at least one field to update.' }
  );

// ============================================================================
// Phase 2 — Stage D Store Terms, Onboarding Activation & Operational Status
// ============================================================================

export const createStoreTermsVersionSchema = z.object({
  versionCode: z
    .string()
    .trim()
    .min(2, 'Version code must be at least 2 characters.')
    .max(40, 'Version code must not exceed 40 characters.')
    .regex(
      /^[A-Za-z0-9._-]+$/,
      'Version code may only contain letters, numbers, dots, underscores, and hyphens.'
    ),
  title: z.string().trim().min(3, 'Terms title is required.').max(160),
  contentMarkdown: z
    .string()
    .trim()
    .min(20, 'Terms Markdown content must be at least 20 characters.')
    .max(50000, 'Terms content exceeds maximum allowed length.'),
  effectiveDate: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, 'Effective date must use YYYY-MM-DD format.'),
  activateImmediately: z.boolean().optional().default(false),
});

export const storeTermsAcceptanceSchema = z.object({
  termsVersionId: z.string().trim().min(1, 'Terms version is required.'),
  authorizedPersonName: z
    .string()
    .trim()
    .min(2, 'Authorized person name is required.')
    .max(120),
  authorizedPersonRole: optionalTrimmedString(100),
  acceptedManually: z.literal(true, {
    error: 'Manual acceptance confirmation checkbox must be checked.',
  }),
  remarks: optionalTrimmedString(400),
});

export const storeOnboardingActivateSchema = z.object({
  storeId: z.string().trim().min(1, 'Store ID is required.'),
  termsVersionId: z.string().trim().min(1, 'Active Terms version is required.'),
  authorizedPersonName: z
    .string()
    .trim()
    .min(2, 'Authorized person name is required.')
    .max(120),
  authorizedPersonRole: optionalTrimmedString(100),
  acceptedManually: z.literal(true, {
    error: 'Manual acceptance confirmation must be explicitly checked.',
  }),
  remarks: optionalTrimmedString(400),
});

export const storeOperationalStatusSchema = z.object({
  status: z.enum(['ACTIVE', 'TEMPORARILY_CLOSED', 'INACTIVE'], {
    error: 'Operational status must be ACTIVE, TEMPORARILY_CLOSED, or INACTIVE.',
  }),
  reason: z
    .string()
    .trim()
    .min(3, 'An operational reason (at least 3 characters) is required.')
    .max(300, 'Operational reason must not exceed 300 characters.'),
});

// ============================================================================
// Phase 2 — Stage E Internal Order & Sourcing Operations
// ============================================================================

export const purchaseItemSwitchSchema = z.object({
  targetOfferingId: z.string().trim().min(1, 'Target store offering is required.'),
  reason: z
    .string()
    .trim()
    .min(3, 'A sourcing switch reason (at least 3 characters) is required.')
    .max(300, 'Reason must not exceed 300 characters.'),
  isConnectedStore: z.boolean(),
  requestPriceApproval: z.boolean().optional().default(false),
});

export const bookingSwitchSchema = z.object({
  targetOfferingId: z.string().trim().min(1, 'Target store service offering is required.'),
  reason: z
    .string()
    .trim()
    .min(3, 'A sourcing switch reason (at least 3 characters) is required.')
    .max(300, 'Reason must not exceed 300 characters.'),
  requestPriceApproval: z.boolean().optional().default(false),
});

export const markSourceUnavailableSchema = z.object({
  reason: z
    .string()
    .trim()
    .min(3, 'Unavailability reason (at least 3 characters) is required.')
    .max(300, 'Reason must not exceed 300 characters.'),
});

export const orderPriceApprovalDecisionSchema = z
  .object({
    decision: z.enum(['APPROVE', 'REJECT', 'CANCEL']),
    customerApprovalMethod: z
      .enum(['PHONE_CALL', 'WHATSAPP', 'EMAIL', 'IN_PERSON'])
      .nullable()
      .optional(),
    customerApprovalReference: optionalTrimmedString(160),
    decisionNotes: z
      .string()
      .trim()
      .min(3, 'Decision notes (at least 3 characters) are required.')
      .max(500, 'Decision notes must not exceed 500 characters.'),
  })
  .superRefine((data, ctx) => {
    if (data.decision === 'APPROVE' || data.decision === 'REJECT') {
      if (!data.customerApprovalMethod) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['customerApprovalMethod'],
          message: 'Customer approval method is required when approving or rejecting a price change.',
        });
      }
    }
    if (data.decision === 'APPROVE') {
      if (!data.customerApprovalReference || data.customerApprovalReference.trim().length < 2) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['customerApprovalReference'],
          message: 'Customer approval reference (e.g. call/WhatsApp log ID) is required to approve.',
        });
      }
    }
  });

export const purchaseOverpaymentReconcileSchema = z.object({
  reconciliationReference: z
    .string()
    .trim()
    .min(2, 'Reconciliation reference (min 2 characters) is required.')
    .max(120, 'Reconciliation reference must not exceed 120 characters.'),
  reconciliationNotes: z
    .string()
    .trim()
    .min(3, 'Reconciliation notes (min 3 characters) are required.')
    .max(500, 'Reconciliation notes must not exceed 500 characters.'),
  confirmManualSettlement: z.literal(true, {
    error: 'Manual offline settlement confirmation checkbox must be checked.',
  }),
});

