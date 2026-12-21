import { Router, type Request } from 'express';
import { z } from 'zod';
import { adminDb, userDb } from '../../../config/db.js';
import { AppError } from '../../../middleware/error.middleware.js';
import { requireInstituteAuth } from '../../../middleware/institute-auth.middleware.js';
import { requireInstituteContext } from '../../../middleware/institute-context.middleware.js';
import { requireInstitutePermission } from '../../../middleware/institute-rbac.middleware.js';
import { requireActiveSubscription, requireFeatureEntitlement } from '../../../middleware/subscription.middleware.js';
import { requireStudentAuth } from '../../../middleware/student-auth.middleware.js';
import { requireStudentAcademicContext } from '../../../middleware/student-institute-context.middleware.js';
import { mapAcademicPgError } from '../academic.helper.js';

const uuid=z.uuid();
const scopeSchema=z.object({scope_type:z.enum(['batch','branch','institute']),scope_id:uuid.optional()}).strict().refine((v)=>(v.scope_type==='institute')===(v.scope_id===undefined));
const pageSchema=z.object({limit:z.coerce.number().int().min(1).max(100).default(50),offset:z.coerce.number().int().min(0).default(0),search:z.string().trim().max(100).optional(),student_id:uuid.optional(),scope_type:z.enum(['batch','branch','institute']),scope_id:uuid.optional()}).strict();
const rewardSchema=z.object({scope_type:z.enum(['batch','branch','institute']),scope_id:uuid.optional(),rank_from:z.number().int().positive(),rank_through:z.number().int().positive(),name:z.string().trim().min(1).max(160),description:z.string().trim().max(2000).nullable().optional(),value_amount:z.number().min(0).nullable().optional(),currency:z.string().regex(/^[A-Z]{3}$/).nullable().optional()}).strict().refine((v)=>(v.scope_type==='institute')===(v.scope_id===undefined)).refine((v)=>v.rank_through>=v.rank_from);
const rankingConfigSchema=z.object({enabled:z.boolean(),scopes:z.array(z.enum(['batch','branch','institute'])).max(3),visibility:z.enum(['private','own_rank','full_leaderboard']).default('private')}).strict();
const rewardParams=z.object({instituteId:uuid,examId:uuid,rewardId:uuid});
const auth=(req:Request)=>{if(!req.instituteAuth||!req.instituteContext)throw new AppError(401,'UNAUTHENTICATED','Institute authentication required');return {token:req.instituteAuth.accessToken,instituteId:req.instituteContext.instituteId};};
const assertExamReadAccess=async(token:string,instituteId:string,examId:string)=>{const {data,error}=await userDb(token).from('academic_exams').select('id').eq('institute_id',instituteId).eq('id',examId).maybeSingle();if(error)mapAcademicPgError(error);if(!data)throw new AppError(404,'EXAM_NOT_FOUND','Academic examination not found');};

