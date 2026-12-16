import { z } from 'zod';

const uuid = z.uuid('Invalid ID');

export const feeAgreementParamsSchema = z.object({ instituteId: uuid, agreementId: uuid });
export const enrollmentFeeParamsSchema = z.object({ instituteId: uuid, enrollmentId: uuid });
export const feeAgreementQuerySchema = z.object({
  student_id: uuid.optional(),
  enrollment_id: uuid.optional(),
  branch_id: uuid.optional(),
  due_status: z.enum(['upcoming', 'due_today', 'overdue']).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
  offset: z.coerce.number().int().min(0).default(0),
});

export type FeeAgreementQuery = z.infer<typeof feeAgreementQuerySchema>;
