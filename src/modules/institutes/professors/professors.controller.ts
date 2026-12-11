import type { Request, Response } from 'express';
import { AppError } from '../../../middleware/error.middleware.js';
import {
  createProfessorSchema,
  listProfessorsQuerySchema,
  professorInstituteParamsSchema,
  professorParamsSchema,
  updateProfessorSchema,
} from './professors.schema.js';
import { type ProfessorsService, professorsService } from './professors.service.js';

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

export const createProfessorsController = (service: ProfessorsService = professorsService) => ({
  listProfessors: async (req: Request, res: Response): Promise<void> => {
    const { auth, context } = requireAuthAndContext(req);
    professorInstituteParamsSchema.parse(req.params);
    const query = listProfessorsQuerySchema.parse(req.query);
    const { professors, pagination } = await service.listProfessors(auth.accessToken, context, query);
    res.status(200).json({ data: { professors }, pagination });
  },

  getProfessor: async (req: Request, res: Response): Promise<void> => {
    const { auth, context } = requireAuthAndContext(req);
    const { professorId } = professorParamsSchema.parse(req.params);
    const professor = await service.getProfessor(auth.accessToken, context, professorId);
    res.status(200).json({ data: { professor } });
  },

  createProfessor: async (req: Request, res: Response): Promise<void> => {
    const { auth, context } = requireAuthAndContext(req);
    professorInstituteParamsSchema.parse(req.params);
    const input = createProfessorSchema.parse(req.body ?? {});
    const professor = await service.createProfessor(auth.accessToken, context, input);
    res.status(201).json({ data: { professor } });
  },

  updateProfessor: async (req: Request, res: Response): Promise<void> => {
    const { auth, context } = requireAuthAndContext(req);
    const { professorId } = professorParamsSchema.parse(req.params);
    const input = updateProfessorSchema.parse(req.body ?? {});
    const professor = await service.updateProfessor(auth.accessToken, context, professorId, input);
    res.status(200).json({ data: { professor } });
  },

  deactivateProfessor: async (req: Request, res: Response): Promise<void> => {
    const { auth, context } = requireAuthAndContext(req);
    const { professorId } = professorParamsSchema.parse(req.params);
    const professor = await service.deactivateProfessor(auth.accessToken, context, professorId);
    res.status(200).json({ data: { professor } });
  },

  reactivateProfessor: async (req: Request, res: Response): Promise<void> => {
    const { auth, context } = requireAuthAndContext(req);
    const { professorId } = professorParamsSchema.parse(req.params);
    const professor = await service.reactivateProfessor(auth.accessToken, context, professorId);
    res.status(200).json({ data: { professor } });
  },

  archiveProfessor: async (req: Request, res: Response): Promise<void> => {
    const { auth, context } = requireAuthAndContext(req);
    const { professorId } = professorParamsSchema.parse(req.params);
    const professor = await service.archiveProfessor(auth.accessToken, context, professorId);
    res.status(200).json({ data: { professor } });
  },
});

