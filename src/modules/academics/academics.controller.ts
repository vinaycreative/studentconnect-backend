import type { Request, Response } from 'express';
import { AppError } from '../../shared/errors.js';
import { createAcademicsRepository } from './academics.repository.js';
import { createAcademicsService, type AcademicsService } from './academics.service.js';
import {
  addExamQuestionsSchema,
  createExamSchema,
  createQuestionSchema,
  listExamResultsQuerySchema,
  listExamsQuerySchema,
  listQuestionsQuerySchema,
  recordExamResultsSchema,
  updateExamSchema,
  updateQuestionSchema,
} from './academics.schema.js';

export function createAcademicsController(
  serviceFactory?: (req: Request) => AcademicsService,
) {
  const getService = (req: Request): AcademicsService => {
    if (serviceFactory) return serviceFactory(req);
    if (!req.auth?.db) {
      throw new AppError(401, 'UNAUTHENTICATED', 'Database client unavailable');
    }
    const repo = createAcademicsRepository(req.auth.db);
    return createAcademicsService(repo);
  };

  const getInstituteId = (req: Request): string => {
    const id = req.auth?.instituteId;
    if (!id) throw new AppError(400, 'TENANT_REQUIRED', 'Institute ID required');
    return id;
  };

  const getParam = (req: Request, paramName: string): string => {
    const val = req.params[paramName];
    const str = Array.isArray(val) ? val[0] : val;
    if (!str) throw new AppError(400, 'PARAM_REQUIRED', `Parameter '${paramName}' is required`);
    return str;
  };

  return {
    // ----------------------------------------------------
    // QUESTIONS
    // ----------------------------------------------------
    async createQuestion(req: Request, res: Response) {
      const instituteId = getInstituteId(req);
      const parsed = createQuestionSchema.parse(req.body);
      const service = getService(req);
      const data = await service.createQuestion(instituteId, parsed, req.auth?.userId);
      res.status(201).json({ data });
    },

    async getQuestion(req: Request, res: Response) {
      const instituteId = getInstituteId(req);
      const id = getParam(req, 'id');
      const service = getService(req);
      const data = await service.getQuestion(instituteId, id);
      res.status(200).json({ data });
    },

    async listQuestions(req: Request, res: Response) {
      const instituteId = getInstituteId(req);
      const parsed = listQuestionsQuerySchema.parse(req.query);
      const service = getService(req);
      const data = await service.listQuestions(instituteId, parsed);
      res.status(200).json({ data });
    },

    async updateQuestion(req: Request, res: Response) {
      const instituteId = getInstituteId(req);
      const id = getParam(req, 'id');
      const parsed = updateQuestionSchema.parse(req.body);
      const service = getService(req);
      const data = await service.updateQuestion(instituteId, id, parsed);
      res.status(200).json({ data });
    },

    async deleteQuestion(req: Request, res: Response) {
      const instituteId = getInstituteId(req);
      const id = getParam(req, 'id');
      const service = getService(req);
      const data = await service.deleteQuestion(instituteId, id);
      res.status(200).json({ data });
    },

    // ----------------------------------------------------
    // EXAMS
    // ----------------------------------------------------
    async createExam(req: Request, res: Response) {
      const instituteId = getInstituteId(req);
      const parsed = createExamSchema.parse(req.body);
      const service = getService(req);
      const data = await service.createExam(instituteId, parsed, req.auth?.userId);
      res.status(201).json({ data });
    },

    async getExam(req: Request, res: Response) {
      const instituteId = getInstituteId(req);
      const id = getParam(req, 'id');
      const service = getService(req);
      const data = await service.getExam(instituteId, id);
      res.status(200).json({ data });
    },

    async listExams(req: Request, res: Response) {
      const instituteId = getInstituteId(req);
      const parsed = listExamsQuerySchema.parse(req.query);
      const service = getService(req);
      const data = await service.listExams(instituteId, parsed);
      res.status(200).json({ data });
    },

    async updateExam(req: Request, res: Response) {
      const instituteId = getInstituteId(req);
      const id = getParam(req, 'id');
      const parsed = updateExamSchema.parse(req.body);
      const service = getService(req);
      const data = await service.updateExam(instituteId, id, parsed);
      res.status(200).json({ data });
    },

    // ----------------------------------------------------
    // EXAM QUESTIONS
    // ----------------------------------------------------
    async addExamQuestions(req: Request, res: Response) {
      const instituteId = getInstituteId(req);
      const examId = getParam(req, 'id');
      const parsed = addExamQuestionsSchema.parse(req.body);
      const service = getService(req);
      const data = await service.addExamQuestions(instituteId, examId, parsed);
      res.status(201).json({ data });
    },

    async listExamQuestions(req: Request, res: Response) {
      const instituteId = getInstituteId(req);
      const examId = getParam(req, 'id');
      const service = getService(req);
      const data = await service.listExamQuestions(instituteId, examId);
      res.status(200).json({ data });
    },

    async removeExamQuestion(req: Request, res: Response) {
      const instituteId = getInstituteId(req);
      const examId = getParam(req, 'id');
      const questionId = getParam(req, 'questionId');
      const service = getService(req);
      const data = await service.removeExamQuestion(instituteId, examId, questionId);
      res.status(200).json({ data });
    },

    // ----------------------------------------------------
    // RESULTS & EVALUATION
    // ----------------------------------------------------
    async recordResults(req: Request, res: Response) {
      const instituteId = getInstituteId(req);
      const examId = getParam(req, 'id');
      const parsed = recordExamResultsSchema.parse(req.body);
      const service = getService(req);
      const data = await service.recordResults(
        instituteId,
        examId,
        parsed,
        req.auth?.userId,
      );
      res.status(200).json({ data });
    },

    async listExamResults(req: Request, res: Response) {
      const instituteId = getInstituteId(req);
      const examId = getParam(req, 'id');
      const parsed = listExamResultsQuerySchema.parse(req.query);
      const service = getService(req);
      const data = await service.listExamResults(instituteId, examId, parsed.batchId);
      res.status(200).json({ data });
    },

    async getStudentResults(req: Request, res: Response) {
      const instituteId = getInstituteId(req);
      const studentId = getParam(req, 'studentId');
      const service = getService(req);
      const data = await service.getStudentResults(instituteId, studentId);
      res.status(200).json({ data });
    },

    // ----------------------------------------------------
    // REPORTS & ANALYTICS
    // ----------------------------------------------------
    async getExamAnalytics(req: Request, res: Response) {
      const instituteId = getInstituteId(req);
      const examId = getParam(req, 'id');
      const service = getService(req);
      const data = await service.getExamAnalytics(instituteId, examId);
      res.status(200).json({ data });
    },

    async getBatchAnalytics(req: Request, res: Response) {
      const instituteId = getInstituteId(req);
      const batchId = getParam(req, 'batchId');
      const service = getService(req);
      const data = await service.getBatchAnalytics(instituteId, batchId);
      res.status(200).json({ data });
    },
  };
}

export type AcademicsController = ReturnType<typeof createAcademicsController>;
