import { adminDb, userDb, type DbClient } from '../../../config/db.js';
import { formatMoney } from '../../academic/academic.helper.js';
import type { FeeAgreementQuery } from './fees.schema.js';

const agreementFields =
  'id,institute_id,enrollment_id,currency,base_amount,discount_type,discount_value,discount_amount,scholarship_amount,additional_charges,agreed_amount,discount_reason,notes,agreed_by,agreed_at,created_at,updated_at';
const installmentFields =
  'id,fee_agreement_id,installment_number,name,amount,due_date,superseded_at,superseded_by,reschedule_reason,created_by,created_at,updated_at';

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
    payment_status:
      outstanding === 0 ? ('paid' as const) : allocated > 0 ? ('partially_paid' as const) : ('unpaid' as const),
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

interface AgreementFinancialState {
  effectiveAdjustment: number;
  netCollections: number;
  netAllocations: number;
  byInstallment: Map<string, number>;
}

interface InstallmentRecord {
  id: string;
  fee_agreement_id: string;
  installment_number: number;
  name: string | null;
  amount: string | number;
  due_date: string;
  superseded_at: string | null;
  superseded_by: string | null;
  reschedule_reason: string | null;
  created_by: string;
  created_at: string;
  updated_at: string;
}

async function batchFinancialState(
  db: DbClient,
  instituteId: string,
  agreementIds: string[],
): Promise<{
  states: Map<string, AgreementFinancialState>;
  installmentsByAgreement: Map<string, InstallmentRecord[]>;
}> {
  const states = new Map<string, AgreementFinancialState>();
  const installmentsByAgreement = new Map<string, InstallmentRecord[]>();
  if (agreementIds.length === 0) return { states, installmentsByAgreement };

  for (const id of agreementIds) {
    states.set(id, {
      effectiveAdjustment: 0,
      netCollections: 0,
      netAllocations: 0,
      byInstallment: new Map(),
    });
    installmentsByAgreement.set(id, []);
  }

  const [adjustments, payments, refunds, allocations, installments] = await Promise.all([
    db
      .from('student_fee_adjustments')
      .select('fee_agreement_id,direction,amount')
      .eq('institute_id', instituteId)
      .in('fee_agreement_id', agreementIds),
    db
      .from('student_fee_payments')
      .select('id,fee_agreement_id,amount,status')
      .eq('institute_id', instituteId)
      .in('fee_agreement_id', agreementIds),
    db
      .from('student_fee_refunds')
      .select('fee_agreement_id,amount,payment_id')
      .eq('institute_id', instituteId)
      .in('fee_agreement_id', agreementIds),
    db
      .from('student_fee_payment_allocations')
      .select('fee_agreement_id,installment_id,amount,entry_type')
      .eq('institute_id', instituteId)
      .in('fee_agreement_id', agreementIds),
    db
      .from('student_fee_installments')
      .select(installmentFields)
      .eq('institute_id', instituteId)
      .in('fee_agreement_id', agreementIds)
      .order('installment_number', { ascending: true })
      .order('created_at', { ascending: true }),
  ]);

  for (const result of [adjustments, payments, refunds, allocations, installments]) {
    if (result.error) throw result.error;
  }

  for (const row of adjustments.data ?? []) {
    const s = states.get(row.fee_agreement_id);
    if (!s) continue;
    s.effectiveAdjustment += row.direction === 'increase' ? Number(row.amount) : -Number(row.amount);
  }

  const confirmedPaymentIds = new Set<string>();
  for (const row of payments.data ?? []) {
    const s = states.get(row.fee_agreement_id);
    if (!s || row.status !== 'recorded') continue;
    confirmedPaymentIds.add(row.id);
    s.netCollections += Number(row.amount);
  }

  for (const row of refunds.data ?? []) {
    const s = states.get(row.fee_agreement_id);
    if (!s || !confirmedPaymentIds.has(row.payment_id)) continue;
    s.netCollections -= Number(row.amount);
  }

  for (const row of allocations.data ?? []) {
    const s = states.get(row.fee_agreement_id);
    if (!s) continue;
    const delta = row.entry_type === 'allocation' ? Number(row.amount) : -Number(row.amount);
    s.netAllocations += delta;
    s.byInstallment.set(row.installment_id, (s.byInstallment.get(row.installment_id) ?? 0) + delta);
  }

  for (const row of (installments.data ?? []) as InstallmentRecord[]) {
    const list = installmentsByAgreement.get(row.fee_agreement_id);
    if (list) list.push(row);
  }

  return { states, installmentsByAgreement };
}

