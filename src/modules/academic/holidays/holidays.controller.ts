import type { Request, Response } from 'express';
import { AppError } from '../../../middleware/error.middleware.js';
import {
  createHolidaySchema, holidayParamsSchema, holidaysInstituteParamsSchema, listHolidaysSchema,
  updateHolidaySchema,
} from './holidays.schema.js';
import { holidaysService, type HolidaysService } from './holidays.service.js';

const authAndContext = (req: Request) => {
  if (!req.instituteAuth) throw new AppError(401, 'UNAUTHENTICATED', 'Authentication required');
  if (!req.instituteContext) throw new AppError(400, 'INSTITUTE_CONTEXT_REQUIRED', 'Institute context is required');
  return { token: req.instituteAuth.accessToken, context: req.instituteContext };
};

export const createHolidaysController = (service: HolidaysService = holidaysService) => ({
  list: async (req: Request, res: Response) => {
    const { token, context } = authAndContext(req); holidaysInstituteParamsSchema.parse(req.params);
    const query = listHolidaysSchema.parse(req.query);
    const result = await service.listHolidays(token, context, query);
    res.status(200).json({ data: { holidays: result.holidays }, pagination: { total: result.total, limit: query.limit, offset: query.offset } });
  },
  get: async (req: Request, res: Response) => {
    const { token, context } = authAndContext(req); const { holidayId } = holidayParamsSchema.parse(req.params);
    res.status(200).json({ data: { holiday: await service.getHoliday(token, context, holidayId) } });
  },
  create: async (req: Request, res: Response) => {
    const { token, context } = authAndContext(req); holidaysInstituteParamsSchema.parse(req.params);
    res.status(201).json({ data: { holiday: await service.createHoliday(token, context, createHolidaySchema.parse(req.body ?? {})) } });
  },
  update: async (req: Request, res: Response) => {
    const { token, context } = authAndContext(req); const { holidayId } = holidayParamsSchema.parse(req.params);
    res.status(200).json({ data: { holiday: await service.updateHoliday(token, context, holidayId, updateHolidaySchema.parse(req.body ?? {})) } });
  },
  delete: async (req: Request, res: Response) => {
    const { token, context } = authAndContext(req); const { holidayId } = holidayParamsSchema.parse(req.params);
    await service.deleteHoliday(token, context, holidayId);
    res.status(204).send();
  },
});
