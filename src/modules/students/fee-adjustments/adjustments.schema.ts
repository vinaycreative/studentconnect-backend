import { z } from 'zod';

const uuid = z.uuid('Invalid ID');
const money = z.coerce.number().finite().positive().refine((v) => Math.round(v * 100) === v * 100, 'Amount must have at most two decimals');
const date = z.string().date();
const reason = z.string().trim().min(1).max(1000);
const installment = z.object({ amount: money, due_date: date, name: z.string().trim().max(120).nullable().optional() }).strict();

export const agreementParams = z.object({ instituteId: uuid, agreementId: uuid });
export const paymentParams = z.object({ instituteId: uuid, paymentId: uuid });
export const allocationParams = z.object({ instituteId: uuid, allocationId: uuid });
export const adjustmentParams = z.object({ instituteId: uuid, adjustmentId: uuid });
export const adjustmentInput = z.object({ adjustment_type: z.enum(['additional_charge','discount','scholarship','concession','correction','other']), direction: z.enum(['increase','decrease']), amount: money, reason, effective_date: date.optional(), idempotency_key: z.string().trim().min(8).max(160), reverses_adjustment_id: uuid.nullable().optional(), installments: z.array(installment).min(1).nullable().optional() }).strict();
export const rescheduleInput = z.object({ installments: z.array(installment).min(1), reason }).strict();
export const refundInput = z.object({ branch_id: uuid, amount: money, refund_method: z.enum(['cash','upi','bank_transfer','cheque','card','other']), refund_date: date.optional(), transaction_reference: z.string().trim().max(200).nullable().optional(), reason, idempotency_key: z.string().trim().min(8).max(160) }).strict();
export const voidInput = z.object({ reason }).strict();
export const allocationReverseInput = z.object({ amount: money, reason }).strict();
export const adjustmentQuery = z.object({ student_id: uuid.optional(), enrollment_id: uuid.optional(), fee_agreement_id: uuid.optional(), limit: z.coerce.number().int().min(1).max(100).default(50), offset: z.coerce.number().int().min(0).default(0) });
export const refundQuery = z.object({ student_id: uuid.optional(), enrollment_id: uuid.optional(), payment_id: uuid.optional(), fee_agreement_id: uuid.optional(), limit: z.coerce.number().int().min(1).max(100).default(50), offset: z.coerce.number().int().min(0).default(0) });

export type AdjustmentInput = z.infer<typeof adjustmentInput>;
export type RescheduleInput = z.infer<typeof rescheduleInput>;
export type RefundInput = z.infer<typeof refundInput>;
export type AllocationReverseInput = z.infer<typeof allocationReverseInput>;
export type AdjustmentQuery = z.infer<typeof adjustmentQuery>;
export type RefundQuery = z.infer<typeof refundQuery>;
