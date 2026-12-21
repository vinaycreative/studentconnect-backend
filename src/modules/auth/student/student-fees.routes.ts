import { Router } from 'express';
import { z } from 'zod';
import { AppError } from '../../../middleware/error.middleware.js';
import { requireStudentFeesContext } from '../../../middleware/student-institute-context.middleware.js';
import { loadStudentFeeRecords } from './student-fees.repository.js';

const dateSchema = z.iso.date();
const baseQuery = { from_date: dateSchema.optional(), to_date: dateSchema.optional(), course_id: z.uuid().optional() };
const pagination = { limit: z.coerce.number().int().min(1).max(100).default(50), offset: z.coerce.number().int().min(0).default(0) };
const dateRange = (value: { from_date?: string; to_date?: string }) => !value.from_date || !value.to_date || value.from_date <= value.to_date;
const dateRangeOptions = { message: 'from_date must be on or before to_date', path: ['to_date'] };
const listQuery = z.object(pagination).strict();
const installmentQuery = z.object({ ...baseQuery, fee_agreement_id: z.uuid().optional(), status: z.enum(['upcoming', 'due_today', 'overdue', 'paid', 'partially_paid', 'unpaid']).optional(), ...pagination }).strict().refine(dateRange, dateRangeOptions);
const paymentQuery = z.object({ ...baseQuery, fee_agreement_id: z.uuid().optional(), status: z.enum(['pending', 'recorded', 'failed', 'voided']).optional(), ...pagination }).strict().refine(dateRange, dateRangeOptions);
const adjustmentQuery = z.object({ ...baseQuery, fee_agreement_id: z.uuid().optional(), ...pagination }).strict().refine(dateRange, dateRangeOptions);
const refundQuery = z.object({ ...baseQuery, fee_agreement_id: z.uuid().optional(), ...pagination }).strict().refine(dateRange, dateRangeOptions);

type FeeAgreement = Record<string, unknown> & {
  id: string;
  currency: string;
  base_amount: string;
  discount_amount: string;
  scholarship_amount: string;
  agreed_amount: string;
  effective_amount: string;
  additional_charges: unknown;
  installments: Array<Record<string, unknown>>;
  financial_summary: Record<string, unknown>;
  enrollment: { id: string; enrollment_code: string; status: string; course: { id: string; code: string; name: string } | null; branch: { id: string; code: string; name: string } | null };
};

const amount = (value: unknown) => Number(value ?? 0);
const money = (value: number) => value.toFixed(2);
const safeCharges = (value: unknown) => Array.isArray(value)
  ? value.flatMap((item) => item && typeof item === 'object' && 'amount' in item ? [{ name: 'name' in item && typeof item.name === 'string' ? item.name : null, amount: money(amount(item.amount)) }] : [])
  : [];
