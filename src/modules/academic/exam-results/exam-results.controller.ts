import type { Request, Response } from 'express';
import { AppError } from '../../../middleware/error.middleware.js';
import {
  bulkMarksEntrySchema,
  correctResultSchema,
  examResultExamParamsSchema,
  examResultIdParamsSchema,
  examResultIndividualParamsSchema,
  examResultPaperParamsSchema,
  individualMarkEntrySchema,
  listExamResultsQuerySchema,
  listResultEventsQuerySchema,
  listStudentPublishedResultsQuerySchema,
  paperBulkMarksSchema,
  publishResultsSchema,
  reviewResultsSchema,
  studentExamResultDetailParamsSchema,
  studentExamResultsParamsSchema,
} from './exam-results.schema.js';
import { examResultsService, type ExamResultsService } from './exam-results.service.js';

const auth = (req: Request) => {
  if (!req.instituteAuth) throw new AppError(401, 'UNAUTHENTICATED', 'Authentication required');
  if (!req.instituteContext) throw new AppError(400, 'INSTITUTE_CONTEXT_REQUIRED', 'Institute context is required');
  return { token: req.instituteAuth.accessToken, context: req.instituteContext };
};

export const createExamResultsController = (service: ExamResultsService = examResultsService) => ({
  list: async (req: Request, res: Response) => {
    const { token, context } = auth(req);
    const { examId } = examResultExamParamsSchema.parse(req.params);
    const filters = listExamResultsQuerySchema.parse(req.query);
    const result = await service.list(token, context, examId, filters);
    res.status(200).json({
      data: { exam: result.exam, results: result.results },
      pagination: { total: result.total, limit: filters.limit, offset: filters.offset },
    });
  },
  summary: async (req: Request, res: Response) => {
    const { token, context } = auth(req);
    const { examId } = examResultExamParamsSchema.parse(req.params);
    res.status(200).json({ data: { summary: await service.summary(token, context, examId) } });
  },
  events: async (req: Request, res: Response) => {
    const { token, context } = auth(req);
    const { examId } = examResultExamParamsSchema.parse(req.params);
    const filters = listResultEventsQuerySchema.parse(req.query);
    const result = await service.events(token, context, examId, filters);
    res.status(200).json({
      data: { events: result.events },
      pagination: { total: result.total, limit: filters.limit, offset: filters.offset },
    });
  },
  enterBulkMarks: async (req: Request, res: Response) => {
    const { token, context } = auth(req);
    const { examId } = examResultExamParamsSchema.parse(req.params);
    const body = bulkMarksEntrySchema.parse(req.body ?? {});
    res.status(200).json({ data: await service.enterMarks(token, context, examId, body.entries) });
  },
  enterPaperMarks: async (req: Request, res: Response) => {
    const { token, context } = auth(req);
    const { examId, paperId } = examResultPaperParamsSchema.parse(req.params);
    const body = paperBulkMarksSchema.parse(req.body ?? {});
    const entries = body.entries.map((entry) => ({ ...entry, exam_subject_id: paperId }));
    res.status(200).json({ data: await service.enterMarks(token, context, examId, entries) });
  },
  enterIndividualMarks: async (req: Request, res: Response) => {
    const { token, context } = auth(req);
    const { examId, paperId, enrollmentId } = examResultIndividualParamsSchema.parse(req.params);
    const body = individualMarkEntrySchema.parse(req.body ?? {});
    res.status(200).json({
      data: await service.enterMarks(token, context, examId, [
        { ...body, exam_subject_id: paperId, enrollment_id: enrollmentId },
      ]),
    });
  },
  review: async (req: Request, res: Response) => {
    const { token, context } = auth(req);
    const { examId } = examResultExamParamsSchema.parse(req.params);
    const body = reviewResultsSchema.parse(req.body ?? {});
    res.status(200).json({ data: await service.review(token, context, examId, body.result_ids) });
  },
  publish: async (req: Request, res: Response) => {
    const { token, context } = auth(req);
    const { examId } = examResultExamParamsSchema.parse(req.params);
    const body = publishResultsSchema.parse(req.body ?? {});
    res.status(200).json({ data: await service.publish(token, context, examId, body.reason) });
  },
  correct: async (req: Request, res: Response) => {
    const { token, context } = auth(req);
    const { examId, resultId } = examResultIdParamsSchema.parse(req.params);
    const body = correctResultSchema.parse(req.body ?? {});
    res.status(200).json({ data: await service.correct(token, context, examId, resultId, body) });
  },
  listStudentPublished: async (req: Request, res: Response) => {
    const { token, context } = auth(req);
    const { studentId } = studentExamResultsParamsSchema.parse(req.params);
    const filters = listStudentPublishedResultsQuerySchema.parse(req.query);
    const result = await service.listStudentPublished(token, context, studentId, filters);
    res.status(200).json({
      data: { results: result.results },
      pagination: { total: result.total, limit: filters.limit, offset: filters.offset },
    });
  },
  getStudentPublished: async (req: Request, res: Response) => {
    const { token, context } = auth(req);
    const { studentId, examId } = studentExamResultDetailParamsSchema.parse(req.params);
    res.status(200).json({ data: await service.getStudentPublished(token, context, studentId, examId) });
  },
});
