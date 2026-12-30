import { userDb } from '../../config/db.js';
import { AppError } from '../../middleware/error.middleware.js';
import { summarizeStudentFinances } from './fees/fees.repository.js';
import type { CreateDocumentInput, CreateStudentInput, ListStudentsQuery, UpdateStudentInput, VerifyDocumentInput } from './profiles.schema.js';

const fields = 'id,institute_id,auth_id,student_code,first_name,last_name,date_of_birth,gender,email,phone,photo_url,blood_group,address,city,state,postal_code,guardian_details,education_details,notification_preferences,notes,status,created_by,created_at,updated_at';
const docFields = 'id,institute_id,student_id,file_id,document_type,name,description,verification_status,verified_by,verified_at,uploaded_by,created_at,updated_at';
const mapError = (e: { code?: string; message?: string }): never => { const m = e.message ?? ''; if (m.includes('ENTITLEMENT_LIMIT_EXCEEDED')) throw new AppError(409,'ENTITLEMENT_LIMIT_EXCEEDED','The active student quota has been reached'); if (m.includes('SUBSCRIPTION_REQUIRED')) throw new AppError(403,'SUBSCRIPTION_REQUIRED','An active subscription is required to perform this business operation'); if (m.includes('ENTITLEMENT_DISABLED')) throw new AppError(403,'ENTITLEMENT_DISABLED','The student quota entitlement is not enabled'); if (m.includes('STUDENT_DUPLICATE_SUSPECTED')) throw new AppError(409,'STUDENT_DUPLICATE_SUSPECTED','A likely duplicate student profile already exists'); if (m.includes('STUDENT_NOT_FOUND')) throw new AppError(404,'STUDENT_NOT_FOUND','Student not found in this institute'); if (m.includes('DOCUMENT_NOT_FOUND')) throw new AppError(404,'DOCUMENT_NOT_FOUND','Document not found in this institute'); if (m.includes('STUDENT_ACCESS_DENIED')) throw new AppError(403,'STUDENT_ACCESS_DENIED','You do not have permission for this student resource'); if (m.includes('INVALID_GUARDIANS') || m.includes('MULTIPLE_PRIMARY')) throw new AppError(400,'INVALID_GUARDIANS','Guardian details are invalid'); if (e.code === '23505') throw new AppError(409,'DUPLICATE_RESOURCE','The requested resource already exists'); if (e.code === '23503') throw new AppError(400,'INVALID_REFERENCE','A referenced resource does not belong to this institute'); throw new AppError(400,'STUDENT_OPERATION_FAILED','Unable to complete the student operation'); };
export async function listStudents(token: string, instituteId: string, q: ListStudentsQuery) { let query = userDb(token).from('students').select(fields,{count:'exact'}).eq('institute_id',instituteId).order('created_at',{ascending:false}).order('id',{ascending:true}).range(q.offset,q.offset+q.limit-1); if(q.status) query=query.eq('status',q.status); if(q.email) query=query.ilike('email',q.email); if(q.phone) query=query.eq('phone',q.phone); if(q.search) query=query.or(`student_code.ilike.%${q.search}%,first_name.ilike.%${q.search}%,last_name.ilike.%${q.search}%,email.ilike.%${q.search}%,phone.ilike.%${q.search}%`); const {data,count,error}=await query; if(error) throw error; return {students:data??[],total:count??0}; }
export async function getStudent(token:string,instituteId:string,id:string){const {data,error}=await userDb(token).from('students').select(fields).eq('institute_id',instituteId).eq('id',id).maybeSingle();if(error)throw error;if(!data)return null;return data;}
export async function createStudent(token:string,instituteId:string,i:CreateStudentInput){const {data,error}=await userDb(token).rpc('create_student_profile',{p_institute_id:instituteId,p_first_name:i.first_name,p_last_name:i.last_name??null,p_date_of_birth:i.date_of_birth??null,p_gender:i.gender??null,p_email:i.email??null,p_phone:i.phone??null,p_photo_url:i.photo_url??null,p_blood_group:i.blood_group??null,p_address:i.address??null,p_city:i.city??null,p_state:i.state??null,p_postal_code:i.postal_code??null,p_guardian_details:i.guardian_details,p_education_details:i.education_details,p_notification_preferences:i.notification_preferences,p_notes:i.notes??null} as never);if(error)mapError(error);return data;}
export async function updateStudent(token:string,instituteId:string,id:string,i:UpdateStudentInput){const {data,error}=await userDb(token).rpc('update_student_profile',{p_institute_id:instituteId,p_student_id:id,p_first_name:i.first_name??null,p_last_name:i.last_name??null,p_date_of_birth:i.date_of_birth??null,p_gender:i.gender??null,p_email:i.email??null,p_phone:i.phone??null,p_photo_url:i.photo_url??null,p_blood_group:i.blood_group??null,p_address:i.address??null,p_city:i.city??null,p_state:i.state??null,p_postal_code:i.postal_code??null,p_guardian_details:i.guardian_details??null,p_education_details:i.education_details??null,p_notification_preferences:i.notification_preferences??null,p_notes:i.notes??null,p_status:i.status??null} as never);if(error)mapError(error);return data;}
export async function listDocuments(token:string,instituteId:string,studentId:string){
  const db = userDb(token);
  const {data,error}=await db.from('student_documents').select(docFields).eq('institute_id',instituteId).eq('student_id',studentId).order('created_at',{ascending:false});
  if(error)throw error;
  const rows = data ?? [];
  if (rows.length === 0) return [];
  const fileIds = [...new Set(rows.map((r) => r.file_id))];
  const { data: files, error: fileErr } = await db
    .from('shared_files')
    .select('id,original_filename,mime_type,size_bytes,storage_provider,storage_key,visibility,status')
    .eq('institute_id', instituteId)
    .in('id', fileIds);
  if (fileErr) throw fileErr;
  const fileMap = new Map((files ?? []).map((f) => [f.id, f]));
  return rows.map((row) => ({ ...row, file: fileMap.get(row.file_id) ?? null }));
}
export async function createDocument(token:string,instituteId:string,studentId:string,i:CreateDocumentInput){const {data,error}=await userDb(token).rpc('create_student_document',{p_institute_id:instituteId,p_student_id:studentId,p_storage_provider:i.file.storage_provider,p_storage_key:i.file.storage_key,p_original_filename:i.file.original_filename,p_mime_type:i.file.mime_type,p_size_bytes:i.file.size_bytes,p_checksum:i.file.checksum??null,p_document_type:i.document_type,p_name:i.name,p_description:i.description??null} as never);if(error)mapError(error);return data;}
export async function verifyDocument(token:string,instituteId:string,studentId:string,documentId:string,i:VerifyDocumentInput){const {data,error}=await userDb(token).rpc('verify_student_document',{p_institute_id:instituteId,p_student_id:studentId,p_document_id:documentId,p_verification_status:i.verification_status} as never);if(error)mapError(error);return data;}

