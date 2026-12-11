import { userDb } from '../../../config/db.js';
import { formatMoney } from '../../academic/academic.helper.js';
import type { FeeAgreementQuery } from './fees.schema.js';

const agreementFields = 'id,institute_id,enrollment_id,currency,base_amount,discount_type,discount_value,discount_amount,scholarship_amount,additional_charges,agreed_amount,discount_reason,notes,agreed_by,agreed_at,created_at,updated_at';
const installmentFields = 'id,fee_agreement_id,installment_number,name,amount,due_date,superseded_at,superseded_by,reschedule_reason,created_by,created_at,updated_at';

const asMoney = (value: unknown): string => formatMoney(value as number | string);
const today = (): string => new Date().toISOString().slice(0, 10);

function dueStatus(dueDate: string, now: string): 'upcoming' | 'due_today' | 'overdue' {
  if (dueDate < now) return 'overdue';
  if (dueDate === now) return 'due_today';
  return 'upcoming';
}

function normalizeInstallment(row: Record<string, unknown>, now = today(), allocated = 0) {
  const amount = Number(row.amount);
  const outstanding = Math.max(0, amount - allocated);
  return {
    ...row,
    amount: asMoney(row.amount),
    due_status: dueStatus(String(row.due_date), now),
    payment_status: outstanding === 0 ? 'paid' as const : allocated > 0 ? 'partially_paid' as const : 'unpaid' as const,
    allocated_amount: asMoney(allocated),
    outstanding_amount: asMoney(outstanding),
  };
}

function normalizeAgreement(row: Record<string, unknown>, effectiveAmount?: number) {
  return {
    ...row,
    base_amount: asMoney(row.base_amount),
    discount_value: asMoney(row.discount_value),
    discount_amount: asMoney(row.discount_amount),
    scholarship_amount: asMoney(row.scholarship_amount),
    agreed_amount: asMoney(row.agreed_amount),
    effective_amount: asMoney(effectiveAmount ?? Number(row.agreed_amount)),
  };
}

async function financialState(token: string, instituteId: string, agreementId: string) {
  const db = userDb(token);
  const [adjustments, payments, refunds, allocations] = await Promise.all([
    db.from('student_fee_adjustments').select('direction,amount').eq('institute_id', instituteId).eq('fee_agreement_id', agreementId),
    db.from('student_fee_payments').select('id,amount,status').eq('institute_id', instituteId).eq('fee_agreement_id', agreementId),
    db.from('student_fee_refunds').select('amount,payment_id').eq('institute_id', instituteId).eq('fee_agreement_id', agreementId),
    db.from('student_fee_payment_allocations').select('installment_id,amount,entry_type').eq('institute_id', instituteId).eq('fee_agreement_id', agreementId),
  ]);
  for (const result of [adjustments, payments, refunds, allocations]) if (result.error) throw result.error;
  const adjustmentRows = adjustments.data ?? [];
  const effectiveAdjustment = adjustmentRows.reduce((sum, row) => sum + (row.direction === 'increase' ? Number(row.amount) : -Number(row.amount)), 0);
  const paymentRows = payments.data ?? [];
  const confirmed = paymentRows.filter((row) => row.status === 'recorded');
  const paymentIds = new Set(confirmed.map((row) => row.id));
  const netCollections = confirmed.reduce((sum, row) => sum + Number(row.amount), 0) - (refunds.data ?? []).filter((row) => paymentIds.has(row.payment_id)).reduce((sum, row) => sum + Number(row.amount), 0);
  const netAllocations = (allocations.data ?? []).reduce((sum, row) => sum + (row.entry_type === 'allocation' ? Number(row.amount) : -Number(row.amount)), 0);
  const byInstallment = new Map<string, number>();
  for (const row of allocations.data ?? []) byInstallment.set(row.installment_id, (byInstallment.get(row.installment_id) ?? 0) + (row.entry_type === 'allocation' ? Number(row.amount) : -Number(row.amount)));
  return { effectiveAdjustment, netCollections, netAllocations, byInstallment };
}

