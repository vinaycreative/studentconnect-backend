import { adminDb, userDb } from '../../../config/db.js';
import type { Database } from '../../../types/supabase.js';
import { AppError } from '../../../middleware/error.middleware.js';
import type { CreateEnquiryInput, CreateFollowupInput, ListEnquiriesQuery, UpdateEnquiryInput, UpdateFollowupInput } from './enquiries.schema.js';
import type { SubmitPublicEnquiryInput, SubmitWebsiteEnquiryInput } from './public-enquiries.schema.js';
import type { PublicEnquirySubmissionResult, StudentEnquiry, StudentEnquiryFollowup } from './enquiries.types.js';

type EnquiryRow = Database['public']['Tables']['student_enquiries']['Row'];
type FollowupRow = Database['public']['Tables']['student_enquiry_followups']['Row'];
const enquiryFields = 'id, institute_id, branch_id, student_id, enquiry_code, student_name, email, phone, guardian_name, guardian_phone, source, source_details, assigned_member_id, message, status, lost_reason, converted_at, created_by, created_at, updated_at, website_attribution';
const followupFields = 'id, institute_id, enquiry_id, member_id, interaction_type, notes, outcome, followup_at, completed_at, status, created_at, updated_at';

const mapError = (error: { code?: string; message?: string }): never => {
  const message = error.message ?? '';
  if (message.includes('ENTITLEMENT_LIMIT_EXCEEDED')) throw new AppError(403, 'ENTITLEMENT_LIMIT_EXCEEDED', 'The enquiry quota has been reached for this institute');
  if (message.includes('ENTITLEMENT_DISABLED')) throw new AppError(403, 'ENTITLEMENT_DISABLED', 'Your active subscription does not include enquiries.limit');
  if (message.includes('SUBSCRIPTION_REQUIRED')) throw new AppError(403, 'SUBSCRIPTION_REQUIRED', 'An active subscription is required to perform this business operation');
  if (message.includes('ENQUIRY_NOT_FOUND')) throw new AppError(404, 'ENQUIRY_NOT_FOUND', 'Enquiry not found in this institute');
  if (message.includes('CONVERSION_OUT_OF_SCOPE')) throw new AppError(409, 'CONVERSION_OUT_OF_SCOPE', 'Enquiry conversion is handled by BE-03');
  if (message.includes('FOLLOWUP_NOT_FOUND')) throw new AppError(404, 'FOLLOWUP_NOT_FOUND', 'Follow-up not found for this enquiry');
  if (message.includes('ACCESS_DENIED')) throw new AppError(403, 'BRANCH_ACCESS_DENIED', 'You do not have access to this enquiry');
  if (message.includes('ASSIGNEE_INVALID') || message.includes('MEMBER_INVALID')) throw new AppError(400, 'INVALID_MEMBER', 'The selected member is not active in this institute');
  if (message.includes('COURSE_INVALID')) throw new AppError(400, 'INVALID_COURSE', 'One or more courses are not in this institute');
  if (error.code === '23514') throw new AppError(400, 'INVALID_ENQUIRY_STATE', 'The enquiry or follow-up state is invalid');
  if (error.code === '23503') throw new AppError(400, 'INVALID_REFERENCE', 'A referenced resource does not belong to this institute');
  if (error.code === '23505') throw new AppError(409, 'DUPLICATE_RESOURCE', 'The requested resource already exists');
  throw new AppError(400, 'ENQUIRY_OPERATION_FAILED', 'Unable to complete the enquiry operation');
};

const toEnquiry = (row: EnquiryRow, courseIds: string[]): StudentEnquiry => ({ ...row, source: row.source as StudentEnquiry['source'], status: row.status as StudentEnquiry['status'], source_details: (row.source_details ?? {}) as Record<string, unknown>, website_attribution:(row as EnquiryRow&{website_attribution?:unknown}).website_attribution&&typeof (row as EnquiryRow&{website_attribution?:unknown}).website_attribution==='object'?(row as EnquiryRow&{website_attribution:Record<string,unknown>}).website_attribution:null, course_ids: courseIds });
const toFollowup = (row: FollowupRow): StudentEnquiryFollowup => ({ ...row, interaction_type: row.interaction_type as StudentEnquiryFollowup['interaction_type'], status: row.status as StudentEnquiryFollowup['status'] });

const courseMap = async (accessToken: string, instituteId: string, enquiryIds: string[]) => {
  if (!enquiryIds.length) return new Map<string, string[]>();
  const { data, error } = await userDb(accessToken).from('student_enquiry_courses').select('enquiry_id, course_id').eq('institute_id', instituteId).in('enquiry_id', enquiryIds);
  if (error) throw error;
  const result = new Map<string, string[]>();
  for (const row of data ?? []) result.set(row.enquiry_id, [...(result.get(row.enquiry_id) ?? []), row.course_id]);
  return result;
};

