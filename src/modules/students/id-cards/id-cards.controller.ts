import type { Request, Response } from 'express';
import { AppError } from '../../../middleware/error.middleware.js';
import {
  idCardInstituteParamsSchema,
  idCardParamsSchema,
  idCardStudentParamsSchema,
  issueStudentIdCardsSchema,
  replaceStudentIdCardSchema,
  resolveStudentIdCardSchema,
  revokeStudentIdCardSchema,
} from './id-cards.schema.js';
import { studentIdCardsService, type StudentIdCardsService } from './id-cards.service.js';

const auth = (req: Request) => {
  if (!req.instituteAuth) throw new AppError(401, 'UNAUTHENTICATED', 'Authentication required');
  if (!req.instituteContext) throw new AppError(400, 'INSTITUTE_CONTEXT_REQUIRED', 'Institute context is required');
  return { token: req.instituteAuth.accessToken, context: req.instituteContext };
};

export const createStudentIdCardsController = (service: StudentIdCardsService = studentIdCardsService) => ({
  issue: async (req: Request, res: Response) => {
    const { token, context } = auth(req);
    idCardInstituteParamsSchema.parse(req.params);
    const cards = await service.issue(token, context, issueStudentIdCardsSchema.parse(req.body ?? {}));
    res.status(201).json({ data: { cards } });
  },
  list: async (req: Request, res: Response) => {
    const { token, context } = auth(req);
    const { studentId } = idCardStudentParamsSchema.parse(req.params);
    res.status(200).json({ data: { cards: await service.list(token, context, studentId) } });
  },
  replace: async (req: Request, res: Response) => {
    const { token, context } = auth(req);
    const { cardId } = idCardParamsSchema.parse(req.params);
    const card = await service.replace(token, context, cardId, replaceStudentIdCardSchema.parse(req.body ?? {}));
    res.status(201).json({ data: { card } });
  },
  revoke: async (req: Request, res: Response) => {
    const { token, context } = auth(req);
    const { cardId } = idCardParamsSchema.parse(req.params);
    const card = await service.revoke(token, context, cardId, revokeStudentIdCardSchema.parse(req.body ?? {}));
    res.status(200).json({ data: { card } });
  },
  resolve: async (req: Request, res: Response) => {
    const { token, context } = auth(req);
    idCardInstituteParamsSchema.parse(req.params);
    const student = await service.resolve(token, context, resolveStudentIdCardSchema.parse(req.body ?? {}));
    res.status(200).json({ data: { student } });
  },
});
