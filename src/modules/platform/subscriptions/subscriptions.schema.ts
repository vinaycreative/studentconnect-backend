import { z } from 'zod';

const priceSchema = z
  .union([z.number(), z.string().trim()])
  .transform((val) => (typeof val === 'number' ? val : Number(val)))
  .refine((num) => Number.isFinite(num) && num >= 0 && Math.round(num * 100) === num * 100, {
    message: 'Price must be a nonnegative amount with at most 2 decimal places',
  });

export const subscriptionStatusEnum = z.enum([
  'scheduled',
  'trial',
  'active',
  'past_due',
  'expired',
  'cancelled',
  'superseded',
]);

export const listSubscriptionsQuerySchema = z.object({
  owner_auth_id: z.uuid('Invalid owner auth ID').optional(),
  status: subscriptionStatusEnum.optional(),
  billing_interval: z.enum(['monthly', 'annual']).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(25),
  offset: z.coerce.number().int().min(0).default(0),
});

export const listHistoryQuerySchema = z.object({
  status: subscriptionStatusEnum.optional(),
  limit: z.coerce.number().int().min(1).max(100).default(25),
  offset: z.coerce.number().int().min(0).default(0),
});

export const subscriptionParamsSchema = z.object({
  subscriptionId: z.uuid('Invalid subscription ID'),
});

export const ownerParamsSchema = z.object({
  ownerAuthId: z.uuid('Invalid owner auth ID'),
});

export const overrideParamsSchema = z.object({
  subscriptionId: z.uuid('Invalid subscription ID'),
  featureId: z.uuid('Invalid feature ID'),
});

export const activateSubscriptionSchema = z.object({
  owner_auth_id: z.uuid('Invalid owner auth ID'),
  plan_version_id: z.uuid('Invalid plan version ID'),
  payment_confirmed: z.literal(true, {
    error: 'Confirmed payment is required before activating a subscription',
  }),
  payment_reference: z
    .string()
    .trim()
    .min(2, 'Payment reference is required')
    .max(200),
  agreed_price: priceSchema.optional(),
  starts_at: z.iso.datetime().optional(),
});

export const renewSubscriptionSchema = z.object({
  plan_version_id: z.uuid('Invalid plan version ID').optional(),
  payment_confirmed: z.literal(true, {
    error: 'Confirmed payment is required before renewing a subscription',
  }),
  payment_reference: z
    .string()
    .trim()
    .min(2, 'Payment reference is required')
    .max(200),
  agreed_price: priceSchema.optional(),
});

export const cancelSubscriptionSchema = z.object({
  reason: z.string().trim().min(3, 'Cancellation reason is required').max(500),
  cancel_scheduled_renewals: z.boolean().default(false),
});

export const upsertOverrideSchema = z.object({
  is_enabled: z.boolean(),
  limit_value: z.number().int().min(0, 'Limit value must be nonnegative').nullable().default(null),
  reason: z.string().trim().min(3, 'Override reason is required').max(500),
});

export const deleteOverrideSchema = z.object({
  reason: z.string().trim().min(3, 'Override removal reason is required').max(500),
});

export const syncLifecycleSchema = z.object({
  owner_auth_id: z.uuid('Invalid owner auth ID').optional(),
});

export type ListSubscriptionsQuery = z.infer<typeof listSubscriptionsQuerySchema>;
export type ListHistoryQuery = z.infer<typeof listHistoryQuerySchema>;
export type ActivateSubscriptionInput = z.infer<typeof activateSubscriptionSchema>;
export type RenewSubscriptionInput = z.infer<typeof renewSubscriptionSchema>;
export type CancelSubscriptionInput = z.infer<typeof cancelSubscriptionSchema>;
export type UpsertOverrideInput = z.infer<typeof upsertOverrideSchema>;
export type DeleteOverrideInput = z.infer<typeof deleteOverrideSchema>;
export type SyncLifecycleInput = z.infer<typeof syncLifecycleSchema>;
