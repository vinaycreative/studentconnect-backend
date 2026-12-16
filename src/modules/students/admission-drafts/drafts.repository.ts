import { userDb } from '../../../config/db.js';
import { AppError } from '../../../middleware/error.middleware.js';
import { formatMoney } from '../../academic/academic.helper.js';
import type {
  CompleteDraftInput,
  CreateDraftInput,
  DiscardDraftInput,
  ListDraftsQuery,
  UpdateDraftInput,
} from './drafts.schema.js';
import type {
  AdmissionDraftLiveStatus,
  AdmissionDraftRecord,
  HydratedAdmissionDraft,
} from './drafts.types.js';

const DRAFT_FIELDS =
  'id, institute_id, branch_id, entry_type, enquiry_id, student_id, course_id, session_id, batch_id, admission_date, start_date, expected_end_date, roll_number, notes, student_payload, fee_payload, intended_payment_payload, observed_base_amount, current_step, status, revision, idempotency_key, completed_enrollment_id, completed_student_id, completed_fee_agreement_id, completion_idempotency_key, completed_by, completed_at, discarded_by, discarded_at, discard_reason, created_by, updated_by, created_at, updated_at';

const mapError = (e: { code?: string; message?: string }): never => {
  const m = e.message ?? '';
  const map: Array<[string, number, string, string]> = [
    ['STUDENT_ACCESS_DENIED', 403, 'STUDENT_ACCESS_DENIED', 'You do not have permission for this admission draft'],
    ['BRANCH_ACCESS_DENIED', 403, 'BRANCH_ACCESS_DENIED', 'You do not have access to this branch'],
    ['DRAFT_NOT_FOUND', 404, 'DRAFT_NOT_FOUND', 'Admission draft not found in this institute'],
    ['DRAFT_ALREADY_COMPLETED', 409, 'DRAFT_ALREADY_COMPLETED', 'Completed admission drafts cannot be modified or completed again'],
    ['DRAFT_ALREADY_DISCARDED', 409, 'DRAFT_ALREADY_DISCARDED', 'Discarded admission drafts cannot be modified or completed'],
    ['DRAFT_REVISION_CONFLICT', 409, 'DRAFT_REVISION_CONFLICT', 'The admission draft has been modified by another request; reload the latest revision'],
    ['ADMISSION_PRICE_CHANGED', 409, 'ADMISSION_PRICE_CHANGED', 'Applicable course pricing has changed since this draft was saved; confirm the updated pricing before completing admission'],
    ['DRAFT_INCOMPLETE', 400, 'DRAFT_INCOMPLETE', 'Admission draft is missing required course or branch selections'],
    ['SENSITIVE_PAYMENT_DATA_FORBIDDEN', 400, 'SENSITIVE_PAYMENT_DATA_FORBIDDEN', 'Sensitive payment or banking credentials cannot be stored in admission drafts'],
    ['INVALID_DRAFT_STEP', 400, 'INVALID_DRAFT_STEP', 'Admission step must be 1, 2, or 3'],
    ['INVALID_DRAFT_ENTRY_TYPE', 400, 'INVALID_DRAFT_ENTRY_TYPE', 'Invalid admission draft entry type'],
    ['INVALID_DRAFT_ENTRY_REFERENCES', 400, 'INVALID_DRAFT_ENTRY_REFERENCES', 'Entry references do not match the selected entry type'],
    ['ENQUIRY_REQUIRED_FOR_DRAFT', 400, 'ENQUIRY_REQUIRED_FOR_DRAFT', 'An enquiry_id is required for enquiry drafts'],
    ['STUDENT_REQUIRED_FOR_DRAFT', 400, 'STUDENT_REQUIRED_FOR_DRAFT', 'A student_id is required for existing student drafts'],
    ['INVALID_DRAFT_STUDENT_PAYLOAD', 400, 'INVALID_DRAFT_STUDENT_PAYLOAD', 'Student draft payload must be an object'],
    ['INVALID_DRAFT_FEE_PAYLOAD', 400, 'INVALID_DRAFT_FEE_PAYLOAD', 'Fee draft payload must be an object'],
    ['INVALID_DRAFT_PAYMENT_PAYLOAD', 400, 'INVALID_DRAFT_PAYMENT_PAYLOAD', 'Intended payment payload must be an object'],
    ['INVALID_DRAFT_PATCH', 400, 'INVALID_DRAFT_PATCH', 'Invalid draft update payload'],
    ['COURSE_NOT_FOUND', 404, 'COURSE_NOT_FOUND', 'Course not found in this institute'],
    ['BRANCH_NOT_FOUND', 404, 'BRANCH_NOT_FOUND', 'Branch not found in this institute'],
    ['SESSION_NOT_FOUND', 404, 'SESSION_NOT_FOUND', 'Academic session not found in this institute'],
    ['STUDENT_NOT_FOUND', 404, 'STUDENT_NOT_FOUND', 'Student not found in this institute'],
    ['ENQUIRY_NOT_FOUND', 404, 'ENQUIRY_NOT_FOUND', 'Enquiry not found in this institute'],
    ['BATCH_NOT_FOUND', 404, 'BATCH_NOT_FOUND', 'Batch not found in this institute'],
    ['ENROLLMENT_NOT_FOUND', 404, 'ENROLLMENT_NOT_FOUND', 'Enrollment not found in this institute'],
    ['STUDENT_DUPLICATE_SUSPECTED', 409, 'STUDENT_DUPLICATE_SUSPECTED', 'A likely duplicate student profile already exists'],
    ['STUDENT_ARCHIVED', 409, 'STUDENT_ARCHIVED', 'Archived student profiles cannot be admitted'],
    ['STUDENT_PROFILE_REQUIRED', 400, 'STUDENT_PROFILE_REQUIRED', 'Student profile details are required'],
    ['MULTIPLE_PRIMARY_GUARDIANS', 400, 'INVALID_GUARDIANS', 'At most one primary guardian is allowed'],
    ['INVALID_GUARDIANS', 400, 'INVALID_GUARDIANS', 'Guardian details are invalid'],
    ['INVALID_EDUCATION_DETAILS', 400, 'INVALID_EDUCATION_DETAILS', 'Education details are invalid'],
    ['INVALID_NOTIFICATION_PREFERENCES', 400, 'INVALID_NOTIFICATION_PREFERENCES', 'Notification preferences are invalid'],
    ['INVALID_DATE_OF_BIRTH', 400, 'INVALID_DATE_OF_BIRTH', 'Date of birth cannot be in the future'],
    ['chk_students_dob', 400, 'INVALID_DATE_OF_BIRTH', 'Date of birth cannot be in the future'],
    ['DUPLICATE_ACTIVE_ENROLLMENT', 409, 'DUPLICATE_ACTIVE_ENROLLMENT', 'An active enrollment already exists for this student, course, branch and session'],
    ['IDEMPOTENCY_KEY_REUSE', 409, 'IDEMPOTENCY_KEY_REUSE', 'The idempotency key was already used with different details'],
    ['IDEMPOTENCY_KEY_REQUIRED', 400, 'IDEMPOTENCY_KEY_REQUIRED', 'An idempotency key is required'],
    ['COURSE_NOT_AVAILABLE_AT_BRANCH', 409, 'COURSE_NOT_AVAILABLE_AT_BRANCH', 'Course is not available at the selected branch'],
    ['BATCH_INCOMPATIBLE', 409, 'BATCH_INCOMPATIBLE', 'Batch does not match the selected course and branch'],
    ['BATCH_BRANCH_MISMATCH', 409, 'BATCH_BRANCH_MISMATCH', 'Batch does not belong to the selected branch'],
    ['BATCH_SESSION_MISMATCH', 409, 'BATCH_SESSION_MISMATCH', 'Batch session does not match the enrollment session'],
    ['BATCH_ASSIGNMENT_OVERLAP', 409, 'BATCH_ASSIGNMENT_OVERLAP', 'Batch assignment overlaps existing enrollment participation'],
    ['BATCH_ROLL_NUMBER_CONFLICT', 409, 'BATCH_ROLL_NUMBER_CONFLICT', 'Roll number is already used during the selected period'],
    ['BATCH_CAPACITY_EXCEEDED', 409, 'BATCH_CAPACITY_EXCEEDED', 'Batch capacity would be exceeded'],
    ['BATCH_NOT_ASSIGNABLE', 409, 'BATCH_NOT_ASSIGNABLE', 'Batch is not assignable'],
    ['COURSE_NOT_ACTIVE', 409, 'COURSE_NOT_ACTIVE', 'Only active courses can be used for admission'],
    ['BRANCH_NOT_ACTIVE', 409, 'BRANCH_NOT_ACTIVE', 'Only active branches can be used for admission'],
    ['SESSION_NOT_ASSIGNABLE', 409, 'SESSION_NOT_ASSIGNABLE', 'Session is not assignable'],
    ['COURSE_NOT_IN_ENQUIRY', 409, 'COURSE_NOT_IN_ENQUIRY', 'Selected course is not an interest on this enquiry'],
    ['ENQUIRY_STUDENT_MISMATCH', 409, 'ENQUIRY_STUDENT_MISMATCH', 'Enquiry is linked to a different student'],
    ['INVALID_INSTALLMENT_DUE_DATE', 400, 'INVALID_INSTALLMENT_DUE_DATE', 'Installment due dates cannot precede the admission date'],
    ['INVALID_INSTALLMENT', 400, 'INVALID_INSTALLMENT', 'Installment schedule is invalid'],
    ['INSTALLMENTS_DO_NOT_RECONCILE', 400, 'INSTALLMENTS_DO_NOT_RECONCILE', 'Installment amounts must equal the agreed fee'],
    ['INVALID_DISCOUNT', 400, 'INVALID_DISCOUNT', 'Discount cannot exceed the base fee'],
    ['INVALID_SCHOLARSHIP', 400, 'INVALID_SCHOLARSHIP', 'Scholarship amount is invalid'],
    ['INVALID_ADDITIONAL_CHARGE', 400, 'INVALID_ADDITIONAL_CHARGE', 'Additional charges must include a name and positive two-decimal amount'],
    ['NEGATIVE_AGREEMENT', 400, 'NEGATIVE_AGREEMENT', 'Agreement amount cannot be negative'],
    ['AGREEMENT_CALCULATION_MISMATCH', 400, 'AGREEMENT_CALCULATION_MISMATCH', 'Fee agreement calculation is invalid'],
    ['INVALID_ENROLLMENT_DATES', 400, 'INVALID_ENROLLMENT_DATES', 'Enrollment dates are invalid'],
  ];
  for (const [needle, status, code, msg] of map) {
    if (m.includes(needle)) throw new AppError(status, code, msg);
  }
  if (e.code === '23505') throw new AppError(409, 'DUPLICATE_RESOURCE', 'The admission draft already exists');
  if (e.code === '23514') throw new AppError(400, 'INVALID_DRAFT_STATE', 'The admission draft state is invalid');
  throw new AppError(400, 'ADMISSION_DRAFT_OPERATION_FAILED', 'Unable to complete the admission draft operation');
};

