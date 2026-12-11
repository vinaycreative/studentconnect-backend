import type { Request, Response } from 'express';
import { AppError } from '../../../middleware/error.middleware.js';
import {
  classroomInstituteParamsSchema,
  classroomParamsSchema,
  createClassroomSchema,
  listClassroomsQuerySchema,
  updateClassroomSchema,
} from './classrooms.schema.js';
import { type ClassroomsService, classroomsService } from './classrooms.service.js';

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

export const createClassroomsController = (service: ClassroomsService = classroomsService) => ({
  list: async (req: Request, res: Response): Promise<void> => {
    const { auth, context } = requireAuthAndContext(req);
    classroomInstituteParamsSchema.parse(req.params);
    const query = listClassroomsQuerySchema.parse(req.query);
    const { classrooms, pagination } = await service.listClassrooms(
      auth.accessToken,
      context,
      query,
    );
    res.status(200).json({ data: { classrooms }, pagination });
  },

  getById: async (req: Request, res: Response): Promise<void> => {
    const { auth, context } = requireAuthAndContext(req);
    const { classroomId } = classroomParamsSchema.parse(req.params);
    const classroom = await service.getClassroom(auth.accessToken, context, classroomId);
    res.status(200).json({ data: { classroom } });
  },

  create: async (req: Request, res: Response): Promise<void> => {
    const { auth, context } = requireAuthAndContext(req);
    classroomInstituteParamsSchema.parse(req.params);
    const input = createClassroomSchema.parse(req.body ?? {});
    const classroom = await service.createClassroom(auth.accessToken, context, input);
    res.status(201).json({ data: { classroom } });
  },

  update: async (req: Request, res: Response): Promise<void> => {
    const { auth, context } = requireAuthAndContext(req);
    const { classroomId } = classroomParamsSchema.parse(req.params);
    const input = updateClassroomSchema.parse(req.body ?? {});
    const classroom = await service.updateClassroom(auth.accessToken, context, classroomId, input);
    res.status(200).json({ data: { classroom } });
  },

  deactivate: async (req: Request, res: Response): Promise<void> => {
    const { auth, context } = requireAuthAndContext(req);
    const { classroomId } = classroomParamsSchema.parse(req.params);
    const classroom = await service.deactivateClassroom(auth.accessToken, context, classroomId);
    res.status(200).json({ data: { classroom } });
  },

  reactivate: async (req: Request, res: Response): Promise<void> => {
    const { auth, context } = requireAuthAndContext(req);
    const { classroomId } = classroomParamsSchema.parse(req.params);
    const classroom = await service.reactivateClassroom(auth.accessToken, context, classroomId);
    res.status(200).json({ data: { classroom } });
  },

  archive: async (req: Request, res: Response): Promise<void> => {
    const { auth, context } = requireAuthAndContext(req);
    const { classroomId } = classroomParamsSchema.parse(req.params);
    const classroom = await service.archiveClassroom(auth.accessToken, context, classroomId);
    res.status(200).json({ data: { classroom } });
  },
});
