import type { InstituteContext } from '../../../shared/express.d.js';
import { AppError } from '../../../middleware/error.middleware.js';
import { assertInstituteActive } from '../academic.helper.js';
import * as repo from './exam-results.repository.js';
import type {
  CorrectResultInput,
  ListExamResultsFilters,
  ListResultEventsFilters,
  ListStudentPublishedResultsFilters,
  MarkEntryInput,
} from './exam-results.schema.js';

const requireExam = async (token: string, instituteId: string, examId: string) => {
  const exam = await repo.getExamRecord(token, instituteId, examId);
  if (!exam) throw new AppError(404, 'EXAM_NOT_FOUND', 'Academic examination not found');
  return exam;
};

export const createExamResultsService = () => ({
  list: async (token: string, context: InstituteContext, examId: string, filters: ListExamResultsFilters) => {
    const exam = await requireExam(token, context.instituteId, examId);
    return repo.listExamResults(token, context.instituteId, exam, filters);
  },
  summary: async (token: string, context: InstituteContext, examId: string) => {
    const exam = await requireExam(token, context.instituteId, examId);
    return repo.getExamResultsSummary(token, context.instituteId, exam);
  },
  events: async (token: string, context: InstituteContext, examId: string, filters: ListResultEventsFilters) => {
    await requireExam(token, context.instituteId, examId);
    return repo.listResultEvents(token, context.instituteId, examId, filters);
  },
  enterMarks: (token: string, context: InstituteContext, examId: string, entries: MarkEntryInput[]) => {
    assertInstituteActive(context, 'Institute must be active to record examination marks');
    return repo.enterMarks(token, context.instituteId, examId, entries);
  },
  review: (token: string, context: InstituteContext, examId: string, resultIds?: string[]) => {
    assertInstituteActive(context, 'Institute must be active to review examination results');
    return repo.reviewResults(token, context.instituteId, examId, resultIds);
  },
  publish: (token: string, context: InstituteContext, examId: string, reason?: string | null) => {
    assertInstituteActive(context, 'Institute must be active to publish examination results');
    return repo.publishResults(token, context.instituteId, examId, reason);
  },
  correct: (token: string, context: InstituteContext, examId: string, resultId: string, input: CorrectResultInput) => {
    assertInstituteActive(context, 'Institute must be active to correct published examination results');
    return repo.correctResult(token, context.instituteId, examId, resultId, input);
  },
  listStudentPublished: (
    token: string,
    context: InstituteContext,
    studentId: string,
    filters: ListStudentPublishedResultsFilters,
  ) => repo.listStudentPublishedExamResults(token, context.instituteId, studentId, filters),
  getStudentPublished: async (
    token: string,
    context: InstituteContext,
    studentId: string,
    examId: string,
  ) => {
    const result = await repo.getStudentPublishedExamResult(token, context.instituteId, studentId, examId);
    if (!result) {
      throw new AppError(404, 'PUBLISHED_EXAM_RESULT_NOT_FOUND', 'Published examination result not found for this student');
    }
    return result;
  },
});

export type ExamResultsService = ReturnType<typeof createExamResultsService>;
export const examResultsService = createExamResultsService();
