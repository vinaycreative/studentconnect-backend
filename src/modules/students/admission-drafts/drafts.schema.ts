import { z } from 'zod';
import {
  studentEducationSchema,
  studentGuardianRule,
  studentNotificationPreferencesSchema,
  studentProfileFields,
} from '../profiles.schema.js';

const uuid = z.uuid('Invalid ID');
const isoDate = z.string().date('Invalid date');
const nullableText = (max: number) => z.string().trim().max(max).nullable().optional();
const twoDecimals = (value: number) => Number(value.toFixed(2)) === value;
const moneyNonNegative = z
  .number()
  .finite()
  .min(0)
  .refine(twoDecimals, 'Amount must have at most two decimal places');
const moneyPositive = z
  .number()
  .finite()
  .positive()
  .refine(twoDecimals, 'Amount must have at most two decimal places');

const SENSITIVE_KEY_PATTERN =
  /(card_number|cardnumber|cvv|cvc|csc|expiry|exp_month|exp_year|upi_pin|mpin|pin|otp|password|passcode|account_number|bank_account|routing_number|ifsc|iban|swift|secret|auth_code)/i;

function containsSensitiveKey(value: unknown): boolean {
  if (!value || typeof value !== 'object') return false;
  if (Array.isArray(value)) return value.some((item) => containsSensitiveKey(item));
  for (const [key, nested] of Object.entries(value as Record<string, unknown>)) {
    if (SENSITIVE_KEY_PATTERN.test(key)) return true;
    if (containsSensitiveKey(nested)) return true;
  }
  return false;
}

const draftGuardianSchema = z
  .object({
    name: nullableText(200),
    relationship: nullableText(80),
    phone: nullableText(40),
    email: z.string().email().nullable().optional(),
    occupation: nullableText(120),
    is_primary: z.boolean().default(false),
  })
  .strict();

export const draftStudentPayloadSchema = z
  .object({
    first_name: studentProfileFields.first_name.nullable().optional(),
    last_name: studentProfileFields.last_name,
    date_of_birth: studentProfileFields.date_of_birth,
    gender: studentProfileFields.gender,
    email: studentProfileFields.email,
    phone: studentProfileFields.phone,
    photo_url: studentProfileFields.photo_url,
    blood_group: studentProfileFields.blood_group,
    address: studentProfileFields.address,
    city: studentProfileFields.city,
    state: studentProfileFields.state,
    postal_code: studentProfileFields.postal_code,
    guardian_details: z.array(draftGuardianSchema).max(10).nullable().optional(),
    education_details: studentEducationSchema.nullable().optional(),
    notification_preferences: studentNotificationPreferencesSchema.nullable().optional(),
    notes: studentProfileFields.notes,
  })
  .strict()
  .superRefine(studentGuardianRule);

export const draftFeePayloadSchema = z
  .object({
    discount_type: z.enum(['fixed', 'percentage']).nullable().optional(),
    discount_value: moneyNonNegative.nullable().optional(),
    scholarship_amount: moneyNonNegative.nullable().optional(),
    additional_charges: z
      .array(
        z
          .object({
            name: z.string().trim().max(120).nullable().optional(),
            amount: moneyNonNegative.nullable().optional(),
          })
          .strict(),
      )
      .max(50)
      .nullable()
      .optional(),
    installments: z
      .array(
        z
          .object({
            amount: moneyNonNegative.nullable().optional(),
            due_date: isoDate.nullable().optional(),
            name: z.string().trim().max(120).nullable().optional(),
          })
          .strict(),
      )
      .max(120)
      .nullable()
      .optional(),
    pricing_snapshot: z
      .object({
        base_amount: moneyNonNegative.nullable().optional(),
        agreed_amount: moneyNonNegative.nullable().optional(),
        currency: z.string().trim().max(10).nullable().optional(),
        course_id: uuid.nullable().optional(),
        branch_id: uuid.nullable().optional(),
      })
      .strict()
      .nullable()
      .optional(),
  })
  .strict();

export const draftIntendedPaymentSchema = z
  .object({
    collect_now: z.boolean().optional(),
    amount: moneyPositive.nullable().optional(),
    payment_method: z
      .enum(['cash', 'upi', 'bank_transfer', 'cheque', 'card', 'other'])
      .nullable()
      .optional(),
    payment_date: isoDate.nullable().optional(),
    transaction_reference: nullableText(200),
    notes: nullableText(2000),
    branch_id: uuid.nullable().optional(),
    payment_details: z.record(z.string(), z.unknown()).nullable().optional(),
  })
  .strict()
  .superRefine((value, ctx) => {
    if (containsSensitiveKey(value.payment_details)) {
      ctx.addIssue({
        code: 'custom',
        path: ['payment_details'],
        message: 'Sensitive payment or banking credentials cannot be stored in admission drafts',
      });
    }
  });

