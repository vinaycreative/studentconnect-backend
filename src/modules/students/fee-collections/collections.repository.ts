import { userDb } from '../../../config/db.js';
import { AppError } from '../../../middleware/error.middleware.js';
import type { CreatePaymentInput, ManualAllocationInput, PaymentQuery, ReceiptQuery } from './collections.schema.js';

type PaymentRow = { id: string; amount: string | number; status: string; payment_method: string };
type AllocationRow = { amount: string | number; entry_type: string };

const dbFor = (token: string) => userDb(token);
const mapError = (error: { message?: string; code?: string }): never => {
  const message = error.message ?? '';
  const mappings: Array<[string, number, string, string]> = [
    ['IDEMPOTENCY_KEY_REUSE', 409, 'IDEMPOTENCY_KEY_REUSE', 'The idempotency key was already used with different payment details'],
    ['IDEMPOTENCY_KEY_REQUIRED', 400, 'IDEMPOTENCY_KEY_REQUIRED', 'An idempotency key is required'],
    ['FEE_AGREEMENT_NOT_FOUND', 404, 'FEE_AGREEMENT_NOT_FOUND', 'Fee agreement not found'],
    ['PAYMENT_NOT_FOUND', 404, 'PAYMENT_NOT_FOUND', 'Payment not found'],
    ['INSTALLMENT_NOT_FOUND', 404, 'INSTALLMENT_NOT_FOUND', 'Installment not found'],
    ['STUDENT_ACCESS_DENIED', 403, 'STUDENT_ACCESS_DENIED', 'You do not have permission to manage this collection'],
    ['BRANCH_ACCESS_DENIED', 403, 'BRANCH_ACCESS_DENIED', 'You do not have access to this collection branch'],
    ['BRANCH_NOT_ACTIVE', 409, 'BRANCH_NOT_ACTIVE', 'The collection branch is not active'],
    ['PAYMENT_NOT_CONFIRMED', 409, 'PAYMENT_NOT_CONFIRMED', 'Only confirmed payments can be allocated or receipted'],
    ['PAYMENT_NOT_CONFIRMABLE', 409, 'PAYMENT_NOT_CONFIRMABLE', 'This payment cannot be confirmed'],
    ['INVALID_PAYMENT_AMOUNT', 400, 'INVALID_PAYMENT_AMOUNT', 'Payment amount must be positive with at most two decimals'],
    ['INVALID_PAYMENT_STATUS', 400, 'INVALID_PAYMENT_STATUS', 'Invalid payment status'],
    ['PAYMENT_OVERALLOCATED', 409, 'PAYMENT_OVERALLOCATED', 'Allocation exceeds the available payment amount'],
    ['INSTALLMENT_OVERALLOCATED', 409, 'INSTALLMENT_OVERALLOCATED', 'Allocation exceeds the installment balance'],
  ];
  const found = mappings.find(([key]) => message.includes(key));
  if (found) throw new AppError(found[1], found[2], found[3]);
  if (error.code === '23505') throw new AppError(409, 'DUPLICATE_RESOURCE', 'The financial record already exists');
  throw new AppError(400, 'FEE_COLLECTION_OPERATION_FAILED', 'Unable to complete the fee collection operation');
};

export async function recordPaymentWithBranch(token: string, instituteId: string, agreementId: string, branchId: string, input: CreatePaymentInput) {
  const { data, error } = await dbFor(token).rpc('record_student_fee_payment' as never, { p_institute_id: instituteId, p_fee_agreement_id: agreementId, p_branch_id: branchId, p_amount: input.amount, p_payment_method: input.payment_method, p_payment_date: input.payment_date ?? undefined, p_transaction_reference: input.transaction_reference ?? null, p_payment_details: input.payment_details, p_notes: input.notes ?? null, p_idempotency_key: input.idempotency_key, p_status: input.status } as never);
  if (error) mapError(error);
  return data;
}

export async function confirmPayment(token: string, instituteId: string, paymentId: string) {
  const { data, error } = await dbFor(token).rpc('confirm_student_fee_payment' as never, { p_institute_id: instituteId, p_payment_id: paymentId } as never);
  if (error) mapError(error);
  return data;
}