async function hydrateDrafts(
  token: string,
  instituteId: string,
  rows: AdmissionDraftRecord[],
  includeLiveStatus: boolean,
): Promise<HydratedAdmissionDraft[]> {
  if (rows.length === 0) return [];
  const db = userDb(token);

  const branchIds = [...new Set(rows.map((r) => r.branch_id).filter((v): v is string => Boolean(v)))];
  const courseIds = [...new Set(rows.map((r) => r.course_id).filter((v): v is string => Boolean(v)))];
  const sessionIds = [...new Set(rows.map((r) => r.session_id).filter((v): v is string => Boolean(v)))];
  const batchIds = [...new Set(rows.map((r) => r.batch_id).filter((v): v is string => Boolean(v)))];
  const studentIds = [...new Set(rows.map((r) => r.student_id).filter((v): v is string => Boolean(v)))];
  const enquiryIds = [...new Set(rows.map((r) => r.enquiry_id).filter((v): v is string => Boolean(v)))];

  const [branchesRes, coursesRes, sessionsRes, batchesRes, studentsRes, enquiriesRes, overridesRes] =
    await Promise.all([
      branchIds.length
        ? db.from('institute_branches').select('id, code, name, status').eq('institute_id', instituteId).in('id', branchIds)
        : Promise.resolve({ data: [], error: null }),
      courseIds.length
        ? db.from('academic_courses').select('id, code, name, base_fee, branch_availability_type, status').eq('institute_id', instituteId).in('id', courseIds)
        : Promise.resolve({ data: [], error: null }),
      sessionIds.length
        ? db.from('academic_sessions').select('id, name, start_date, end_date, status').eq('institute_id', instituteId).in('id', sessionIds)
        : Promise.resolve({ data: [], error: null }),
      batchIds.length
        ? db.from('academic_batches').select('id, branch_id, course_id, session_id, code, name, capacity, status').eq('institute_id', instituteId).in('id', batchIds)
        : Promise.resolve({ data: [], error: null }),
      studentIds.length
        ? db.from('students').select('id, student_code, first_name, last_name, email, phone, status').eq('institute_id', instituteId).in('id', studentIds)
        : Promise.resolve({ data: [], error: null }),
      enquiryIds.length
        ? db.from('student_enquiries').select('id, enquiry_code, student_name, email, phone, status, student_id').eq('institute_id', instituteId).in('id', enquiryIds)
        : Promise.resolve({ data: [], error: null }),
      includeLiveStatus && courseIds.length && branchIds.length
        ? db.from('academic_course_branches').select('course_id, branch_id, fee_override').eq('institute_id', instituteId).in('course_id', courseIds).in('branch_id', branchIds)
        : Promise.resolve({ data: [], error: null }),
    ]);

  for (const res of [branchesRes, coursesRes, sessionsRes, batchesRes, studentsRes, enquiriesRes, overridesRes]) {
    if (res.error) throw res.error;
  }

  const branchMap = new Map((branchesRes.data ?? []).map((b) => [b.id, b as Record<string, unknown>]));
  const courseMap = new Map((coursesRes.data ?? []).map((c) => [c.id, c as Record<string, unknown>]));
  const sessionMap = new Map((sessionsRes.data ?? []).map((s) => [s.id, s as Record<string, unknown>]));
  const batchMap = new Map((batchesRes.data ?? []).map((b) => [b.id, b as Record<string, unknown>]));
  const studentMap = new Map((studentsRes.data ?? []).map((s) => [s.id, s as Record<string, unknown>]));
  const enquiryMap = new Map((enquiriesRes.data ?? []).map((e) => [e.id, e as Record<string, unknown>]));
  const overrideMap = new Map(
    (overridesRes.data ?? []).map((o) => [`${o.course_id}:${o.branch_id}`, o.fee_override]),
  );

  return rows.map((row) => {
    const branch = row.branch_id ? branchMap.get(row.branch_id) ?? null : null;
    const course = row.course_id ? courseMap.get(row.course_id) ?? null : null;
    const batch = row.batch_id ? batchMap.get(row.batch_id) ?? null : null;

    let liveStatus: AdmissionDraftLiveStatus | undefined;
    if (includeLiveStatus) {
      let currentBase: string | null = null;
      if (row.course_id && row.branch_id && course) {
        const override = overrideMap.get(`${row.course_id}:${row.branch_id}`);
        const effective = override ?? course.base_fee;
        if (effective !== null && effective !== undefined) {
          currentBase = formatMoney(effective as number | string);
        }
      }
      const observedBase =
        row.observed_base_amount !== null && row.observed_base_amount !== undefined
          ? formatMoney(row.observed_base_amount)
          : null;
      liveStatus = {
        current_base_amount: currentBase,
        observed_base_amount: observedBase,
        price_changed: Boolean(observedBase && currentBase && observedBase !== currentBase),
        course_active: course ? course.status === 'active' : null,
        branch_active: branch ? branch.status === 'active' : null,
        batch_assignable: batch ? ['upcoming', 'active'].includes(String(batch.status)) : null,
      };
    }

    return {
      ...row,
      branch,
      course,
      session: row.session_id ? sessionMap.get(row.session_id) ?? null : null,
      batch,
      student: row.student_id ? studentMap.get(row.student_id) ?? null : null,
      enquiry: row.enquiry_id ? enquiryMap.get(row.enquiry_id) ?? null : null,
      ...(liveStatus ? { live_status: liveStatus } : {}),
    };
  });
}

