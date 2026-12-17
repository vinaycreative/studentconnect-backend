import { z } from 'zod';
import { isValidIsoCalendarDate } from '../academic.helper.js';

const isoDate = z.string().trim().refine(isValidIsoCalendarDate, 'Expected a valid YYYY-MM-DD date');
const localTime = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d(:[0-5]\d)?$/, 'Expected local time HH:mm[:ss]');
const timestamp = z.string().datetime({ offset: true });
const optionalText = (max: number) => z.string().trim().max(max).nullable().optional();

export const instituteParamsSchema = z.object({ instituteId: z.uuid() });
export const timetableParamsSchema = z.object({ instituteId: z.uuid(), timetableId: z.uuid() });
export const lectureParamsSchema = z.object({ instituteId: z.uuid(), lectureId: z.uuid() });

export const listTimetablesSchema = z.object({
  batch_id: z.uuid().optional(),
  professor_id: z.uuid().optional(),
  status: z.enum(['active', 'inactive', 'archived']).optional(),
  effective_on: isoDate.optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
  offset: z.coerce.number().int().min(0).default(0),
});

const timetableFields = {
  batch_id: z.uuid(),
  professor_id: z.uuid(),
  subject_id: z.uuid().nullable().optional(),
  classroom_id: z.uuid().nullable().optional(),
  day_of_week: z.number().int().min(1).max(7),
  start_time: localTime,
  end_time: localTime,
  effective_from: isoDate,
  effective_until: isoDate.nullable().optional(),
};

export const createTimetableSchema = z.object(timetableFields).strict().refine(
  (value) => value.end_time > value.start_time,
  { message: 'end_time must be after start_time', path: ['end_time'] },
).refine((value) => !value.effective_until || value.effective_until >= value.effective_from, {
  message: 'effective_until cannot precede effective_from', path: ['effective_until'],
});

export const updateTimetableSchema = z.object({
  professor_id: z.uuid().optional(),
  subject_id: z.uuid().nullable().optional(),
  classroom_id: z.uuid().nullable().optional(),
  day_of_week: z.number().int().min(1).max(7).optional(),
  start_time: localTime.optional(),
  end_time: localTime.optional(),
  effective_from: isoDate.optional(),
  effective_until: isoDate.nullable().optional(),
}).strict().refine((value) => Object.keys(value).length > 0, { message: 'At least one field is required' });

export const listLecturesSchema = z.object({
  batch_id: z.uuid().optional(),
  professor_id: z.uuid().optional(),
  status: z.enum(['scheduled', 'in_progress', 'completed', 'cancelled']).optional(),
  starts_after: timestamp.optional(),
  starts_before: timestamp.optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
  offset: z.coerce.number().int().min(0).default(0),
}).refine((value) => !value.starts_after || !value.starts_before || value.starts_after < value.starts_before, {
  message: 'starts_after must precede starts_before', path: ['starts_before'],
});

export const createLectureSchema = z.object({
  batch_id: z.uuid(),
  professor_id: z.uuid(),
  subject_id: z.uuid().nullable().optional(),
  classroom_id: z.uuid().nullable().optional(),
  title: optionalText(200),
  starts_at: timestamp,
  ends_at: timestamp,
  topic: optionalText(500),
  notes: optionalText(4000),
}).strict().refine((value) => Date.parse(value.ends_at) > Date.parse(value.starts_at), {
  message: 'ends_at must be after starts_at', path: ['ends_at'],
});

export const rescheduleLectureSchema = z.object({
  starts_at: timestamp,
  ends_at: timestamp,
  professor_id: z.uuid().optional(),
  classroom_id: z.uuid().nullable().optional(),
}).strict().refine((value) => Date.parse(value.ends_at) > Date.parse(value.starts_at), {
  message: 'ends_at must be after starts_at', path: ['ends_at'],
});
export const substituteProfessorSchema = z.object({
  professor_id: z.uuid(),
  reason: z.string().trim().min(1).max(1000),
}).strict();
export const cancelLectureSchema = z.object({ reason: z.string().trim().min(1).max(1000) }).strict();

export type ListTimetablesQuery = z.infer<typeof listTimetablesSchema>;
export type CreateTimetableInput = z.infer<typeof createTimetableSchema>;
export type UpdateTimetableInput = z.infer<typeof updateTimetableSchema>;
export type ListLecturesQuery = z.infer<typeof listLecturesSchema>;
export type CreateLectureInput = z.infer<typeof createLectureSchema>;
export type RescheduleLectureInput = z.infer<typeof rescheduleLectureSchema>;
export type SubstituteProfessorInput = z.infer<typeof substituteProfessorSchema>;
