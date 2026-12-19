import { Router, type Request } from 'express';
import { z } from 'zod';
import { userDb } from '../../../config/db.js';
import { adminDb } from '../../../config/db.js';
import { requireInstituteAuth } from '../../../middleware/institute-auth.middleware.js';
import { requireInstituteContext } from '../../../middleware/institute-context.middleware.js';
import { requireAnyInstitutePermission, requireInstitutePermission } from '../../../middleware/institute-rbac.middleware.js';
import { requireActiveSubscription, requireFeatureEntitlement } from '../../../middleware/subscription.middleware.js';
import { AppError } from '../../../middleware/error.middleware.js';
import { mapAcademicPgError } from '../academic.helper.js';
import type { Json } from '../../../types/supabase.js';

const uuid = z.uuid();
const optionSchema = z.object({ id: uuid, content: z.record(z.string(), z.unknown()) }).strict();
const questionSchema = z.object({
  subject_id: uuid,
  question_type: z.enum(['single_choice','multiple_choice']),
  content: z.record(z.string(), z.unknown()),
  options: z.array(optionSchema).min(2).max(10),
  correct_option_ids: z.array(uuid).min(1),
  explanation: z.record(z.string(), z.unknown()).nullable().optional(),
  default_marks: z.number().positive().max(999999.99).default(1),
  default_negative_marks: z.number().min(0).max(999999.99).default(0),
}).strict().superRefine((value, ctx) => {
  const optionIds = new Set(value.options.map((option) => option.id));
  if (optionIds.size !== value.options.length || value.correct_option_ids.some((id) => !optionIds.has(id))) ctx.addIssue({ code: 'custom', message: 'Option identifiers must be unique and correct options must belong to the question' });
  if (new Set(value.correct_option_ids).size !== value.correct_option_ids.length) ctx.addIssue({ code: 'custom', message: 'Correct options must be unique' });
  if (value.question_type === 'single_choice' && value.correct_option_ids.length !== 1) ctx.addIssue({ code: 'custom', message: 'Single choice questions require exactly one correct option' });
});
const configureSchema = z.object({
  purpose: z.enum(['competitive','practice']), availability_starts_at: z.iso.datetime({ offset: true }), availability_ends_at: z.iso.datetime({ offset: true }),
  duration_minutes: z.number().int().positive().nullable(), max_attempts: z.number().int().min(0).default(1),
  shuffle_questions: z.boolean().default(false), shuffle_options: z.boolean().default(false),
  result_visibility: z.enum(['immediate_score','after_closing','after_publication']).default('immediate_score'),
  answer_visibility: z.enum(['after_submission','after_closing','after_publication','never']).default('after_submission'),
}).strict().refine((v) => new Date(v.availability_ends_at) > new Date(v.availability_starts_at), { path: ['availability_ends_at'], message: 'Availability end must follow start' });
const attachSchema = z.object({ questions: z.array(z.object({ question_id: uuid, question_order: z.number().int().min(0), marks: z.number().positive(), negative_marks: z.number().min(0).default(0) }).strict()).min(1).max(300) }).strict();

const identity = (req: Request) => {
  if (!req.instituteAuth || !req.instituteContext) throw new AppError(401, 'UNAUTHENTICATED', 'Institute authentication required');
  return { token: req.instituteAuth.accessToken, instituteId: req.instituteContext.instituteId };
};