export async function allocatePayment(token: string, instituteId: string, paymentId: string, input: ManualAllocationInput) {
  const { data, error } = await dbFor(token).rpc('allocate_student_fee_payment' as never, { p_institute_id: instituteId, p_payment_id: paymentId, p_allocations: input.allocations } as never);
  if (error) mapError(error);
  return data;
}

async function resolveAgreementIdsForScope(
  token: string,
  instituteId: string,
  scope: { student_id?: string; enrollment_id?: string; agreement_id?: string },
): Promise<string[] | null> {
  if (!scope.student_id && !scope.enrollment_id) {
    return scope.agreement_id ? [scope.agreement_id] : null;
  }
  let query = dbFor(token)
    .from('student_fee_agreements')
    .select('id,student_enrollments!inner(student_id)')
    .eq('institute_id', instituteId);
  if (scope.agreement_id) query = query.eq('id', scope.agreement_id);
  if (scope.enrollment_id) query = query.eq('enrollment_id', scope.enrollment_id);
  if (scope.student_id) query = query.eq('student_enrollments.student_id', scope.student_id);
  const { data, error } = await query;
  if (error) throw error;
  return (data ?? []).map((row) => row.id);
}

export async function listPayments(token: string, instituteId: string, query: PaymentQuery) {
  const db = dbFor(token);
  const scopedAgreementIds = await resolveAgreementIdsForScope(token, instituteId, {
    student_id: query.student_id,
    enrollment_id: query.enrollment_id,
    agreement_id: query.agreement_id,
  });
  if (scopedAgreementIds && scopedAgreementIds.length === 0) {
    return { payments: [], total: 0 };
  }

  let request = db.from('student_fee_payments').select('*', { count: 'exact' }).eq('institute_id', instituteId).order('payment_date', { ascending: false }).order('recorded_at', { ascending: false }).order('id', { ascending: true }).range(query.offset, query.offset + query.limit - 1);
  if (scopedAgreementIds) request = request.in('fee_agreement_id', scopedAgreementIds);
  if (query.branch_id) request = request.eq('branch_id', query.branch_id);
  if (query.status) request = request.eq('status', query.status);
  if (query.from) request = request.gte('payment_date', query.from);
  if (query.to) request = request.lte('payment_date', query.to);
  const { data, count, error } = await request;
  if (error) throw error;
  const rows = data ?? [];
  if (rows.length === 0) return { payments: [], total: count ?? 0 };

  const paymentIds = rows.map((p) => p.id);
  const agreementIds = [...new Set(rows.map((p) => p.fee_agreement_id))];
  const [allocationsRes, receiptsRes, agreementsRes] = await Promise.all([
    db.from('student_fee_payment_allocations').select('*').eq('institute_id', instituteId).in('payment_id', paymentIds).order('created_at'),
    db.from('student_fee_receipts').select('id,payment_id,receipt_number,issued_at,voided_at').eq('institute_id', instituteId).in('payment_id', paymentIds).is('voided_at', null),
    db.from('student_fee_agreements').select('id,enrollment_id,currency').eq('institute_id', instituteId).in('id', agreementIds),
  ]);
  for (const res of [allocationsRes, receiptsRes, agreementsRes]) if (res.error) throw res.error;

  const allocMap = new Map<string, typeof allocationsRes.data>();
  for (const a of allocationsRes.data ?? []) {
    allocMap.set(a.payment_id, [...(allocMap.get(a.payment_id) ?? []), a]);
  }
  const receiptMap = new Map((receiptsRes.data ?? []).map((r) => [r.payment_id, r]));
  const agreementMap = new Map((agreementsRes.data ?? []).map((a) => [a.id, a]));

  return {
    payments: rows.map((p) => ({
      ...p,
      enrollment_id: agreementMap.get(p.fee_agreement_id)?.enrollment_id ?? null,
      allocations: allocMap.get(p.id) ?? [],
      receipt: receiptMap.get(p.id) ?? null,
    })),
    total: count ?? 0,
  };
}

export async function getPayment(token: string, instituteId: string, paymentId: string) {
  const db = dbFor(token);
  const payment = await db.from('student_fee_payments').select('*').eq('institute_id', instituteId).eq('id', paymentId).maybeSingle();
  if (payment.error) throw payment.error;
  if (!payment.data) return null;
  const [allocations, receipt] = await Promise.all([
    db.from('student_fee_payment_allocations').select('*').eq('institute_id', instituteId).eq('payment_id', paymentId).order('created_at'),
    db.from('student_fee_receipts').select('*').eq('institute_id', instituteId).eq('payment_id', paymentId).is('voided_at', null).maybeSingle(),
  ]);
  if (allocations.error) throw allocations.error;
  if (receipt.error) throw receipt.error;
  return { ...payment.data, allocations: allocations.data ?? [], receipt: receipt.data ?? null };
}

