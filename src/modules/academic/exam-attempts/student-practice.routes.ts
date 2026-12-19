import { Router } from 'express';
import { z } from 'zod';
import { adminDb } from '../../../config/db.js';
import { requireStudentAuth } from '../../../middleware/student-auth.middleware.js';
import { AppError } from '../../../middleware/error.middleware.js';
import { areAnswersVisible, isResultVisible, type AnswerVisibility, type ResultVisibility } from './visibility.js';

const uuid = z.uuid();
const querySchema = z.object({
  subject_id: uuid.optional(), search: z.string().trim().max(100).optional(), status: z.enum(['available','in_progress','completed','unattempted']).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(20), offset: z.coerce.number().int().min(0).default(0),
}).strict();

async function resolveStudent(authId: string, instituteId: string) {
  const { data, error } = await adminDb().from('students').select('id,institute_id,status').eq('auth_id',authId).eq('institute_id',instituteId).eq('status','active').maybeSingle();
  if (error) throw new AppError(500,'STUDENT_LOOKUP_FAILED','Unable to resolve student profile');
  if (!data) throw new AppError(404,'STUDENT_PROFILE_NOT_FOUND','No active student profile exists in this institute');
  return data;
}

export const createStudentPracticeRouter = () => {
  const router = Router({ mergeParams: true });
  router.use(requireStudentAuth);

  router.get('/institutes/:instituteId/practice-tests', async (req,res) => {
    const instituteId = uuid.parse(req.params.instituteId); const filters = querySchema.parse(req.query);
    const profile = await resolveStudent(req.studentAuth!.authId,instituteId);
    const db = adminDb();
    const { data: enrollments, error: enrollmentError } = await db.from('student_enrollments').select('id').eq('institute_id',instituteId).eq('student_id',profile.id).in('status',['active','on_hold']);
    if (enrollmentError) throw new AppError(500,'PRACTICE_DISCOVERY_FAILED','Unable to load eligible enrollments');
    const enrollmentIds = (enrollments ?? []).map((row) => row.id);
    if (!enrollmentIds.length) return res.status(200).json({ data: { practice_tests: [] }, pagination: { total: 0, limit: filters.limit, offset: filters.offset } });
    const { data: rosterRows, error: rosterError } = await db.from('academic_student_exam_results').select('enrollment_id,exam_subject_id').eq('institute_id',instituteId).in('enrollment_id',enrollmentIds);
    if (rosterError) throw new AppError(500,'PRACTICE_DISCOVERY_FAILED','Unable to load examination eligibility');
    const paperIds = [...new Set((rosterRows ?? []).map((row) => row.exam_subject_id))];
    if (!paperIds.length) return res.status(200).json({ data: { practice_tests: [] }, pagination: { total: 0, limit: filters.limit, offset: filters.offset } });
    let paperQuery = db.from('academic_exam_subjects').select('id,exam_id,subject_id,title,max_marks,sort_order').eq('institute_id',instituteId).in('id',paperIds);
    if (filters.subject_id) paperQuery = paperQuery.eq('subject_id',filters.subject_id);
    const { data: papers, error: paperError } = await paperQuery;
    if (paperError) throw new AppError(500,'PRACTICE_DISCOVERY_FAILED','Unable to load practice subjects');
    const examIds = [...new Set((papers ?? []).map((paper) => paper.exam_id))];
    if (!examIds.length) return res.status(200).json({ data: { practice_tests: [] }, pagination: { total: 0, limit: filters.limit, offset: filters.offset } });
    const { data: exams, error: examError } = await db.from('academic_exams').select('id,institute_id,name,description,purpose,delivery_mode,status,availability_starts_at,availability_ends_at,duration_minutes,max_attempts,shuffle_questions,shuffle_options,result_visibility,results_published_at').eq('institute_id',instituteId).eq('purpose','practice').eq('delivery_mode','online').in('status',['scheduled','in_progress']).in('id',examIds);
    if (examError) throw new AppError(500,'PRACTICE_DISCOVERY_FAILED','Unable to load practice tests');
    const now = Date.now();
    const openExams = (exams ?? []).filter((exam) => new Date(exam.availability_ends_at ?? 0).getTime() > now);
    const openIds = openExams.map((exam) => exam.id);
    const { data: attempts, error: attemptError } = openIds.length ? await db.from('academic_exam_attempts').select('id,exam_id,attempt_number,status,started_at,submitted_at,obtained_marks,maximum_marks,correct_answers,incorrect_answers,unanswered_questions,percentage').eq('institute_id',instituteId).eq('student_id',profile.id).in('exam_id',openIds) : { data: [], error: null };
    if (attemptError) throw new AppError(500,'PRACTICE_DISCOVERY_FAILED','Unable to load practice history');
    let results = openExams.map((exam) => {
      const examPapers = (papers ?? []).filter((paper) => paper.exam_id === exam.id);
      const examAttempts = (attempts ?? []).filter((attempt) => attempt.exam_id === exam.id);
      const completed = examAttempts.filter((attempt) => ['evaluated','expired'].includes(attempt.status));
      const visibleResults = completed.filter(() => isResultVisible(exam, exam.result_visibility as ResultVisibility, true));
      const scores = visibleResults.map((attempt) => Number(attempt.percentage ?? 0));
      const inProgress = examAttempts.some((attempt) => attempt.status === 'in_progress');
      const eligibleRows = (rosterRows ?? []).filter((row) => examPapers.some((paper) => paper.id === row.exam_subject_id));
      const questionCount = 0; // snapshots are queried below to avoid relying on the editable bank.
      return {
        id: exam.id, name: exam.name, description: exam.description,
        subjects: [...new Map(examPapers.filter((paper) => paper.subject_id).map((paper) => [paper.subject_id!, { id: paper.subject_id, title: paper.title }])).values()],
        total_questions: questionCount, maximum_marks: examPapers.reduce((sum,paper) => sum + Number(paper.max_marks),0),
        duration_minutes: exam.duration_minutes, availability_starts_at: exam.availability_starts_at, availability_ends_at: exam.availability_ends_at,
        attempt_limit: exam.max_attempts === 0 ? null : exam.max_attempts, remaining_attempts: exam.max_attempts === 0 ? null : Math.max(0,exam.max_attempts-examAttempts.length),
        attempt_count: examAttempts.length, personal_best_percentage: scores.length ? Math.max(...scores) : null,
        latest_attempt_percentage: visibleResults.length ? Number(visibleResults.sort((a,b) => new Date(b.submitted_at ?? b.started_at).getTime()-new Date(a.submitted_at ?? a.started_at).getTime())[0]?.percentage ?? 0) : null,
        status: inProgress ? 'in_progress' : completed.length ? 'completed' : 'unattempted', eligible_enrollment_count: new Set(eligibleRows.map((row) => row.enrollment_id)).size,
      };
    });
    if (filters.status) results = results.filter((test) => test.status === filters.status || (filters.status === 'available' && test.status === 'unattempted'));
    if (filters.search) results = results.filter((test) => test.name.toLowerCase().includes(filters.search!.toLowerCase()));
    results.sort((a,b) => a.name.localeCompare(b.name));
    const total = results.length;
    const page = results.slice(filters.offset,filters.offset+filters.limit);
    if (page.length) {
      const { data: snapshots, error: snapshotError } = await db.from('academic_exam_question_snapshots').select('exam_id').eq('institute_id',instituteId).in('exam_id',page.map((item) => item.id));
      if (snapshotError) throw new AppError(500,'PRACTICE_DISCOVERY_FAILED','Unable to load question totals');
      for (const item of page) item.total_questions = (snapshots ?? []).filter((row) => row.exam_id === item.id).length;
    }
    return res.status(200).json({ data: { practice_tests: page }, pagination: { total, limit: filters.limit, offset: filters.offset } });
  });

  router.get('/institutes/:instituteId/practice-progress', async (req,res) => {
    const instituteId = uuid.parse(req.params.instituteId); const profile = await resolveStudent(req.studentAuth!.authId,instituteId);
    const attempts: Array<{exam_id:string;status:string;obtained_marks:number|null;maximum_marks:number|null;correct_answers:number|null;incorrect_answers:number|null;unanswered_questions:number|null;percentage:number|null;submitted_at:string|null;created_at:string;academic_exams:{name:string;purpose:string;result_visibility:string;availability_ends_at:string|null;results_published_at:string|null;status:string}}> = [];
    for(let offset=0;;offset+=1000){
      const {data,error}=await adminDb().from('academic_exam_attempts').select('exam_id,status,obtained_marks,maximum_marks,correct_answers,incorrect_answers,unanswered_questions,percentage,submitted_at,created_at,academic_exams!inner(name,purpose,result_visibility,availability_ends_at,results_published_at,status)').eq('institute_id',instituteId).eq('student_id',profile.id).eq('academic_exams.purpose','practice').order('created_at',{ascending:false}).range(offset,offset+999);
      if(error)throw new AppError(500,'PRACTICE_PROGRESS_FAILED','Unable to load practice progress');
      attempts.push(...(data??[]) as typeof attempts);
      if((data??[]).length<1000)break;
    }
    const completed = attempts.filter((item) => ['evaluated','expired'].includes(item.status));
    const visibleResults = completed.filter((item) => isResultVisible(item.academic_exams, item.academic_exams.result_visibility as ResultVisibility, true));
    const visibleIds = new Set(visibleResults);
    const counts = visibleResults.reduce((acc,item) => ({ correct: acc.correct+Number(item.correct_answers ?? 0), incorrect: acc.incorrect+Number(item.incorrect_answers ?? 0), unanswered: acc.unanswered+Number(item.unanswered_questions ?? 0) }),{correct:0,incorrect:0,unanswered:0});
    const attemptedQuestions = counts.correct+counts.incorrect;
    const percentages = visibleResults.map((item) => Number(item.percentage ?? 0));
    return res.status(200).json({ data: {
      practice_test_count: new Set(completed.map((item) => item.exam_id)).size,
      attempt_count: attempts.length, completed_attempt_count: completed.length,
      average_percentage: percentages.length ? Number((percentages.reduce((sum,item)=>sum+item,0)/percentages.length).toFixed(2)) : null,
      accuracy_percentage: attemptedQuestions ? Number((counts.correct/attemptedQuestions*100).toFixed(2)) : null,
      ...counts, recent_attempts: attempts.slice(0,20).map((item) => visibleIds.has(item) ? item : { ...item, obtained_marks:null, maximum_marks:null, correct_answers:null, incorrect_answers:null, unanswered_questions:null, percentage:null }),
    } });
  });

  router.get('/institutes/:instituteId/practice-tests/:examId/attempts', async (req,res)=>{
    const instituteId=uuid.parse(req.params.instituteId); const examId=uuid.parse(req.params.examId); const profile=await resolveStudent(req.studentAuth!.authId,instituteId);
    const {data:exam,error:examError}=await adminDb().from('academic_exams').select('id,name,purpose,delivery_mode,result_visibility,availability_ends_at,results_published_at,status').eq('institute_id',instituteId).eq('id',examId).maybeSingle();
    if(examError)throw new AppError(500,'PRACTICE_HISTORY_FAILED','Unable to load practice test');
    if(!exam || exam.purpose!=='practice' || exam.delivery_mode!=='online')throw new AppError(404,'PRACTICE_TEST_NOT_FOUND','Practice test not found');
    const {data:attempts,error}=await adminDb().from('academic_exam_attempts').select('id,attempt_number,status,started_at,deadline_at,submitted_at,evaluated_at,total_questions,attempted_questions,correct_answers,incorrect_answers,unanswered_questions,maximum_marks,positive_marks,negative_marks,obtained_marks,percentage').eq('institute_id',instituteId).eq('exam_id',examId).eq('student_id',profile.id).order('attempt_number',{ascending:false});
    if(error)throw new AppError(500,'PRACTICE_HISTORY_FAILED','Unable to load practice attempt history');
    const visible = isResultVisible(exam, exam.result_visibility as ResultVisibility, true);
    return res.status(200).json({data:{exam:{id:exam.id,name:exam.name},attempts:(attempts??[]).map((attempt)=>visible?attempt:{...attempt,attempted_questions:null,correct_answers:null,incorrect_answers:null,unanswered_questions:null,maximum_marks:null,positive_marks:null,negative_marks:null,obtained_marks:null,percentage:null})}});
  });

  router.get('/institutes/:instituteId/practice-tests/:examId/attempts/:attemptId/review',async(req,res)=>{
    const instituteId=uuid.parse(req.params.instituteId); const examId=uuid.parse(req.params.examId); const attemptId=uuid.parse(req.params.attemptId); const profile=await resolveStudent(req.studentAuth!.authId,instituteId); const db=adminDb();
    const {data:attempt,error:attemptError}=await db.from('academic_exam_attempts').select('id,status,total_questions,attempted_questions,correct_answers,incorrect_answers,unanswered_questions,maximum_marks,obtained_marks,percentage,started_at,submitted_at').eq('institute_id',instituteId).eq('exam_id',examId).eq('student_id',profile.id).eq('id',attemptId).maybeSingle();
    if(attemptError)throw new AppError(500,'PRACTICE_REVIEW_FAILED','Unable to load practice attempt');
    if(!attempt || !['evaluated','expired'].includes(attempt.status))throw new AppError(404,'PRACTICE_ATTEMPT_NOT_FOUND','Completed practice attempt not found');
    const {data:exam,error:examError}=await db.from('academic_exams').select('id,name,purpose,answer_visibility,result_visibility,availability_ends_at,results_published_at,status').eq('institute_id',instituteId).eq('id',examId).maybeSingle();
    if(examError)throw new AppError(500,'PRACTICE_REVIEW_FAILED','Unable to load practice test');
    if(!exam || exam.purpose!=='practice')throw new AppError(404,'PRACTICE_TEST_NOT_FOUND','Practice test not found');
    const completed=['evaluated','expired'].includes(attempt.status);
    if(!isResultVisible(exam,exam.result_visibility as ResultVisibility,completed) || !areAnswersVisible(exam,exam.answer_visibility as AnswerVisibility,completed))throw new AppError(403,'PRACTICE_REVIEW_NOT_AVAILABLE','Practice result or answer review is not available yet');
    const {data:answers,error:answerError}=await db.from('academic_exam_attempt_answers').select('question_snapshot_id,selected_option_ids,evaluation_status,awarded_marks,marked_for_review').eq('institute_id',instituteId).eq('attempt_id',attemptId);
    if(answerError)throw new AppError(500,'PRACTICE_REVIEW_FAILED','Unable to load saved answers');
    const answerMap=new Map((answers??[]).map((answer)=>[answer.question_snapshot_id,answer]));
    const {data:questions,error:questionError}=await db.from('academic_exam_question_snapshots').select('id,exam_subject_id,question_order,question_type,content,options,correct_option_ids,explanation,marks,negative_marks').eq('institute_id',instituteId).eq('exam_id',examId).order('question_order');
    if(questionError)throw new AppError(500,'PRACTICE_REVIEW_FAILED','Unable to load answer explanations');
    return res.status(200).json({data:{exam:{id:exam.id,name:exam.name},attempt,result:attempt,questions:(questions??[]).map((question)=>({question_id:question.id,exam_subject_id:question.exam_subject_id,question_order:question.question_order,question_type:question.question_type,content:question.content,options:question.options,correct_option_ids:question.correct_option_ids,explanation:question.explanation,marks:question.marks,negative_marks:question.negative_marks,answer:answerMap.get(question.id)??null}))}});
  });
  return router;
};
