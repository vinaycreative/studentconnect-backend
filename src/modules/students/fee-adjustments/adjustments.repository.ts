import { userDb } from '../../../config/db.js';
import { AppError } from '../../../middleware/error.middleware.js';
import type { AdjustmentInput, AdjustmentQuery, AllocationReverseInput, RefundInput, RefundQuery, RescheduleInput } from './adjustments.schema.js';

const mapError = (e: { code?: string; message?: string }): never => {
  const m = e.message ?? '';
  const map: Array<[string, number, string, string]> = [
    ['FEE_AGREEMENT_NOT_FOUND',404,'FEE_AGREEMENT_NOT_FOUND','Fee agreement not found'], ['PAYMENT_NOT_FOUND',404,'PAYMENT_NOT_FOUND','Payment not found'], ['ALLOCATION_NOT_FOUND',404,'ALLOCATION_NOT_FOUND','Allocation not found'], ['STUDENT_ACCESS_DENIED',403,'STUDENT_ACCESS_DENIED','You do not have permission to manage fee adjustments'], ['BRANCH_ACCESS_DENIED',403,'BRANCH_ACCESS_DENIED','You do not have access to this branch'], ['BRANCH_NOT_ACTIVE',409,'BRANCH_NOT_ACTIVE','The branch is not active'], ['IDEMPOTENCY_KEY_REQUIRED',400,'IDEMPOTENCY_KEY_REQUIRED','An idempotency key is required'], ['IDEMPOTENCY_KEY_REUSE',409,'IDEMPOTENCY_KEY_REUSE','The idempotency key was already used with different details'], ['INVALID_ADJUSTMENT',400,'INVALID_ADJUSTMENT','The fee adjustment is invalid'], ['INVALID_ADJUSTMENT_AMOUNT',400,'INVALID_ADJUSTMENT_AMOUNT','Adjustment amount must be positive with at most two decimals'], ['NEGATIVE_EFFECTIVE_FEE',409,'NEGATIVE_EFFECTIVE_FEE','The effective fee obligation cannot be negative'], ['INVALID_ADJUSTMENT_REVERSAL',409,'INVALID_ADJUSTMENT_REVERSAL','The adjustment reversal is invalid'], ['ADJUSTMENT_REVERSAL_EXCEEDS_ORIGINAL',409,'ADJUSTMENT_REVERSAL_EXCEEDS_ORIGINAL','The adjustment reversal exceeds the remaining original adjustment'], ['INVALID_INSTALLMENT',400,'INVALID_INSTALLMENT','Installment schedule is invalid'], ['INVALID_INSTALLMENT_SCHEDULE',400,'INVALID_INSTALLMENT_SCHEDULE','Installment schedule is invalid'], ['INSTALLMENTS_DO_NOT_RECONCILE',409,'INSTALLMENTS_DO_NOT_RECONCILE','Installments do not reconcile with the effective fee obligation'], ['INVALID_REFUND',400,'INVALID_REFUND','The refund is invalid'], ['PAYMENT_NOT_REFUNDABLE',409,'PAYMENT_NOT_REFUNDABLE','Only confirmed payments can be refunded'], ['REFUND_EXCEEDS_REMAINING',409,'REFUND_EXCEEDS_REMAINING','Refund exceeds the remaining refundable payment amount'], ['PAYMENT_HAS_REFUNDS',409,'PAYMENT_HAS_REFUNDS','A payment with refunds cannot be voided'], ['PAYMENT_NOT_VOIDABLE',409,'PAYMENT_NOT_VOIDABLE','This payment cannot be voided'], ['VOID_REASON_REQUIRED',400,'VOID_REASON_REQUIRED','A void reason is required'], ['ALLOCATION_REVERSAL_EXCEEDS_ORIGINAL',409,'ALLOCATION_REVERSAL_EXCEEDS_ORIGINAL','Allocation reversal exceeds the original allocation'], ['INVALID_ALLOCATION_REVERSAL',400,'INVALID_ALLOCATION_REVERSAL','Allocation reversal is invalid'],
  ];
  const found = map.find(([key]) => m.includes(key));
  if (found) throw new AppError(found[1], found[2], found[3]);
  if (e.code === '23505') throw new AppError(409, 'DUPLICATE_RESOURCE', 'The financial record already exists');
  throw new AppError(400, 'FEE_ADJUSTMENT_OPERATION_FAILED', 'Unable to complete the financial operation');
};
const rpc = async (token: string, name: string, args: Record<string, unknown>) => { const { data, error } = await userDb(token).rpc(name as never, args as never); if (error) mapError(error); return data; };