export async function createDraft(token: string, instituteId: string, input: CreateDraftInput) {
  const { data, error } = await userDb(token).rpc('create_admission_draft' as never, {
    p_institute_id: instituteId,
    p_entry_type: input.entry_type,
    p_branch_id: input.branch_id ?? null,
    p_enquiry_id: input.enquiry_id ?? null,
    p_student_id: input.student_id ?? null,
    p_course_id: input.course_id ?? null,
    p_session_id: input.session_id ?? null,
    p_batch_id: input.batch_id ?? null,
    p_admission_date: input.admission_date ?? null,
    p_start_date: input.start_date ?? null,
    p_expected_end_date: input.expected_end_date ?? null,
    p_roll_number: input.roll_number ?? null,
    p_notes: input.notes ?? null,
    p_student_payload: input.student_payload ?? {},
    p_fee_payload: input.fee_payload ?? {},
    p_intended_payment_payload: input.intended_payment_payload ?? {},
    p_current_step: input.current_step,
    p_idempotency_key: input.idempotency_key ?? null,
  } as never);
  if (error) mapError(error);
  const result = data as unknown as { draft: AdmissionDraftRecord; replayed: boolean };
  const [hydrated] = await hydrateDrafts(token, instituteId, [result.draft], true);
  return { draft: hydrated ?? result.draft, replayed: result.replayed };
}

