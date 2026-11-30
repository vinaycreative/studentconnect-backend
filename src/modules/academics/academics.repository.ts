import type { SupabaseClient } from '@supabase/supabase-js';
import type {
  AddExamQuestionsInput,
  CreateExamInput,
  CreateQuestionInput,
  ListExamsQuery,
  ListQuestionsQuery,
  RecordResultItemInput,
  UpdateExamInput,
  UpdateQuestionInput,
} from './academics.schema.js';

export interface QuestionRecord {
  id: string;
  institute_id: string;
  course_id: string | null;
  subject: string;
  topic: string | null;
  difficulty: 'easy' | 'medium' | 'hard';
  type: 'mcq_single' | 'mcq_multiple' | 'numerical' | 'descriptive';
  question_text: string;
  options: unknown;
  correct_answers: unknown;
  explanation: string | null;
  default_marks: number;
  negative_marks: number;
  created_by: string | null;
  created_at: string;
  updated_at: string;
}

export interface ExamRecord {
  id: string;
  institute_id: string;
  course_id: string | null;
  batch_id: string | null;
  title: string;
  code: string;
  description: string | null;
  exam_type: 'practice' | 'mock_test' | 'unit_test' | 'midterm' | 'final';
  duration_minutes: number;
  total_marks: number;
  passing_marks: number;
  status: 'draft' | 'published' | 'ongoing' | 'completed' | 'cancelled';
  scheduled_start_time: string | null;
  scheduled_end_time: string | null;
  created_by: string | null;
  created_at: string;
  updated_at: string;
  course?: { id: string; name: string; code: string } | null;
  batch?: { id: string; name: string; code: string | null } | null;
}

export interface ExamQuestionRecord {
  id: string;
  institute_id: string;
  exam_id: string;
  question_id: string;
  section_name: string;
  order_index: number;
  marks: number;
  negative_marks: number;
  created_at: string;
  question?: QuestionRecord;
}

export interface ExamResultRecord {
  id: string;
  institute_id: string;
  exam_id: string;
  student_id: string;
  batch_id: string | null;
  status: 'submitted' | 'evaluated' | 'absent';
  marks_obtained: number;
  max_marks: number;
  percentage: number;
  rank: number | null;
  grade: string | null;
  passed: boolean;
  remarks: string | null;
  evaluated_by: string | null;
  created_at: string;
  updated_at: string;
  student?: {
    id: string;
    first_name: string;
    last_name: string;
    admission_number: string;
  };
  exam?: ExamRecord;
}

