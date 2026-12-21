import { adminDb } from '../../../config/db.js';
import { AppError } from '../../../middleware/error.middleware.js';
import { listAgreementsForStudent } from '../../students/fees/fees.repository.js';

const fail = () => new AppError(500, 'STUDENT_FEES_LOOKUP_FAILED', 'Unable to load student financial records');

export async function loadStudentFeeRecords(instituteId: string, studentId: string) {
  const db = adminDb();
  const [agreements, instituteResult] = await Promise.all([
    listAgreementsForStudent(instituteId, studentId),
    db.from('institutes').select('currency').eq('id', instituteId).maybeSingle(),
  ]);
  if (instituteResult.error || !instituteResult.data) throw fail();
  const agreementIds = agreements.map((agreement) => String((agreement as Record<string, unknown>).id));
  if (!agreementIds.length) return { agreements, payments: [], allocations: [], receipts: [], adjustments: [], refunds: [], currency: instituteResult.data.currency };

  const paymentsResult = await db.from('student_fee_payments').select('id,fee_agreement_id,payment_code,amount,payment_method,payment_date,status,recorded_at').eq('institute_id', instituteId).in('fee_agreement_id', agreementIds).order('payment_date', { ascending: false }).order('recorded_at', { ascending: false });
  if (paymentsResult.error) throw fail();
  const paymentIds = (paymentsResult.data ?? []).map((row) => row.id);
  const [allocationsResult, receiptsResult, adjustmentsResult, refundsResult] = await Promise.all([
    db.from('student_fee_payment_allocations').select('id,fee_agreement_id,payment_id,installment_id,amount,entry_type,created_at').eq('institute_id', instituteId).in('fee_agreement_id', agreementIds).order('created_at', { ascending: true }),
    paymentIds.length ? db.from('student_fee_receipts').select('id,payment_id,receipt_number,receipt_data,issued_at,voided_at').eq('institute_id', instituteId).in('payment_id', paymentIds) : Promise.resolve({ data: [], error: null }),
    db.from('student_fee_adjustments').select('id,fee_agreement_id,adjustment_type,direction,amount,effective_date,created_at,reverses_adjustment_id').eq('institute_id', instituteId).in('fee_agreement_id', agreementIds).order('effective_date', { ascending: false }).order('created_at', { ascending: false }),
    db.from('student_fee_refunds').select('id,fee_agreement_id,payment_id,refund_code,amount,refund_method,refund_date,created_at').eq('institute_id', instituteId).in('fee_agreement_id', agreementIds).order('refund_date', { ascending: false }).order('created_at', { ascending: false }),
  ]);
  for (const result of [allocationsResult, receiptsResult, adjustmentsResult, refundsResult]) if (result.error) throw fail();
  return {
    agreements,
    payments: paymentsResult.data ?? [],
    allocations: allocationsResult.data ?? [],
    receipts: receiptsResult.data ?? [],
    adjustments: adjustmentsResult.data ?? [],
    refunds: refundsResult.data ?? [],
    currency: instituteResult.data.currency,
  };
}