export const createExamConfigurationRouter = () => {
  const router = Router({ mergeParams: true });
  const guard = [requireInstituteAuth, requireInstituteContext, requireActiveSubscription, requireFeatureEntitlement('academic.enabled'), requireInstitutePermission('academic.exams.manage')];
  router.get('/academic-questions', ...guard, async (req, res) => {
    const { token, instituteId } = identity(req);
    const subjectId = req.query.subject_id ? uuid.parse(req.query.subject_id) : null;
    let query = userDb(token).from('academic_questions').select('id,institute_id,subject_id,question_type,content,options,explanation,default_marks,default_negative_marks,status,version,created_at,updated_at').eq('institute_id', instituteId).eq('status','active').order('updated_at',{ascending:false}).limit(100);
    if (subjectId) query = query.eq('subject_id',subjectId);
    const { data, error } = await query;
    if (error) mapAcademicPgError(error);
    res.status(200).json({ data: { questions: data ?? [] } });
  });
  router.post('/academic-questions', ...guard, async (req, res) => {
    const { token, instituteId } = identity(req); const input = questionSchema.parse(req.body);
    const memberId = req.instituteContext!.memberId;
    const { data, error } = await userDb(token).from('academic_questions').insert({ institute_id: instituteId, created_by: memberId, ...input, content: input.content as NonNullable<Json>, options: input.options as unknown as NonNullable<Json>, explanation: input.explanation as Json | null | undefined, correct_option_ids: input.correct_option_ids }).select('id,institute_id,subject_id,question_type,content,options,explanation,default_marks,default_negative_marks,status,version,created_at,updated_at').single();
    if (error) mapAcademicPgError(error);
    res.status(201).json({ data: { question: data } });
  });
  router.put('/academic-exams/:examId/configuration', ...guard, async (req, res) => {
    const { token, instituteId } = identity(req); const examId = uuid.parse(req.params.examId); const input = configureSchema.parse(req.body);
    const { data, error } = await userDb(token).rpc('configure_online_academic_exam', { p_institute_id: instituteId, p_exam_id: examId, p_purpose: input.purpose, p_availability_starts_at: input.availability_starts_at, p_availability_ends_at: input.availability_ends_at, p_duration_minutes: input.duration_minutes as number, p_max_attempts: input.max_attempts, p_shuffle_questions: input.shuffle_questions, p_shuffle_options: input.shuffle_options, p_result_visibility: input.result_visibility, p_answer_visibility: input.answer_visibility });
    if (error) mapAcademicPgError(error);
    res.status(200).json({ data });
  });
  router.put('/academic-exams/:examId/papers/:paperId/questions', ...guard, async (req, res) => {
    const { token, instituteId } = identity(req); const examId = uuid.parse(req.params.examId); const paperId = uuid.parse(req.params.paperId); const input = attachSchema.parse(req.body);
    const { data, error } = await userDb(token).rpc('set_academic_exam_questions', { p_institute_id: instituteId, p_exam_id: examId, p_paper_id: paperId, p_questions: input.questions });
    if (error) mapAcademicPgError(error);
    res.status(200).json({ data });
  });
  router.post('/academic-exams/:examId/publish-online', ...guard, async (req, res) => {
    const { token, instituteId } = identity(req); const examId = uuid.parse(req.params.examId);
    const { data, error } = await userDb(token).rpc('publish_online_academic_exam', { p_institute_id: instituteId, p_exam_id: examId });
    if (error) mapAcademicPgError(error);
    res.status(200).json({ data });
  });
  router.get('/academic-exams/:examId/question-analytics', requireInstituteAuth, requireInstituteContext, requireAnyInstitutePermission('academic.exams.read','academic.exams.manage'), async (req,res) => {
    const { token, instituteId } = identity(req); const examId=uuid.parse(req.params.examId);
    const mode=z.enum(['all','first','latest']).default('all').parse(req.query.attempts);
    const { data: allowed, error: accessError } = await userDb(token).from('academic_exams').select('id').eq('institute_id',instituteId).eq('id',examId).maybeSingle();
    if(accessError)mapAcademicPgError(accessError); if(!allowed)throw new AppError(404,'EXAM_NOT_FOUND','Academic examination not found');
    const db=adminDb();
    const {data:attempts,error:attemptError}=await db.from('academic_exam_attempts').select('id,student_id,attempt_number,status,created_at').eq('institute_id',instituteId).eq('exam_id',examId).in('status',['evaluated','expired']);
    if(attemptError)mapAcademicPgError(attemptError);
    let selected=attempts??[];
    if(mode!=='all'){
      const perStudent=new Map<string,typeof selected[number]>();
      for(const attempt of selected){const previous=perStudent.get(attempt.student_id);if(!previous || (mode==='first' ? attempt.attempt_number<previous.attempt_number : attempt.attempt_number>previous.attempt_number))perStudent.set(attempt.student_id,attempt);}
      selected=[...perStudent.values()];
    }
    const attemptIds=selected.map((attempt)=>attempt.id);
    const {data:snapshots,error:snapshotError}=await db.from('academic_exam_question_snapshots').select('id,exam_subject_id,question_order,question_type,content,options,marks,negative_marks').eq('institute_id',instituteId).eq('exam_id',examId).order('question_order');
    if(snapshotError)mapAcademicPgError(snapshotError);
    const {data:answers,error:answerError}=attemptIds.length?await db.from('academic_exam_attempt_answers').select('attempt_id,question_snapshot_id,selected_option_ids,evaluation_status').eq('institute_id',instituteId).in('attempt_id',attemptIds):{data:[],error:null};
    if(answerError)mapAcademicPgError(answerError);
    const questions=(snapshots??[]).map((question)=>{
      const rows=(answers??[]).filter((answer)=>answer.question_snapshot_id===question.id);
      const byAttempt=new Map(rows.map((answer)=>[answer.attempt_id,answer]));
      const evaluatedRows=selected.map((attempt)=>byAttempt.get(attempt.id));
      const optionIds=(Array.isArray(question.options)?question.options:[]).map((option)=>String((option as {id?:unknown}).id??'')).filter(Boolean);
      const optionCounts=Object.fromEntries(optionIds.map((id)=>[id,evaluatedRows.filter((answer)=>answer?.selected_option_ids.includes(id)).length]));
      const correct=evaluatedRows.filter((answer)=>answer?.evaluation_status==='correct').length;
      const incorrect=evaluatedRows.filter((answer)=>answer?.evaluation_status==='incorrect').length;
      const unanswered=evaluatedRows.length-correct-incorrect;
      return {question_id:question.id,exam_subject_id:question.exam_subject_id,question_order:question.question_order,question_type:question.question_type,question:question.content,attempts:evaluatedRows.length,correct,incorrect,unanswered,accuracy_percentage:evaluatedRows.length?Number((correct/evaluatedRows.length*100).toFixed(2)):null,option_selection_counts:optionCounts};
    });
    res.status(200).json({data:{attempt_basis:mode,unique_participants:new Set((attempts??[]).map((a)=>a.student_id)).size,participating_students:new Set(selected.map((a)=>a.student_id)).size,completed_attempts:selected.length,questions}});
  });
  return router;
};