export const recordAdjustment = (t: string, i: string, a: string, v: AdjustmentInput) => rpc(t, 'record_student_fee_adjustment', { p_institute_id:i, p_fee_agreement_id:a, p_adjustment_type:v.adjustment_type, p_direction:v.direction, p_amount:v.amount, p_reason:v.reason, p_effective_date:v.effective_date, p_idempotency_key:v.idempotency_key, p_reverses_adjustment_id:v.reverses_adjustment_id ?? null, p_installments:v.installments ?? null });
export const reschedule = (t: string, i: string, a: string, v: RescheduleInput) => rpc(t, 'reschedule_student_fee_installments', { p_institute_id:i, p_fee_agreement_id:a, p_installments:v.installments, p_reason:v.reason });
export const recordRefund = (t: string, i: string, p: string, v: RefundInput) => rpc(t, 'record_student_fee_refund', { p_institute_id:i, p_payment_id:p, p_branch_id:v.branch_id, p_amount:v.amount, p_refund_method:v.refund_method, p_refund_date:v.refund_date, p_transaction_reference:v.transaction_reference ?? null, p_reason:v.reason, p_idempotency_key:v.idempotency_key });
export const voidPayment = (t: string, i: string, p: string, reason: string) => rpc(t, 'void_student_fee_payment', { p_institute_id:i, p_payment_id:p, p_reason:reason });
export const reverseAllocation = (t: string, i: string, a: string, v: AllocationReverseInput) => rpc(t, 'reverse_student_fee_allocation', { p_institute_id:i, p_allocation_id:a, p_amount:v.amount, p_reason:v.reason });
async function resolveAgreementIds(
  t: string,
  i: string,
  scope: { student_id?: string; enrollment_id?: string; fee_agreement_id?: string },
): Promise<string[] | null> {
  if (!scope.student_id && !scope.enrollment_id) {
    return scope.fee_agreement_id ? [scope.fee_agreement_id] : null;
  }
  let query = userDb(t)
    .from('student_fee_agreements')
    .select('id,student_enrollments!inner(student_id)')
    .eq('institute_id', i);
  if (scope.fee_agreement_id) query = query.eq('id', scope.fee_agreement_id);
  if (scope.enrollment_id) query = query.eq('enrollment_id', scope.enrollment_id);
  if (scope.student_id) query = query.eq('student_enrollments.student_id', scope.student_id);
  const { data, error } = await query;
  if (error) throw error;
  return (data ?? []).map((row) => row.id);
}

export async function listAdjustments(t: string, i: string, q: AdjustmentQuery) {
  const agreementIds = await resolveAgreementIds(t, i, q);
  if (agreementIds && agreementIds.length === 0) return { adjustments: [], total: 0 };
  let r = userDb(t).from('student_fee_adjustments').select('*',{count:'exact'}).eq('institute_id',i).order('created_at',{ascending:false}).range(q.offset,q.offset+q.limit-1);
  if (agreementIds) r = r.in('fee_agreement_id', agreementIds);
  const {data,count,error}=await r; if(error)throw error; return {adjustments:data??[],total:count??0};
}
export async function listRefunds(t: string, i: string, q: RefundQuery) {
  const agreementIds = await resolveAgreementIds(t, i, q);
  if (agreementIds && agreementIds.length === 0) return { refunds: [], total: 0 };
  let r = userDb(t).from('student_fee_refunds').select('*',{count:'exact'}).eq('institute_id',i).order('created_at',{ascending:false}).range(q.offset,q.offset+q.limit-1);
  if(q.payment_id)r=r.eq('payment_id',q.payment_id);
  if(agreementIds)r=r.in('fee_agreement_id',agreementIds);
  const {data,count,error}=await r; if(error)throw error; return {refunds:data??[],total:count??0};
}
