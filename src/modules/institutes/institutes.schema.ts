import { z } from 'zod';

const SLUG_REGEX = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const E164_PHONE_REGEX = /^\+[1-9]\d{6,14}$/;
const BRANCH_CODE_REGEX = /^[A-Z0-9_-]{1,32}$/;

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

const requiredText = (label: string, max: number) =>
  z.string().trim().min(1, `${label} is required`).max(max);

const optionalText = (max: number) =>
  z
    .string()
    .transform((v) => v.trim())
    .pipe(z.string().min(1).max(max))
    .optional();

const emailSchema = z
  .string()
  .transform((v) => v.trim().toLowerCase())
  .pipe(z.email('Invalid email address').max(320));

const phoneSchema = z
  .string()
  .transform((v) => v.trim().replace(/[\s()-]+/g, ''))
  .pipe(z.string().regex(E164_PHONE_REGEX, 'Phone must be in E.164 format (e.g. +919876543210)'));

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

export const listInstitutesQuerySchema = z.object({
  status: z.enum(['pending', 'active', 'suspended']).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
  offset: z.coerce.number().int().min(0).default(0),
});

export type RegisterInstituteInput = z.infer<typeof registerInstituteSchema>;
export type SetupInstituteInput = z.infer<typeof setupInstituteSchema>;
export type CreateAdditionalInstituteInput = z.infer<typeof createAdditionalInstituteSchema>;
export type ListInstitutesQuery = z.infer<typeof listInstitutesQuerySchema>;