export async function listEnquiries(accessToken: string, instituteId: string, filters: ListEnquiriesQuery) {
  let query = userDb(accessToken).from('student_enquiries').select(enquiryFields, { count: 'exact' }).eq('institute_id', instituteId).order('created_at', { ascending: false }).order('id', { ascending: true }).range(filters.offset, filters.offset + filters.limit - 1);
  if (filters.status) query = query.eq('status', filters.status);
  if (filters.branch_id) query = query.eq('branch_id', filters.branch_id);
  if (filters.assigned_member_id) query = query.eq('assigned_member_id', filters.assigned_member_id);
  if (filters.source) query = query.eq('source', filters.source);
  if (filters.search) query = query.or(`student_name.ilike.%${filters.search}%,email.ilike.%${filters.search}%,phone.ilike.%${filters.search}%,enquiry_code.ilike.%${filters.search}%`);
  const { data, count, error } = await query;
  if (error) throw error;
  const rows = (data ?? []) as EnquiryRow[]; const courses = await courseMap(accessToken, instituteId, rows.map((row) => row.id));
  return { enquiries: rows.map((row) => toEnquiry(row, courses.get(row.id) ?? [])), total: count ?? rows.length };
}

export async function findEnquiry(accessToken: string, instituteId: string, enquiryId: string) {
  const { data, error } = await userDb(accessToken).from('student_enquiries').select(enquiryFields).eq('institute_id', instituteId).eq('id', enquiryId).maybeSingle();
  if (error) throw error; if (!data) return null; const courses = await courseMap(accessToken, instituteId, [enquiryId]); return toEnquiry(data as EnquiryRow, courses.get(enquiryId) ?? []);
}

export async function createEnquiry(accessToken: string, instituteId: string, input: CreateEnquiryInput) {
  const { data, error } = await userDb(accessToken).rpc('create_student_enquiry', { p_institute_id: instituteId, p_student_name: input.student_name, p_email: input.email ?? null, p_phone: input.phone ?? null, p_guardian_name: input.guardian_name ?? null, p_guardian_phone: input.guardian_phone ?? null, p_source: input.source, p_source_details: input.source_details, p_branch_id: input.branch_id ?? null, p_assigned_member_id: input.assigned_member_id ?? null, p_message: input.message ?? null, p_course_ids: input.course_ids } as never);
  if (error) mapError(error); return findEnquiry(accessToken, instituteId, (data as unknown as EnquiryRow).id);
}

export async function updateEnquiry(accessToken: string, instituteId: string, enquiryId: string, input: UpdateEnquiryInput) {
  const { data, error } = await userDb(accessToken).rpc('update_student_enquiry', { p_institute_id: instituteId, p_enquiry_id: enquiryId, p_student_name: input.student_name ?? null, p_email: input.email ?? null, p_phone: input.phone ?? null, p_guardian_name: input.guardian_name ?? null, p_guardian_phone: input.guardian_phone ?? null, p_source: input.source ?? null, p_source_details: input.source_details ?? null, p_branch_id: input.branch_id ?? null, p_assigned_member_id: input.assigned_member_id ?? null, p_message: input.message ?? null, p_status: input.status ?? null, p_lost_reason: input.lost_reason ?? null, p_course_ids: input.course_ids ?? null } as never);
  if (error) mapError(error); return findEnquiry(accessToken, instituteId, (data as unknown as EnquiryRow).id);
}

export async function listFollowups(accessToken: string, instituteId: string, enquiryId: string) { const { data, error } = await userDb(accessToken).from('student_enquiry_followups').select(followupFields).eq('institute_id', instituteId).eq('enquiry_id', enquiryId).order('created_at', { ascending: false }); if (error) throw error; return (data ?? []).map((row) => toFollowup(row as FollowupRow)); }
export async function createFollowup(accessToken: string, instituteId: string, enquiryId: string, input: CreateFollowupInput) { const { data, error } = await userDb(accessToken).rpc('create_student_enquiry_followup', { p_institute_id: instituteId, p_enquiry_id: enquiryId, p_member_id: input.member_id, p_interaction_type: input.interaction_type, p_notes: input.notes ?? null, p_outcome: input.outcome ?? null, p_followup_at: input.followup_at ?? null, p_completed_at: input.completed_at ?? null, p_status: input.status } as never); if (error) mapError(error); return toFollowup(data as unknown as FollowupRow); }
export async function updateFollowup(accessToken: string, instituteId: string, enquiryId: string, followupId: string, input: UpdateFollowupInput) { const { data, error } = await userDb(accessToken).rpc('update_student_enquiry_followup', { p_institute_id: instituteId, p_enquiry_id: enquiryId, p_followup_id: followupId, p_interaction_type: input.interaction_type ?? null, p_notes: input.notes ?? null, p_outcome: input.outcome ?? null, p_followup_at: input.followup_at ?? null, p_completed_at: input.completed_at ?? null, p_status: input.status ?? null } as never); if (error) mapError(error); return toFollowup(data as unknown as FollowupRow); }

