import type { Request, Response } from 'express';
import { AppError } from '../../../middleware/error.middleware.js';
import {
  createSessionSchema,
  listSessionsQuerySchema,
  sessionInstituteParamsSchema,
  sessionParamsSchema,
  updateSessionSchema,
} from './sessions.schema.js';
import { type SessionsService, sessionsService } from './sessions.service.js';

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

export const createSessionsController = (service: SessionsService = sessionsService) => ({
  list: async (req: Request, res: Response): Promise<void> => {
    const { auth, context } = requireAuthAndContext(req);
    sessionInstituteParamsSchema.parse(req.params);
    const query = listSessionsQuerySchema.parse(req.query);
    const { sessions, pagination } = await service.listSessions(auth.accessToken, context, query);
    res.status(200).json({ data: { sessions }, pagination });
  },

  getById: async (req: Request, res: Response): Promise<void> => {
    const { auth, context } = requireAuthAndContext(req);
    const { sessionId } = sessionParamsSchema.parse(req.params);
    const session = await service.getSession(auth.accessToken, context, sessionId);
    res.status(200).json({ data: { session } });
  },

  create: async (req: Request, res: Response): Promise<void> => {
    const { auth, context } = requireAuthAndContext(req);
    sessionInstituteParamsSchema.parse(req.params);
    const input = createSessionSchema.parse(req.body ?? {});
    const session = await service.createSession(auth.accessToken, context, input);
    res.status(201).json({ data: { session } });
  },

  update: async (req: Request, res: Response): Promise<void> => {
    const { auth, context } = requireAuthAndContext(req);
    const { sessionId } = sessionParamsSchema.parse(req.params);
    const input = updateSessionSchema.parse(req.body ?? {});
    const session = await service.updateSession(auth.accessToken, context, sessionId, input);
    res.status(200).json({ data: { session } });
  },

  activate: async (req: Request, res: Response): Promise<void> => {
    const { auth, context } = requireAuthAndContext(req);
    const { sessionId } = sessionParamsSchema.parse(req.params);
    const session = await service.activateSession(auth.accessToken, context, sessionId);
    res.status(200).json({ data: { session } });
  },

  complete: async (req: Request, res: Response): Promise<void> => {
    const { auth, context } = requireAuthAndContext(req);
    const { sessionId } = sessionParamsSchema.parse(req.params);
    const session = await service.completeSession(auth.accessToken, context, sessionId);
    res.status(200).json({ data: { session } });
  },

  archive: async (req: Request, res: Response): Promise<void> => {
    const { auth, context } = requireAuthAndContext(req);
    const { sessionId } = sessionParamsSchema.parse(req.params);
    const session = await service.archiveSession(auth.accessToken, context, sessionId);
    res.status(200).json({ data: { session } });
  },
});