function buildAgreementPayload(
  record: Record<string, unknown>,
  state: AgreementFinancialState,
  rawInstallments: InstallmentRecord[],
  now = today(),
) {
  const normalizedInstallments = rawInstallments.map((row) =>
    normalizeInstallment(row as unknown as Record<string, unknown>, now, state.byInstallment.get(row.id) ?? 0),
  );
  const effectiveAmount = Math.max(0, Number(record.agreed_amount) + state.effectiveAdjustment);
  const unallocatedCredit = Math.max(0, state.netCollections - state.netAllocations);
  const outstandingBalance = Math.max(0, effectiveAmount - state.netCollections);

  let overdueAmount = 0;
  let nextDueDate: string | null = null;
  for (const item of normalizedInstallments) {
    const itemRecord = item as unknown as Record<string, unknown>;
    if (itemRecord.superseded_at !== null) continue;
    const out = Number(item.outstanding_amount);
    if (out > 0) {
      const due = String(itemRecord.due_date);
      if (due < now) overdueAmount += out;
      if (nextDueDate === null || due < nextDueDate) nextDueDate = due;
    }
  }

  return {
    ...normalizeAgreement(record, Number(record.agreed_amount) + state.effectiveAdjustment),
    installments: normalizedInstallments,
    financial_summary: {
      adjustment_net_amount: asMoney(state.effectiveAdjustment),
      net_collections: asMoney(state.netCollections),
      net_allocations: asMoney(state.netAllocations),
      unallocated_credit: asMoney(unallocatedCredit),
      outstanding_balance: asMoney(outstandingBalance),
      overdue_amount: asMoney(overdueAmount),
      next_due_date: nextDueDate,
    },
  };
}

export async function getAgreement(token: string, instituteId: string, enrollmentId: string) {
  const db = userDb(token);
  const { data, error } = await db
    .from('student_fee_agreements')
    .select(agreementFields)
    .eq('institute_id', instituteId)
    .eq('enrollment_id', enrollmentId)
    .maybeSingle();
  if (error) throw error;
  if (!data) return null;
  const { states, installmentsByAgreement } = await batchFinancialState(userDb(token), instituteId, [data.id]);
  return buildAgreementPayload(
    data as Record<string, unknown>,
    states.get(data.id)!,
    installmentsByAgreement.get(data.id) ?? [],
  );
}

export async function getAgreementById(token: string, instituteId: string, agreementId: string) {
  const db = userDb(token);
  const { data, error } = await db
    .from('student_fee_agreements')
    .select(agreementFields)
    .eq('institute_id', instituteId)
    .eq('id', agreementId)
    .maybeSingle();
  if (error) throw error;
  if (!data) return null;
  const { states, installmentsByAgreement } = await batchFinancialState(userDb(token), instituteId, [agreementId]);
  return buildAgreementPayload(
    data as Record<string, unknown>,
    states.get(agreementId)!,
    installmentsByAgreement.get(agreementId) ?? [],
  );
}