const safeReceiptSnapshot = (value: unknown) => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const snapshot = value as Record<string, unknown>;
  const select = (source: unknown, keys: string[]) => {
    if (!source || typeof source !== 'object' || Array.isArray(source)) return null;
    const row = source as Record<string, unknown>;
    return Object.fromEntries(keys.filter((key) => key in row).map((key) => [key, row[key]]));
  };
  const branding = select((snapshot.institute as Record<string, unknown> | undefined)?.branding, ['logo_url']);
  return {
    institute: { ...select(snapshot.institute, ['id', 'name', 'code']), branding },
    branch: select(snapshot.branch, ['id', 'name', 'code']),
    student: select(snapshot.student, ['id', 'code', 'name']),
    enrollment: select(snapshot.enrollment, ['id', 'code', 'course_id', 'course_name']),
    payment: select(snapshot.payment, ['id', 'code', 'amount', 'method', 'payment_date', 'currency']),
  };
};
const safeAgreement = (agreement: FeeAgreement) => {
  const paid = amount(agreement.financial_summary.net_collections);
  const outstanding = amount(agreement.financial_summary.outstanding_balance);
  const overdue = amount(agreement.financial_summary.overdue_amount);
  const agreementStatus = outstanding <= 0 ? 'paid' : overdue > 0 ? 'overdue' : paid > 0 ? 'partially_paid' : 'unpaid';
  const installments = agreement.installments.map((installment) => ({
    id: installment.id,
    installment_number: installment.installment_number,
    name: installment.name,
    amount: installment.amount,
    due_date: installment.due_date,
    paid_amount: installment.allocated_amount,
    remaining_amount: installment.outstanding_amount,
    payment_status: installment.payment_status,
    due_status: installment.due_status,
    schedule_status: installment.superseded_at ? 'superseded' : 'effective',
  }));
  return {
    id: agreement.id,
    currency: agreement.currency,
    base_amount: agreement.base_amount,
    discount_type: agreement.discount_type,
    discount_value: agreement.discount_value,
    discount_amount: agreement.discount_amount,
    scholarship_amount: agreement.scholarship_amount,
    additional_charges: safeCharges(agreement.additional_charges),
    agreed_amount: agreement.agreed_amount,
    effective_adjustment_amount: agreement.financial_summary.adjustment_net_amount,
    effective_amount: agreement.effective_amount,
    agreement_status: agreementStatus,
    agreed_at: agreement.agreed_at,
    enrollment: agreement.enrollment,
    financial_summary: {
      paid_amount: agreement.financial_summary.net_collections,
      outstanding_balance: agreement.financial_summary.outstanding_balance,
      overdue_amount: agreement.financial_summary.overdue_amount,
      unallocated_credit: agreement.financial_summary.unallocated_credit,
      next_due_date: agreement.financial_summary.next_due_date,
    },
    installments,
  };
};

const paginated = <T,>(rows: T[], limit: number, offset: number) => ({ rows: rows.slice(offset, offset + limit), total: rows.length });
const inDateRange = (value: string, range: { from_date?: string; to_date?: string }) => (!range.from_date || value >= range.from_date) && (!range.to_date || value <= range.to_date);

