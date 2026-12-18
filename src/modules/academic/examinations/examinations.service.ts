import type { InstituteContext } from '../../../shared/express.d.js';
import { AppError } from '../../../middleware/error.middleware.js';
import { assertInstituteActive } from '../academic.helper.js';
import * as repo from './examinations.repository.js';
import type { CreateExamInput, ExamFilters, ExamPaperInput, UpdateExamInput } from './examinations.schema.js';

export const createExaminationsService = () => ({
  list: (token: string, context: InstituteContext, filters: ExamFilters) => repo.listExams(token, context.instituteId, filters),
  get: async (token: string, context: InstituteContext, examId: string) => {
    const exam = await repo.getExam(token, context.instituteId, examId);
    if (!exam) throw new AppError(404, 'EXAM_NOT_FOUND', 'Academic examination not found');
    return exam;
  },
  create: (token: string, context: InstituteContext, input: CreateExamInput) => {
    assertInstituteActive(context, 'Institute must be active to create examinations');
    return repo.createExam(token, context.instituteId, input);
  },
  update: (token: string, context: InstituteContext, examId: string, input: UpdateExamInput) => {
    assertInstituteActive(context, 'Institute must be active to update examinations');
    return repo.updateExam(token, context.instituteId, examId, input);
  },
  batches: (token: string, context: InstituteContext, examId: string, batchIds: string[]) => {
    assertInstituteActive(context, 'Institute must be active to manage examination batches');
    return repo.setExamBatches(token, context.instituteId, examId, batchIds);
  },
  papers: (token: string, context: InstituteContext, examId: string, papers: ExamPaperInput[]) => {
    assertInstituteActive(context, 'Institute must be active to manage examination papers');
    return repo.setExamPapers(token, context.instituteId, examId, papers);
  },
  transition: (token: string, context: InstituteContext, examId: string, action: 'schedule' | 'start' | 'complete' | 'cancel', payload: object = {}) => {
    assertInstituteActive(context, 'Institute must be active to change examination lifecycle');
    return repo.transitionExam(token, context.instituteId, examId, action, payload);
  },
  eligibility: async (token: string, context: InstituteContext, examId: string, limit: number, offset: number) => {
    await createExaminationsService().get(token, context, examId);
    return repo.listEligibility(token, context.instituteId, examId, limit, offset);
  },
});

export type ExaminationsService = ReturnType<typeof createExaminationsService>;
export const examinationsService = createExaminationsService();