export async function getInstallments(
  token: string,
  instituteId: string,
  agreementId: string,
  allocations = new Map<string, number>(),
) {
  const { data, error } = await userDb(token)
    .from('student_fee_installments')
    .select(installmentFields)
    .eq('institute_id', instituteId)
    .eq('fee_agreement_id', agreementId)
    .order('installment_number', { ascending: true })
    .order('created_at', { ascending: true });
  if (error) throw error;
  return (data ?? []).map((row) =>
    normalizeInstallment(row as Record<string, unknown>, today(), allocations.get(row.id) ?? 0),
  );
}

export async function listAgreements(token: string, instituteId: string, query: FeeAgreementQuery) {
  const db = userDb(token);
  const now = today();
  let dueAgreementIds: string[] | undefined;
  if (query.due_status) {
    const { data: dueRows, error: dueError } = await db
      .from('student_fee_installments')
      .select('fee_agreement_id,due_date,superseded_at')
      .eq('institute_id', instituteId)
      .is('superseded_at', null);
    if (dueError) throw dueError;
    dueAgreementIds = [
      ...new Set(
        (dueRows ?? [])
          .filter((row) => dueStatus(row.due_date, now) === query.due_status)
          .map((row) => row.fee_agreement_id),
      ),
    ];
    if (dueAgreementIds.length === 0) return { agreements: [], total: 0 };
  }

  let request = db
    .from('student_fee_agreements')
    .select(
      `${agreementFields},student_enrollments!inner(id,student_id,course_id,branch_id,session_id,enrollment_code,status)`,
      { count: 'exact' },
    )
    .eq('institute_id', instituteId)
    .order('agreed_at', { ascending: false })
    .order('id', { ascending: true })
    .range(query.offset, query.offset + query.limit - 1);
  if (query.student_id) request = request.eq('student_enrollments.student_id', query.student_id);
  if (query.enrollment_id) request = request.eq('enrollment_id', query.enrollment_id);
  if (query.branch_id) request = request.eq('student_enrollments.branch_id', query.branch_id);
  if (dueAgreementIds) request = request.in('id', dueAgreementIds);

  const { data, count, error } = await request;
  if (error) throw error;
  const rows = (data ?? []) as Array<Record<string, unknown>>;
  if (rows.length === 0) return { agreements: [], total: count ?? 0 };

  const agreementIds = rows.map((row) => String(row.id));
  const enrollments = rows
    .map((r) => r.student_enrollments as { course_id: string; branch_id: string } | undefined)
    .filter((e): e is { course_id: string; branch_id: string } => Boolean(e));
  const courseIds = [...new Set(enrollments.map((e) => e.course_id))];
  const branchIds = [...new Set(enrollments.map((e) => e.branch_id))];

  const [{ states, installmentsByAgreement }, coursesRes, branchesRes] = await Promise.all([
    batchFinancialState(db, instituteId, agreementIds),
    courseIds.length
      ? db.from('academic_courses').select('id,code,name').eq('institute_id', instituteId).in('id', courseIds)
      : Promise.resolve({ data: [], error: null }),
    branchIds.length
      ? db.from('institute_branches').select('id,code,name').eq('institute_id', instituteId).in('id', branchIds)
      : Promise.resolve({ data: [], error: null }),
  ]);
  if (coursesRes.error) throw coursesRes.error;
  if (branchesRes.error) throw branchesRes.error;

  const courseMap = new Map((coursesRes.data ?? []).map((c) => [c.id, c]));
  const branchMap = new Map((branchesRes.data ?? []).map((b) => [b.id, b]));

  const agreements = rows.map((record) => {
    const id = String(record.id);
    const enrollment = record.student_enrollments as
      | { id: string; enrollment_code: string; course_id: string; branch_id: string; session_id: string | null; status: string }
      | undefined;
    const base = { ...record };
    delete base.student_enrollments;

    const payload = buildAgreementPayload(
      base,
      states.get(id)!,
      installmentsByAgreement.get(id) ?? [],
      now,
    );
    const filteredInstallments = query.due_status
      ? payload.installments.filter(
          (item) =>
            item.due_status === query.due_status &&
            (item as unknown as Record<string, unknown>).superseded_at === null,
        )
      : payload.installments;

    return {
      ...payload,
      installments: filteredInstallments,
      ...(enrollment
        ? {
            enrollment: {
              ...enrollment,
              course: courseMap.get(enrollment.course_id) ?? null,
              branch: branchMap.get(enrollment.branch_id) ?? null,
            },
          }
        : {}),
    };
  });

  return { agreements, total: count ?? 0 };
}

