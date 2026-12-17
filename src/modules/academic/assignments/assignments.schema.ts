import { z } from 'zod';

const text = z.string().trim().min(1).max(4000);
const uuid = z.uuid();
export const assignmentParamsSchema = z.object({ instituteId: uuid, assignmentId: uuid });
export const submissionParamsSchema = assignmentParamsSchema.extend({ submissionId: uuid });
export const studentAssignmentParamsSchema = z.object({ instituteId: uuid, studentId: uuid });
export const listAssignmentsSchema = z.object({
  status: z.enum(['draft','published','closed','cancelled','archived']).optional(),
  subject_id: uuid.optional(), batch_id: uuid.optional(), enrollment_id: uuid.optional(), search: z.string().trim().max(100).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50), offset: z.coerce.number().int().min(0).default(0),
});
const attachment = z.object({ file_id: uuid, name: z.string().trim().min(1).max(200) }).strict();
export const createAssignmentSchema = z.object({
  title: z.string().trim().min(1).max(200), description: z.string().trim().max(4000).nullable().optional(),
  attachments: z.array(attachment).max(20).default([]), submission_mode: z.enum(['online','offline','either']),
  subject_id: uuid.nullable().optional(), max_marks: z.number().positive().max(999999.99).nullable().optional(), due_at: z.iso.datetime({ offset: true }).nullable().optional(),
}).strict();
export const updateAssignmentSchema = z.object({
  title: z.string().trim().min(1).max(200).optional(), description: z.string().trim().max(4000).nullable().optional(),
  attachments: z.array(attachment).max(20).optional(), submission_mode: z.enum(['online','offline','either']).optional(),
  subject_id: uuid.nullable().optional(), max_marks: z.number().positive().max(999999.99).nullable().optional(), due_at: z.iso.datetime({ offset: true }).nullable().optional(),
}).strict().refine((value) => Object.keys(value).length > 0, 'At least one field is required');
export const setAssignmentTargetsSchema = z.object({ targets: z.array(z.union([z.object({ batch_id: uuid }).strict(),z.object({ enrollment_id: uuid }).strict()])).max(500) }).strict();
export const submitAssignmentSchema = z.object({ enrollment_id: uuid, submission_type: z.enum(['online','offline']), submission_text: z.string().trim().max(20000).nullable().optional(), attachments: z.array(attachment).max(20).default([]) }).strict();
export const evaluateSubmissionSchema = z.object({ marks_obtained: z.number().min(0).max(999999.99).nullable().optional(), feedback: text.nullable().optional(), return_to_student: z.boolean().default(false) }).strict();
export const studentAssignmentsQuerySchema = z.object({ limit: z.coerce.number().int().min(1).max(100).default(50), offset: z.coerce.number().int().min(0).default(0), status: z.enum(['published','closed']).optional() });
export type AssignmentFilters = z.infer<typeof listAssignmentsSchema>;
export type CreateAssignmentInput = z.infer<typeof createAssignmentSchema>;
export type UpdateAssignmentInput = z.infer<typeof updateAssignmentSchema>;
