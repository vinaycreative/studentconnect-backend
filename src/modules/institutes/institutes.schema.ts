import { z } from 'zod';

const SLUG_REGEX = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const E164_PHONE_REGEX = /^\+[1-9]\d{6,14}$/;
const BRANCH_CODE_REGEX = /^[A-Z0-9_-]{1,32}$/;
const HEX_COLOR_REGEX = /^#[0-9A-Fa-f]{6}$/;
const PREFIX_CODE_REGEX = /^[A-Z0-9_-]{1,12}$/;

const isValidTimeZone = (tz: string): boolean => {
  try {
    Intl.DateTimeFormat(undefined, { timeZone: tz });
    return true;
  } catch {
    return false;
  }
};

const isValidCurrency = (code: string): boolean => {
  try {
    Intl.NumberFormat('en', { style: 'currency', currency: code });
    return true;
  } catch {
    return false;
  }
};

const isValidHttpUrl = (value: string): boolean => {
  try {
    const parsed = new URL(value);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
};

const requiredText = (label: string, max: number) =>
  z.string().trim().min(1, `${label} is required`).max(max);

const optionalText = (max: number) =>
  z
    .string()
    .transform((v) => v.trim())
    .pipe(z.string().min(1).max(max))
    .optional();

const optionalNullableText = (max: number) =>
  z
    .string()
    .transform((v) => v.trim())
    .pipe(z.string().min(1).max(max))
    .nullable()
    .optional();

const emailSchema = z
  .string()
  .transform((v) => v.trim().toLowerCase())
  .pipe(z.email('Invalid email address').max(320));

const phoneSchema = z
  .string()
  .transform((v) => v.trim().replace(/[\s()-]+/g, ''))
  .pipe(z.string().regex(E164_PHONE_REGEX, 'Phone must be in E.164 format (e.g. +919876543210)'));

const gstinSchema = z
  .string()
  .transform((v) => v.trim().toUpperCase())
  .pipe(z.string().regex(/^[A-Z0-9]{1,20}$/, 'GSTIN must be 1-20 alphanumeric characters'));

const httpUrlSchema = z
  .string()
  .trim()
  .min(1)
  .max(500)
  .refine(isValidHttpUrl, 'URL must use http or https');

const hexColorSchema = z
  .string()
  .transform((v) => v.trim().toUpperCase())
  .pipe(z.string().regex(HEX_COLOR_REGEX, 'Color must be a 6-digit hex value (e.g. #1A73E8)'));

const slugSchema = z
  .string()
  .transform((v) => v.trim().toLowerCase())
  .pipe(
    z
      .string()
      .min(2)
      .max(80)
      .regex(SLUG_REGEX, 'Slug must contain lowercase letters, numbers, and hyphens'),
  );

const countrySchema = z
  .string()
  .transform((v) => v.trim().toUpperCase())
  .pipe(z.string().regex(/^[A-Z]{2}$/, 'Country code must be 2 uppercase letters'));

const timezoneSchema = z
  .string()
  .trim()
  .min(1)
  .max(80)
  .refine(isValidTimeZone, 'Invalid IANA timezone');

const currencySchema = z
  .string()
  .transform((v) => v.trim().toUpperCase())
  .pipe(
    z
      .string()
      .regex(/^[A-Z]{3}$/, 'Currency must be 3 uppercase letters')
      .refine(isValidCurrency, 'Unsupported currency code'),
  );

/**
 * Public self-service registration contract (Task 03 §1).
 * Intentionally rejects passwords, branch details, and operational settings.
 */
export const registerInstituteSchema = z
  .object({
    first_name: requiredText('First name', 100),
    last_name: requiredText('Last name', 100),
    email: emailSchema,
    phone: phoneSchema,
    institute_name: requiredText('Institute name', 160),
    city: requiredText('City', 120),
    state: requiredText('State', 120),
  })
  .strict();

/**
 * Lightweight post-activation institute setup contract (Task 03 §3).
 * All fields are optional so owners do not have to re-enter registration info.
 */
export const setupInstituteSchema = z
  .object({
    name: optionalText(160),
    slug: slugSchema.optional(),
    legal_name: optionalText(200),
    description: optionalText(1000),
    email: emailSchema.optional(),
    phone: phoneSchema.optional(),
    gstin: z
      .string()
      .transform((v) => v.trim().toUpperCase())
      .pipe(z.string().min(1).max(20))
      .optional(),
    address: optionalText(500),
    city: optionalText(120),
    state: optionalText(120),
    postal_code: optionalText(20),
    country_code: countrySchema.optional(),
    timezone: timezoneSchema.optional(),
    currency: currencySchema.optional(),
  })
  .strict();

/**
 * Additional institute creation for already-active owners (Task 03 §5).
 */
export const createAdditionalInstituteSchema = z.object({
  name: requiredText('Institute name', 160),
  slug: slugSchema.optional(),
  legal_name: optionalText(200),
  description: optionalText(1000),
  email: emailSchema.optional(),
  phone: phoneSchema.optional(),
  gstin: z
    .string()
    .transform((v) => v.trim().toUpperCase())
    .pipe(z.string().min(1).max(20))
    .optional(),
  address: optionalText(500),
  city: optionalText(120),
  state: optionalText(120),
  postal_code: optionalText(20),
  country_code: countrySchema.default('IN'),
  timezone: timezoneSchema.default('Asia/Kolkata'),
  currency: currencySchema.default('INR'),
  owner: z
    .object({
      first_name: optionalText(100),
      last_name: optionalText(100),
    })
    .optional(),
  default_branch: z
    .object({
      name: z.string().trim().min(1).max(160).default('Main Branch'),
      code: z
        .string()
        .transform((v) => v.trim().toUpperCase())
        .pipe(
          z
            .string()
            .regex(BRANCH_CODE_REGEX, 'Branch code must be 1-32 uppercase letters, digits, _ or -'),
        )
        .default('MAIN'),
    })
    .default({ name: 'Main Branch', code: 'MAIN' }),
});

export const instituteIdParamsSchema = z.object({
  instituteId: z.uuid('Invalid institute ID'),
});

export const instituteBrandingSchema = z
  .object({
    logo_url: httpUrlSchema.nullable().optional(),
    favicon_url: httpUrlSchema.nullable().optional(),
    banner_url: httpUrlSchema.nullable().optional(),
    primary_color: hexColorSchema.nullable().optional(),
    secondary_color: hexColorSchema.nullable().optional(),
    accent_color: hexColorSchema.nullable().optional(),
    font_family: optionalNullableText(80),
    tagline: optionalNullableText(200),
    theme_mode: z.enum(['light', 'dark', 'system']).optional(),
  })
  .strict();

export const instituteSettingsSchema = z
  .object({
    academic: z
      .object({
        academic_year_start_month: z.number().int().min(1).max(12).optional(),
        working_days: z
          .array(z.enum(['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun']))
          .min(1)
          .max(7)
          .refine((days) => new Set(days).size === days.length, 'Working days must be unique')
          .optional(),
        default_class_duration_minutes: z.number().int().min(15).max(480).optional(),
      })
      .strict()
      .optional(),
    communication: z
      .object({
        email_enabled: z.boolean().optional(),
        sms_enabled: z.boolean().optional(),
        whatsapp_enabled: z.boolean().optional(),
        sender_name: optionalNullableText(100),
        reply_to_email: emailSchema.nullable().optional(),
      })
      .strict()
      .optional(),
    reminders: z
      .object({
        fee_due_reminder_days_before: z
          .array(z.number().int().min(0).max(90))
          .max(10)
          .refine(
            (days) => new Set(days).size === days.length,
            'Reminder day offsets must be unique',
          )
          .optional(),
        attendance_absence_alert: z.boolean().optional(),
        exam_schedule_reminder_hours_before: z.number().int().min(1).max(168).optional(),
      })
      .strict()
      .optional(),
    operations: z
      .object({
        date_format: z.enum(['DD/MM/YYYY', 'MM/DD/YYYY', 'YYYY-MM-DD']).optional(),
        time_format: z.enum(['12h', '24h']).optional(),
        student_code_prefix: z
          .string()
          .transform((v) => v.trim().toUpperCase())
          .pipe(z.string().regex(PREFIX_CODE_REGEX, 'Prefix must be 1-12 uppercase characters'))
          .optional(),
        receipt_prefix: z
          .string()
          .transform((v) => v.trim().toUpperCase())
          .pipe(z.string().regex(PREFIX_CODE_REGEX, 'Prefix must be 1-12 uppercase characters'))
          .optional(),
      })
      .strict()
      .optional(),
  })
  .strict();

export const updateInstituteSchema = z
  .object({
    name: requiredText('Institute name', 160).optional(),
    legal_name: optionalNullableText(200),
    description: optionalNullableText(1000),
    email: emailSchema.nullable().optional(),
    phone: phoneSchema.nullable().optional(),
    gstin: gstinSchema.nullable().optional(),
    address: optionalNullableText(500),
    city: optionalNullableText(120),
    state: optionalNullableText(120),
    postal_code: optionalNullableText(20),
    country_code: countrySchema.optional(),
    timezone: timezoneSchema.optional(),
    currency: currencySchema.optional(),
    branding: instituteBrandingSchema.optional(),
    settings: instituteSettingsSchema.optional(),
  })
  .strict()
  .refine((data) => Object.keys(data).length > 0, {
    message: 'At least one institute field must be provided for update',
  });

export const listInstitutesQuerySchema = z.object({
  status: z.enum(['pending', 'active', 'suspended']).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
  offset: z.coerce.number().int().min(0).default(0),
});

export type RegisterInstituteInput = z.infer<typeof registerInstituteSchema>;
export type SetupInstituteInput = z.infer<typeof setupInstituteSchema>;
export type CreateAdditionalInstituteInput = z.infer<typeof createAdditionalInstituteSchema>;
export type InstituteBrandingInput = z.infer<typeof instituteBrandingSchema>;
export type InstituteSettingsInput = z.infer<typeof instituteSettingsSchema>;
export type UpdateInstituteInput = z.infer<typeof updateInstituteSchema>;
export type ListInstitutesQuery = z.infer<typeof listInstitutesQuerySchema>;
