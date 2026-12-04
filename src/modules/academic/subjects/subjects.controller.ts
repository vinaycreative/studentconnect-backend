import type { Request, Response } from 'express';
import { AppError } from '../../../middleware/error.middleware.js';
import {
  createSubjectSchema,
  listSubjectsQuerySchema,
  subjectInstituteParamsSchema,
  subjectParamsSchema,
  updateSubjectSchema,
} from './subjects.schema.js';
import { type SubjectsService, subjectsService } from './subjects.service.js';

const requireAuthAndContext = (req: Request) => {
  if (!req.instituteAuth) {
    throw new AppError(401, 'UNAUTHENTICATED', 'Authentication required');
  }
  if (!req.instituteContext) {
    throw new AppError(400, 'INSTITUTE_CONTEXT_REQUIRED', 'Institute context is required');
  }
  return {
    auth: req.instituteAuth,
    context: req.instituteContext,
  };
};

export const createSubjectsController = (service: SubjectsService = subjectsService) => ({
  list: async (req: Request, res: Response): Promise<void> => {
    const { auth, context } = requireAuthAndContext(req);
    subjectInstituteParamsSchema.parse(req.params);
    const query = listSubjectsQuerySchema.parse(req.query);
    const { subjects, pagination } = await service.listSubjects(auth.accessToken, context, query);
    res.status(200).json({ data: { subjects }, pagination });
  },

  getById: async (req: Request, res: Response): Promise<void> => {
    const { auth, context } = requireAuthAndContext(req);
    const { subjectId } = subjectParamsSchema.parse(req.params);
    const subject = await service.getSubject(auth.accessToken, context, subjectId);
    res.status(200).json({ data: { subject } });
  },

  create: async (req: Request, res: Response): Promise<void> => {
    const { auth, context } = requireAuthAndContext(req);
    subjectInstituteParamsSchema.parse(req.params);
    const input = createSubjectSchema.parse(req.body ?? {});
    const subject = await service.createSubject(auth.accessToken, context, input);
    res.status(201).json({ data: { subject } });
  },

  update: async (req: Request, res: Response): Promise<void> => {
    const { auth, context } = requireAuthAndContext(req);
    const { subjectId } = subjectParamsSchema.parse(req.params);
    const input = updateSubjectSchema.parse(req.body ?? {});
    const subject = await service.updateSubject(auth.accessToken, context, subjectId, input);
    res.status(200).json({ data: { subject } });
  },

  deactivate: async (req: Request, res: Response): Promise<void> => {
    const { auth, context } = requireAuthAndContext(req);
    const { subjectId } = subjectParamsSchema.parse(req.params);
    const subject = await service.deactivateSubject(auth.accessToken, context, subjectId);
    res.status(200).json({ data: { subject } });
  },

  reactivate: async (req: Request, res: Response): Promise<void> => {
    const { auth, context } = requireAuthAndContext(req);
    const { subjectId } = subjectParamsSchema.parse(req.params);
    const subject = await service.reactivateSubject(auth.accessToken, context, subjectId);
    res.status(200).json({ data: { subject } });
  },

  archive: async (req: Request, res: Response): Promise<void> => {
    const { auth, context } = requireAuthAndContext(req);
    const { subjectId } = subjectParamsSchema.parse(req.params);
    const subject = await service.archiveSubject(auth.accessToken, context, subjectId);
    res.status(200).json({ data: { subject } });
  },
});
