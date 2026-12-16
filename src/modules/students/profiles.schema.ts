import { z } from 'zod';

const uuid = z.uuid('Invalid ID');
const nullableText = (max: number) => z.string().trim().max(max).nullable().optional();
const isoDate = z.string().date('Invalid date').optional().nullable();

const guardian = z.object({
  name: z.string().trim().min(1).max(200), relationship: z.string().trim().min(1).max(80),
  phone: nullableText(40), email: z.string().email().nullable().optional(), occupation: nullableText(120), is_primary: z.boolean().default(false),
}).strict();
const education = z.object({ school_name: nullableText(240), board: nullableText(120), qualification: nullableText(120), passing_year: z.number().int().min(1900).max(2200).nullable().optional(), percentage: z.number().min(0).max(100).nullable().optional() }).strict();
const notifications = z.record(z.string(), z.boolean());

export const studentGuardianSchema = guardian;
export const studentEducationSchema = education;
export const studentNotificationPreferencesSchema = notifications;
export const studentProfileFields = {
  first_name: z.string().trim().min(1).max(200),
  last_name: nullableText(200),
  date_of_birth: isoDate,
  gender: z.enum(['male', 'female', 'other', 'unspecified']).nullable().optional(),
  email: z.string().email().nullable().optional(),
  phone: nullableText(40),
  photo_url: nullableText(2048),
  blood_group: nullableText(20),
  address: nullableText(500),
  city: nullableText(120),
  state: nullableText(120),
  postal_code: nullableText(30),
  guardian_details: z.array(guardian).max(10),
  education_details: education,
  notification_preferences: notifications,
  notes: nullableText(4000),
};
export const studentGuardianRule = (value: { guardian_details?: Array<{ is_primary?: boolean }> | null }, ctx: z.RefinementCtx) => {
  if ((value.guardian_details ?? []).filter((g) => g.is_primary).length > 1) {
    ctx.addIssue({ code: 'custom', path: ['guardian_details'], message: 'At most one primary guardian is allowed' });
  }
};

export const studentInstituteParamsSchema = z.object({ instituteId: uuid });
export const studentParamsSchema = studentInstituteParamsSchema.extend({ studentId: uuid });
export const documentParamsSchema = studentParamsSchema.extend({ documentId: uuid });
export const listStudentsQuerySchema = z.object({
  search: z.string().trim().max(120).optional().transform((v) => v || undefined), status: z.enum(['active','inactive','archived']).optional(),
  email: z.string().email().optional(), phone: z.string().trim().max(40).optional(), limit: z.coerce.number().int().min(1).max(100).default(50), offset: z.coerce.number().int().min(0).default(0),
});
const common = { ...studentProfileFields, guardian_details: studentProfileFields.guardian_details.default([]), education_details: studentProfileFields.education_details.default({}), notification_preferences: studentProfileFields.notification_preferences.default({}) };
export const createStudentSchema = z.object(common).strict().superRefine(studentGuardianRule);
export const updateStudentSchema = z.object({ ...studentProfileFields, status: z.enum(['active','inactive','archived']).optional() }).partial().strict().refine((v) => Object.keys(v).length > 0, 'At least one student field is required').superRefine(studentGuardianRule);

export const createFileSchema = z.object({ storage_provider: z.string().trim().min(1).max(80), storage_key: z.string().trim().min(1).max(1024), original_filename: z.string().trim().min(1).max(255), mime_type: z.string().trim().min(1).max(160), size_bytes: z.number().int().min(0), checksum: nullableText(256) }).strict();
export const createDocumentSchema = z.object({ file: createFileSchema, document_type: z.string().trim().min(1).max(80), name: z.string().trim().min(1).max(200), description: nullableText(2000) }).strict();
export const verifyDocumentSchema = z.object({ verification_status: z.enum(['verified','rejected']) }).strict();
export const importStudentsSchema = z.object({ rows: z.array(createStudentSchema).min(1).max(1000) }).strict();

export type ListStudentsQuery = z.infer<typeof listStudentsQuerySchema>; export type CreateStudentInput = z.infer<typeof createStudentSchema>; export type UpdateStudentInput = z.infer<typeof updateStudentSchema>; export type CreateDocumentInput = z.infer<typeof createDocumentSchema>; export type VerifyDocumentInput = z.infer<typeof verifyDocumentSchema>; export type ImportStudentsInput = z.infer<typeof importStudentsSchema>;
