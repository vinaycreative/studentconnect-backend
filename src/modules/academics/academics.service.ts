import { AppError } from '../../shared/errors.js';
import type { AcademicsRepository } from './academics.repository.js';
import type {
  AddExamQuestionsInput,
  CreateExamInput,
  CreateQuestionInput,
  ListExamsQuery,
  ListQuestionsQuery,
  RecordExamResultsInput,
  UpdateExamInput,
  UpdateQuestionInput,
} from './academics.schema.js';

export function calculateGrade(percentage: number): string {
  if (percentage >= 90) return 'A+';
  if (percentage >= 80) return 'A';
  if (percentage >= 70) return 'B';
  if (percentage >= 60) return 'C';
  if (percentage >= 40) return 'D';
  return 'F';
}

export function createAcademicsService(repo: AcademicsRepository) {
  return {
    // ----------------------------------------------------
    // QUESTIONS
    // ----------------------------------------------------
    async createQuestion(
      instituteId: string,
      input: CreateQuestionInput,
      createdBy?: string,
    ) {
      if (input.type === 'mcq_single' || input.type === 'mcq_multiple') {
        if (!input.options || input.options.length < 2) {
          throw new AppError(400, 'INVALID_OPTIONS', 'MCQ questions must have at least 2 options');
        }
      }
      return repo.createQuestion(instituteId, input, createdBy);
    },

    async getQuestion(instituteId: string, id: string) {
      const question = await repo.getQuestionById(instituteId, id);
      if (!question) {
        throw new AppError(404, 'QUESTION_NOT_FOUND', `Question '${id}' not found`);
      }
      return question;
    },

    async listQuestions(instituteId: string, query: ListQuestionsQuery) {
      const { questions, total } = await repo.listQuestions(instituteId, query);
      return {
        questions,
        pagination: {
          page: query.page,
          limit: query.limit,
          total,
          totalPages: Math.ceil(total / query.limit) || 1,
        },
      };
    },

    async updateQuestion(instituteId: string, id: string, input: UpdateQuestionInput) {
      await this.getQuestion(instituteId, id);
      if (input.type === 'mcq_single' || input.type === 'mcq_multiple') {
        if (input.options && input.options.length < 2) {
          throw new AppError(400, 'INVALID_OPTIONS', 'MCQ questions must have at least 2 options');
        }
      }
      return repo.updateQuestion(instituteId, id, input);
    },

    async deleteQuestion(instituteId: string, id: string) {
      await this.getQuestion(instituteId, id);
      await repo.deleteQuestion(instituteId, id);
      return { success: true };
    },

    // ----------------------------------------------------
    // EXAMS
    // ----------------------------------------------------
    async createExam(instituteId: string, input: CreateExamInput, createdBy?: string) {
      if (input.passingMarks > input.totalMarks) {
        throw new AppError(
          400,
          'INVALID_PASSING_MARKS',
          'Passing marks cannot be greater than total marks',
        );
      }
      if (input.scheduledStartTime && input.scheduledEndTime) {
        if (new Date(input.scheduledStartTime) >= new Date(input.scheduledEndTime)) {
          throw new AppError(
            400,
            'INVALID_SCHEDULE',
            'Scheduled start time must be before scheduled end time',
          );
        }
      }
      return repo.createExam(instituteId, input, createdBy);
    },

    async getExam(instituteId: string, id: string) {
      const exam = await repo.getExamById(instituteId, id);
      if (!exam) {
        throw new AppError(404, 'EXAM_NOT_FOUND', `Exam '${id}' not found`);
      }
      const questions = await repo.listExamQuestions(instituteId, id);
      const totalQuestionMarks = questions.reduce((sum, q) => sum + Number(q.marks), 0);

      return {
        ...exam,
        questionCount: questions.length,
        totalConfiguredMarks: totalQuestionMarks,
        questions,
      };
    },

    async listExams(instituteId: string, query: ListExamsQuery) {
      const { exams, total } = await repo.listExams(instituteId, query);
      return {
        exams,
        pagination: {
          page: query.page,
          limit: query.limit,
          total,
          totalPages: Math.ceil(total / query.limit) || 1,
        },
      };
    },

    async updateExam(instituteId: string, id: string, input: UpdateExamInput) {
      const existing = await repo.getExamById(instituteId, id);
      if (!existing) {
        throw new AppError(404, 'EXAM_NOT_FOUND', `Exam '${id}' not found`);
      }

      const totalMarks = input.totalMarks ?? existing.total_marks;
      const passingMarks = input.passingMarks ?? existing.passing_marks;
      if (passingMarks > totalMarks) {
        throw new AppError(
          400,
          'INVALID_PASSING_MARKS',
          'Passing marks cannot be greater than total marks',
        );
      }

      const startTime = input.scheduledStartTime ?? existing.scheduled_start_time;
      const endTime = input.scheduledEndTime ?? existing.scheduled_end_time;
      if (startTime && endTime) {
        if (new Date(startTime) >= new Date(endTime)) {
          throw new AppError(
            400,
            'INVALID_SCHEDULE',
            'Scheduled start time must be before scheduled end time',
          );
        }
      }

      return repo.updateExam(instituteId, id, input);
    },

    // ----------------------------------------------------
    // EXAM QUESTIONS
    // ----------------------------------------------------
    async addExamQuestions(instituteId: string, examId: string, input: AddExamQuestionsInput) {
      const exam = await repo.getExamById(instituteId, examId);
      if (!exam) {
        throw new AppError(404, 'EXAM_NOT_FOUND', `Exam '${examId}' not found`);
      }

      // Verify questions exist
      for (const item of input.questions) {
        const q = await repo.getQuestionById(instituteId, item.questionId);
        if (!q) {
          throw new AppError(
            404,
            'QUESTION_NOT_FOUND',
            `Question '${item.questionId}' does not exist in this institute`,
          );
        }
      }

      return repo.addExamQuestions(instituteId, examId, input);
    },

    async listExamQuestions(instituteId: string, examId: string) {
      await this.getExam(instituteId, examId);
      return repo.listExamQuestions(instituteId, examId);
    },

    async removeExamQuestion(instituteId: string, examId: string, questionId: string) {
      await this.getExam(instituteId, examId);
      await repo.removeExamQuestion(instituteId, examId, questionId);
      return { success: true };
    },

    // ----------------------------------------------------
    // RESULTS & EVALUATION
    // ----------------------------------------------------
    async recordResults(
      instituteId: string,
      examId: string,
      input: RecordExamResultsInput,
      evaluatedBy?: string,
    ) {
      const exam = await repo.getExamById(instituteId, examId);
      if (!exam) {
        throw new AppError(404, 'EXAM_NOT_FOUND', `Exam '${examId}' not found`);
      }

      const prepared = input.results.map((r) => {
        if (r.marksObtained > exam.total_marks) {
          throw new AppError(
            400,
            'INVALID_MARKS',
            `Marks obtained (${r.marksObtained}) cannot exceed exam total marks (${exam.total_marks}) for student '${r.studentId}'`,
          );
        }

        const percentage =
          exam.total_marks > 0
            ? Number(((r.marksObtained / exam.total_marks) * 100).toFixed(2))
            : 0;

        const grade = calculateGrade(percentage);
        const passed = r.status !== 'absent' && r.marksObtained >= exam.passing_marks;

        return {
          ...r,
          maxMarks: exam.total_marks,
          percentage,
          grade,
          passed,
          batchId: exam.batch_id,
        };
      });

      const saved = await repo.recordResults(instituteId, examId, prepared, evaluatedBy);

      // Dynamically calculate and update ranks
      const sorted = [...saved]
        .filter((r) => r.status !== 'absent')
        .sort((a, b) => Number(b.marks_obtained) - Number(a.marks_obtained));

      const rankedUpdates: Array<{ id: string; rank: number }> = [];
      let currentRank = 1;
      for (let i = 0; i < sorted.length; i++) {
        const currentItem = sorted[i];
        const prevItem = sorted[i - 1];
        if (!currentItem) continue;

        if (i > 0 && prevItem && Number(currentItem.marks_obtained) < Number(prevItem.marks_obtained)) {
          currentRank = i + 1;
        }
        rankedUpdates.push({ id: currentItem.id, rank: currentRank });
      }

      if (rankedUpdates.length > 0) {
        await repo.updateResultRanks(instituteId, examId, rankedUpdates);
      }

      return repo.listExamResults(instituteId, examId);
    },

    async listExamResults(instituteId: string, examId: string, batchId?: string) {
      await this.getExam(instituteId, examId);
      return repo.listExamResults(instituteId, examId, batchId);
    },

    async getStudentResults(instituteId: string, studentId: string) {
      const results = await repo.getStudentResults(instituteId, studentId);

      const evaluatedResults = results.filter((r) => r.status !== 'absent');
      const totalExams = results.length;
      const passedExams = results.filter((r) => r.passed).length;
      const totalPercentage = evaluatedResults.reduce(
        (sum, r) => sum + Number(r.percentage),
        0,
      );
      const averagePercentage =
        evaluatedResults.length > 0
          ? Number((totalPercentage / evaluatedResults.length).toFixed(2))
          : 0;

      return {
        studentId,
        summary: {
          totalExams,
          appearedExams: evaluatedResults.length,
          absentExams: totalExams - evaluatedResults.length,
          passedExams,
          failedExams: evaluatedResults.length - passedExams,
          averagePercentage,
          overallGrade: calculateGrade(averagePercentage),
        },
        results,
      };
    },

    // ----------------------------------------------------
    // ANALYTICS & REPORTS
    // ----------------------------------------------------
    async getExamAnalytics(instituteId: string, examId: string) {
      const exam = await repo.getExamById(instituteId, examId);
      if (!exam) {
        throw new AppError(404, 'EXAM_NOT_FOUND', `Exam '${examId}' not found`);
      }

      const results = await repo.listExamResults(instituteId, examId);
      const appeared = results.filter((r) => r.status !== 'absent');
      const absentCount = results.length - appeared.length;

      let highestScore = 0;
      let lowestScore = exam.total_marks;
      let totalMarksObtained = 0;
      let passedCount = 0;

      const gradeDistribution: Record<string, number> = {
        'A+': 0,
        A: 0,
        B: 0,
        C: 0,
        D: 0,
        F: 0,
      };

      if (appeared.length > 0) {
        for (const r of appeared) {
          const marks = Number(r.marks_obtained);
          if (marks > highestScore) highestScore = marks;
          if (marks < lowestScore) lowestScore = marks;
          totalMarksObtained += marks;
          if (r.passed) passedCount++;
          if (r.grade && typeof gradeDistribution[r.grade] === 'number') {
            gradeDistribution[r.grade] = (gradeDistribution[r.grade] ?? 0) + 1;
          }
        }
      } else {
        lowestScore = 0;
      }

      const averageScore =
        appeared.length > 0
          ? Number((totalMarksObtained / appeared.length).toFixed(2))
          : 0;
      const passPercentage =
        appeared.length > 0
          ? Number(((passedCount / appeared.length) * 100).toFixed(2))
          : 0;

      return {
        exam: {
          id: exam.id,
          title: exam.title,
          code: exam.code,
          totalMarks: exam.total_marks,
          passingMarks: exam.passing_marks,
        },
        totalStudents: results.length,
        appearedCount: appeared.length,
        absentCount,
        passedCount,
        failedCount: appeared.length - passedCount,
        highestScore,
        lowestScore,
        averageScore,
        passPercentage,
        gradeDistribution,
      };
    },

    async getBatchAnalytics(instituteId: string, batchId: string) {
      const results = await repo.listBatchResults(instituteId, batchId);
      const appeared = results.filter((r) => r.status !== 'absent');
      const passedCount = appeared.filter((r) => r.passed).length;

      const totalPercentage = appeared.reduce(
        (sum, r) => sum + Number(r.percentage),
        0,
      );
      const averagePercentage =
        appeared.length > 0
          ? Number((totalPercentage / appeared.length).toFixed(2))
          : 0;

      const uniqueExams = new Set(results.map((r) => r.exam_id)).size;
      const uniqueStudents = new Set(results.map((r) => r.student_id)).size;

      return {
        batchId,
        totalExams: uniqueExams,
        totalStudents: uniqueStudents,
        totalEvaluations: results.length,
        appearedCount: appeared.length,
        passedCount,
        failedCount: appeared.length - passedCount,
        averagePercentage,
        overallGrade: calculateGrade(averagePercentage),
      };
    },
  };
}

export type AcademicsService = ReturnType<typeof createAcademicsService>;