export const createExamRankingsRouter=()=>{
 const router=Router({mergeParams:true});
 const crm=[requireInstituteAuth,requireInstituteContext,requireActiveSubscription,requireFeatureEntitlement('academic.enabled'),requireInstitutePermission('academic.exams.manage')];
 router.put('/academic-exams/:examId/rankings',...crm,async(req,res)=>{const {token,instituteId}=auth(req);const examId=uuid.parse(req.params.examId);const input=rankingConfigSchema.parse(req.body);const {data,error}=await userDb(token).rpc('configure_academic_exam_rankings',{p_institute_id:instituteId,p_exam_id:examId,p_enabled:input.enabled,p_scopes:input.scopes,p_visibility:input.visibility});if(error)mapAcademicPgError(error);res.status(200).json({data});});
 router.post('/academic-exams/:examId/rankings/finalize',...crm,async(req,res)=>{const {token,instituteId}=auth(req);const examId=uuid.parse(req.params.examId);const input=z.object({reason:z.string().trim().min(1).max(1000).optional()}).strict().parse(req.body??{});const {data,error}=await userDb(token).rpc('finalize_academic_exam_rankings',{p_institute_id:instituteId,p_exam_id:examId,...(input.reason?{p_reason:input.reason}:{})});if(error)mapAcademicPgError(error);res.status(200).json({data});});
 router.get('/academic-exams/:examId/leaderboard',requireInstituteAuth,requireInstituteContext,requireInstitutePermission('academic.exams.read'),async(req,res)=>{
  const {token,instituteId}=auth(req);const examId=uuid.parse(req.params.examId);const page=pageSchema.parse(req.query);const scope=scopeSchema.parse({scope_type:page.scope_type,scope_id:page.scope_id});
  const access=userDb(token).from('academic_exams').select('id').eq('institute_id',instituteId).eq('id',examId);const {data:exam,error:examError}=await access.maybeSingle();if(examError)mapAcademicPgError(examError);if(!exam)throw new AppError(404,'EXAM_NOT_FOUND','Academic examination not found');
  let runs=adminDb().from('academic_exam_rankings').select('id,participant_count,version,finalized_at,status').eq('institute_id',instituteId).eq('exam_id',examId).eq('scope_type',scope.scope_type).eq('status','finalized');
  if(scope.scope_type==='institute')runs=runs.is('batch_id',null).is('branch_id',null);else if(scope.scope_type==='batch')runs=runs.eq('batch_id',scope.scope_id!);else runs=runs.eq('branch_id',scope.scope_id!);
  const {data:run,error:runError}=await runs.maybeSingle();if(runError)mapAcademicPgError(runError);if(!run)throw new AppError(404,'RANKING_NOT_FINALIZED','Final rankings are not available');
  let entries=adminDb().from('academic_exam_ranking_entries').select('id,student_id,enrollment_id,batch_id,branch_id,rank,obtained_marks,maximum_marks,percentage,students!inner(id,student_code,first_name,last_name,photo_url)',{count:'exact'}).eq('institute_id',instituteId).eq('ranking_id',run.id).order('rank').order('student_id');
  if(page.student_id)entries=entries.eq('student_id',page.student_id);
  if(page.search)entries=entries.or(`first_name.ilike.%${page.search}%,last_name.ilike.%${page.search}%,student_code.ilike.%${page.search}%`,{referencedTable:'students'});
  const {data:rows,count,error}=await entries.range(page.offset,page.offset+page.limit-1);if(error)mapAcademicPgError(error);
  const rowIds=(rows??[]).map((row)=>row.id);const {data:awards,error:awardError}=rowIds.length?await adminDb().from('academic_exam_reward_awards').select('ranking_entry_id,status,academic_exam_rewards!inner(id,name,description,value_amount,currency,scope_type,rank_from,rank_through)').in('ranking_entry_id',rowIds):{data:[],error:null};if(awardError)mapAcademicPgError(awardError);
  res.status(200).json({data:{ranking:{scope_type:scope.scope_type,scope_id:scope.scope_id??null,version:run.version,finalized_at:run.finalized_at,participant_count:run.participant_count},entries:(rows??[]).map((row)=>({...row,rewards:(awards??[]).filter((award)=>award.ranking_entry_id===row.id)}))},pagination:{total:count??0,limit:page.limit,offset:page.offset}});
 });
 router.get('/academic-exams/:examId/rewards',requireInstituteAuth,requireInstituteContext,requireInstitutePermission('academic.exams.read'),async(req,res)=>{const {token,instituteId}=auth(req);const examId=uuid.parse(req.params.examId);await assertExamReadAccess(token,instituteId,examId);const {data,error}=await adminDb().from('academic_exam_rewards').select('*').eq('institute_id',instituteId).eq('exam_id',examId).order('scope_type').order('rank_from');if(error)mapAcademicPgError(error);res.status(200).json({data:{rewards:data??[]}});});
 router.post('/academic-exams/:examId/rewards',...crm,async(req,res)=>{const {token,instituteId}=auth(req);const examId=uuid.parse(req.params.examId);const input=rewardSchema.parse(req.body);const payload={...input,scope_id:input.scope_id??null,value_amount:input.value_amount??null,currency:input.currency??null};const {data,error}=await userDb(token).rpc('manage_academic_exam_reward',{p_institute_id:instituteId,p_exam_id:examId,p_action:'create',p_payload:payload});if(error)mapAcademicPgError(error);res.status(201).json({data:{reward:data}});});
 router.patch('/academic-exams/:examId/rewards/:rewardId',...crm,async(req,res)=>{const {token,instituteId}=auth(req);const {examId,rewardId}=rewardParams.parse(req.params);const input=rewardSchema.omit({scope_type:true,scope_id:true}).parse(req.body);const {data,error}=await userDb(token).rpc('manage_academic_exam_reward',{p_institute_id:instituteId,p_exam_id:examId,p_reward_id:rewardId,p_action:'update',p_payload:{...input,value_amount:input.value_amount??null,currency:input.currency??null}});if(error)mapAcademicPgError(error);res.status(200).json({data:{reward:data}});});
 router.delete('/academic-exams/:examId/rewards/:rewardId',...crm,async(req,res)=>{const {token,instituteId}=auth(req);const {examId,rewardId}=rewardParams.parse(req.params);const {data,error}=await userDb(token).rpc('manage_academic_exam_reward',{p_institute_id:instituteId,p_exam_id:examId,p_reward_id:rewardId,p_action:'delete'});if(error)mapAcademicPgError(error);res.status(200).json({data});});
 router.post('/academic-exams/:examId/rewards/:rewardId/cancel',...crm,async(req,res)=>{const {token,instituteId}=auth(req);const {examId,rewardId}=rewardParams.parse(req.params);const input=z.object({reason:z.string().trim().min(1).max(1000)}).parse(req.body);const {data,error}=await userDb(token).rpc('manage_academic_exam_reward',{p_institute_id:instituteId,p_exam_id:examId,p_reward_id:rewardId,p_action:'cancel',p_payload:input});if(error)mapAcademicPgError(error);res.status(200).json({data:{reward:data}});});
 router.post('/academic-exams/:examId/reward-awards/:awardId/:action',...crm,async(req,res)=>{const {token,instituteId}=auth(req);const awardId=uuid.parse(req.params.awardId);const action=z.enum(['confirm','distribute','cancel']).parse(req.params.action);const reason=action==='cancel'?z.object({reason:z.string().trim().min(1).max(1000)}).parse(req.body).reason:undefined;const {data,error}=await userDb(token).rpc('manage_academic_exam_reward_award',{p_institute_id:instituteId,p_award_id:awardId,p_action:action,p_reason:reason});if(error)mapAcademicPgError(error);res.status(200).json({data:{award:data}});});
 return router;
};