/** Uses the shared fee reconciliation calculation after student institute authorization. */
export async function listAgreementsForStudent(instituteId: string, studentId: string) {
  const db = adminDb();
  const { data, error } = await db
    .from('student_fee_agreements')
    .select(`${agreementFields},student_enrollments!inner(id,student_id,course_id,branch_id,enrollment_code,status)`)
    .eq('institute_id', instituteId)
    .eq('student_enrollments.student_id', studentId)
    .order('agreed_at', { ascending: false })
    .order('id', { ascending: true });
  if (error) throw error;

  const rows = (data ?? []) as Array<Record<string, unknown>>;
  if (rows.length === 0) return [];
  const agreementIds = rows.map((row) => String(row.id));
  const enrollments = rows.map((row) => row.student_enrollments as { id: string; enrollment_code: string; course_id: string; branch_id: string; status: string });
  const [financial, coursesResult, branchesResult] = await Promise.all([
    batchFinancialState(db, instituteId, agreementIds),
    db.from('academic_courses').select('id,code,name').eq('institute_id', instituteId).in('id', [...new Set(enrollments.map((row) => row.course_id))]),
    db.from('institute_branches').select('id,code,name').eq('institute_id', instituteId).in('id', [...new Set(enrollments.map((row) => row.branch_id))]),
  ]);
  if (coursesResult.error || branchesResult.error) throw coursesResult.error ?? branchesResult.error;
  const courses = new Map((coursesResult.data ?? []).map((row) => [row.id, row]));
  const branches = new Map((branchesResult.data ?? []).map((row) => [row.id, row]));

  return rows.map((row, index) => {
    const id = String(row.id);
    const enrollment = enrollments[index]!;
    const record = { ...row };
    delete record.student_enrollments;
    const payload = buildAgreementPayload(record, financial.states.get(id)!, financial.installmentsByAgreement.get(id) ?? []);
    return {
      ...payload,
      enrollment: {
        id: enrollment.id,
        enrollment_code: enrollment.enrollment_code,
        status: enrollment.status,
        course: courses.get(enrollment.course_id) ?? null,
        branch: branches.get(enrollment.branch_id) ?? null,
      },
    };
  });
}

