import { z } from 'zod';
import { studentGuardianRule, studentProfileFields } from '../profiles.schema.js';

const uuid = z.uuid('Invalid ID');
const isoDate = z.string().date('Invalid date');
const twoDecimals = (value: number) => Number(value.toFixed(2)) === value;
const moneyNonNegative = z.number().finite().min(0).refine(twoDecimals, 'Amount must have at most two decimal places');
const moneyPositive = z.number().finite().positive().refine(twoDecimals, 'Amount must have at most two decimal places');

const installment = z.object({
  amount: moneyPositive,
  due_date: isoDate,
  name: z.string().trim().max(120).nullable().optional(),
}).strict();

const student = z.object({
  ...studentProfileFields,
  first_name: studentProfileFields.first_name.nullable().optional(),
  guardian_details: studentProfileFields.guardian_details.nullable().optional(),
  education_details: studentProfileFields.education_details.nullable().optional(),
  notification_preferences: studentProfileFields.notification_preferences.nullable().optional(),
}).strict().superRefine(studentGuardianRule);

export const admissionParamsSchema = z.object({ instituteId: uuid });
export const enrollmentParamsSchema = admissionParamsSchema.extend({ enrollmentId: uuid });
export const listEnrollmentsQuerySchema = z.object({ student_id: uuid.optional(), course_id: uuid.optional(), branch_id: uuid.optional(), session_id: uuid.optional(), status: z.enum(['active','on_hold','completed','cancelled']).optional(), limit: z.coerce.number().int().min(1).max(100).default(50), offset: z.coerce.number().int().min(0).default(0) });
export const batchAssignmentSchema = z.object({ batch_id: uuid, start_date: isoDate.optional(), roll_number: z.string().trim().max(80).nullable().optional(), change_reason: z.string().trim().max(500).nullable().optional(), branch_id: uuid.nullable().optional() }).strict();
export const enrollmentStatusSchema = z.object({ status: z.enum(['active','on_hold','completed','cancelled']), effective_date: isoDate.optional(), cancellation_reason: z.string().trim().max(500).nullable().optional() }).strict();
export const createAdmissionSchema = z.object({
  course_id: uuid, branch_id: uuid, session_id: uuid.nullable().optional(), enquiry_id: uuid.nullable().optional(), student_id: uuid.nullable().optional(), student: student.optional(), admission_date: isoDate.optional(), start_date: isoDate.nullable().optional(), expected_end_date: isoDate.nullable().optional(), notes: z.string().trim().max(4000).nullable().optional(), idempotency_key: z.string().trim().min(8).max(160), discount_type: z.enum(['fixed','percentage']).nullable().optional(), discount_value: moneyNonNegative.default(0), scholarship_amount: moneyNonNegative.default(0), additional_charges: z.array(z.object({ name: z.string().trim().min(1).max(120), amount: moneyPositive }).strict()).default([]), installments: z.array(installment).nullable().optional(), batch_id: uuid.nullable().optional(), roll_number: z.string().trim().max(80).nullable().optional(),
}).strict().superRefine((v, ctx) => {
  if (!v.student_id && !v.enquiry_id) {
    if (!v.student) {
      ctx.addIssue({ code: 'custom', path: ['student'], message: 'student is required for direct admission' });
    } else if (!v.student.first_name?.trim()) {
      ctx.addIssue({ code: 'custom', path: ['student', 'first_name'], message: 'first_name is required for direct admission' });
    }
  }
  if (v.start_date && v.expected_end_date && v.expected_end_date < v.start_date) {
    ctx.addIssue({ code: 'custom', path: ['expected_end_date'], message: 'expected_end_date cannot precede start_date' });
  }
  if (!v.discount_type && v.discount_value > 0) {
    ctx.addIssue({ code: 'custom', path: ['discount_type'], message: 'discount_type is required when discount_value is positive' });
  }
  if (v.discount_type === 'percentage' && v.discount_value > 100) {
    ctx.addIssue({ code: 'custom', path: ['discount_value'], message: 'Percentage discount cannot exceed 100' });
  }
  if (v.admission_date && v.installments) {
    v.installments.forEach((item, index) => {
      if (item.due_date < v.admission_date!) {
        ctx.addIssue({ code: 'custom', path: ['installments', index, 'due_date'], message: 'Installment due_date cannot precede admission_date' });
      }
    });
  }
});

export type CreateAdmissionInput = z.infer<typeof createAdmissionSchema>;
export type ListEnrollmentsQuery = z.infer<typeof listEnrollmentsQuerySchema>;
export type BatchAssignmentInput = z.infer<typeof batchAssignmentSchema>;
export type EnrollmentStatusInput = z.infer<typeof enrollmentStatusSchema>;
