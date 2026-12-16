import { z } from 'zod';

const uuid = z.uuid('Invalid ID');
const money = z.coerce.number().finite().positive().refine((value) => Math.round(value * 100) === value * 100, 'Amount must have at most two decimal places');
const isoDate = z.string().date();

export const paymentParamsSchema = z.object({ instituteId: uuid, paymentId: uuid });
export const receiptParamsSchema = z.object({ instituteId: uuid, receiptId: uuid });
export const agreementPaymentParamsSchema = z.object({ instituteId: uuid, agreementId: uuid });
export const paymentQuerySchema = z.object({ student_id: uuid.optional(), enrollment_id: uuid.optional(), agreement_id: uuid.optional(), branch_id: uuid.optional(), status: z.enum(['pending', 'recorded', 'failed', 'voided']).optional(), from: isoDate.optional(), to: isoDate.optional(), limit: z.coerce.number().int().min(1).max(100).default(50), offset: z.coerce.number().int().min(0).default(0) }).refine((v) => !v.from || !v.to || v.from <= v.to, { message: 'from must not be after to' });
export const collectionReportQuerySchema = z.object({ branch_id: uuid.optional(), from: isoDate.optional(), to: isoDate.optional() }).refine((v) => !v.from || !v.to || v.from <= v.to, { message: 'from must not be after to' });
export const receiptQuerySchema = z.object({ student_id: uuid.optional(), enrollment_id: uuid.optional(), agreement_id: uuid.optional(), payment_id: uuid.optional(), limit: z.coerce.number().int().min(1).max(100).default(50), offset: z.coerce.number().int().min(0).default(0) });

export const createPaymentSchema = z.object({
  branch_id: uuid,
  amount: money,
  payment_method: z.enum(['cash', 'upi', 'bank_transfer', 'cheque', 'card', 'other']),
  payment_date: isoDate.optional(),
  transaction_reference: z.string().trim().max(200).nullable().optional(),
  payment_details: z.record(z.string(), z.unknown()).default({}),
  notes: z.string().trim().max(2000).nullable().optional(),
  idempotency_key: z.string().trim().min(8).max(160),
  status: z.enum(['pending', 'recorded']).default('recorded'),
}).strict();

export const manualAllocationSchema = z.object({
  allocations: z.array(z.object({ installment_id: uuid, amount: money, reason: z.string().trim().max(500).nullable().optional() }).strict()).min(1),
}).strict();

export type CreatePaymentInput = z.infer<typeof createPaymentSchema>;
export type PaymentQuery = z.infer<typeof paymentQuerySchema>;
export type ReceiptQuery = z.infer<typeof receiptQuerySchema>;
export type ManualAllocationInput = z.infer<typeof manualAllocationSchema>;