export const draftInstituteParamsSchema = z.object({ instituteId: uuid });
export const draftParamsSchema = draftInstituteParamsSchema.extend({ draftId: uuid });

export const listDraftsQuerySchema = z.object({
  search: z
    .string()
    .trim()
    .max(120)
    .optional()
    .transform((v) => v || undefined),
  status: z.enum(['draft', 'completed', 'discarded']).optional(),
  entry_type: z.enum(['direct', 'enquiry', 'existing_student']).optional(),
  branch_id: uuid.optional(),
  course_id: uuid.optional(),
  session_id: uuid.optional(),
  enquiry_id: uuid.optional(),
  student_id: uuid.optional(),
  current_step: z.coerce.number().int().min(1).max(3).optional(),
  created_by: uuid.optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
  offset: z.coerce.number().int().min(0).default(0),
});

const commonDraftFields = {
  entry_type: z.enum(['direct', 'enquiry', 'existing_student']),
  branch_id: uuid.nullable().optional(),
  enquiry_id: uuid.nullable().optional(),
  student_id: uuid.nullable().optional(),
  course_id: uuid.nullable().optional(),
  session_id: uuid.nullable().optional(),
  batch_id: uuid.nullable().optional(),
  admission_date: isoDate.nullable().optional(),
  start_date: isoDate.nullable().optional(),
  expected_end_date: isoDate.nullable().optional(),
  roll_number: nullableText(80),
  notes: nullableText(4000),
  student_payload: draftStudentPayloadSchema.nullable().optional(),
  fee_payload: draftFeePayloadSchema.nullable().optional(),
  intended_payment_payload: draftIntendedPaymentSchema.nullable().optional(),
  current_step: z.number().int().min(1).max(3),
};

export const createDraftSchema = z
  .object({
    ...commonDraftFields,
    entry_type: commonDraftFields.entry_type.default('direct'),
    current_step: commonDraftFields.current_step.default(1),
    idempotency_key: z.string().trim().min(8).max(160).nullable().optional(),
  })
  .strict()
  .superRefine((v, ctx) => {
    if (v.entry_type === 'direct' && (v.enquiry_id || v.student_id)) {
      ctx.addIssue({
        code: 'custom',
        path: ['entry_type'],
        message: 'Direct admission drafts cannot specify enquiry_id or student_id',
      });
    }
    if (v.entry_type === 'enquiry' && !v.enquiry_id) {
      ctx.addIssue({
        code: 'custom',
        path: ['enquiry_id'],
        message: 'enquiry_id is required for enquiry drafts',
      });
    }
    if (v.entry_type === 'existing_student' && !v.student_id) {
      ctx.addIssue({
        code: 'custom',
        path: ['student_id'],
        message: 'student_id is required for existing_student drafts',
      });
    }
    if (v.start_date && v.expected_end_date && v.expected_end_date < v.start_date) {
      ctx.addIssue({
        code: 'custom',
        path: ['expected_end_date'],
        message: 'expected_end_date cannot precede start_date',
      });
    }
  });

export const updateDraftSchema = z
  .object({
    ...commonDraftFields,
    expected_revision: z.number().int().min(1).optional(),
  })
  .partial()
  .strict()
  .refine(
    (v) => Object.keys(v).some((k) => k !== 'expected_revision'),
    'At least one draft field is required',
  )
  .superRefine((v, ctx) => {
    if (v.start_date && v.expected_end_date && v.expected_end_date < v.start_date) {
      ctx.addIssue({
        code: 'custom',
        path: ['expected_end_date'],
        message: 'expected_end_date cannot precede start_date',
      });
    }
  });

export const discardDraftSchema = z
  .object({
    reason: nullableText(500),
    expected_revision: z.number().int().min(1).optional(),
  })
  .strict();

export const completeDraftSchema = z
  .object({
    idempotency_key: z.string().trim().min(8).max(160),
    expected_revision: z.number().int().min(1).optional(),
    confirm_price_change: z.boolean().default(false),
    expected_base_amount: moneyNonNegative.optional(),
    expected_agreed_amount: moneyNonNegative.optional(),
  })
  .strict();

export type ListDraftsQuery = z.infer<typeof listDraftsQuerySchema>;
export type CreateDraftInput = z.infer<typeof createDraftSchema>;
export type UpdateDraftInput = z.infer<typeof updateDraftSchema>;
export type DiscardDraftInput = z.infer<typeof discardDraftSchema>;
export type CompleteDraftInput = z.infer<typeof completeDraftSchema>;
