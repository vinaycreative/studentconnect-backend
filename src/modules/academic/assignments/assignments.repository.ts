import { userDb } from '../../../config/db.js';
import type { Json } from '../../../types/supabase.js';
import { mapAcademicPgError } from '../academic.helper.js';
import type { AssignmentFilters, CreateAssignmentInput, UpdateAssignmentInput } from './assignments.schema.js';

type AssignmentRow = Record<string, unknown> & { id: string; institute_id: string; published_at: string | null; due_at: string | null };
const dbFor = (token: string) => userDb(token) as unknown as ReturnType<typeof userDb>;
export async function listAssignments(token: string, instituteId: string, filters: AssignmentFilters) {
  const db = dbFor(token);
  let ids: string[] | undefined;
  if (filters.batch_id || filters.enrollment_id) {
    let tq = db.from('academic_assignment_targets').select('assignment_id').eq('institute_id', instituteId);
    if (filters.batch_id) tq = tq.eq('batch_id', filters.batch_id);
    if (filters.enrollment_id) tq = tq.eq('enrollment_id', filters.enrollment_id);
    const tr = await tq; if (tr.error) mapAcademicPgError(tr.error);
    ids = [...new Set((tr.data ?? []).map((r) => r.assignment_id))];
    if (!ids.length) return { assignments: [], total: 0 };
  }
  let q = db.from('academic_assignments').select('*', { count: 'exact' }).eq('institute_id', instituteId).order('updated_at',{ascending:false}).order('id').range(filters.offset,filters.offset+filters.limit-1);
  if(filters.status) q=q.eq('status',filters.status); if(filters.subject_id)q=q.eq('subject_id',filters.subject_id); if(ids)q=q.in('id',ids); if(filters.search)q=q.ilike('title',`%${filters.search.replace(/[,%_]/g,'')}%`);
  const {data,count,error}=await q; if(error)mapAcademicPgError(error);
  const rows=(data??[]) as AssignmentRow[]; const targets=rows.length?await listTargets(token,instituteId,rows.map(r=>r.id)):[];
  return {assignments:rows.map(r=>({...r,targets:targets.filter(t=>t.assignment_id===r.id)})),total:count??0};
}
export async function getAssignment(token:string,instituteId:string,id:string){
  const db=dbFor(token);const {data,error}=await db.from('academic_assignments').select('*').eq('institute_id',instituteId).eq('id',id).maybeSingle();if(error)mapAcademicPgError(error);if(!data)return null;
  return {...data,targets:await listTargets(token,instituteId,[id])};
}
async function listTargets(token:string,instituteId:string,ids:string[]){const {data,error}=await dbFor(token).from('academic_assignment_targets').select('*').eq('institute_id',instituteId).in('assignment_id',ids).order('id');if(error)mapAcademicPgError(error);return data??[];}
async function assignmentRpc(token:string,instituteId:string,action:string,id:string|null,payload:object){const {data,error}=await dbFor(token).rpc('manage_academic_assignment',{p_institute_id:instituteId,p_action:action,...(id?{p_assignment_id:id}:{}),p_payload:payload as Json});if(error)mapAcademicPgError(error);return data;}
export const createAssignment=(t:string,i:string,p:CreateAssignmentInput)=>assignmentRpc(t,i,'create',null,p);
export const updateAssignment=(t:string,i:string,id:string,p:UpdateAssignmentInput)=>assignmentRpc(t,i,'update',id,p);
export const setTargets=(t:string,i:string,id:string,targets:object[])=>assignmentRpc(t,i,'targets',id,{targets});
export const transitionAssignment=(t:string,i:string,id:string,action:'publish'|'close'|'cancel'|'archive')=>assignmentRpc(t,i,action,id,{});
export async function listSubmissions(token:string,instituteId:string,assignmentId:string,offset:number,limit:number){const db=dbFor(token);const [{data,count,error},{data:assignment,error:ae}]=await Promise.all([db.from('academic_student_assignment_submissions').select('*',{count:'exact'}).eq('institute_id',instituteId).eq('assignment_id',assignmentId).order('submitted_at').range(offset,offset+limit-1),db.from('academic_assignments').select('due_at').eq('institute_id',instituteId).eq('id',assignmentId).maybeSingle()]);if(error)mapAcademicPgError(error);if(ae)mapAcademicPgError(ae);const dueAt=assignment?.due_at??null;return{submissions:(data??[]).map(row=>({...row,is_late:Boolean(dueAt&&row.submitted_at>dueAt)})),total:count??0};}
export async function getSubmission(token:string,instituteId:string,assignmentId:string,submissionId:string){const {data,error}=await dbFor(token).from('academic_student_assignment_submissions').select('*').eq('institute_id',instituteId).eq('assignment_id',assignmentId).eq('id',submissionId).maybeSingle();if(error)mapAcademicPgError(error);if(!data)return null;const {data:assignment,error:ae}=await dbFor(token).from('academic_assignments').select('due_at').eq('institute_id',instituteId).eq('id',assignmentId).maybeSingle();if(ae)mapAcademicPgError(ae);return{...data,is_late:Boolean(assignment?.due_at&&data.submitted_at>assignment.due_at)};}
export async function createOrResubmit(token:string,instituteId:string,assignmentId:string,input:object){const {data,error}=await dbFor(token).rpc('manage_academic_assignment_submission',{p_institute_id:instituteId,p_action:'submit',p_assignment_id:assignmentId,p_enrollment_id:(input as {enrollment_id:string}).enrollment_id,p_payload:input as Json});if(error)mapAcademicPgError(error);return data;}
export async function recordOffline(token:string,instituteId:string,assignmentId:string,input:object){const {data,error}=await dbFor(token).rpc('manage_academic_assignment_submission',{p_institute_id:instituteId,p_action:'offline',p_assignment_id:assignmentId,p_enrollment_id:(input as {enrollment_id:string}).enrollment_id,p_payload:input as Json});if(error)mapAcademicPgError(error);return data;}
export async function evaluate(token:string,instituteId:string,assignmentId:string,submissionId:string,input:object){const {data,error}=await dbFor(token).rpc('manage_academic_assignment_submission',{p_institute_id:instituteId,p_action:'evaluate',p_assignment_id:assignmentId,p_submission_id:submissionId,p_payload:input as Json});if(error)mapAcademicPgError(error);return data;}
export async function studentAssignments(token:string,instituteId:string,studentId:string,limit:number,offset:number,status?:string){
  const {data,error}=await dbFor(token).rpc('list_student_academic_assignments',{p_institute_id:instituteId,p_student_id:studentId,p_limit:limit,p_offset:offset,...(status?{p_status:status}:{})});
  if(error)mapAcademicPgError(error);const result=(data??{assignments:[],total:0}) as unknown as {assignments:unknown[];total:number};return result;
}
export async function summary(token:string,instituteId:string,assignmentId:string){
  const {data,error}=await dbFor(token).from('academic_student_assignment_submissions').select('status,submitted_at').eq('institute_id',instituteId).eq('assignment_id',assignmentId);if(error)mapAcademicPgError(error);
  const {data:a,error:ae}=await dbFor(token).from('academic_assignments').select('due_at').eq('institute_id',instituteId).eq('id',assignmentId).single();if(ae)mapAcademicPgError(ae);
  const dueAt=a?.due_at??null;const all=data??[];return{total_submitted:all.length,submitted:all.filter(x=>x.status==='submitted').length,evaluated:all.filter(x=>x.status==='evaluated').length,returned:all.filter(x=>x.status==='returned').length,late:all.filter(x=>dueAt&&x.submitted_at>dueAt).length};
}