export async function getAgreement(token: string, instituteId: string, enrollmentId: string) {
  const db = userDb(token);
  const { data, error } = await db.from('student_fee_agreements').select(agreementFields).eq('institute_id', instituteId).eq('enrollment_id', enrollmentId).maybeSingle();
  if (error) throw error;
  if (!data) return null;
  const state = await financialState(token, instituteId, data.id);
  const installments = await getInstallments(token, instituteId, data.id, state.byInstallment);
  return { ...normalizeAgreement(data as Record<string, unknown>, Number(data.agreed_amount) + state.effectiveAdjustment), installments, financial_summary: { net_collections: asMoney(state.netCollections), net_allocations: asMoney(state.netAllocations), unallocated_credit: asMoney(Math.max(0, state.netCollections - state.netAllocations)), outstanding_balance: asMoney(Math.max(0, Number(data.agreed_amount) + state.effectiveAdjustment - state.netCollections)) } };
}

export async function getAgreementById(token: string, instituteId: string, agreementId: string) {
  const db = userDb(token);
  const { data, error } = await db.from('student_fee_agreements').select(agreementFields).eq('institute_id', instituteId).eq('id', agreementId).maybeSingle();
  if (error) throw error;
  if (!data) return null;
  const state = await financialState(token, instituteId, agreementId);
  const installments = await getInstallments(token, instituteId, agreementId, state.byInstallment);
  return { ...normalizeAgreement(data as Record<string, unknown>, Number(data.agreed_amount) + state.effectiveAdjustment), installments, financial_summary: { net_collections: asMoney(state.netCollections), net_allocations: asMoney(state.netAllocations), unallocated_credit: asMoney(Math.max(0, state.netCollections - state.netAllocations)), outstanding_balance: asMoney(Math.max(0, Number(data.agreed_amount) + state.effectiveAdjustment - state.netCollections)) } };
}

export async function getInstallments(token: string, instituteId: string, agreementId: string, allocations = new Map<string, number>()) {
  const { data, error } = await userDb(token).from('student_fee_installments').select(installmentFields).eq('institute_id', instituteId).eq('fee_agreement_id', agreementId).order('installment_number', { ascending: true }).order('created_at', { ascending: true });
  if (error) throw error;
  return (data ?? []).map((row) => normalizeInstallment(row as Record<string, unknown>, today(), allocations.get(row.id) ?? 0));
}

export async function listAgreements(token: string, instituteId: string, query: FeeAgreementQuery) {
  const db = userDb(token);
  let dueAgreementIds: string[] | undefined;
  if (query.due_status) {
    const { data: dueRows, error: dueError } = await db.from('student_fee_installments').select('fee_agreement_id,due_date,superseded_at').eq('institute_id', instituteId).is('superseded_at', null);
    if (dueError) throw dueError;
    dueAgreementIds = [...new Set((dueRows ?? []).filter((row) => dueStatus(row.due_date, today()) === query.due_status).map((row) => row.fee_agreement_id))];
    if (dueAgreementIds.length === 0) return { agreements: [], total: 0 };
  }
  let request = db.from('student_fee_agreements').select(`${agreementFields},student_enrollments!inner(branch_id,status)`, { count: 'exact' }).eq('institute_id', instituteId).order('agreed_at', { ascending: false }).order('id', { ascending: true }).range(query.offset, query.offset + query.limit - 1);
  if (query.enrollment_id) request = request.eq('enrollment_id', query.enrollment_id);
  if (query.branch_id) request = request.eq('student_enrollments.branch_id', query.branch_id);
  if (dueAgreementIds) request = request.in('id', dueAgreementIds);
  const { data, count, error } = await request;
  if (error) throw error;
  const agreements = await Promise.all((data ?? []).map(async (row) => {
    const record = row as Record<string, unknown>;
    const state = await financialState(token, instituteId, String(record.id));
    const installments = await getInstallments(token, instituteId, String(record.id), state.byInstallment);
    const filtered = query.due_status ? installments.filter((item) => item.due_status === query.due_status && (item as unknown as Record<string, unknown>).superseded_at === null) : installments;
    return { ...normalizeAgreement(record, Number(record.agreed_amount) + state.effectiveAdjustment), installments: query.due_status ? filtered : installments, financial_summary: { net_collections: asMoney(state.netCollections), net_allocations: asMoney(state.netAllocations), unallocated_credit: asMoney(Math.max(0, state.netCollections - state.netAllocations)), outstanding_balance: asMoney(Math.max(0, Number(record.agreed_amount) + state.effectiveAdjustment - state.netCollections)) } };
  }));
  return { agreements: agreements.filter((item): item is NonNullable<typeof item> => item !== null), total: count ?? 0 };
}