export async function listDrafts(token: string, instituteId: string, query: ListDraftsQuery) {
  const db = userDb(token);
  const { data: pageRows, error: pageErr } = await db.rpc('list_admission_drafts' as never, {
    p_institute_id: instituteId,
    p_search: query.search ?? null,
    p_status: query.status ?? null,
    p_entry_type: query.entry_type ?? null,
    p_branch_id: query.branch_id ?? null,
    p_course_id: query.course_id ?? null,
    p_session_id: query.session_id ?? null,
    p_enquiry_id: query.enquiry_id ?? null,
    p_student_id: query.student_id ?? null,
    p_current_step: query.current_step ?? null,
    p_created_by: query.created_by ?? null,
    p_limit: query.limit,
    p_offset: query.offset,
  } as never);
  if (pageErr) mapError(pageErr);

  const list = (pageRows ?? []) as Array<{ id: string | null; total_count: number | string }>;
  const total = Number(list[0]?.total_count ?? 0);
  const ids = list.map((r) => r.id).filter((id): id is string => Boolean(id));
  if (ids.length === 0) return { drafts: [], total };

  const { data, error } = await db
    .from('admission_drafts' as never)
    .select(DRAFT_FIELDS)
    .eq('institute_id', instituteId)
    .in('id', ids)
    .order('updated_at', { ascending: false })
    .order('id', { ascending: true });
  if (error) throw error;

  const drafts = await hydrateDrafts(token, instituteId, (data ?? []) as unknown as AdmissionDraftRecord[], false);
  return { drafts, total };
}

