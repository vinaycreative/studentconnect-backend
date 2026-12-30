import { Router } from 'express';
import { z } from 'zod';
import { adminDb } from '../../../config/db.js';
import { requireStudentAuth } from '../../../middleware/student-auth.middleware.js';
import { requireStudentAcademicContext, requireStudentActiveSubscription } from '../../../middleware/student-institute-context.middleware.js';
import { AppError } from '../../../middleware/error.middleware.js';

const uuid = z.uuid();
const querySchema = z.object({
  subject_id: uuid.optional(), search: z.string().trim().max(100).optional(), status: z.enum(['available','in_progress','completed','unattempted']).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(20), offset: z.coerce.number().int().min(0).default(0),
}).strict();
const practiceStartSchema = z.object({ enrollment_id: uuid.optional() }).strict();
const practiceAnswerSchema = z.object({
  expected_version: z.number().int().min(0),
  selected_option_ids: z.array(uuid).max(10).default([]),
  marked_for_review: z.boolean().default(false),
}).strict();

const attemptError = (kind: string) => new AppError(500, kind, 'Unable to process the practice attempt');
const practiceRpcError = (error: { message?: string } | null, fallback: string): never => {
  const message = error?.message ?? '';
  if (message.includes('PRACTICE_TEST_NOT_FOUND') || message.includes('PRACTICE_ATTEMPT_NOT_FOUND')) {
    throw new AppError(404, 'PRACTICE_ATTEMPT_NOT_FOUND', 'Practice test attempt not found');
  }
  if (message.includes('PRACTICE_ENROLLMENT_NOT_ELIGIBLE')) {
    throw new AppError(403, 'PRACTICE_NOT_ELIGIBLE', 'Student is not eligible for this practice test');
  }
  if (message.includes('PRACTICE_TEST_CANCELLED') || message.includes('PRACTICE_TEST_NOT_AVAILABLE')) {
    throw new AppError(409, 'PRACTICE_TEST_NOT_AVAILABLE', 'Practice test is not available');
  }
  if (message.includes('PRACTICE_ATTEMPT_LIMIT_REACHED')) {
    throw new AppError(409, 'PRACTICE_ATTEMPT_LIMIT_REACHED', 'The configured practice attempt limit has been reached');
  }
  if (message.includes('PRACTICE_QUESTIONS_REQUIRED')) {
    throw new AppError(409, 'PRACTICE_TEST_NOT_READY', 'Practice test questions are not available');
  }
  if (message.includes('PRACTICE_QUESTION_NOT_IN_ATTEMPT')) {
    throw new AppError(404, 'PRACTICE_QUESTION_NOT_FOUND', 'Question is not part of this practice attempt');
  }
  if (message.includes('PRACTICE_ANSWER_OPTIONS_INVALID')) {
    throw new AppError(400, 'PRACTICE_ANSWER_INVALID', 'Selected options are not valid for this question');
  }
  if (message.includes('PRACTICE_ATTEMPT_NOT_ACTIVE')) {
    throw new AppError(409, 'PRACTICE_ATTEMPT_NOT_ACTIVE', 'Practice attempt is no longer active');
  }
  throw attemptError(fallback);
};

type PracticeAttemptProjection = {
  id: string; institute_id: string; exam_id: string; enrollment_id: string; student_id: string;
  attempt_number: number; status: string; started_at: string; deadline_at: string | null;
  submitted_at: string | null; evaluated_at: string | null; question_order: string[];
  option_order: Record<string, string[]>; total_questions: number | null; attempted_questions: number | null;
  correct_answers: number | null; incorrect_answers: number | null; unanswered_questions: number | null;
  maximum_marks: number | null; obtained_marks: number | null; percentage: number | null;
};
type PracticeAnswerProjection = {
  question_snapshot_id: string; selected_option_ids: string[]; marked_for_review: boolean;
  version: number; saved_at: string; awarded_marks: number | null; evaluation_status: string | null;
};
type PracticeSnapshotProjection = {
  id: string; exam_subject_id: string; question_type: string; content: Record<string, unknown>;
  options: Array<{ id: string; content: Record<string, unknown> }>;
  marks: number; negative_marks: number; correct_option_ids: string[]; explanation: Record<string, unknown> | null;
};
const privateQuestionKeys = new Set(['correct', 'correct_option_ids', 'correct_answer', 'correct_answers', 'is_correct', 'answer_key', 'explanation', 'solution']);
const publicQuestionContent = (value: unknown): unknown => {
  if (Array.isArray(value)) return value.map(publicQuestionContent);
  if (!value || typeof value !== 'object') return value;
  return Object.fromEntries(Object.entries(value as Record<string, unknown>)
    .filter(([key]) => !privateQuestionKeys.has(key.toLowerCase()))
    .map(([key, child]) => [key, publicQuestionContent(child)]));
};

