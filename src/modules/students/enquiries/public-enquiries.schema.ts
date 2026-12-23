import { z } from 'zod';

const emptyToNull = (value: unknown): unknown =>
  typeof value === 'string' && value.trim() === '' ? null : value;

const nullableText = (max: number) =>
  z.preprocess(emptyToNull, z.string().trim().max(max).nullable().optional());

const phoneSchema = z.preprocess(
  emptyToNull,
  z
    .string()
    .trim()
    .max(40)
    .refine(
      (value) => {
        const digits = value.replace(/\D/g, '');
        return /^[+\d\s().-]+$/.test(value) && digits.length >= 7 && digits.length <= 15;
      },
      'Invalid phone number',
    )
    .nullable()
    .optional(),
);

const emailSchema = z.preprocess(
  emptyToNull,
  z.string().trim().email('Invalid email address').max(320).nullable().optional(),
);

const courseIdsSchema = z
  .array(z.uuid('Invalid course ID'))
  .max(50)
  .refine((ids) => new Set(ids).size === ids.length, 'Duplicate course IDs are not allowed')
  .default([]);

export const publicEnquiryParamsSchema = z.object({
  instituteSlug: z
    .string()
    .trim()
    .min(1, 'Institute identifier is required')
    .max(80)
    .regex(/^[a-z0-9-]+$/i, 'Invalid institute identifier'),
});

export const submitPublicEnquirySchema = z
  .object({
    student_name: z.string().trim().min(1, 'Student name is required').max(200),
    email: emailSchema,
    phone: phoneSchema,
    guardian_name: nullableText(200),
    guardian_phone: phoneSchema,
    branch_id: z.uuid('Invalid branch ID').nullable().optional(),
    message: nullableText(4000),
    course_ids: courseIdsSchema,
    idempotency_key: z.string().trim().min(8).max(160).optional(),
    honeypot: z.string().max(200).optional(),
    website_honeypot: z.string().max(200).optional(),
  })
  .strict()
  .superRefine((value, ctx) => {
    if (!value.email && !value.phone && !value.guardian_phone) {
      ctx.addIssue({
        code: 'custom',
        path: ['phone'],
        message: 'At least one valid contact method is required',
      });
    }
    if (value.honeypot?.trim() || value.website_honeypot?.trim()) {
      ctx.addIssue({
        code: 'custom',
        path: ['honeypot'],
        message: 'Spam submission rejected',
      });
    }
    const hasControlChars = (text: string) => {
      for (let i = 0; i < text.length; i += 1) {
        const code = text.charCodeAt(i);
        if ((code < 32 && code !== 9 && code !== 10 && code !== 13) || code === 127) {
          return true;
        }
      }
      return false;
    };
    if (
      hasControlChars(value.student_name) ||
      (value.message && hasControlChars(value.message))
    ) {
      ctx.addIssue({
        code: 'custom',
        path: ['message'],
        message: 'Invalid control characters in input',
      });
    }
  });

export type PublicEnquiryParams = z.infer<typeof publicEnquiryParamsSchema>;
export type SubmitPublicEnquiryInput = z.infer<typeof submitPublicEnquirySchema>;
export type WebsiteEnquiryAttribution = { hostname:string|null; landing_path:string|null; referrer:string|null; utm_source:string|null; utm_medium:string|null; utm_campaign:string|null; utm_content:string|null; utm_term:string|null };
export type SubmitWebsiteEnquiryInput = { website_slug:string; published_revision:number; student_name:string; email?:string; phone:string; course_slug?:string; branch_ref?:string; message?:string; attribution:WebsiteEnquiryAttribution; privacy_policy_reference:string; idempotency_key?:string };