export const createStudentFeesRouter = (): Router => {
  const router = Router();

  router.get('/institutes/:instituteId/fee-summary', requireStudentFeesContext, async (req, res) => {
    const context = req.studentInstituteContext!;
    const records = await loadStudentFeeRecords(context.instituteId, context.studentId);
    const agreements = records.agreements as unknown as FeeAgreement[];
    const currencies = [...new Set(agreements.map((row) => row.currency))];
    const courseGroups = new Map<string, { course: NonNullable<FeeAgreement['enrollment']['course']>; currency: string; agreed: number; effective: number; adjustment: number; paid: number; outstanding: number; overdue: number; upcomingAmount: number; upcomingDate: string | null }>();
    let upcomingAmount = 0;
    let upcomingDate: string | null = null;
    for (const agreement of agreements) {
      const course = agreement.enrollment.course;
      if (!course) continue;
      const key = `${course.id}:${agreement.currency}`;
      const group = courseGroups.get(key) ?? { course, currency: agreement.currency, agreed: 0, effective: 0, adjustment: 0, paid: 0, outstanding: 0, overdue: 0, upcomingAmount: 0, upcomingDate: null };
      group.agreed += amount(agreement.agreed_amount);
      group.effective += amount(agreement.effective_amount);
      group.adjustment += amount(agreement.financial_summary.adjustment_net_amount);
      group.paid += amount(agreement.financial_summary.net_collections);
      group.outstanding += amount(agreement.financial_summary.outstanding_balance);
      group.overdue += amount(agreement.financial_summary.overdue_amount);
      const nextInstallment = agreement.installments.filter((row) => !row.superseded_at && amount(row.outstanding_amount) > 0 && row.due_status !== 'overdue').sort((a, b) => String(a.due_date).localeCompare(String(b.due_date)))[0];
      if (nextInstallment) {
        const nextDate = String(nextInstallment.due_date);
        if (!group.upcomingDate || nextDate < group.upcomingDate) { group.upcomingDate = nextDate; group.upcomingAmount = amount(nextInstallment.outstanding_amount); }
        else if (nextDate === group.upcomingDate) group.upcomingAmount += amount(nextInstallment.outstanding_amount);
        if (!upcomingDate || nextDate < upcomingDate) { upcomingDate = nextDate; upcomingAmount = amount(nextInstallment.outstanding_amount); }
        else if (nextDate === upcomingDate) upcomingAmount += amount(nextInstallment.outstanding_amount);
      }
      courseGroups.set(key, group);
    }
    const total = (field: 'effective_amount' | 'financial_summary.net_collections' | 'financial_summary.outstanding_balance' | 'financial_summary.overdue_amount') => agreements.reduce((sum, agreement) => {
      const value = field.startsWith('financial_summary.') ? agreement.financial_summary[field.slice('financial_summary.'.length)] : agreement[field];
      return sum + amount(value);
    }, 0);
    res.json({ data: {
      currency: currencies.length === 1 ? currencies[0] : currencies.length ? 'MULTI' : records.currency,
      total_agreed_fees: money(agreements.reduce((sum, agreement) => sum + amount(agreement.agreed_amount), 0)),
      effective_fee_amount: money(total('effective_amount')),
      total_paid_amount: money(total('financial_summary.net_collections')),
      outstanding_balance: money(total('financial_summary.outstanding_balance')),
      overdue_amount: money(total('financial_summary.overdue_amount')),
      upcoming_installment_amount: money(upcomingAmount),
      upcoming_installment_due_date: upcomingDate,
      course_summaries: [...courseGroups.values()].map((row) => ({ course: row.course, currency: row.currency, total_agreed_fees: money(row.agreed), effective_fee_amount: money(row.effective), effective_adjustment_amount: money(row.adjustment), total_paid_amount: money(row.paid), outstanding_balance: money(row.outstanding), overdue_amount: money(row.overdue), upcoming_installment_amount: money(row.upcomingAmount), upcoming_installment_due_date: row.upcomingDate })),
    } });
  });

  router.get('/institutes/:instituteId/fee-agreements', requireStudentFeesContext, async (req, res) => {
    const query = listQuery.parse(req.query);
    const context = req.studentInstituteContext!;
    const agreements = (await loadStudentFeeRecords(context.instituteId, context.studentId)).agreements as unknown as FeeAgreement[];
    const page = paginated(agreements.map(safeAgreement), query.limit, query.offset);
    res.json({ data: { agreements: page.rows }, pagination: { total: page.total, limit: query.limit, offset: query.offset } });
  });

  router.get('/institutes/:instituteId/fee-agreements/:agreementId', requireStudentFeesContext, async (req, res) => {
    const agreementId = z.uuid().parse(req.params.agreementId);
    const context = req.studentInstituteContext!;
    const agreements = (await loadStudentFeeRecords(context.instituteId, context.studentId)).agreements as unknown as FeeAgreement[];
    const agreement = agreements.find((row) => row.id === agreementId);
    if (!agreement) throw new AppError(404, 'STUDENT_FEE_AGREEMENT_NOT_FOUND', 'Fee agreement not found');
    res.json({ data: { agreement: safeAgreement(agreement) } });
  });

  router.get('/institutes/:instituteId/installments', requireStudentFeesContext, async (req, res) => {
    const query = installmentQuery.parse(req.query);
    const context = req.studentInstituteContext!;
    const records = await loadStudentFeeRecords(context.instituteId, context.studentId);
    const agreements = (records.agreements as unknown as FeeAgreement[]).filter((row) => (!query.course_id || row.enrollment.course?.id === query.course_id) && (!query.fee_agreement_id || row.id === query.fee_agreement_id));
    const all = agreements.flatMap((agreement) => safeAgreement(agreement).installments.map((installment) => ({ ...installment, fee_agreement: { id: agreement.id, currency: agreement.currency, course: agreement.enrollment.course } })))
      .filter((row) => (!query.from_date || String(row.due_date) >= query.from_date) && (!query.to_date || String(row.due_date) <= query.to_date))
      .filter((row) => !query.status || row.due_status === query.status || row.payment_status === query.status)
      .sort((a, b) => String(a.due_date).localeCompare(String(b.due_date)) || Number(a.installment_number) - Number(b.installment_number));
    const page = paginated(all, query.limit, query.offset);
    res.json({ data: { installments: page.rows }, pagination: { total: page.total, limit: query.limit, offset: query.offset } });
  });

  router.get('/institutes/:instituteId/payments', requireStudentFeesContext, async (req, res) => {
    const query = paymentQuery.parse(req.query);
    const context = req.studentInstituteContext!;
    const records = await loadStudentFeeRecords(context.instituteId, context.studentId);
    const agreements = records.agreements as unknown as FeeAgreement[];
    const byId = new Map(agreements.map((row) => [row.id, row]));
    const payments = records.payments.filter((row) => {
      const agreement = byId.get(row.fee_agreement_id);
      return agreement && (!query.course_id || agreement.enrollment.course?.id === query.course_id) && (!query.fee_agreement_id || row.fee_agreement_id === query.fee_agreement_id) && (!query.status || row.status === query.status) && inDateRange(row.payment_date, query);
    }).map((payment) => {
      const agreement = byId.get(payment.fee_agreement_id)!;
      const receipt = records.receipts.find((row) => row.payment_id === payment.id);
      const allocations = records.allocations.filter((row) => row.payment_id === payment.id).map((row) => ({ id: row.id, installment_id: row.installment_id, amount: money(amount(row.amount)), entry_type: row.entry_type, created_at: row.created_at }));
      return { id: payment.id, payment_code: payment.payment_code, amount: money(amount(payment.amount)), payment_method: payment.payment_method, payment_date: payment.payment_date, status: payment.status, fee_agreement: { id: agreement.id, currency: agreement.currency, course: agreement.enrollment.course }, allocations, receipt: receipt ? { receipt_number: receipt.receipt_number, status: receipt.voided_at ? 'voided' : 'issued', issued_at: receipt.issued_at } : null };
    });
    const page = paginated(payments, query.limit, query.offset);
    res.json({ data: { payments: page.rows }, pagination: { total: page.total, limit: query.limit, offset: query.offset } });
  });

  router.get('/institutes/:instituteId/receipts', requireStudentFeesContext, async (req, res) => {
    const query = listQuery.parse(req.query);
    const context = req.studentInstituteContext!;
    const records = await loadStudentFeeRecords(context.instituteId, context.studentId);
    const paymentMap = new Map(records.payments.map((row) => [row.id, row]));
    const agreementMap = new Map((records.agreements as unknown as FeeAgreement[]).map((row) => [row.id, row]));
    const receipts = records.receipts.map((receipt) => {
      const payment = paymentMap.get(receipt.payment_id)!;
      const agreement = agreementMap.get(payment.fee_agreement_id)!;
      return { id: receipt.id, receipt_number: receipt.receipt_number, status: receipt.voided_at ? 'voided' : 'issued', issued_at: receipt.issued_at, snapshot: safeReceiptSnapshot(receipt.receipt_data), payment: { id: payment.id, payment_code: payment.payment_code, payment_date: payment.payment_date, amount: money(amount(payment.amount)), payment_method: payment.payment_method }, fee_agreement: { id: agreement.id, currency: agreement.currency, course: agreement.enrollment.course } };
    }).filter((row) => row.payment);
    const page = paginated(receipts, query.limit, query.offset);
    res.json({ data: { receipts: page.rows }, pagination: { total: page.total, limit: query.limit, offset: query.offset } });
  });

  router.get('/institutes/:instituteId/receipts/:receiptId', requireStudentFeesContext, async (req, res) => {
    const receiptId = z.uuid().parse(req.params.receiptId);
    const context = req.studentInstituteContext!;
    const records = await loadStudentFeeRecords(context.instituteId, context.studentId);
    const receipt = records.receipts.find((row) => row.id === receiptId);
    if (!receipt) throw new AppError(404, 'STUDENT_RECEIPT_NOT_FOUND', 'Receipt not found');
    const payment = records.payments.find((row) => row.id === receipt.payment_id)!;
    const agreement = (records.agreements as unknown as FeeAgreement[]).find((row) => row.id === payment.fee_agreement_id)!;
    res.json({ data: { receipt: { id: receipt.id, receipt_number: receipt.receipt_number, status: receipt.voided_at ? 'voided' : 'issued', issued_at: receipt.issued_at, snapshot: safeReceiptSnapshot(receipt.receipt_data), payment: { id: payment.id, payment_code: payment.payment_code, payment_date: payment.payment_date, amount: money(amount(payment.amount)), payment_method: payment.payment_method }, fee_agreement: { id: agreement.id, currency: agreement.currency, course: agreement.enrollment.course } } } });
  });

  router.get('/institutes/:instituteId/adjustments', requireStudentFeesContext, async (req, res) => {
    const query = adjustmentQuery.parse(req.query);
    const context = req.studentInstituteContext!;
    const records = await loadStudentFeeRecords(context.instituteId, context.studentId);
    const byId = new Map((records.agreements as unknown as FeeAgreement[]).map((row) => [row.id, row]));
    const adjustments = records.adjustments.filter((row) => {
      const agreement = byId.get(row.fee_agreement_id);
      return agreement && (!query.course_id || agreement.enrollment.course?.id === query.course_id) && (!query.fee_agreement_id || row.fee_agreement_id === query.fee_agreement_id) && inDateRange(row.effective_date, query);
    }).map((row) => ({ id: row.id, adjustment_type: row.adjustment_type, direction: row.direction, amount: money(amount(row.amount)), effective_date: row.effective_date, reverses_adjustment_id: row.reverses_adjustment_id, fee_agreement: { id: row.fee_agreement_id, course: byId.get(row.fee_agreement_id)!.enrollment.course } }));
    const page = paginated(adjustments, query.limit, query.offset);
    res.json({ data: { adjustments: page.rows }, pagination: { total: page.total, limit: query.limit, offset: query.offset } });
  });

  router.get('/institutes/:instituteId/refunds', requireStudentFeesContext, async (req, res) => {
    const query = refundQuery.parse(req.query);
    const context = req.studentInstituteContext!;
    const records = await loadStudentFeeRecords(context.instituteId, context.studentId);
    const byId = new Map((records.agreements as unknown as FeeAgreement[]).map((row) => [row.id, row]));
    const refunds = records.refunds.filter((row) => {
      const agreement = byId.get(row.fee_agreement_id);
      return agreement && (!query.course_id || agreement.enrollment.course?.id === query.course_id) && (!query.fee_agreement_id || row.fee_agreement_id === query.fee_agreement_id) && inDateRange(row.refund_date, query);
    }).map((row) => ({ id: row.id, refund_code: row.refund_code, amount: money(amount(row.amount)), refund_method: row.refund_method, refund_date: row.refund_date, payment_id: row.payment_id, fee_agreement: { id: row.fee_agreement_id, course: byId.get(row.fee_agreement_id)!.enrollment.course } }));
    const page = paginated(refunds, query.limit, query.offset);
    res.json({ data: { refunds: page.rows }, pagination: { total: page.total, limit: query.limit, offset: query.offset } });
  });

  return router;
};

export const studentFeesRouter = createStudentFeesRouter();