export const createStudentPracticeRouter = () => {
  const router = Router({ mergeParams: true });
  router.use(requireStudentAuth);

  router.get('/institutes/:instituteId/practice-tests', requireStudentAcademicContext, async (req,res) => {
    const instituteId = uuid.parse(req.params.instituteId); const filters = querySchema.parse(req.query);
    const profile = { id: req.studentInstituteContext!.studentId };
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
      const visibleResults = completed;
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

  router.get('/institutes/:instituteId/practice-progress', requireStudentAcademicContext, async (req,res) => {
    const instituteId = uuid.parse(req.params.instituteId); const profile = { id: req.studentInstituteContext!.studentId };
    const attempts: Array<{exam_id:string;status:string;obtained_marks:number|null;maximum_marks:number|null;correct_answers:number|null;incorrect_answers:number|null;unanswered_questions:number|null;percentage:number|null;submitted_at:string|null;created_at:string;academic_exams:{name:string;purpose:string;result_visibility:string;availability_ends_at:string|null;results_published_at:string|null;status:string}}> = [];
    for(let offset=0;;offset+=1000){
      const {data,error}=await adminDb().from('academic_exam_attempts').select('exam_id,status,obtained_marks,maximum_marks,correct_answers,incorrect_answers,unanswered_questions,percentage,submitted_at,created_at,academic_exams!inner(name,purpose,result_visibility,availability_ends_at,results_published_at,status)').eq('institute_id',instituteId).eq('student_id',profile.id).eq('academic_exams.purpose','practice').order('created_at',{ascending:false}).range(offset,offset+999);
      if(error)throw new AppError(500,'PRACTICE_PROGRESS_FAILED','Unable to load practice progress');
      attempts.push(...(data??[]) as typeof attempts);
      if((data??[]).length<1000)break;
    }
    const completed = attempts.filter((item) => ['evaluated','expired'].includes(item.status));
    const visibleResults = completed;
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

  router.get('/institutes/:instituteId/practice-tests/:examId/attempts', requireStudentAcademicContext, async (req,res)=>{
    const instituteId=uuid.parse(req.params.instituteId); const examId=uuid.parse(req.params.examId); const profile={id:req.studentInstituteContext!.studentId};
    const {data:exam,error:examError}=await adminDb().from('academic_exams').select('id,name,purpose,delivery_mode,result_visibility,availability_ends_at,results_published_at,status').eq('institute_id',instituteId).eq('id',examId).maybeSingle();
    if(examError)throw new AppError(500,'PRACTICE_HISTORY_FAILED','Unable to load practice test');
    if(!exam || exam.purpose!=='practice' || exam.delivery_mode!=='online')throw new AppError(404,'PRACTICE_TEST_NOT_FOUND','Practice test not found');
    const {data:attempts,error}=await adminDb().from('academic_exam_attempts').select('id,attempt_number,status,started_at,deadline_at,submitted_at,evaluated_at,total_questions,attempted_questions,correct_answers,incorrect_answers,unanswered_questions,maximum_marks,positive_marks,negative_marks,obtained_marks,percentage').eq('institute_id',instituteId).eq('exam_id',examId).eq('student_id',profile.id).order('attempt_number',{ascending:false});
    if(error)throw new AppError(500,'PRACTICE_HISTORY_FAILED','Unable to load practice attempt history');
    const visible = true;
    return res.status(200).json({data:{exam:{id:exam.id,name:exam.name},attempts:(attempts??[]).map((attempt)=>visible?attempt:{...attempt,attempted_questions:null,correct_answers:null,incorrect_answers:null,unanswered_questions:null,maximum_marks:null,positive_marks:null,negative_marks:null,obtained_marks:null,percentage:null})}});
  });

  const loadPracticeAttempt = async (instituteId: string, examId: string, attemptId: string, studentId: string) => {
    const db = adminDb();
    const attemptFields = 'id,institute_id,exam_id,enrollment_id,student_id,attempt_number,status,started_at,deadline_at,submitted_at,evaluated_at,question_order,option_order,total_questions,attempted_questions,correct_answers,incorrect_answers,unanswered_questions,maximum_marks,obtained_marks,percentage';
    const { data: initial, error: initialError } = await db.from('academic_exam_attempts').select(attemptFields)
      .eq('institute_id', instituteId).eq('exam_id', examId).eq('id', attemptId).eq('student_id', studentId).maybeSingle();
    if (initialError) throw attemptError('PRACTICE_ATTEMPT_LOOKUP_FAILED');
    if (!initial) throw new AppError(404, 'PRACTICE_ATTEMPT_NOT_FOUND', 'Practice test attempt not found');
    let attempt = initial as PracticeAttemptProjection;
    if (attempt.status === 'in_progress' && attempt.deadline_at && Date.parse(attempt.deadline_at) <= Date.now()) {
      const { error } = await db.rpc('submit_student_practice_attempt', {
        p_institute_id: instituteId, p_student_id: studentId, p_attempt_id: attemptId,
      });
      if (error) practiceRpcError(error, 'PRACTICE_ATTEMPT_LOOKUP_FAILED');
      const { data, error: reloadError } = await db.from('academic_exam_attempts').select(attemptFields)
        .eq('institute_id', instituteId).eq('exam_id', examId).eq('id', attemptId).eq('student_id', studentId).maybeSingle();
      if (reloadError || !data) throw attemptError('PRACTICE_ATTEMPT_LOOKUP_FAILED');
      attempt = data as PracticeAttemptProjection;
    }

    const { data: exam, error: examError } = await db.from('academic_exams')
      .select('id,name,purpose,delivery_mode').eq('institute_id', instituteId).eq('id', examId).maybeSingle();
    if (examError) throw attemptError('PRACTICE_ATTEMPT_LOOKUP_FAILED');
    if (!exam || exam.purpose !== 'practice' || exam.delivery_mode !== 'online') {
      throw new AppError(404, 'PRACTICE_TEST_NOT_FOUND', 'Practice test not found');
    }

    const [answers, snapshots] = await Promise.all([
      (async () => {
        const rows: PracticeAnswerProjection[] = [];
        for (let offset = 0; ; offset += 500) {
          const result = await db.from('academic_exam_attempt_answers')
            .select('question_snapshot_id,selected_option_ids,marked_for_review,version,saved_at,awarded_marks,evaluation_status')
            .eq('institute_id', instituteId).eq('attempt_id', attemptId).range(offset, offset + 499);
          if (result.error) throw attemptError('PRACTICE_ATTEMPT_LOOKUP_FAILED');
          rows.push(...(result.data ?? []) as PracticeAnswerProjection[]);
          if ((result.data ?? []).length < 500) break;
        }
        return rows;
      })(),
      (async () => {
        const rows: PracticeSnapshotProjection[] = [];
        for (let offset = 0; ; offset += 500) {
          const result = await db.from('academic_exam_question_snapshots')
            .select('id,exam_subject_id,question_type,content,options,marks,negative_marks,correct_option_ids,explanation')
            .eq('institute_id', instituteId).eq('exam_id', examId).order('question_order').range(offset, offset + 499);
          if (result.error) throw attemptError('PRACTICE_ATTEMPT_LOOKUP_FAILED');
          rows.push(...(result.data ?? []) as PracticeSnapshotProjection[]);
          if ((result.data ?? []).length < 500) break;
        }
        return rows;
      })(),
    ]);
    const answerByQuestion = new Map(answers.map((row) => [row.question_snapshot_id, row]));
    const snapshotById = new Map(snapshots.map((row) => [row.id, row]));
    const completed = attempt.status === 'evaluated' || attempt.status === 'expired';
    const now = Date.now();
    const questions = attempt.question_order.flatMap((questionId, index) => {
      const snapshot = snapshotById.get(questionId);
      if (!snapshot) return [];
      const answer = answerByQuestion.get(questionId);
      const orderedOptionIds = attempt.option_order?.[questionId] ?? snapshot.options.map((option) => option.id);
      const optionById = new Map(snapshot.options.map((option) => [option.id, option]));
      return [{
        id: snapshot.id, order: index, paper_id: snapshot.exam_subject_id, type: snapshot.question_type,
        content: publicQuestionContent(snapshot.content),
        options: orderedOptionIds.flatMap((optionId) => {
          const option = optionById.get(optionId);
          return option ? [{ id: option.id, content: publicQuestionContent(option.content) }] : [];
        }),
        marks: Number(snapshot.marks),
        answer: answer ? {
          selected_option_ids: answer.selected_option_ids, marked_for_review: answer.marked_for_review,
          version: answer.version, saved_at: answer.saved_at,
          ...(completed ? { awarded_marks: answer.awarded_marks, evaluation_status: answer.evaluation_status } : {}),
        } : null,
        ...(completed ? {
          correct_option_ids: snapshot.correct_option_ids,
          explanation: snapshot.explanation,
          negative_marks: Number(snapshot.negative_marks),
        } : {}),
      }];
    });
    const answered = questions.filter((question) => question.answer?.selected_option_ids.length).length;
    return {
      exam: { id: exam.id, name: exam.name },
      attempt: {
        id: attempt.id, exam_id: attempt.exam_id, enrollment_id: attempt.enrollment_id,
        attempt_number: attempt.attempt_number, status: attempt.status, started_at: attempt.started_at,
        deadline_at: attempt.deadline_at,
        remaining_seconds: attempt.status === 'in_progress' && attempt.deadline_at
          ? Math.max(0, Math.floor((Date.parse(attempt.deadline_at) - now) / 1000)) : 0,
        progress: { total_questions: attempt.total_questions ?? attempt.question_order.length, answered_questions: answered,
          marked_for_review: questions.filter((question) => question.answer?.marked_for_review).length },
        ...(completed ? { result: {
          obtained_marks: attempt.obtained_marks, maximum_marks: attempt.maximum_marks, percentage: attempt.percentage,
          correct_answers: attempt.correct_answers, incorrect_answers: attempt.incorrect_answers,
          unanswered_questions: attempt.unanswered_questions, submitted_at: attempt.submitted_at, evaluated_at: attempt.evaluated_at,
        } } : {}),
      },
      questions,
    };
  };

  const eligibleEnrollments = async (instituteId: string, examId: string, studentId: string) => {
    const db = adminDb();
    const [{ data: enrollments, error: enrollmentError }, { data: papers, error: paperError }] = await Promise.all([
      db.from('student_enrollments').select('id').eq('institute_id', instituteId).eq('student_id', studentId).in('status', ['active', 'on_hold']),
      db.from('academic_exam_subjects').select('id').eq('institute_id', instituteId).eq('exam_id', examId),
    ]);
    if (enrollmentError || paperError) throw attemptError('PRACTICE_ATTEMPT_LOOKUP_FAILED');
    const enrollmentIds = (enrollments ?? []).map((row) => row.id);
    const paperIds = (papers ?? []).map((row) => row.id);
    if (!enrollmentIds.length || !paperIds.length) return [] as string[];
    const { data: roster, error } = await db.from('academic_student_exam_results').select('enrollment_id')
      .eq('institute_id', instituteId).in('enrollment_id', enrollmentIds).in('exam_subject_id', paperIds);
    if (error) throw attemptError('PRACTICE_ATTEMPT_LOOKUP_FAILED');
    return [...new Set((roster ?? []).map((row) => row.enrollment_id))];
  };

  router.post('/institutes/:instituteId/practice-tests/:examId/attempts', requireStudentAcademicContext, requireStudentActiveSubscription, async (req, res) => {
    const instituteId = uuid.parse(req.params.instituteId); const examId = uuid.parse(req.params.examId);
    const input = practiceStartSchema.parse(req.body ?? {}); const studentId = req.studentInstituteContext!.studentId;
    const eligible = await eligibleEnrollments(instituteId, examId, studentId);
    if (!eligible.length) throw new AppError(404, 'PRACTICE_TEST_NOT_ELIGIBLE', 'Practice test is not available to this student');
    if (input.enrollment_id && !eligible.includes(input.enrollment_id)) {
      throw new AppError(403, 'PRACTICE_NOT_ELIGIBLE', 'Student is not eligible for this practice enrollment');
    }
    if (!input.enrollment_id && eligible.length > 1) {
      throw new AppError(409, 'PRACTICE_ENROLLMENT_REQUIRED', 'Select the eligible enrollment for this practice test');
    }
    const { data, error } = await adminDb().rpc('start_student_practice_attempt', {
      p_institute_id: instituteId, p_exam_id: examId, p_student_id: studentId,
      p_enrollment_id: input.enrollment_id ?? eligible[0]!,
    });
    if (error) practiceRpcError(error, 'PRACTICE_ATTEMPT_START_FAILED');
    const attemptId = (data as { attempt_id: string }).attempt_id;
    res.status(200).json({ data: await loadPracticeAttempt(instituteId, examId, attemptId, studentId) });
  });

  router.get('/institutes/:instituteId/practice-tests/:examId/attempts/:attemptId', requireStudentAcademicContext, async (req, res) => {
    const instituteId = uuid.parse(req.params.instituteId); const examId = uuid.parse(req.params.examId);
    const attemptId = uuid.parse(req.params.attemptId); const studentId = req.studentInstituteContext!.studentId;
    res.status(200).json({ data: await loadPracticeAttempt(instituteId, examId, attemptId, studentId) });
  });

  router.put('/institutes/:instituteId/practice-tests/:examId/attempts/:attemptId/answers/:questionId', requireStudentAcademicContext, requireStudentActiveSubscription, async (req, res) => {
    const instituteId = uuid.parse(req.params.instituteId); const examId = uuid.parse(req.params.examId);
    const attemptId = uuid.parse(req.params.attemptId); const questionId = uuid.parse(req.params.questionId);
    const input = practiceAnswerSchema.parse(req.body ?? {}); const studentId = req.studentInstituteContext!.studentId;
    const db = adminDb();
    const { data: ownedAttempt, error: attemptLookupError } = await db.from('academic_exam_attempts').select('id')
      .eq('institute_id', instituteId).eq('exam_id', examId).eq('id', attemptId).eq('student_id', studentId).maybeSingle();
    if (attemptLookupError) throw attemptError('PRACTICE_ATTEMPT_LOOKUP_FAILED');
    if (!ownedAttempt) throw new AppError(404, 'PRACTICE_ATTEMPT_NOT_FOUND', 'Practice test attempt not found');
    const { data, error } = await db.rpc('save_student_practice_attempt_answer', {
      p_institute_id: instituteId, p_student_id: studentId, p_attempt_id: attemptId, p_question_id: questionId,
      p_selected_option_ids: input.selected_option_ids, p_marked_for_review: input.marked_for_review,
      p_expected_version: input.expected_version,
    });
    if (error) practiceRpcError(error, 'PRACTICE_ANSWER_SAVE_FAILED');
    const saved = data as { outcome: string; current_version?: number };
    if (saved.outcome === 'expired') throw new AppError(409, 'PRACTICE_ATTEMPT_EXPIRED', 'The practice attempt deadline has passed');
    if (saved.outcome === 'stale') throw new AppError(409, 'PRACTICE_ANSWER_VERSION_CONFLICT', 'The answer changed since it was loaded');
    res.status(200).json({ data: saved });
  });

  router.post('/institutes/:instituteId/practice-tests/:examId/attempts/:attemptId/submit', requireStudentAcademicContext, requireStudentActiveSubscription, async (req, res) => {
    const instituteId = uuid.parse(req.params.instituteId); const examId = uuid.parse(req.params.examId);
    const attemptId = uuid.parse(req.params.attemptId); const studentId = req.studentInstituteContext!.studentId;
    const db = adminDb();
    const { data: ownedAttempt, error: attemptLookupError } = await db.from('academic_exam_attempts').select('id')
      .eq('institute_id', instituteId).eq('exam_id', examId).eq('id', attemptId).eq('student_id', studentId).maybeSingle();
    if (attemptLookupError) throw attemptError('PRACTICE_ATTEMPT_LOOKUP_FAILED');
    if (!ownedAttempt) throw new AppError(404, 'PRACTICE_ATTEMPT_NOT_FOUND', 'Practice test attempt not found');
    const { data, error } = await db.rpc('submit_student_practice_attempt', {
      p_institute_id: instituteId, p_student_id: studentId, p_attempt_id: attemptId,
    });
    if (error) practiceRpcError(error, 'PRACTICE_ATTEMPT_SUBMIT_FAILED');
    res.status(200).json({ data: await loadPracticeAttempt(instituteId, examId, attemptId, studentId), finalization: data });
  });

  router.get('/institutes/:instituteId/practice-tests/:examId/attempts/:attemptId/review',requireStudentAcademicContext,async(req,res)=>{
    const instituteId=uuid.parse(req.params.instituteId); const examId=uuid.parse(req.params.examId); const attemptId=uuid.parse(req.params.attemptId); const profile={id:req.studentInstituteContext!.studentId}; const db=adminDb();
    const {data:attempt,error:attemptError}=await db.from('academic_exam_attempts').select('id,status,total_questions,attempted_questions,correct_answers,incorrect_answers,unanswered_questions,maximum_marks,obtained_marks,percentage,started_at,submitted_at').eq('institute_id',instituteId).eq('exam_id',examId).eq('student_id',profile.id).eq('id',attemptId).maybeSingle();
    if(attemptError)throw new AppError(500,'PRACTICE_REVIEW_FAILED','Unable to load practice attempt');
    if(!attempt || !['evaluated','expired'].includes(attempt.status))throw new AppError(404,'PRACTICE_ATTEMPT_NOT_FOUND','Completed practice attempt not found');
    const {data:exam,error:examError}=await db.from('academic_exams').select('id,name,purpose,answer_visibility,result_visibility,availability_ends_at,results_published_at,status').eq('institute_id',instituteId).eq('id',examId).maybeSingle();
    if(examError)throw new AppError(500,'PRACTICE_REVIEW_FAILED','Unable to load practice test');
    if(!exam || exam.purpose!=='practice')throw new AppError(404,'PRACTICE_TEST_NOT_FOUND','Practice test not found');
    const completed=['evaluated','expired'].includes(attempt.status);
    if (!completed) throw new AppError(403, 'PRACTICE_REVIEW_NOT_AVAILABLE', 'Practice result or answer review is available after submission');
    const {data:answers,error:answerError}=await db.from('academic_exam_attempt_answers').select('question_snapshot_id,selected_option_ids,evaluation_status,awarded_marks,marked_for_review').eq('institute_id',instituteId).eq('attempt_id',attemptId);
    if(answerError)throw new AppError(500,'PRACTICE_REVIEW_FAILED','Unable to load saved answers');
    const answerMap=new Map((answers??[]).map((answer)=>[answer.question_snapshot_id,answer]));
    const {data:questions,error:questionError}=await db.from('academic_exam_question_snapshots').select('id,exam_subject_id,question_order,question_type,content,options,correct_option_ids,explanation,marks,negative_marks').eq('institute_id',instituteId).eq('exam_id',examId).order('question_order');
    if(questionError)throw new AppError(500,'PRACTICE_REVIEW_FAILED','Unable to load answer explanations');
    return res.status(200).json({data:{exam:{id:exam.id,name:exam.name},attempt,result:attempt,questions:(questions??[]).map((question)=>({question_id:question.id,exam_subject_id:question.exam_subject_id,question_order:question.question_order,question_type:question.question_type,content:question.content,options:question.options,correct_option_ids:question.correct_option_ids,explanation:question.explanation,marks:question.marks,negative_marks:question.negative_marks,answer:answerMap.get(question.id)??null}))}});
  });
  return router;
};
