import { describe, expect, it } from 'vitest';
import { mapAcademicPgError } from '../src/modules/academic/academic.helper.js';
import {
  cancelLectureSchema, createLectureSchema, createTimetableSchema, listLecturesSchema,
  listTimetablesSchema, rescheduleLectureSchema, substituteProfessorSchema,
  updateTimetableSchema,
} from '../src/modules/academic/timetables/timetables.schema.js';

const id = '2ea975ae-274d-4a8a-84f1-2f9ee5b6f8a1';
const lectureStart = '2027-01-15T09:00:00+05:30';

describe('BE-01 timetable and lecture API validation', () => {
  it('validates recurring schedules and ISO weekday numbering', () => {
    expect(createTimetableSchema.parse({
      batch_id: id, professor_id: id, day_of_week: 1, start_time: '09:00', end_time: '10:30', effective_from: '2027-01-01',
    }).effective_until).toBeUndefined();
    expect(() => createTimetableSchema.parse({
      batch_id: id, professor_id: id, day_of_week: 0, start_time: '10:00', end_time: '09:00', effective_from: '2027-02-30',
    })).toThrow();
  });

  it('validates timetable updates and list pagination', () => {
    expect(updateTimetableSchema.parse({ subject_id: null })).toEqual({ subject_id: null });
    expect(() => updateTimetableSchema.parse({})).toThrow();
    expect(listTimetablesSchema.parse({ limit: '25', offset: '0' }).limit).toBe(25);
  });

  it('requires offset-qualified timestamps and positive lecture durations', () => {
    expect(createLectureSchema.parse({
      batch_id: id, professor_id: id, starts_at: lectureStart,
      ends_at: '2027-01-15T10:00:00+05:30',
    }).starts_at).toBe(lectureStart);
    expect(() => createLectureSchema.parse({
      batch_id: id, professor_id: id, starts_at: '2027-01-15T09:00:00',
      ends_at: '2027-01-15T10:00:00',
    })).toThrow();
    expect(() => rescheduleLectureSchema.parse({ starts_at: lectureStart, ends_at: lectureStart })).toThrow();
  });

  it('validates lecture query ranges and reason-bearing actions', () => {
    expect(listLecturesSchema.parse({ starts_after: lectureStart, starts_before: '2027-01-16T00:00:00Z' }).limit).toBe(50);
    expect(() => listLecturesSchema.parse({ starts_after: '2027-01-17T00:00:00Z', starts_before: lectureStart })).toThrow();
    expect(cancelLectureSchema.parse({ reason: '  Institute closed  ' }).reason).toBe('Institute closed');
    expect(substituteProfessorSchema.parse({ professor_id: id, reason: 'Professor unavailable' }).professor_id).toBe(id);
    expect(() => substituteProfessorSchema.parse({ professor_id: id, reason: ' ' })).toThrow();
  });

  it('maps scheduling, authorization, and lifecycle database errors to stable API errors', () => {
    expect(() => mapAcademicPgError({ code: '23P01', message: 'SCHEDULE_CONFLICT: slot overlap' })).toThrowError(
      expect.objectContaining({ status: 409, code: 'SCHEDULE_CONFLICT' }),
    );
    expect(() => mapAcademicPgError({ code: 'P0002', message: 'LECTURE_NOT_FOUND' })).toThrowError(
      expect.objectContaining({ status: 404, code: 'LECTURE_NOT_FOUND' }),
    );
    expect(() => mapAcademicPgError({ code: '23514', message: 'LECTURE_NOT_RESCHEDULABLE' })).toThrowError(
      expect.objectContaining({ status: 409, code: 'LECTURE_NOT_RESCHEDULABLE' }),
    );
  });
});