export const createStudentRankingsRouter=()=>{
 const router=Router({mergeParams:true});router.use(requireStudentAuth);
 router.get('/institutes/:instituteId/exams/:examId/rankings',requireStudentAcademicContext,async(req,res)=>{
  const instituteId=uuid.parse(req.params.instituteId);const examId=uuid.parse(req.params.examId);const profileId=req.studentInstituteContext!.studentId;
  const {data:exam,error:examError}=await adminDb().from('academic_exams').select('id,name,ranking_visibility,results_published_at').eq('institute_id',instituteId).eq('id',examId).maybeSingle();if(examError)mapAcademicPgError(examError);if(!exam||!exam.results_published_at||exam.ranking_visibility==='private')throw new AppError(404,'RANKING_NOT_FOUND','Ranking is not available');
  const {data:eligible,error:eligibilityError}=await adminDb().from('academic_student_exam_results').select('id,student_enrollments!inner(student_id),academic_exam_subjects!inner(exam_id)').eq('institute_id',instituteId).eq('student_enrollments.student_id',profileId).eq('academic_exam_subjects.exam_id',examId).limit(1);
  if(eligibilityError)mapAcademicPgError(eligibilityError);if(!eligible?.length)throw new AppError(404,'RANKING_NOT_FOUND','Student is not eligible for this examination');
  const {data:entries,error:entryError}=await adminDb().from('academic_exam_ranking_entries').select('id,rank,obtained_marks,maximum_marks,percentage,batch_id,branch_id,academic_exam_rankings!inner(id,scope_type,batch_id,branch_id,participant_count,version,finalized_at,status)').eq('institute_id',instituteId).eq('student_id',profileId).eq('academic_exam_rankings.exam_id',examId).eq('academic_exam_rankings.status','finalized');
  if(entryError)mapAcademicPgError(entryError);
  const {data:awards,error:awardError}=((entries??[]).length)?await adminDb().from('academic_exam_reward_awards').select('ranking_entry_id,status,academic_exam_rewards!inner(name,description,value_amount,currency,scope_type)').eq('institute_id',instituteId).in('ranking_entry_id',(entries??[]).map((entry)=>entry.id)).neq('status','cancelled'):{data:[],error:null};if(awardError)mapAcademicPgError(awardError);
  const response=(entries??[]).map((entry)=>({rank:entry.rank,obtained_marks:entry.obtained_marks,maximum_marks:entry.maximum_marks,percentage:entry.percentage,batch_id:entry.batch_id,branch_id:entry.branch_id,ranking:entry.academic_exam_rankings,rewards:(awards??[]).filter((award)=>award.ranking_entry_id===entry.id)}));
  let leaderboard:unknown[]|undefined;
  if(exam.ranking_visibility==='full_leaderboard'){
    const rankIds=[...new Set((entries??[]).map((entry)=>((entry.academic_exam_rankings as unknown as {id:string}).id)))];
    if(rankIds.length){const {data:top,error:topError}=await adminDb().from('academic_exam_ranking_entries').select('rank,obtained_marks,maximum_marks,percentage,students!inner(id,first_name,last_name,photo_url)').eq('institute_id',instituteId).in('ranking_id',rankIds).order('rank').order('student_id').limit(100);if(topError)mapAcademicPgError(topError);leaderboard=top??[];}else leaderboard=[];
  }
  return res.status(200).json({data:{exam:{id:exam.id,name:exam.name},own_rankings:response,...(leaderboard?{leaderboard}:{})}});
 });return router;
};
