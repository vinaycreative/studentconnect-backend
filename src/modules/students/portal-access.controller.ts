import type { Request, Response } from 'express';
import { z } from 'zod';
import { AppError } from '../../middleware/error.middleware.js';
import { studentParamsSchema } from './profiles.schema.js';
import type { StudentPortalAccessService } from './portal-access.service.js';

const auth = (req: Request) => {
  if (!req.instituteAuth) throw new AppError(401, 'UNAUTHENTICATED', 'Authentication required');
  if (!req.instituteContext) throw new AppError(400, 'INSTITUTE_CONTEXT_REQUIRED', 'Institute context is required');
  return { actorMemberId: req.instituteContext.memberId, instituteId: req.instituteContext.instituteId };
};

export const createStudentPortalAccessController = (service: StudentPortalAccessService) => ({
  get: async (req: Request, res: Response) => {
    const { instituteId } = auth(req);
    const { studentId } = studentParamsSchema.parse(req.params);
    res.status(200).json({ data: await service.get(instituteId, studentId) });
  },
  activate: async (req: Request, res: Response) => {
    const context = auth(req);
    const { studentId } = studentParamsSchema.parse(req.params);
    res.status(201).json({ data: await service.activate(context.instituteId, studentId, context.actorMemberId) });
  },
  regenerateActivation: async (req: Request, res: Response) => {
    const context = auth(req);
    const { studentId } = studentParamsSchema.parse(req.params);
    res.status(200).json({ data: await service.regenerateActivation(context.instituteId, studentId, context.actorMemberId) });
  },
  restriction: async (req: Request, res: Response) => {
    const context = auth(req);
    const { studentId } = studentParamsSchema.parse(req.params);
    const { restricted } = z.object({ restricted: z.boolean() }).parse(req.body);
    res.status(200).json({ data: await service.setRestriction(context.instituteId, studentId, restricted, context.actorMemberId) });
  },
  recovery: async (req: Request, res: Response) => {
    const context = auth(req);
    const { studentId } = studentParamsSchema.parse(req.params);
    res.status(200).json({ data: await service.issueRecovery(context.instituteId, studentId, context.actorMemberId) });
  },
});