export async function getStudentOverviewSummary(
  token: string,
  instituteId: string,
  studentId: string,
  scopes: { enrollments: boolean; fees: boolean; documents: boolean; enquiries: boolean },
) {
  const db = userDb(token);
  const [enrollmentsRes, financialSummary, documentsRes, enquiriesRes] = await Promise.all([
    scopes.enrollments
      ? db.from('student_enrollments').select('id,status').eq('institute_id', instituteId).eq('student_id', studentId)
      : Promise.resolve({ data: null, error: null }),
    scopes.fees
      ? summarizeStudentFinances(token, instituteId, studentId)
      : Promise.resolve(null),
    scopes.documents
      ? db.from('student_documents').select('id,verification_status').eq('institute_id', instituteId).eq('student_id', studentId)
      : Promise.resolve({ data: null, error: null }),
    scopes.enquiries
      ? db
          .from('student_enquiries')
          .select('id,enquiry_code,branch_id,source,status,converted_at,created_at')
          .eq('institute_id', instituteId)
          .eq('student_id', studentId)
          .order('created_at', { ascending: false })
      : Promise.resolve({ data: null, error: null }),
  ]);

  if (enrollmentsRes.error) throw enrollmentsRes.error;
  if (documentsRes.error) throw documentsRes.error;
  if (enquiriesRes.error) throw enquiriesRes.error;

  const enrollmentSummary = enrollmentsRes.data
    ? {
        total: enrollmentsRes.data.length,
        active: enrollmentsRes.data.filter((e) => e.status === 'active').length,
        on_hold: enrollmentsRes.data.filter((e) => e.status === 'on_hold').length,
        completed: enrollmentsRes.data.filter((e) => e.status === 'completed').length,
        cancelled: enrollmentsRes.data.filter((e) => e.status === 'cancelled').length,
      }
    : null;

  const documentSummary = documentsRes.data
    ? {
        total: documentsRes.data.length,
        pending: documentsRes.data.filter((d) => d.verification_status === 'pending').length,
        verified: documentsRes.data.filter((d) => d.verification_status === 'verified').length,
        rejected: documentsRes.data.filter((d) => d.verification_status === 'rejected').length,
      }
    : null;

  return {
    enrollment_summary: enrollmentSummary,
    financial_summary: financialSummary,
    document_summary: documentSummary,
    enquiries: enquiriesRes.data ?? null,
  };
}