export function createAcademicsRepository(db: SupabaseClient) {
  return {
    // ----------------------------------------------------
    // QUESTION BANK
    // ----------------------------------------------------
    async createQuestion(
      instituteId: string,
      input: CreateQuestionInput,
      createdBy?: string,
    ): Promise<QuestionRecord> {
      const { data, error } = await db
        .from('questions')
        .insert({
          institute_id: instituteId,
          course_id: input.courseId ?? null,
          subject: input.subject,
          topic: input.topic ?? null,
          difficulty: input.difficulty,
          type: input.type,
          question_text: input.questionText,
          options: input.options,
          correct_answers: input.correctAnswers,
          explanation: input.explanation ?? null,
          default_marks: input.defaultMarks,
          negative_marks: input.negativeMarks,
          created_by: createdBy ?? null,
        })
        .select()
        .single();

      if (error) throw error;
      return data as QuestionRecord;
    },

    async getQuestionById(instituteId: string, id: string): Promise<QuestionRecord | null> {
      const { data, error } = await db
        .from('questions')
        .select('*')
        .eq('institute_id', instituteId)
        .eq('id', id)
        .maybeSingle();

      if (error) throw error;
      return data as QuestionRecord | null;
    },

    async listQuestions(
      instituteId: string,
      query: ListQuestionsQuery,
    ): Promise<{ questions: QuestionRecord[]; total: number }> {
      let q = db
        .from('questions')
        .select('*', { count: 'exact' })
        .eq('institute_id', instituteId)
        .order('created_at', { ascending: false });

      if (query.courseId) q = q.eq('course_id', query.courseId);
      if (query.subject) q = q.ilike('subject', `%${query.subject}%`);
      if (query.difficulty) q = q.eq('difficulty', query.difficulty);
      if (query.type) q = q.eq('type', query.type);
      if (query.search) q = q.ilike('question_text', `%${query.search}%`);

      const offset = (query.page - 1) * query.limit;
      q = q.range(offset, offset + query.limit - 1);

      const { data, count, error } = await q;
      if (error) throw error;
      return {
        questions: (data ?? []) as QuestionRecord[],
        total: count ?? 0,
      };
    },

    async updateQuestion(
      instituteId: string,
      id: string,
      input: UpdateQuestionInput,
    ): Promise<QuestionRecord> {
      const updateData: Record<string, unknown> = {
        updated_at: new Date().toISOString(),
      };

      if (input.courseId !== undefined) updateData.course_id = input.courseId ?? null;
      if (input.subject !== undefined) updateData.subject = input.subject;
      if (input.topic !== undefined) updateData.topic = input.topic ?? null;
      if (input.difficulty !== undefined) updateData.difficulty = input.difficulty;
      if (input.type !== undefined) updateData.type = input.type;
      if (input.questionText !== undefined) updateData.question_text = input.questionText;
      if (input.options !== undefined) updateData.options = input.options;
      if (input.correctAnswers !== undefined) updateData.correct_answers = input.correctAnswers;
      if (input.explanation !== undefined) updateData.explanation = input.explanation ?? null;
      if (input.defaultMarks !== undefined) updateData.default_marks = input.defaultMarks;
      if (input.negativeMarks !== undefined) updateData.negative_marks = input.negativeMarks;

      const { data, error } = await db
        .from('questions')
        .update(updateData)
        .eq('institute_id', instituteId)
        .eq('id', id)
        .select()
        .single();

      if (error) throw error;
      return data as QuestionRecord;
    },

    async deleteQuestion(instituteId: string, id: string): Promise<boolean> {
      const { error } = await db
        .from('questions')
        .delete()
        .eq('institute_id', instituteId)
        .eq('id', id);

      if (error) throw error;
      return true;
    },

    // ----------------------------------------------------
    // EXAMS
    // ----------------------------------------------------
    async createExam(
      instituteId: string,
      input: CreateExamInput,
      createdBy?: string,
    ): Promise<ExamRecord> {
      const { data, error } = await db
        .from('exams')
        .insert({
          institute_id: instituteId,
          course_id: input.courseId ?? null,
          batch_id: input.batchId ?? null,
          title: input.title,
          code: input.code,
          description: input.description ?? null,
          exam_type: input.examType,
          duration_minutes: input.durationMinutes,
          total_marks: input.totalMarks,
          passing_marks: input.passingMarks,
          scheduled_start_time: input.scheduledStartTime ?? null,
          scheduled_end_time: input.scheduledEndTime ?? null,
          created_by: createdBy ?? null,
        })
        .select()
        .single();

      if (error) throw error;
      return data as ExamRecord;
    },

    async getExamById(instituteId: string, id: string): Promise<ExamRecord | null> {
      const { data, error } = await db
        .from('exams')
        .select(`
          *,
          course:courses(id, name, code),
          batch:batches(id, name, code)
        `)
        .eq('institute_id', instituteId)
        .eq('id', id)
        .maybeSingle();

      if (error) throw error;
      return data as ExamRecord | null;
    },

    async listExams(
      instituteId: string,
      query: ListExamsQuery,
    ): Promise<{ exams: ExamRecord[]; total: number }> {
      let q = db
        .from('exams')
        .select(
          `
          *,
          course:courses(id, name, code),
          batch:batches(id, name, code)
        `,
          { count: 'exact' },
        )
        .eq('institute_id', instituteId)
        .order('created_at', { ascending: false });

      if (query.courseId) q = q.eq('course_id', query.courseId);
      if (query.batchId) q = q.eq('batch_id', query.batchId);
      if (query.status) q = q.eq('status', query.status);
      if (query.examType) q = q.eq('exam_type', query.examType);

      const offset = (query.page - 1) * query.limit;
      q = q.range(offset, offset + query.limit - 1);

      const { data, count, error } = await q;
      if (error) throw error;
      return {
        exams: (data ?? []) as ExamRecord[],
        total: count ?? 0,
      };
    },

    async updateExam(
      instituteId: string,
      id: string,
      input: UpdateExamInput,
    ): Promise<ExamRecord> {
      const updateData: Record<string, unknown> = {
        updated_at: new Date().toISOString(),
      };

      if (input.courseId !== undefined) updateData.course_id = input.courseId ?? null;
      if (input.batchId !== undefined) updateData.batch_id = input.batchId ?? null;
      if (input.title !== undefined) updateData.title = input.title;
      if (input.code !== undefined) updateData.code = input.code;
      if (input.description !== undefined) updateData.description = input.description ?? null;
      if (input.examType !== undefined) updateData.exam_type = input.examType;
      if (input.durationMinutes !== undefined) updateData.duration_minutes = input.durationMinutes;
      if (input.totalMarks !== undefined) updateData.total_marks = input.totalMarks;
      if (input.passingMarks !== undefined) updateData.passing_marks = input.passingMarks;
      if (input.status !== undefined) updateData.status = input.status;
      if (input.scheduledStartTime !== undefined)
        updateData.scheduled_start_time = input.scheduledStartTime ?? null;
      if (input.scheduledEndTime !== undefined)
        updateData.scheduled_end_time = input.scheduledEndTime ?? null;

      const { data, error } = await db
        .from('exams')
        .update(updateData)
        .eq('institute_id', instituteId)
        .eq('id', id)
        .select()
        .single();

      if (error) throw error;
      return data as ExamRecord;
    },

    // ----------------------------------------------------
    // EXAM QUESTIONS
    // ----------------------------------------------------
    async addExamQuestions(
      instituteId: string,
      examId: string,
      input: AddExamQuestionsInput,
    ): Promise<ExamQuestionRecord[]> {
      const rows = input.questions.map((q) => ({
        institute_id: instituteId,
        exam_id: examId,
        question_id: q.questionId,
        section_name: q.sectionName ?? 'Default',
        order_index: q.orderIndex ?? 1,
        marks: q.marks,
        negative_marks: q.negativeMarks ?? 0,
      }));

      const { data, error } = await db
        .from('exam_questions')
        .upsert(rows, { onConflict: 'exam_id,question_id' })
        .select('*, question:questions(*)')
        .order('order_index', { ascending: true });

      if (error) throw error;
      return (data ?? []) as ExamQuestionRecord[];
    },

    async listExamQuestions(instituteId: string, examId: string): Promise<ExamQuestionRecord[]> {
      const { data, error } = await db
        .from('exam_questions')
        .select('*, question:questions(*)')
        .eq('institute_id', instituteId)
        .eq('exam_id', examId)
        .order('order_index', { ascending: true });

      if (error) throw error;
      return (data ?? []) as ExamQuestionRecord[];
    },

    async removeExamQuestion(
      instituteId: string,
      examId: string,
      questionId: string,
    ): Promise<boolean> {
      const { error } = await db
        .from('exam_questions')
        .delete()
        .eq('institute_id', instituteId)
        .eq('exam_id', examId)
        .eq('question_id', questionId);

      if (error) throw error;
      return true;
    },

    // ----------------------------------------------------
    // EXAM RESULTS & EVALUATION
    // ----------------------------------------------------
    async recordResults(
      instituteId: string,
      examId: string,
      results: Array<
        RecordResultItemInput & {
          maxMarks: number;
          percentage: number;
          grade: string;
          passed: boolean;
          batchId: string | null;
        }
      >,
      evaluatedBy?: string,
    ): Promise<ExamResultRecord[]> {
      const rows = results.map((r) => ({
        institute_id: instituteId,
        exam_id: examId,
        student_id: r.studentId,
        batch_id: r.batchId,
        status: r.status ?? 'evaluated',
        marks_obtained: r.marksObtained,
        max_marks: r.maxMarks,
        percentage: r.percentage,
        grade: r.grade,
        passed: r.passed,
        remarks: r.remarks ?? null,
        evaluated_by: evaluatedBy ?? null,
        updated_at: new Date().toISOString(),
      }));

      const { data, error } = await db
        .from('exam_results')
        .upsert(rows, { onConflict: 'exam_id,student_id' })
        .select(`
          *,
          student:students(id, first_name, last_name, admission_number)
        `);

      if (error) throw error;
      return (data ?? []) as ExamResultRecord[];
    },

    async updateResultRanks(
      instituteId: string,
      examId: string,
      rankedResults: Array<{ id: string; rank: number }>,
    ): Promise<void> {
      for (const item of rankedResults) {
        await db
          .from('exam_results')
          .update({ rank: item.rank, updated_at: new Date().toISOString() })
          .eq('institute_id', instituteId)
          .eq('id', item.id);
      }
    },

    async listExamResults(
      instituteId: string,
      examId: string,
      batchId?: string,
    ): Promise<ExamResultRecord[]> {
      let q = db
        .from('exam_results')
        .select(`
          *,
          student:students(id, first_name, last_name, admission_number),
          exam:exams(id, title, code, total_marks, passing_marks)
        `)
        .eq('institute_id', instituteId)
        .eq('exam_id', examId)
        .order('marks_obtained', { ascending: false });

      if (batchId) q = q.eq('batch_id', batchId);

      const { data, error } = await q;
      if (error) throw error;
      return (data ?? []) as ExamResultRecord[];
    },

    async getStudentResults(
      instituteId: string,
      studentId: string,
    ): Promise<ExamResultRecord[]> {
      const { data, error } = await db
        .from('exam_results')
        .select(`
          *,
          exam:exams(id, title, code, exam_type, total_marks, passing_marks, scheduled_start_time)
        `)
        .eq('institute_id', instituteId)
        .eq('student_id', studentId)
        .order('created_at', { ascending: false });

      if (error) throw error;
      return (data ?? []) as ExamResultRecord[];
    },

    async listBatchResults(
      instituteId: string,
      batchId: string,
    ): Promise<ExamResultRecord[]> {
      const { data, error } = await db
        .from('exam_results')
        .select(`
          *,
          student:students(id, first_name, last_name, admission_number),
          exam:exams(id, title, code, exam_type, total_marks, passing_marks)
        `)
        .eq('institute_id', instituteId)
        .eq('batch_id', batchId)
        .order('created_at', { ascending: false });

      if (error) throw error;
      return (data ?? []) as ExamResultRecord[];
    },
  };
}

export type AcademicsRepository = ReturnType<typeof createAcademicsRepository>;
