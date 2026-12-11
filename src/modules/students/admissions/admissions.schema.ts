import { z } from 'zod';

const uuid = z.uuid('Invalid ID');
const isoDate = z.string().date('Invalid date');
const installment = z.object({ amount: z.number().positive().multipleOf(0.01), due_date: isoDate, name: z.string().trim().min(1).max(120).optional() }).strict();
const student = z.object({ first_name: z.string().trim().min(1).max(200), last_name: z.string().trim().max(200).nullable().optional(), date_of_birth: isoDate.nullable().optional(), gender: z.enum(['male','female','other','unspecified']).nullable().optional(), email: z.string().email().nullable().optional(), phone: z.string().trim().max(40).nullable().optional(), guardian_details: z.array(z.unknown()).max(10).default([]), education_details: z.record(z.string(), z.unknown()).default({}), notification_preferences: z.record(z.string(), z.boolean()).default({}), notes: z.string().trim().max(4000).nullable().optional() }).strict();

export const admissionParamsSchema = z.object({ instituteId: uuid });
export const enrollmentParamsSchema = admissionParamsSchema.extend({ enrollmentId: uuid });
export const listEnrollmentsQuerySchema = z.object({ student_id: uuid.optional(), course_id: uuid.optional(), branch_id: uuid.optional(), session_id: uuid.optional(), status: z.enum(['active','on_hold','completed','cancelled']).optional(), limit: z.coerce.number().int().min(1).max(100).default(50), offset: z.coerce.number().int().min(0).default(0) });
export const batchAssignmentSchema = z.object({ batch_id: uuid, start_date: isoDate.optional(), roll_number: z.string().trim().max(80).nullable().optional(), change_reason: z.string().trim().max(500).nullable().optional(), branch_id: uuid.nullable().optional() }).strict();
export const enrollmentStatusSchema = z.object({ status: z.enum(['active','on_hold','completed','cancelled']), effective_date: isoDate.optional(), cancellation_reason: z.string().trim().max(500).nullable().optional() }).strict();
export const createAdmissionSchema = z.object({
  course_id: uuid, branch_id: uuid, session_id: uuid.nullable().optional(), enquiry_id: uuid.nullable().optional(), student_id: uuid.nullable().optional(), student: student.optional(), admission_date: isoDate.optional(), start_date: isoDate.nullable().optional(), expected_end_date: isoDate.nullable().optional(), notes: z.string().trim().max(4000).nullable().optional(), idempotency_key: z.string().trim().min(8).max(160), discount_type: z.enum(['fixed','percentage']).nullable().optional(), discount_value: z.number().min(0).multipleOf(0.01).default(0), scholarship_amount: z.number().min(0).multipleOf(0.01).default(0), additional_charges: z.array(z.object({ name: z.string().trim().min(1).max(120), amount: z.number().positive().multipleOf(0.01) }).strict()).default([]), installments: z.array(installment).min(1).optional(), batch_id: uuid.nullable().optional(), roll_number: z.string().trim().max(80).nullable().optional(),
}).strict().superRefine((v, ctx) => { if (!v.student_id && !v.enquiry_id && !v.student) ctx.addIssue({ code: 'custom', path: ['student'], message: 'student is required for direct admission' }); if (v.start_date && v.expected_end_date && v.expected_end_date < v.start_date) ctx.addIssue({ code: 'custom', path: ['expected_end_date'], message: 'expected_end_date cannot precede start_date' }); });

export type CreateAdmissionInput = z.infer<typeof createAdmissionSchema>;
export type ListEnrollmentsQuery = z.infer<typeof listEnrollmentsQuerySchema>;
export type BatchAssignmentInput = z.infer<typeof batchAssignmentSchema>;
export type EnrollmentStatusInput = z.infer<typeof enrollmentStatusSchema>;