export async function listReceipts(token: string, instituteId: string, query: ReceiptQuery) {
  const db = dbFor(token);
  let scopedPaymentIds: string[] | null = query.payment_id ? [query.payment_id] : null;
  if (query.student_id || query.enrollment_id || query.agreement_id) {
    const agreementIds = await resolveAgreementIdsForScope(token, instituteId, {
      student_id: query.student_id,
      enrollment_id: query.enrollment_id,
      agreement_id: query.agreement_id,
    });
    if (agreementIds && agreementIds.length === 0) return { receipts: [], total: 0 };
    let paymentQuery = db.from('student_fee_payments').select('id').eq('institute_id', instituteId);
    if (agreementIds) paymentQuery = paymentQuery.in('fee_agreement_id', agreementIds);
    if (query.payment_id) paymentQuery = paymentQuery.eq('id', query.payment_id);
    const { data: payRows, error: payErr } = await paymentQuery;
    if (payErr) throw payErr;
    scopedPaymentIds = (payRows ?? []).map((p) => p.id);
    if (scopedPaymentIds.length === 0) return { receipts: [], total: 0 };
  }

  let request = db.from('student_fee_receipts').select('*', { count: 'exact' }).eq('institute_id', instituteId).order('issued_at', { ascending: false }).range(query.offset, query.offset + query.limit - 1);
  if (scopedPaymentIds) request = request.in('payment_id', scopedPaymentIds);
  const { data, count, error } = await request;
  if (error) throw error;
  return { receipts: data ?? [], total: count ?? 0 };
}

export async function getReceipt(token: string, instituteId: string, receiptId: string) {
  const { data, error } = await dbFor(token).from('student_fee_receipts').select('*').eq('institute_id', instituteId).eq('id', receiptId).maybeSingle();
  if (error) throw error;
  return data;
}

export async function getReceiptByPayment(token: string, instituteId: string, paymentId: string) {
  const { data, error } = await dbFor(token).from('student_fee_receipts').select('*').eq('institute_id', instituteId).eq('payment_id', paymentId).is('voided_at', null).maybeSingle();
  if (error) throw error;
  return data;
}

export async function collectionReport(token: string, instituteId: string, query: Pick<PaymentQuery, 'branch_id' | 'from' | 'to'>) {
  let request = dbFor(token).from('student_fee_payments').select('id,fee_agreement_id,branch_id,amount,status,payment_method,payment_date').eq('institute_id', instituteId);
  if (query.branch_id) request = request.eq('branch_id', query.branch_id);
  if (query.from) request = request.gte('payment_date', query.from);
  if (query.to) request = request.lte('payment_date', query.to);
  const payments = await request;
  if (payments.error) throw payments.error;
  const rows = (payments.data ?? []) as unknown as PaymentRow[];
  const confirmed = rows.filter((p) => p.status === 'recorded');
  const paymentIds = confirmed.map((p) => p.id);
  const allocations = paymentIds.length ? await dbFor(token).from('student_fee_payment_allocations').select('payment_id,amount,entry_type').eq('institute_id', instituteId).in('payment_id', paymentIds) : { data: [], error: null };
  if (allocations.error) throw allocations.error;
  const gross = confirmed.reduce((sum, p) => sum + Number(p.amount), 0);
  const allocated = ((allocations.data ?? []) as unknown as AllocationRow[]).reduce((sum, a) => sum + (a.entry_type === 'allocation' ? Number(a.amount) : -Number(a.amount)), 0);
  const byMethod = Object.fromEntries([...new Set(confirmed.map((p) => p.payment_method))].map((method) => [method, confirmed.filter((p) => p.payment_method === method).reduce((sum, p) => sum + Number(p.amount), 0).toFixed(2)]));
  return { from: query.from ?? null, to: query.to ?? null, gross_collections: gross.toFixed(2), confirmed_payment_count: confirmed.length, allocated_amount: allocated.toFixed(2), unallocated_credit: (gross - allocated).toFixed(2), by_payment_method: byMethod };
}
