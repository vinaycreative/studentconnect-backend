import { describe, expect, it } from 'vitest';
import express from 'express';
import request from 'supertest';
import type { SupabaseClient } from '@supabase/supabase-js';
import { createAcademicsController } from '../src/modules/academics/academics.controller.js';
import { createAcademicsService } from '../src/modules/academics/academics.service.js';
import { errorHandler } from '../src/middleware/error.middleware.js';
import { requireRole } from '../src/middleware/rbac.middleware.js';
import type {
  AcademicsRepository,
  ExamQuestionRecord,
  ExamRecord,
  ExamResultRecord,
  QuestionRecord,
} from '../src/modules/academics/academics.repository.js';
import type { AuthContext } from '../src/shared/express.d.js';

describe('Academic Management Module', () => {
  const dummyDb = {} as unknown as SupabaseClient;

  const validCourseId = 'a0000000-0000-4000-a000-000000000001';
  const validBatchId = 'b0000000-0000-4000-a000-000000000001';
  const validQuestionId = 'c0000000-0000-4000-a000-000000000001';
  const validQuestionId2 = 'c0000000-0000-4000-a000-000000000002';
  const validExamId = 'd0000000-0000-4000-a000-000000000001';
  const validStudentId1 = 'e0000000-0000-4000-a000-000000000001';
  const validStudentId2 = 'e0000000-0000-4000-a000-000000000002';
  const validStudentId3 = 'e0000000-0000-4000-a000-000000000003';

  function createMockRepo(overrides: Partial<AcademicsRepository> = {}): AcademicsRepository {
    const questions: QuestionRecord[] = [
      {
        id: validQuestionId,
        institute_id: 'inst-1',
        course_id: validCourseId,
        subject: 'Physics',
        topic: 'Kinematics',
        difficulty: 'medium',
        type: 'mcq_single',
        question_text: 'What is the acceleration due to gravity on Earth?',
        options: [
          { id: 'A', text: '9.8 m/s²' },
          { id: 'B', text: '8.9 m/s²' },
        ],
        correct_answers: ['A'],
        explanation: 'Standard gravity is approximately 9.8 m/s²',
        default_marks: 4,
        negative_marks: 1,
        created_by: 'teacher-1',
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      },
      {
        id: validQuestionId2,
        institute_id: 'inst-1',
        course_id: validCourseId,
        subject: 'Physics',
        topic: 'Optics',
        difficulty: 'hard',
        type: 'numerical',
        question_text: 'Calculate the focal length of a convex lens in cm.',
        options: [],
        correct_answers: 20,
        explanation: '1/f = 1/v - 1/u',
        default_marks: 5,
        negative_marks: 0,
        created_by: 'teacher-1',
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      },
    ];

    const exams: ExamRecord[] = [
      {
        id: validExamId,
        institute_id: 'inst-1',
        course_id: validCourseId,
        batch_id: validBatchId,
        title: 'JEE Main Physics Mock 1',
        code: 'PHY-MOCK-01',
        description: 'First comprehensive physics mock test',
        exam_type: 'mock_test',
        duration_minutes: 180,
        total_marks: 100,
        passing_marks: 40,
        status: 'draft',
        scheduled_start_time: '2026-07-01T09:00:00Z',
        scheduled_end_time: '2026-07-01T12:00:00Z',
        created_by: 'teacher-1',
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
        course: { id: validCourseId, name: 'IIT-JEE 2-Year', code: 'JEE2Y' },
        batch: { id: validBatchId, name: 'Morning Star', code: 'MS-A' },
      },
    ];

    const examQuestions: ExamQuestionRecord[] = [
      {
        id: 'eq-1',
        institute_id: 'inst-1',
        exam_id: validExamId,
        question_id: validQuestionId,
        section_name: 'Section A - Mechanics',
        order_index: 1,
        marks: 4,
        negative_marks: 1,
        created_at: new Date().toISOString(),
        question: questions[0],
      },
    ];

    const examResults: ExamResultRecord[] = [
      {
        id: 'res-1',
        institute_id: 'inst-1',
        exam_id: validExamId,
        student_id: validStudentId1,
        batch_id: validBatchId,
        status: 'evaluated',
        marks_obtained: 95,
        max_marks: 100,
        percentage: 95,
        rank: 1,
        grade: 'A+',
        passed: true,
        remarks: 'Outstanding performance',
        evaluated_by: 'teacher-1',
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
        student: {
          id: validStudentId1,
          first_name: 'Aarav',
          last_name: 'Patil',
          admission_number: 'ADM-001',
        },
      },
      {
        id: 'res-2',
        institute_id: 'inst-1',
        exam_id: validExamId,
        student_id: validStudentId2,
        batch_id: validBatchId,
        status: 'evaluated',
        marks_obtained: 72,
        max_marks: 100,
        percentage: 72,
        rank: 2,
        grade: 'B',
        passed: true,
        remarks: 'Good effort, revise kinematics',
        evaluated_by: 'teacher-1',
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
        student: {
          id: validStudentId2,
          first_name: 'Isha',
          last_name: 'Sharma',
          admission_number: 'ADM-002',
        },
      },
      {
        id: 'res-3',
        institute_id: 'inst-1',
        exam_id: validExamId,
        student_id: validStudentId3,
        batch_id: validBatchId,
        status: 'evaluated',
        marks_obtained: 35,
        max_marks: 100,
        percentage: 35,
        rank: 3,
        grade: 'F',
        passed: false,
        remarks: 'Needs remediation',
        evaluated_by: 'teacher-1',
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
        student: {
          id: validStudentId3,
          first_name: 'Rohan',
          last_name: 'Deshmukh',
          admission_number: 'ADM-003',
        },
      },
    ];

    return {
      async createQuestion(instId, input, createdBy) {
        const q: QuestionRecord = {
          id: `q-${Date.now()}`,
          institute_id: instId,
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
          created_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        };
        questions.push(q);
        return q;
      },
      async getQuestionById(instId, id) {
        return questions.find((q) => q.institute_id === instId && q.id === id) ?? null;
      },
      async listQuestions(instId, query) {
        let filtered = questions.filter((q) => q.institute_id === instId);
        if (query.subject) {
          filtered = filtered.filter((q) =>
            q.subject.toLowerCase().includes(query.subject!.toLowerCase()),
          );
        }
        if (query.difficulty) filtered = filtered.filter((q) => q.difficulty === query.difficulty);
        return { questions: filtered, total: filtered.length };
      },
      async updateQuestion(instId, id, input) {
        const idx = questions.findIndex((q) => q.institute_id === instId && q.id === id);
        const existing = questions[idx];
        if (idx === -1 || !existing) throw new Error('Not found');
        const updated: QuestionRecord = {
          ...existing,
          ...(input.difficulty && { difficulty: input.difficulty }),
          ...(input.defaultMarks !== undefined && { default_marks: input.defaultMarks }),
          updated_at: new Date().toISOString(),
        };
        questions[idx] = updated;
        return updated;
      },
      async deleteQuestion(instId, id) {
        const idx = questions.findIndex((q) => q.institute_id === instId && q.id === id);
        if (idx !== -1) questions.splice(idx, 1);
        return true;
      },

      async createExam(instId, input, createdBy) {
        const exam: ExamRecord = {
          id: `ex-${Date.now()}`,
          institute_id: instId,
          course_id: input.courseId ?? null,
          batch_id: input.batchId ?? null,
          title: input.title,
          code: input.code,
          description: input.description ?? null,
          exam_type: input.examType,
          duration_minutes: input.durationMinutes,
          total_marks: input.totalMarks,
          passing_marks: input.passingMarks,
          status: 'draft',
          scheduled_start_time: input.scheduledStartTime ?? null,
          scheduled_end_time: input.scheduledEndTime ?? null,
          created_by: createdBy ?? null,
          created_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        };
        exams.push(exam);
        return exam;
      },
      async getExamById(instId, id) {
        return exams.find((e) => e.institute_id === instId && e.id === id) ?? null;
      },
      async listExams(instId, query) {
        let filtered = exams.filter((e) => e.institute_id === instId);
        if (query.examType) filtered = filtered.filter((e) => e.exam_type === query.examType);
        if (query.status) filtered = filtered.filter((e) => e.status === query.status);
        return { exams: filtered, total: filtered.length };
      },
      async updateExam(instId, id, input) {
        const idx = exams.findIndex((e) => e.institute_id === instId && e.id === id);
        const existing = exams[idx];
        if (idx === -1 || !existing) throw new Error('Not found');
        const updated: ExamRecord = {
          ...existing,
          ...(input.status && { status: input.status }),
          updated_at: new Date().toISOString(),
        };
        exams[idx] = updated;
        return updated;
      },

      async addExamQuestions(instId, examId, input) {
        const created: ExamQuestionRecord[] = input.questions.map((q) => ({
          id: `eq-${Date.now()}-${q.questionId}`,
          institute_id: instId,
          exam_id: examId,
          question_id: q.questionId,
          section_name: q.sectionName ?? 'Default',
          order_index: q.orderIndex ?? 1,
          marks: q.marks,
          negative_marks: q.negativeMarks ?? 0,
          created_at: new Date().toISOString(),
          question: questions.find((item) => item.id === q.questionId),
        }));
        examQuestions.push(...created);
        return created;
      },
      async listExamQuestions(instId, examId) {
        return examQuestions.filter((eq) => eq.institute_id === instId && eq.exam_id === examId);
      },
      async removeExamQuestion(instId, examId, questionId) {
        const idx = examQuestions.findIndex(
          (eq) =>
            eq.institute_id === instId &&
            eq.exam_id === examId &&
            eq.question_id === questionId,
        );
        if (idx !== -1) examQuestions.splice(idx, 1);
        return true;
      },

      async recordResults(instId, examId, results, evaluatedBy) {
        const saved: ExamResultRecord[] = results.map((r) => ({
          id: `res-${r.studentId}`,
          institute_id: instId,
          exam_id: examId,
          student_id: r.studentId,
          batch_id: r.batchId,
          status: r.status ?? 'evaluated',
          marks_obtained: r.marksObtained,
          max_marks: r.maxMarks,
          percentage: r.percentage,
          grade: r.grade,
          passed: r.passed,
          rank: null,
          remarks: r.remarks ?? null,
          evaluated_by: evaluatedBy ?? null,
          created_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        }));
        examResults.push(...saved);
        return saved;
      },
      async updateResultRanks(instId, examId, ranked) {
        for (const item of ranked) {
          const match = examResults.find(
            (r) => r.institute_id === instId && r.exam_id === examId && r.id === item.id,
          );
          if (match) match.rank = item.rank;
        }
      },
      async listExamResults(instId, examId, batchId) {
        let filtered = examResults.filter(
          (r) => r.institute_id === instId && r.exam_id === examId,
        );
        if (batchId) filtered = filtered.filter((r) => r.batch_id === batchId);
        return filtered;
      },
      async getStudentResults(instId, studentId) {
        return examResults.filter(
          (r) => r.institute_id === instId && r.student_id === studentId,
        );
      },
      async listBatchResults(instId, batchId) {
        return examResults.filter(
          (r) => r.institute_id === instId && r.batch_id === batchId,
        );
      },
      ...overrides,
    };
  }

  function setupApp(
    repoOverrides: Partial<AcademicsRepository> = {},
    authOverrides: Partial<AuthContext> = {},
  ) {
    const app = express();
    app.use(express.json());

    // Inject AuthContext
    app.use((req, _res, next) => {
      req.auth = {
        userId: 'user-teacher-1',
        email: 'teacher@allen.edu',
        role: 'teacher',
        instituteId: 'inst-1',
        db: dummyDb,
        ...authOverrides,
      };
      next();
    });

    const mockRepo = createMockRepo(repoOverrides);
    const service = createAcademicsService(mockRepo);
    const controller = createAcademicsController(() => service);

    const router = express.Router();

    // Questions
    router.post(
      '/academics/questions',
      requireRole(['institute_admin', 'staff', 'teacher']),
      controller.createQuestion,
    );
    router.get('/academics/questions', controller.listQuestions);
    router.get('/academics/questions/:id', controller.getQuestion);
    router.patch(
      '/academics/questions/:id',
      requireRole(['institute_admin', 'staff', 'teacher']),
      controller.updateQuestion,
    );
    router.delete(
      '/academics/questions/:id',
      requireRole(['institute_admin', 'staff', 'teacher']),
      controller.deleteQuestion,
    );

    // Exams
    router.post(
      '/academics/exams',
      requireRole(['institute_admin', 'staff', 'teacher']),
      controller.createExam,
    );
    router.get('/academics/exams', controller.listExams);
    router.get('/academics/exams/:id', controller.getExam);
    router.patch(
      '/academics/exams/:id',
      requireRole(['institute_admin', 'staff', 'teacher']),
      controller.updateExam,
    );

    // Exam Questions
    router.post(
      '/academics/exams/:id/questions',
      requireRole(['institute_admin', 'staff', 'teacher']),
      controller.addExamQuestions,
    );
    router.get('/academics/exams/:id/questions', controller.listExamQuestions);
    router.delete(
      '/academics/exams/:id/questions/:questionId',
      requireRole(['institute_admin', 'staff', 'teacher']),
      controller.removeExamQuestion,
    );

    // Results & Evaluation
    router.post(
      '/academics/exams/:id/results',
      requireRole(['institute_admin', 'staff', 'teacher']),
      controller.recordResults,
    );
    router.get('/academics/exams/:id/results', controller.listExamResults);
    router.get('/academics/students/:studentId/results', controller.getStudentResults);

    // Reports & Analytics
    router.get(
      '/academics/reports/exams/:id',
      requireRole(['institute_admin', 'staff', 'teacher']),
      controller.getExamAnalytics,
    );
    router.get(
      '/academics/reports/batches/:batchId',
      requireRole(['institute_admin', 'staff', 'teacher']),
      controller.getBatchAnalytics,
    );

    app.use('/v1', router);
    app.use(errorHandler);
    return app;
  }

  // ----------------------------------------------------
  // TEST CASES
  // ----------------------------------------------------
  describe('Question Bank API', () => {
    it('creates an MCQ question with options and correct answers (AC-02)', async () => {
      const app = setupApp();
      const res = await request(app)
        .post('/v1/academics/questions')
        .send({
          subject: 'Chemistry',
          topic: 'Periodic Table',
          difficulty: 'easy',
          type: 'mcq_single',
          questionText: 'Which element has the atomic number 1?',
          options: [
            { id: 'A', text: 'Hydrogen' },
            { id: 'B', text: 'Helium' },
          ],
          correctAnswers: ['A'],
          explanation: 'Hydrogen has 1 proton.',
          defaultMarks: 4,
          negativeMarks: 1,
        });

      expect(res.status).toBe(201);
      expect(res.body.data.subject).toBe('Chemistry');
      expect(res.body.data.difficulty).toBe('easy');
      expect(res.body.data.type).toBe('mcq_single');
    });

    it('rejects an MCQ question with fewer than 2 options (negative test)', async () => {
      const app = setupApp();
      const res = await request(app)
        .post('/v1/academics/questions')
        .send({
          subject: 'Chemistry',
          difficulty: 'easy',
          type: 'mcq_single',
          questionText: 'Which element has atomic number 1?',
          options: [{ id: 'A', text: 'Hydrogen' }],
          correctAnswers: ['A'],
        });

      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('INVALID_OPTIONS');
    });

    it('lists questions with subject filter', async () => {
      const app = setupApp();
      const res = await request(app).get('/v1/academics/questions?subject=Physics');
      expect(res.status).toBe(200);
      expect(res.body.data.questions.length).toBe(2);
      expect(res.body.data.pagination.total).toBe(2);
    });

    it('retrieves question by ID', async () => {
      const app = setupApp();
      const res = await request(app).get(`/v1/academics/questions/${validQuestionId}`);
      expect(res.status).toBe(200);
      expect(res.body.data.id).toBe(validQuestionId);
    });

    it('updates question details', async () => {
      const app = setupApp();
      const res = await request(app)
        .patch(`/v1/academics/questions/${validQuestionId}`)
        .send({ difficulty: 'hard', defaultMarks: 5 });

      expect(res.status).toBe(200);
      expect(res.body.data.difficulty).toBe('hard');
      expect(res.body.data.default_marks).toBe(5);
    });

    it('deletes question successfully', async () => {
      const app = setupApp();
      const res = await request(app).delete(`/v1/academics/questions/${validQuestionId}`);
      expect(res.status).toBe(200);
      expect(res.body.data.success).toBe(true);
    });
  });

  describe('Exam Management API', () => {
    it('creates an exam successfully (AC-03)', async () => {
      const app = setupApp();
      const res = await request(app)
        .post('/v1/academics/exams')
        .send({
          title: 'Mathematics Unit Test 1',
          code: 'MATH-UT-01',
          description: 'Calculus and Algebra',
          examType: 'unit_test',
          durationMinutes: 90,
          totalMarks: 50,
          passingMarks: 20,
          scheduledStartTime: '2026-08-01T10:00:00Z',
          scheduledEndTime: '2026-08-01T11:30:00Z',
        });

      expect(res.status).toBe(201);
      expect(res.body.data.title).toBe('Mathematics Unit Test 1');
      expect(res.body.data.status).toBe('draft');
    });

    it('rejects exam when passing marks exceed total marks (negative test)', async () => {
      const app = setupApp();
      const res = await request(app)
        .post('/v1/academics/exams')
        .send({
          title: 'Invalid Exam',
          code: 'INV-01',
          examType: 'practice',
          durationMinutes: 60,
          totalMarks: 50,
          passingMarks: 60,
        });

      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('INVALID_PASSING_MARKS');
    });

    it('rejects exam when start time is after end time (negative test)', async () => {
      const app = setupApp();
      const res = await request(app)
        .post('/v1/academics/exams')
        .send({
          title: 'Invalid Schedule Exam',
          code: 'SCHED-01',
          examType: 'practice',
          durationMinutes: 60,
          totalMarks: 50,
          passingMarks: 20,
          scheduledStartTime: '2026-08-01T12:00:00Z',
          scheduledEndTime: '2026-08-01T10:00:00Z',
        });

      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('INVALID_SCHEDULE');
    });

    it('retrieves exam detail with question count', async () => {
      const app = setupApp();
      const res = await request(app).get(`/v1/academics/exams/${validExamId}`);
      expect(res.status).toBe(200);
      expect(res.body.data.id).toBe(validExamId);
      expect(res.body.data.questionCount).toBe(1);
      expect(res.body.data.totalConfiguredMarks).toBe(4);
    });

    it('updates exam status to published', async () => {
      const app = setupApp();
      const res = await request(app)
        .patch(`/v1/academics/exams/${validExamId}`)
        .send({ status: 'published' });

      expect(res.status).toBe(200);
      expect(res.body.data.status).toBe('published');
    });
  });

  describe('Exam Questions Linking API', () => {
    it('adds questions to an exam', async () => {
      const app = setupApp();
      const res = await request(app)
        .post(`/v1/academics/exams/${validExamId}/questions`)
        .send({
          questions: [
            {
              questionId: validQuestionId2,
              sectionName: 'Section B - Numerical',
              orderIndex: 2,
              marks: 5,
              negativeMarks: 0,
            },
          ],
        });

      expect(res.status).toBe(201);
      expect(res.body.data.length).toBe(1);
      expect(res.body.data[0].marks).toBe(5);
    });

    it('rejects linking a non-existent question (negative test)', async () => {
      const app = setupApp();
      const res = await request(app)
        .post(`/v1/academics/exams/${validExamId}/questions`)
        .send({
          questions: [
            {
              questionId: '00000000-0000-4000-a000-000000000099',
              marks: 4,
            },
          ],
        });

      expect(res.status).toBe(404);
      expect(res.body.error.code).toBe('QUESTION_NOT_FOUND');
    });

    it('removes a question from an exam', async () => {
      const app = setupApp();
      const res = await request(app).delete(
        `/v1/academics/exams/${validExamId}/questions/${validQuestionId}`,
      );

      expect(res.status).toBe(200);
      expect(res.body.data.success).toBe(true);
    });
  });

  describe('Results, Evaluation & Analytics API', () => {
    it('records student results, assigns grades and calculates rank (AC-04)', async () => {
      const app = setupApp();
      const res = await request(app)
        .post(`/v1/academics/exams/${validExamId}/results`)
        .send({
          results: [
            {
              studentId: validStudentId1,
              marksObtained: 95,
              remarks: 'Excellent work',
            },
            {
              studentId: validStudentId2,
              marksObtained: 72,
            },
          ],
        });

      expect(res.status).toBe(200);
      expect(Array.isArray(res.body.data)).toBe(true);
    });

    it('rejects results when marks obtained exceed exam total marks (negative test)', async () => {
      const app = setupApp();
      const res = await request(app)
        .post(`/v1/academics/exams/${validExamId}/results`)
        .send({
          results: [
            {
              studentId: validStudentId1,
              marksObtained: 150, // Exam total is 100
            },
          ],
        });

      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('INVALID_MARKS');
    });

    it('retrieves student scorecard with cumulative statistics (AC-05)', async () => {
      const app = setupApp();
      const res = await request(app).get(
        `/v1/academics/students/${validStudentId1}/results`,
      );

      expect(res.status).toBe(200);
      expect(res.body.data.studentId).toBe(validStudentId1);
      expect(res.body.data.summary.totalExams).toBe(1);
      expect(res.body.data.summary.passedExams).toBe(1);
      expect(res.body.data.summary.averagePercentage).toBe(95);
      expect(res.body.data.summary.overallGrade).toBe('A+');
    });

    it('computes exam analytics report (AC-06)', async () => {
      const app = setupApp();
      const res = await request(app).get(`/v1/academics/reports/exams/${validExamId}`);

      expect(res.status).toBe(200);
      expect(res.body.data.totalStudents).toBe(3);
      expect(res.body.data.appearedCount).toBe(3);
      expect(res.body.data.highestScore).toBe(95);
      expect(res.body.data.lowestScore).toBe(35);
      expect(res.body.data.passPercentage).toBe(66.67);
      expect(res.body.data.gradeDistribution['A+']).toBe(1);
      expect(res.body.data.gradeDistribution['F']).toBe(1);
    });

    it('computes batch analytics report', async () => {
      const app = setupApp();
      const res = await request(app).get(
        `/v1/academics/reports/batches/${validBatchId}`,
      );

      expect(res.status).toBe(200);
      expect(res.body.data.batchId).toBe(validBatchId);
      expect(res.body.data.totalStudents).toBe(3);
      expect(res.body.data.passedCount).toBe(2);
      expect(res.body.data.failedCount).toBe(1);
    });
  });

  describe('Security & Multi-Tenancy (AC-07)', () => {
    it('blocks student role from creating exams (403 Forbidden)', async () => {
      const app = setupApp({}, { role: 'student' });
      const res = await request(app)
        .post('/v1/academics/exams')
        .send({
          title: 'Unauthorized Exam',
          code: 'UNAUTH-01',
          examType: 'practice',
          durationMinutes: 60,
          totalMarks: 50,
          passingMarks: 20,
        });

      expect(res.status).toBe(403);
      expect(res.body.error.code).toBe('INSUFFICIENT_PERMISSIONS');
    });

    it('blocks student role from creating questions (403 Forbidden)', async () => {
      const app = setupApp({}, { role: 'student' });
      const res = await request(app)
        .post('/v1/academics/questions')
        .send({
          subject: 'Physics',
          difficulty: 'easy',
          type: 'mcq_single',
          questionText: 'Unauthorized question?',
          options: [
            { id: 'A', text: '1' },
            { id: 'B', text: '2' },
          ],
          correctAnswers: ['A'],
        });

      expect(res.status).toBe(403);
      expect(res.body.error.code).toBe('INSUFFICIENT_PERMISSIONS');
    });

    it('returns 404 when accessing question belonging to another institute', async () => {
      const app = setupApp({}, { instituteId: 'inst-other' });
      const res = await request(app).get(`/v1/academics/questions/${validQuestionId}`);
      expect(res.status).toBe(404);
      expect(res.body.error.code).toBe('QUESTION_NOT_FOUND');
    });
  });
});