export async function getDraftRow(
  token: string,
  instituteId: string,
  draftId: string,
): Promise<AdmissionDraftRecord | null> {
  const { data, error } = await userDb(token)
    .from('admission_drafts' as never)
    .select(DRAFT_FIELDS)
    .eq('institute_id', instituteId)
    .eq('id', draftId)
    .maybeSingle();
  if (error) throw error;
  return (data as unknown as AdmissionDraftRecord | null) ?? null;
}

export async function getDraft(
  token: string,
  instituteId: string,
  draftId: string,
): Promise<HydratedAdmissionDraft | null> {
  const row = await getDraftRow(token, instituteId, draftId);
  if (!row) return null;
  const [hydrated] = await hydrateDrafts(token, instituteId, [row], true);
  return hydrated ?? row;
}

export async function updateDraft(
  token: string,
  instituteId: string,
  draftId: string,
  input: UpdateDraftInput,
) {
  const { expected_revision, ...patch } = input;
  const { data, error } = await userDb(token).rpc('update_admission_draft' as never, {
    p_institute_id: instituteId,
    p_draft_id: draftId,
    p_patch: patch,
    p_expected_revision: expected_revision ?? null,
  } as never);
  if (error) mapError(error);
  const draft = data as unknown as AdmissionDraftRecord;
  const [hydrated] = await hydrateDrafts(token, instituteId, [draft], true);
  return hydrated ?? draft;
}

export async function discardDraft(
  token: string,
  instituteId: string,
  draftId: string,
  input: DiscardDraftInput,
) {
  const { data, error } = await userDb(token).rpc('discard_admission_draft' as never, {
    p_institute_id: instituteId,
    p_draft_id: draftId,
    p_reason: input.reason ?? null,
    p_expected_revision: input.expected_revision ?? null,
  } as never);
  if (error) mapError(error);
  return data as unknown as AdmissionDraftRecord;
}

export async function completeDraft(
  token: string,
  instituteId: string,
  draftId: string,
  input: CompleteDraftInput,
) {
  const { data, error } = await userDb(token).rpc('complete_admission_draft' as never, {
    p_institute_id: instituteId,
    p_draft_id: draftId,
    p_idempotency_key: input.idempotency_key,
    p_expected_revision: input.expected_revision ?? null,
    p_confirm_price_change: input.confirm_price_change,
    p_expected_base_amount: input.expected_base_amount ?? null,
    p_expected_agreed_amount: input.expected_agreed_amount ?? null,
  } as never);
  if (error) mapError(error);
  return data;
}
