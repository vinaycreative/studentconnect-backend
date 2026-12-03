import { z } from 'zod';

const planCodeSchema = z
  .string()
  .trim()
  .toLowerCase()
  .regex(/^[a-z0-9]+(?:[_-][a-z0-9]+)*$/, 'Invalid plan code format')
  .min(2)
  .max(64);

const featureKeySchema = z
  .string()
  .trim()
  .toLowerCase()
  .regex(/^[a-z0-9_]+(\.[a-z0-9_]+)+$/, 'Feature key must follow <module>.<capability> format')
  .min(3)
  .max(100);

const currencySchema = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^[A-Z]{3}$/, 'Currency must be a 3-letter ISO code (e.g. INR, USD)');

const priceSchema = z
  .union([z.number(), z.string().trim()])
  .transform((val) => (typeof val === 'number' ? val : Number(val)))
  .refine((num) => Number.isFinite(num) && num >= 0 && Math.round(num * 100) === num * 100, {
    message: 'Price must be a nonnegative amount with at most 2 decimal places',
  });

const entitlementItemSchema = z.object({
  feature_id: z.uuid('Invalid feature ID'),
  is_enabled: z.boolean().default(true),
  limit_value: z.number().int().min(0, 'Limit value must be nonnegative').nullable().default(null),
});

const uniqueEntitlementsSchema = z
  .array(entitlementItemSchema)
  .superRefine((items, ctx) => {
    const seen = new Set<string>();
    items.forEach((item, index) => {
      if (seen.has(item.feature_id)) {
        ctx.addIssue({
          code: 'custom',
          path: [index, 'feature_id'],
          message: 'Duplicate feature_id in entitlements',
        });
      }
      seen.add(item.feature_id);
    });
  });

export const listPlansQuerySchema = z.object({
  status: z.enum(['active', 'inactive', 'archived']).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(25),
  offset: z.coerce.number().int().min(0).default(0),
});

export const createPlanSchema = z.object({
  code: planCodeSchema,
  name: z.string().trim().min(2).max(120),
  description: z.string().trim().max(1000).nullable().optional(),
  sort_order: z.number().int().min(0).max(10_000).default(0),
  status: z.enum(['active', 'inactive']).default('active'),
});

export const updatePlanSchema = z
  .object({
    name: z.string().trim().min(2).max(120).optional(),
    description: z.string().trim().max(1000).nullable().optional(),
    sort_order: z.number().int().min(0).max(10_000).optional(),
    status: z.enum(['active', 'inactive', 'archived']).optional(),
  })
  .refine(
    (d) =>
      d.name !== undefined ||
      d.description !== undefined ||
      d.sort_order !== undefined ||
      d.status !== undefined,
    { message: 'At least one field must be provided' },
  );

export const createPlanVersionSchema = z.object({
  billing_interval: z.enum(['monthly', 'annual']),
  price: priceSchema,
  currency: currencySchema.default('INR'),
  trial_days: z.number().int().min(0).max(365).default(0),
  effective_from: z.iso.datetime().optional(),
  entitlements: uniqueEntitlementsSchema.default([]),
});

export const updateDraftPlanVersionSchema = z
  .object({
    billing_interval: z.enum(['monthly', 'annual']).optional(),
    price: priceSchema.optional(),
    currency: currencySchema.optional(),
    trial_days: z.number().int().min(0).max(365).optional(),
    effective_from: z.iso.datetime().optional(),
  })
  .refine(
    (d) =>
      d.billing_interval !== undefined ||
      d.price !== undefined ||
      d.currency !== undefined ||
      d.trial_days !== undefined ||
      d.effective_from !== undefined,
    { message: 'At least one field must be provided' },
  );

export const setVersionEntitlementsSchema = z.object({
  entitlements: uniqueEntitlementsSchema,
});

export const publishPlanVersionSchema = z.object({
  retire_previous: z.boolean().default(false),
});

export const listFeaturesQuerySchema = z.object({
  status: z.enum(['active', 'inactive', 'archived']).optional(),
  feature_type: z.enum(['boolean', 'limit']).optional(),
  entitlement_scope: z.enum(['owner', 'institute']).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
  offset: z.coerce.number().int().min(0).default(0),
});

export const createFeatureSchema = z
  .object({
    key: featureKeySchema,
    name: z.string().trim().min(2).max(120),
    description: z.string().trim().max(1000).nullable().optional(),
    feature_type: z.enum(['boolean', 'limit']),
    entitlement_scope: z.enum(['owner', 'institute']).optional(),
    unit: z.string().trim().min(1).max(40).nullable().optional(),
    status: z.enum(['active', 'inactive']).default('active'),
  })
  .superRefine((d, ctx) => {
    if (d.feature_type === 'boolean' && d.unit !== undefined && d.unit !== null) {
      ctx.addIssue({
        code: 'custom',
        path: ['unit'],
        message: 'Boolean features must not specify a unit',
      });
    }
    if (d.feature_type === 'boolean' && d.entitlement_scope === 'institute') {
      ctx.addIssue({
        code: 'custom',
        path: ['entitlement_scope'],
        message: 'Boolean features apply across the owner subscription and must use owner scope',
      });
    }
    if (d.feature_type === 'limit' && (!d.unit || d.unit.trim() === '')) {
      ctx.addIssue({
        code: 'custom',
        path: ['unit'],
        message: 'Limit features require a measurement unit',
      });
    }
  });

export const updateFeatureSchema = z
  .object({
    name: z.string().trim().min(2).max(120).optional(),
    description: z.string().trim().max(1000).nullable().optional(),
    unit: z.string().trim().min(1).max(40).nullable().optional(),
    status: z.enum(['active', 'inactive', 'archived']).optional(),
  })
  .refine(
    (d) =>
      d.name !== undefined ||
      d.description !== undefined ||
      d.unit !== undefined ||
      d.status !== undefined,
    { message: 'At least one field must be provided' },
  );

export const listPublicPlansQuerySchema = z.object({
  billing_interval: z.enum(['monthly', 'annual']).optional(),
  currency: currencySchema.optional(),
});

export const planParamsSchema = z.object({
  planId: z.uuid('Invalid plan ID'),
});

export const planVersionParamsSchema = z.object({
  planId: z.uuid('Invalid plan ID'),
  versionId: z.uuid('Invalid plan version ID'),
});

export const featureParamsSchema = z.object({
  featureId: z.uuid('Invalid feature ID'),
});

export const publicPlanParamsSchema = z.object({
  planCode: z.string().trim().min(1).max(64),
});

export type ListPlansQuery = z.infer<typeof listPlansQuerySchema>;
export type CreatePlanInput = z.infer<typeof createPlanSchema>;
export type UpdatePlanInput = z.infer<typeof updatePlanSchema>;
export type CreatePlanVersionInput = z.infer<typeof createPlanVersionSchema>;
export type UpdateDraftPlanVersionInput = z.infer<typeof updateDraftPlanVersionSchema>;
export type SetVersionEntitlementsInput = z.infer<typeof setVersionEntitlementsSchema>;
export type PublishPlanVersionInput = z.infer<typeof publishPlanVersionSchema>;
export type ListFeaturesQuery = z.infer<typeof listFeaturesQuerySchema>;
export type CreateFeatureInput = z.infer<typeof createFeatureSchema>;
export type UpdateFeatureInput = z.infer<typeof updateFeatureSchema>;
export type ListPublicPlansQuery = z.infer<typeof listPublicPlansQuerySchema>;
