import type { Request, Response } from 'express';
import { AppError } from '../../../middleware/error.middleware.js';
import {
  cancelLectureSchema, createLectureSchema, createTimetableSchema, instituteParamsSchema,
  lectureParamsSchema, listLecturesSchema, listTimetablesSchema, rescheduleLectureSchema,
  substituteProfessorSchema, timetableParamsSchema, updateTimetableSchema,
} from './timetables.schema.js';
import { timetablesService, type TimetablesService } from './timetables.service.js';

const authAndContext = (req: Request) => {
  if (!req.instituteAuth) throw new AppError(401, 'UNAUTHENTICATED', 'Authentication required');
  if (!req.instituteContext) throw new AppError(400, 'INSTITUTE_CONTEXT_REQUIRED', 'Institute context is required');
  return { token: req.instituteAuth.accessToken, context: req.instituteContext };
};

export const createTimetablesController = (service: TimetablesService = timetablesService) => ({
  listTimetables: async (req: Request, res: Response) => {
    const { token, context } = authAndContext(req); instituteParamsSchema.parse(req.params);
    const result = await service.listTimetables(token, context, listTimetablesSchema.parse(req.query));
    res.status(200).json({ data: { timetables: result.timetables }, pagination: { total: result.total, limit: Number(req.query.limit ?? 50), offset: Number(req.query.offset ?? 0) } });
  },
  getTimetable: async (req: Request, res: Response) => {
    const { token, context } = authAndContext(req); const { timetableId } = timetableParamsSchema.parse(req.params);
    res.status(200).json({ data: { timetable: await service.getTimetable(token, context, timetableId) } });
  },
  createTimetable: async (req: Request, res: Response) => {
    const { token, context } = authAndContext(req); instituteParamsSchema.parse(req.params);
    res.status(201).json({ data: { timetable: await service.createTimetable(token, context, createTimetableSchema.parse(req.body ?? {})) } });
  },
  updateTimetable: async (req: Request, res: Response) => {
    const { token, context } = authAndContext(req); const { timetableId } = timetableParamsSchema.parse(req.params);
    res.status(200).json({ data: { timetable: await service.updateTimetable(token, context, timetableId, updateTimetableSchema.parse(req.body ?? {})) } });
  },
  transitionTimetable: (action: 'deactivate'|'reactivate'|'archive') => async (req: Request, res: Response) => {
    const { token, context } = authAndContext(req); const { timetableId } = timetableParamsSchema.parse(req.params);
    res.status(200).json({ data: { timetable: await service.transitionTimetable(token, context, timetableId, action) } });
  },
  generateLectures: async (req: Request, res: Response) => {
    const { token, context } = authAndContext(req); const { timetableId } = timetableParamsSchema.parse(req.params);
    const result = await service.generateLectures(token, context, timetableId);
    res.status(200).json({ data: { ...result, generated_count: result.lectures.length } });
  },
  listLectures: async (req: Request, res: Response) => {
    const { token, context } = authAndContext(req); instituteParamsSchema.parse(req.params);
    const query = listLecturesSchema.parse(req.query); const result = await service.listLectures(token, context, query);
    res.status(200).json({ data: { lectures: result.lectures }, pagination: { total: result.total, limit: query.limit, offset: query.offset } });
  },
  getLecture: async (req: Request, res: Response) => {
    const { token, context } = authAndContext(req); const { lectureId } = lectureParamsSchema.parse(req.params);
    res.status(200).json({ data: { lecture: await service.getLecture(token, context, lectureId) } });
  },
  createLecture: async (req: Request, res: Response) => {
    const { token, context } = authAndContext(req); instituteParamsSchema.parse(req.params);
    res.status(201).json({ data: { lecture: await service.createLecture(token, context, createLectureSchema.parse(req.body ?? {})) } });
  },
  rescheduleLecture: async (req: Request, res: Response) => {
    const { token, context } = authAndContext(req); const { lectureId } = lectureParamsSchema.parse(req.params);
    res.status(200).json({ data: { lecture: await service.rescheduleLecture(token, context, lectureId, rescheduleLectureSchema.parse(req.body ?? {})) } });
  },
  substituteProfessor: async (req: Request, res: Response) => {
    const { token, context } = authAndContext(req); const { lectureId } = lectureParamsSchema.parse(req.params);
    res.status(200).json({ data: { lecture: await service.substituteProfessor(token, context, lectureId, substituteProfessorSchema.parse(req.body ?? {})) } });
  },
  cancelLecture: async (req: Request, res: Response) => {
    const { token, context } = authAndContext(req); const { lectureId } = lectureParamsSchema.parse(req.params);
    res.status(200).json({ data: { lecture: await service.transitionLecture(token, context, lectureId, 'cancel', cancelLectureSchema.parse(req.body ?? {})) } });
  },
  startLecture: async (req: Request, res: Response) => {
    const { token, context } = authAndContext(req); const { lectureId } = lectureParamsSchema.parse(req.params);
    res.status(200).json({ data: { lecture: await service.transitionLecture(token, context, lectureId, 'start', {}) } });
  },
  completeLecture: async (req: Request, res: Response) => {
    const { token, context } = authAndContext(req); const { lectureId } = lectureParamsSchema.parse(req.params);
    res.status(200).json({ data: { lecture: await service.transitionLecture(token, context, lectureId, 'complete', {}) } });
  },
});