export async function summarizeStudentFinances(
  token: string,
  instituteId: string,
  studentId: string,
) {
  const db = userDb(token);
  const { data: agreements, error } = await db
    .from('student_fee_agreements')
    .select(`${agreementFields},student_enrollments!inner(student_id,course_id)`)
    .eq('institute_id', instituteId)
    .eq('student_enrollments.student_id', studentId);
  if (error) throw error;

  const rows = (agreements ?? []) as Array<Record<string, unknown>>;
  if (rows.length === 0) {
    const { data: inst } = await db.from('institutes').select('currency').eq('id', instituteId).maybeSingle();
    return {
      currency: inst?.currency ?? null,
      agreement_count: 0,
      base_amount: '0.00',
      discount_amount: '0.00',
      scholarship_amount: '0.00',
      additional_charges_amount: '0.00',
      agreed_amount: '0.00',
      effective_adjustment_amount: '0.00',
      effective_amount: '0.00',
      paid_amount: '0.00',
      outstanding_balance: '0.00',
      overdue_amount: '0.00',
      upcoming_installments: [],
      overdue_installments: [],
      unallocated_credit: '0.00',
      next_due_date: null as string | null,
    };
  }

  const now = today();
  const agreementIds = rows.map((r) => String(r.id));
  const { states, installmentsByAgreement } = await batchFinancialState(db, instituteId, agreementIds);

  let baseTotal = 0;
  let discountTotal = 0;
  let scholarshipTotal = 0;
  let chargesTotal = 0;
  let agreedTotal = 0;
  let adjustmentTotal = 0;
  let effectiveTotal = 0;
  let paidTotal = 0;
  let outstandingTotal = 0;
  let overdueTotal = 0;
  let unallocatedTotal = 0;
  let nextDueDate: string | null = null;
  const upcomingInstallments: Array<{ agreement_id: string; installment_id: string; due_date: string; amount: string; course_id: string | null }> = [];
  const overdueInstallments: Array<{ agreement_id: string; installment_id: string; due_date: string; amount: string; course_id: string | null }> = [];
  const currencies = new Set<string>();

  for (const row of rows) {
    const id = String(row.id);
    if (row.currency) currencies.add(String(row.currency));
    const detail = buildAgreementPayload(row, states.get(id)!, installmentsByAgreement.get(id) ?? [], now);

    baseTotal += Number(row.base_amount);
    discountTotal += Number(row.discount_amount);
    scholarshipTotal += Number(row.scholarship_amount);
    const charges = Array.isArray(row.additional_charges)
      ? (row.additional_charges as Array<{ amount?: number | string }>).reduce(
          (sum, c) => sum + Number(c.amount ?? 0),
          0,
        )
      : 0;
    chargesTotal += charges;
    agreedTotal += Number(row.agreed_amount);
    adjustmentTotal += Number(detail.financial_summary.adjustment_net_amount);
    effectiveTotal += Number(detail.effective_amount);
    paidTotal += Number(detail.financial_summary.net_collections);
    outstandingTotal += Number(detail.financial_summary.outstanding_balance);
    overdueTotal += Number(detail.financial_summary.overdue_amount);
    unallocatedTotal += Number(detail.financial_summary.unallocated_credit);
    if (
      detail.financial_summary.next_due_date &&
      (nextDueDate === null || detail.financial_summary.next_due_date < nextDueDate)
    ) {
      nextDueDate = detail.financial_summary.next_due_date;
    }
    for (const installment of detail.installments) {
      const installmentRecord = installment as unknown as Record<string, unknown>;
      if (Number(installment.outstanding_amount) <= 0 || installmentRecord.superseded_at) continue;
      const item = { agreement_id: id, installment_id: String(installmentRecord.id), due_date: String(installmentRecord.due_date), amount: installment.outstanding_amount, course_id: (row.student_enrollments as { course_id?: string } | undefined)?.course_id ?? null };
      if (installment.due_status === 'overdue') overdueInstallments.push(item);
      else upcomingInstallments.push(item);
    }
  }

  return {
    currency: currencies.size === 1 ? [...currencies][0]! : 'MULTI',
    agreement_count: rows.length,
    base_amount: asMoney(baseTotal),
    discount_amount: asMoney(discountTotal),
    scholarship_amount: asMoney(scholarshipTotal),
    additional_charges_amount: asMoney(chargesTotal),
    agreed_amount: asMoney(agreedTotal),
    effective_adjustment_amount: asMoney(adjustmentTotal),
    effective_amount: asMoney(effectiveTotal),
    paid_amount: asMoney(paidTotal),
    outstanding_balance: asMoney(outstandingTotal),
    overdue_amount: asMoney(overdueTotal),
    upcoming_installments: upcomingInstallments.sort((a, b) => a.due_date.localeCompare(b.due_date)).slice(0, 5),
    overdue_installments: overdueInstallments.sort((a, b) => a.due_date.localeCompare(b.due_date)).slice(0, 5),
    unallocated_credit: asMoney(unallocatedTotal),
    next_due_date: nextDueDate,
  };
}
