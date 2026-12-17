import { z } from 'zod';
import { isValidIsoCalendarDate } from '../academic.helper.js';

const isoDate = z.string().trim().refine(isValidIsoCalendarDate, 'Expected a valid YYYY-MM-DD date');
const optionalDescription = z.string().trim().max(4000).nullable().optional();

export const holidaysInstituteParamsSchema = z.object({ instituteId: z.uuid() });
export const holidayParamsSchema = z.object({ instituteId: z.uuid(), holidayId: z.uuid() });

export const listHolidaysSchema = z.object({
  branch_id: z.uuid().optional(),
  from_date: isoDate.optional(),
  to_date: isoDate.optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
  offset: z.coerce.number().int().min(0).default(0),
}).refine((v) => !v.from_date || !v.to_date || v.from_date <= v.to_date, {
  message: 'from_date must not follow to_date', path: ['to_date'],
});

const holidayFields = {
  branch_id: z.uuid().nullable().optional(),
  name: z.string().trim().min(1).max(160),
  description: optionalDescription,
  start_date: isoDate,
  end_date: isoDate,
};

export const createHolidaySchema = z.object(holidayFields).strict().refine((v) => v.end_date >= v.start_date, {
  message: 'end_date cannot precede start_date', path: ['end_date'],
});
export const updateHolidaySchema = z.object({
  branch_id: z.uuid().nullable().optional(),
  name: z.string().trim().min(1).max(160).optional(),
  description: optionalDescription,
  start_date: isoDate.optional(),
  end_date: isoDate.optional(),
}).strict().refine((v) => Object.keys(v).length > 0, { message: 'At least one holiday field is required' });

export type ListHolidaysQuery = z.infer<typeof listHolidaysSchema>;
export type CreateHolidayInput = z.infer<typeof createHolidaySchema>;
export type UpdateHolidayInput = z.infer<typeof updateHolidaySchema>;