export async function submitPublicEnquiry(
  instituteSlug: string,
  input: SubmitPublicEnquiryInput,
): Promise<PublicEnquirySubmissionResult> {
  const { data, error } = await adminDb().rpc('service_submit_public_student_enquiry' as never, {
    p_institute_identifier: instituteSlug,
    p_student_name: input.student_name,
    p_email: input.email ?? null,
    p_phone: input.phone ?? null,
    p_guardian_name: input.guardian_name ?? null,
    p_guardian_phone: input.guardian_phone ?? null,
    p_branch_id: input.branch_id ?? null,
    p_message: input.message ?? null,
    p_course_ids: input.course_ids,
    p_idempotency_key: input.idempotency_key ?? null,
  } as never);

  if (error) {
    const message = error.message ?? '';
    if (message.includes('INSTITUTE_NOT_FOUND')) {
      throw new AppError(404, 'INSTITUTE_NOT_FOUND', 'Institute not found');
    }
    if (message.includes('INSTITUTE_NOT_AVAILABLE')) {
      throw new AppError(403, 'INSTITUTE_UNAVAILABLE', 'Institute is not currently accepting public enquiries');
    }
    if (
      message.includes('ENTITLEMENT_LIMIT_EXCEEDED') ||
      message.includes('ENTITLEMENT_DISABLED') ||
      message.includes('SUBSCRIPTION_REQUIRED')
    ) {
      throw new AppError(503, 'PUBLIC_ENQUIRY_UNAVAILABLE', 'Enquiry form is temporarily unavailable');
    }
    if (message.includes('WEBSITE_NOT_AVAILABLE')) {
      throw new AppError(404, 'WEBSITE_NOT_FOUND', 'Website not found');
    }
    if (message.includes('INVALID_BRANCH_SELECTION')) {
      throw new AppError(400, 'INVALID_BRANCH_SELECTION', 'Selected branch is not available for this institute');
    }
    if (message.includes('INVALID_COURSE_SELECTION')) {
      throw new AppError(400, 'INVALID_COURSE_SELECTION', 'One or more selected courses are not available');
    }
    if (message.includes('IDEMPOTENCY_KEY_REUSE')) {
      throw new AppError(409, 'IDEMPOTENCY_KEY_REUSE', 'Idempotency key was already used with different enquiry details');
    }
    if (message.includes('STUDENT_NAME_REQUIRED') || message.includes('CONTACT_METHOD_REQUIRED')) {
      throw new AppError(400, 'VALIDATION_ERROR', 'Valid student name and at least one contact method are required');
    }
    throw new AppError(400, 'PUBLIC_ENQUIRY_FAILED', 'Unable to submit enquiry');
  }

  return data as unknown as PublicEnquirySubmissionResult;
}

export async function submitWebsitePublicEnquiry(input:SubmitWebsiteEnquiryInput):Promise<{accepted:true;message:string;replayed:boolean}> {
  const {data,error}=await adminDb().rpc('service_submit_public_website_enquiry_at_revision' as never,{
    p_website_slug:input.website_slug,p_published_revision:input.published_revision,p_student_name:input.student_name,p_phone:input.phone,p_contact_consent:true,p_privacy_acknowledged:true,
    p_privacy_policy_reference:input.privacy_policy_reference,p_email:input.email??null,
    p_course_slug:input.course_slug??null,p_branch_ref:input.branch_ref??null,p_message:input.message??null,
    p_attribution:input.attribution as never,p_idempotency_key:input.idempotency_key??null,
  } as never);
  if(error){
    const message=error.message??'';
    if(message.includes('WEBSITE_NOT_FOUND')||message.includes('WEBSITE_UNAVAILABLE'))throw new AppError(404,'WEBSITE_NOT_FOUND','Website not found');
    if(message.includes('WEBSITE_ENQUIRY_DISABLED'))throw new AppError(404,'PUBLIC_ENQUIRY_UNAVAILABLE','Enquiry form is unavailable');
    if(message.includes('PRIVACY_POLICY_UNAVAILABLE')||message.includes('ENTITLEMENT_LIMIT_EXCEEDED')||message.includes('ENTITLEMENT_DISABLED')||message.includes('SUBSCRIPTION_REQUIRED'))throw new AppError(503,'PUBLIC_ENQUIRY_UNAVAILABLE','Enquiry form is temporarily unavailable');
    if(message.includes('INVALID_COURSE_SELECTION'))throw new AppError(400,'INVALID_COURSE_SELECTION','Selected course is not available');
    if(message.includes('INVALID_BRANCH_SELECTION'))throw new AppError(400,'INVALID_BRANCH_SELECTION','Selected branch is not available');
    if(message.includes('COURSE_BRANCH_INCOMPATIBLE'))throw new AppError(400,'COURSE_BRANCH_INCOMPATIBLE','Selected course is not available at this branch');
    if(message.includes('IDEMPOTENCY_KEY_REUSE'))throw new AppError(409,'IDEMPOTENCY_KEY_REUSE','Idempotency key was already used with different enquiry details');
    throw new AppError(503,'PUBLIC_ENQUIRY_FAILED','Unable to submit enquiry');
  }
  const result=data as unknown as {accepted:true;message:string;replayed:boolean};
  return{accepted:true,message:result.message,replayed:result.replayed};
}
