import { Router } from 'express';
import { z } from 'zod';
import { adminDb } from '../../../config/db.js';
import { AppError } from '../../../middleware/error.middleware.js';
import { requireStudentAcademicContext, requireStudentActiveSubscription } from '../../../middleware/student-institute-context.middleware.js';
import { areAnswersVisible, isResultVisible, type AnswerVisibility, type ResultVisibility } from '../../academic/exam-attempts/visibility.js';

const uuid = z.uuid();
const startSchema = z.object({ enrollment_id: uuid.optional() }).strict();
const answerSchema = z.object({
  expected_version: z.number().int().min(0),
  selected_option_ids: z.array(uuid).max(10).default([]),
  marked_for_review: z.boolean().default(false),
}).strict();
const failed = (kind: 'ATTEMPT_LOOKUP_FAILED' | 'ATTEMPT_START_FAILED' | 'ATTEMPT_ANSWER_SAVE_FAILED' | 'ATTEMPT_SUBMIT_FAILED') =>
  new AppError(500, kind, 'Unable to process the examination attempt');
const parseRpcError = (error: { message?: string; code?: string } | null, kind: string): never => {
  const message = error?.message ?? '';
  if (message.includes('COMPETITIVE_EXAM_NOT_FOUND') || message.includes('ATTEMPT_NOT_FOUND')) throw new AppError(404, 'STUDENT_ATTEMPT_NOT_FOUND', 'Competitive examination attempt not found');
  if (message.includes('EXAM_ENROLLMENT_NOT_ELIGIBLE')) throw new AppError(403, 'STUDENT_EXAM_NOT_ELIGIBLE', 'Student is not eligible for this examination');
  if (message.includes('EXAM_CANCELLED') || message.includes('EXAM_NOT_AVAILABLE')) throw new AppError(409, 'STUDENT_EXAM_NOT_AVAILABLE', 'Competitive examination is not available');
  if (message.includes('EXAM_ATTEMPT_LIMIT_REACHED')) throw new AppError(409, 'STUDENT_EXAM_ATTEMPT_LIMIT_REACHED', 'The configured attempt limit has been reached');
  if (message.includes('QUESTION_NOT_IN_ATTEMPT')) throw new AppError(404, 'STUDENT_EXAM_QUESTION_NOT_FOUND', 'Question is not part of this attempt');
  if (message.includes('ANSWER_OPTIONS_INVALID')) throw new AppError(400, 'STUDENT_EXAM_ANSWER_INVALID', 'Selected options are not valid for this question');
  if (message.includes('ATTEMPT_NOT_ACTIVE') || message.includes('ATTEMPT_INVALIDATED')) throw new AppError(409, 'STUDENT_EXAM_ATTEMPT_NOT_ACTIVE', 'The examination attempt is no longer active');
  throw failed(kind as Parameters<typeof failed>[0]);
};

type AttemptRow = {
  id: string; institute_id: string; exam_id: string; enrollment_id: string; student_id: string;
  attempt_number: number; status: string; started_at: string; deadline_at: string | null;
  submitted_at: string | null; evaluated_at: string | null; question_order: string[];
  option_order: Record<string, string[]>; total_questions: number | null; attempted_questions: number | null;
  correct_answers: number | null; incorrect_answers: number | null; unanswered_questions: number | null;
  maximum_marks: number | null; obtained_marks: number | null; percentage: number | null;
};
type AnswerRow = { question_snapshot_id: string; selected_option_ids: string[]; marked_for_review: boolean; version: number; saved_at: string };
type SnapshotRow = { id: string; exam_subject_id: string; question_type: string; content: Record<string, unknown>; options: Array<{ id: string; content: Record<string, unknown> }>; marks: number; negative_marks: number; correct_option_ids: string[]; explanation: Record<string, unknown> | null };
const privateQuestionKeys = new Set(['correct', 'correct_option_ids', 'correct_answer', 'correct_answers', 'is_correct', 'answer_key', 'explanation', 'solution']);
const safeQuestionJson = (value: unknown): unknown => {
  if (Array.isArray(value)) return value.map(safeQuestionJson);
  if (!value || typeof value !== 'object') return value;
  return Object.fromEntries(Object.entries(value as Record<string, unknown>)
    .filter(([key]) => !privateQuestionKeys.has(key.toLowerCase()))
    .map(([key, child]) => [key, safeQuestionJson(child)]));
};

