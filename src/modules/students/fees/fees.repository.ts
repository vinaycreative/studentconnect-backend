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

function normalizeInstallment(row: Record<string, unknown>, now = today()) {
  return {
    ...row,
    amount: asMoney(row.amount),
    due_status: dueStatus(String(row.due_date), now),
    payment_status: 'unpaid' as const,
    outstanding_amount: asMoney(row.amount),
  };
}

function normalizeAgreement(row: Record<string, unknown>) {
  return {
    ...row,
    base_amount: asMoney(row.base_amount),
    discount_value: asMoney(row.discount_value),
    discount_amount: asMoney(row.discount_amount),
    scholarship_amount: asMoney(row.scholarship_amount),
    agreed_amount: asMoney(row.agreed_amount),
  };
}

export async function getAgreement(token: string, instituteId: string, enrollmentId: string) {
  const db = userDb(token);
  const { data, error } = await db.from('student_fee_agreements').select(agreementFields).eq('institute_id', instituteId).eq('enrollment_id', enrollmentId).maybeSingle();
  if (error) throw error;
  if (!data) return null;
  const installments = await getInstallments(token, instituteId, data.id);
  return { ...normalizeAgreement(data as Record<string, unknown>), installments };
}

export async function getAgreementById(token: string, instituteId: string, agreementId: string) {
  const db = userDb(token);
  const { data, error } = await db.from('student_fee_agreements').select(agreementFields).eq('institute_id', instituteId).eq('id', agreementId).maybeSingle();
  if (error) throw error;
  if (!data) return null;
  const installments = await getInstallments(token, instituteId, agreementId);
  return { ...normalizeAgreement(data as Record<string, unknown>), installments };
}

export async function getInstallments(token: string, instituteId: string, agreementId: string) {
  const { data, error } = await userDb(token).from('student_fee_installments').select(installmentFields).eq('institute_id', instituteId).eq('fee_agreement_id', agreementId).order('installment_number', { ascending: true }).order('created_at', { ascending: true });
  if (error) throw error;
  return (data ?? []).map((row) => normalizeInstallment(row as Record<string, unknown>));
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
    const installments = await getInstallments(token, instituteId, String(record.id));
    const filtered = query.due_status ? installments.filter((item) => item.due_status === query.due_status && (item as unknown as Record<string, unknown>).superseded_at === null) : installments;
    return { ...normalizeAgreement(record), installments: query.due_status ? filtered : installments };
  }));
  return { agreements: agreements.filter((item): item is NonNullable<typeof item> => item !== null), total: count ?? 0 };
}