export const createStudentCompetitiveAttemptRouter = (): Router => {
  const router = Router({ mergeParams: true });

  const loadEligibleEnrollments = async (instituteId: string, examId: string, studentId: string) => {
    const db = adminDb();
    const [{ data: enrollmentRows, error: enrollmentError }, { data: papers, error: paperError }] = await Promise.all([
      db.from('student_enrollments').select('id').eq('institute_id', instituteId).eq('student_id', studentId).in('status', ['active', 'on_hold']),
      db.from('academic_exam_subjects').select('id').eq('institute_id', instituteId).eq('exam_id', examId),
    ]);
    if (enrollmentError || paperError) throw failed('ATTEMPT_LOOKUP_FAILED');
    const enrollmentIds = (enrollmentRows ?? []).map((row) => row.id);
    const paperIds = (papers ?? []).map((row) => row.id);
    if (!enrollmentIds.length || !paperIds.length) return [] as string[];
    const { data: roster, error } = await db.from('academic_student_exam_results').select('enrollment_id')
      .eq('institute_id', instituteId).in('enrollment_id', enrollmentIds).in('exam_subject_id', paperIds);
    if (error) throw failed('ATTEMPT_LOOKUP_FAILED');
    return [...new Set((roster ?? []).map((row) => row.enrollment_id))];
  };

  const loadAttempt = async (instituteId: string, examId: string, attemptId: string, studentId: string, reviewOnly = false) => {
    const db = adminDb();
    const { data: attemptData, error: attemptError } = await db.from('academic_exam_attempts')
      .select('id,institute_id,exam_id,enrollment_id,student_id,attempt_number,status,started_at,deadline_at,submitted_at,evaluated_at,question_order,option_order,total_questions,attempted_questions,correct_answers,incorrect_answers,unanswered_questions,maximum_marks,obtained_marks,percentage')
      .eq('institute_id', instituteId).eq('exam_id', examId).eq('id', attemptId).eq('student_id', studentId).maybeSingle();
    if (attemptError) throw failed('ATTEMPT_LOOKUP_FAILED');
    if (!attemptData) throw new AppError(404, 'STUDENT_ATTEMPT_NOT_FOUND', 'Competitive examination attempt not found');
    const attempt = attemptData as AttemptRow;
    const [{ data: exam, error: examError }, { data: answerRows, error: answerError }] = await Promise.all([
      db.from('academic_exams').select('id,name,status,availability_ends_at,result_visibility,answer_visibility,results_published_at').eq('institute_id', instituteId).eq('id', examId).maybeSingle(),
      db.from('academic_exam_attempt_answers').select('question_snapshot_id,selected_option_ids,marked_for_review,version,saved_at').eq('institute_id', instituteId).eq('attempt_id', attemptId),
    ]);
    if (examError || answerError || !exam) throw failed('ATTEMPT_LOOKUP_FAILED');
    const questionIds = attempt.question_order;
    const { data: snapshots, error: snapshotError } = questionIds.length
      ? await db.from('academic_exam_question_snapshots').select('id,exam_subject_id,question_type,content,options,marks,negative_marks,correct_option_ids,explanation').eq('institute_id', instituteId).eq('exam_id', examId).in('id', questionIds)
      : { data: [], error: null };
    if (snapshotError) throw failed('ATTEMPT_LOOKUP_FAILED');
    const answerByQuestion = new Map(((answerRows ?? []) as AnswerRow[]).map((row) => [row.question_snapshot_id, row]));
    const snapshotById = new Map(((snapshots ?? []) as SnapshotRow[]).map((row) => [row.id, row]));
    const now = new Date();
    const completed = ['evaluated', 'expired'].includes(attempt.status);
    const resultAllowed = isResultVisible(exam, exam.result_visibility as ResultVisibility, completed, now);
    const examClosed = exam.status === 'completed' || exam.status === 'cancelled'
      || Boolean(exam.availability_ends_at && Date.parse(exam.availability_ends_at) <= now.getTime());
    const answersAllowed = examClosed && areAnswersVisible(exam, exam.answer_visibility as AnswerVisibility, completed, now);
    if (reviewOnly && !completed) throw new AppError(409, 'STUDENT_EXAM_REVIEW_NOT_AVAILABLE', 'Answer review is available after the attempt is finalized');
    if (reviewOnly && !answersAllowed) throw new AppError(403, 'STUDENT_EXAM_REVIEW_NOT_AVAILABLE', 'Answer review is not available yet');
    const questions = questionIds.flatMap((id, questionIndex) => {
      const snapshot = snapshotById.get(id);
      if (!snapshot) return [];
      const answer = answerByQuestion.get(id);
      const optionIds = attempt.option_order?.[id] ?? snapshot.options.map((option) => option.id);
      const optionById = new Map(snapshot.options.map((option) => [option.id, option]));
      return [{
        id: snapshot.id, order: questionIndex, paper_id: snapshot.exam_subject_id, type: snapshot.question_type,
        content: safeQuestionJson(snapshot.content), options: optionIds.flatMap((optionId) => {
          const option = optionById.get(optionId);
          return option ? [{ id: option.id, content: safeQuestionJson(option.content) }] : [];
        }),
        marks: Number(snapshot.marks), answer: answer ? { selected_option_ids: answer.selected_option_ids,
          marked_for_review: answer.marked_for_review, version: answer.version, saved_at: answer.saved_at } : null,
        ...(answersAllowed ? { correct_option_ids: snapshot.correct_option_ids, explanation: snapshot.explanation,
          negative_marks: Number(snapshot.negative_marks) } : {}),
      }];
    });
    const saved = questions.filter((question) => question.answer?.selected_option_ids.length).length;
    return { attempt: {
      id: attempt.id, exam_id: attempt.exam_id, enrollment_id: attempt.enrollment_id, attempt_number: attempt.attempt_number,
      status: attempt.status, started_at: attempt.started_at, deadline_at: attempt.deadline_at,
      remaining_seconds: attempt.status === 'in_progress' && attempt.deadline_at ? Math.max(0, Math.floor((Date.parse(attempt.deadline_at) - now.getTime()) / 1000)) : 0,
      progress: { total_questions: attempt.total_questions ?? questionIds.length, answered_questions: saved,
        marked_for_review: questions.filter((question) => question.answer?.marked_for_review).length },
      ...(resultAllowed ? { result: { obtained_marks: attempt.obtained_marks, maximum_marks: attempt.maximum_marks,
        percentage: attempt.percentage, correct_answers: attempt.correct_answers, incorrect_answers: attempt.incorrect_answers,
        unanswered_questions: attempt.unanswered_questions, submitted_at: attempt.submitted_at, evaluated_at: attempt.evaluated_at } } : {}),
    }, exam: { id: exam.id, name: exam.name }, questions };
  };

  const assertOwnedAttempt = async (instituteId: string, examId: string, attemptId: string, studentId: string) => {
    const { data, error } = await adminDb().from('academic_exam_attempts').select('id')
      .eq('institute_id', instituteId).eq('exam_id', examId).eq('id', attemptId).eq('student_id', studentId).maybeSingle();
    if (error) throw failed('ATTEMPT_LOOKUP_FAILED');
    if (!data) throw new AppError(404, 'STUDENT_ATTEMPT_NOT_FOUND', 'Competitive examination attempt not found');
  };

  router.post('/institutes/:instituteId/exams/:examId/attempts', requireStudentAcademicContext, requireStudentActiveSubscription, async (req, res) => {
    const instituteId = uuid.parse(req.params.instituteId); const examId = uuid.parse(req.params.examId);
    const input = startSchema.parse(req.body ?? {}); const studentId = req.studentInstituteContext!.studentId;
    const eligible = await loadEligibleEnrollments(instituteId, examId, studentId);
    if (!eligible.length) throw new AppError(404, 'STUDENT_EXAM_NOT_ELIGIBLE', 'Competitive examination is not available to this student');
    if (input.enrollment_id && !eligible.includes(input.enrollment_id)) throw new AppError(403, 'STUDENT_EXAM_NOT_ELIGIBLE', 'Student is not eligible for this examination enrollment');
    if (!input.enrollment_id && eligible.length > 1) throw new AppError(409, 'STUDENT_EXAM_ENROLLMENT_REQUIRED', 'Select the eligible enrollment for this examination');
    const { data, error } = await adminDb().rpc('start_student_competitive_exam_attempt', {
      p_institute_id: instituteId, p_exam_id: examId, p_student_id: studentId, p_enrollment_id: input.enrollment_id ?? eligible[0]!,
    });
    if (error?.message.includes('EXAM_ENROLLMENT_NOT_ELIGIBLE')) {
      const { data: previousAttempts, error: previousAttemptError } = await adminDb().from('academic_exam_attempts').select('id')
        .eq('institute_id', instituteId).eq('exam_id', examId).eq('enrollment_id', input.enrollment_id ?? eligible[0]!).eq('student_id', studentId).limit(1);
      if (previousAttemptError) throw failed('ATTEMPT_LOOKUP_FAILED');
      if (previousAttempts?.length) throw new AppError(409, 'STUDENT_EXAM_ATTEMPT_LIMIT_REACHED', 'The configured attempt limit has been reached');
    }
    if (error) parseRpcError(error, 'ATTEMPT_START_FAILED');
    const attemptId = (data as { attempt_id: string }).attempt_id;
    res.status(200).json({ data: await loadAttempt(instituteId, examId, attemptId, studentId) });
  });

  router.get('/institutes/:instituteId/exams/:examId/attempts/:attemptId', requireStudentAcademicContext, async (req, res) => {
    const instituteId = uuid.parse(req.params.instituteId); const examId = uuid.parse(req.params.examId); const attemptId = uuid.parse(req.params.attemptId);
    const studentId = req.studentInstituteContext!.studentId;
    const { data: current, error } = await adminDb().from('academic_exam_attempts').select('id,deadline_at,status')
      .eq('institute_id', instituteId).eq('exam_id', examId).eq('id', attemptId).eq('student_id', studentId).maybeSingle();
    if (error) throw failed('ATTEMPT_LOOKUP_FAILED');
    if (!current) throw new AppError(404, 'STUDENT_ATTEMPT_NOT_FOUND', 'Competitive examination attempt not found');
    if (current.status === 'in_progress' && current.deadline_at && Date.parse(current.deadline_at) <= Date.now()) {
      const { error: finalizeError } = await adminDb().rpc('finalize_expired_competitive_attempts');
      if (finalizeError) parseRpcError(finalizeError, 'ATTEMPT_LOOKUP_FAILED');
    }
    res.status(200).json({ data: await loadAttempt(instituteId, examId, attemptId, studentId) });
  });

  router.get('/institutes/:instituteId/exams/:examId/attempts/:attemptId/review', requireStudentAcademicContext, async (req, res) => {
    const instituteId = uuid.parse(req.params.instituteId); const examId = uuid.parse(req.params.examId); const attemptId = uuid.parse(req.params.attemptId);
    const studentId = req.studentInstituteContext!.studentId;
    const payload = await loadAttempt(instituteId, examId, attemptId, studentId, true);
    res.status(200).json({ data: payload });
  });

  router.put('/institutes/:instituteId/exams/:examId/attempts/:attemptId/answers/:questionId', requireStudentAcademicContext, requireStudentActiveSubscription, async (req, res) => {
    const instituteId = uuid.parse(req.params.instituteId); const examId = uuid.parse(req.params.examId);
    const attemptId = uuid.parse(req.params.attemptId); const questionId = uuid.parse(req.params.questionId);
    const input = answerSchema.parse(req.body ?? {}); const studentId = req.studentInstituteContext!.studentId;
    await assertOwnedAttempt(instituteId, examId, attemptId, studentId);
    const { data, error } = await adminDb().rpc('save_student_competitive_attempt_answer', {
      p_institute_id: instituteId, p_student_id: studentId, p_attempt_id: attemptId, p_question_id: questionId,
      p_selected_option_ids: input.selected_option_ids, p_marked_for_review: input.marked_for_review,
      p_expected_version: input.expected_version,
    });
    if (error) parseRpcError(error, 'ATTEMPT_ANSWER_SAVE_FAILED');
    const saved = data as { outcome: string; current_version?: number };
    if (saved.outcome === 'expired') throw new AppError(409, 'STUDENT_EXAM_ATTEMPT_EXPIRED', 'The server deadline for this attempt has passed');
  if (saved.outcome === 'stale') throw new AppError(409, 'STUDENT_EXAM_ANSWER_VERSION_CONFLICT', 'The answer changed since it was last loaded');
    res.status(200).json({ data: saved });
  });

  router.post('/institutes/:instituteId/exams/:examId/attempts/:attemptId/submit', requireStudentAcademicContext, requireStudentActiveSubscription, async (req, res) => {
    const instituteId = uuid.parse(req.params.instituteId); const examId = uuid.parse(req.params.examId); const attemptId = uuid.parse(req.params.attemptId);
    const studentId = req.studentInstituteContext!.studentId;
    await assertOwnedAttempt(instituteId, examId, attemptId, studentId);
    const { data, error } = await adminDb().rpc('submit_student_competitive_attempt', { p_institute_id: instituteId, p_student_id: studentId, p_attempt_id: attemptId });
    if (error) parseRpcError(error, 'ATTEMPT_SUBMIT_FAILED');
    res.status(200).json({ data: await loadAttempt(instituteId, examId, attemptId, studentId), finalization: data });
  });

  return router;
};

export const studentCompetitiveAttemptRouter = createStudentCompetitiveAttemptRouter();
