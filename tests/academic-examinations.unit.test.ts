import { describe, expect, it } from 'vitest';
import { AppError } from '../src/middleware/error.middleware.js';
import { mapAcademicPgError } from '../src/modules/academic/academic.helper.js';
import {
  cancelExamSchema,
  createExamSchema,
  eligibilityQuerySchema,
  examBatchesSchema,
  examPaperSchema,
  examPapersSchema,
  listExamsSchema,
  updateExamSchema,
} from '../src/modules/academic/examinations/examinations.schema.js';

const batchA = '11111111-1111-4111-8111-111111111111';
const batchB = '22222222-2222-4222-8222-222222222222';

describe('BE-11 examination request validation', () => {
  it('accepts approved types and valid exam date ranges', () => {
    expect(createExamSchema.safeParse({ name: 'Midterm 1', exam_type: 'midterm', start_date: '2026-12-20', end_date: '2026-12-22' }).success).toBe(true);
    expect(createExamSchema.safeParse({ name: 'Test', exam_type: 'entrance', start_date: '2026-12-20', end_date: '2026-12-22' }).success).toBe(false);
    expect(createExamSchema.safeParse({ name: 'Test', exam_type: 'unit_test', start_date: '2026-12-22', end_date: '2026-12-20' }).success).toBe(false);
    expect(createExamSchema.safeParse({ name: ' ', exam_type: 'other', start_date: '2026-12-20', end_date: '2026-12-20' }).success).toBe(false);
  });

  it('requires meaningful non-empty draft updates', () => {
    expect(updateExamSchema.safeParse({}).success).toBe(false);
    expect(updateExamSchema.safeParse({ name: 'Revised' }).success).toBe(true);
    expect(updateExamSchema.safeParse({ status: 'completed' }).success).toBe(false);
  });

  it('rejects duplicate batches and caps batch participation', () => {
    expect(examBatchesSchema.safeParse({ batches: [batchA, batchB] }).success).toBe(true);
    expect(examBatchesSchema.safeParse({ batches: [batchA, batchA] }).success).toBe(false);
    expect(examBatchesSchema.safeParse({ batches: ['not-a-uuid'] }).success).toBe(false);
  });

  it('validates marks and paired timestamp schedules', () => {
    const valid = { title: 'Mathematics', max_marks: 100, passing_marks: 35, starts_at: '2026-12-20T04:00:00Z', ends_at: '2026-12-20T06:00:00+00:00' };
    expect(examPapersSchema.safeParse({ papers: [valid] }).success).toBe(true);
    expect(examPaperSchema.safeParse({ ...valid, passing_marks: 0 }).success).toBe(true);
    expect(examPaperSchema.safeParse({ ...valid, passing_marks: 100 }).success).toBe(true);
    expect(examPaperSchema.safeParse({ ...valid, passing_marks: null, subject_id: null, instructions: null }).success).toBe(true);
    expect(examPaperSchema.safeParse({ ...valid, passing_marks: -1 }).success).toBe(false);
    expect(examPaperSchema.safeParse({ ...valid, sort_order: -1 }).success).toBe(false);
    expect(examPapersSchema.safeParse({ papers: [{ ...valid, passing_marks: 101 }] }).success).toBe(false);
    expect(examPapersSchema.safeParse({ papers: [{ ...valid, max_marks: 0 }] }).success).toBe(false);
    expect(examPapersSchema.safeParse({ papers: [{ title: 'Mathematics', max_marks: 100, starts_at: valid.starts_at }] }).success).toBe(false);
    expect(examPapersSchema.safeParse({ papers: [{ ...valid, ends_at: valid.starts_at }] }).success).toBe(false);
    expect(examPapersSchema.safeParse({ papers: [{ ...valid, starts_at: '2026-12-20T04:00:00' }] }).success).toBe(false);
  });

  it('bounds list pagination, cancellation payloads, and eligibility queries', () => {
    expect(listExamsSchema.parse({ status: 'scheduled', exam_type: 'final', limit: '25' })).toMatchObject({ status: 'scheduled', exam_type: 'final', limit: 25, offset: 0 });
    expect(listExamsSchema.safeParse({ status: 'archived' }).success).toBe(false);
    expect(listExamsSchema.safeParse({ limit: '500' }).success).toBe(false);
    expect(listExamsSchema.safeParse({ start_from: '2026-12-22', start_through: '2026-12-20' }).success).toBe(false);
    expect(cancelExamSchema.safeParse({}).success).toBe(true);
    expect(cancelExamSchema.safeParse({ reason: 'Weather closure' }).success).toBe(true);
    expect(cancelExamSchema.safeParse({ reason: null }).success).toBe(true);
    expect(cancelExamSchema.safeParse({ reason: 'x'.repeat(1001) }).success).toBe(false);
    expect(cancelExamSchema.safeParse({ extra: true }).success).toBe(false);
    expect(eligibilityQuerySchema.parse({})).toEqual({ limit: 50, offset: 0 });
    expect(eligibilityQuerySchema.safeParse({ limit: '101' }).success).toBe(false);
    expect(eligibilityQuerySchema.safeParse({ offset: '-1' }).success).toBe(false);
  });

  it('maps BE-11 PostgreSQL error codes consistently across 23514 and 22023', () => {
    const cases: Array<[string, string, number, string]> = [
      ['23514', 'EXAM_BATCH_INVALID', 400, 'EXAM_BATCH_INVALID'],
      ['22023', 'EXAM_BATCH_INVALID', 400, 'EXAM_BATCH_INVALID'],
      ['23514', 'EXAM_SUBJECT_INVALID', 400, 'EXAM_SUBJECT_INVALID'],
      ['22023', 'EXAM_SUBJECT_INVALID', 400, 'EXAM_SUBJECT_INVALID'],
      ['23514', 'EXAM_PAPER_OUTSIDE_PERIOD', 400, 'EXAM_PAPER_OUTSIDE_PERIOD'],
      ['22023', 'EXAM_PAPER_OUTSIDE_PERIOD', 400, 'EXAM_PAPER_OUTSIDE_PERIOD'],
      ['23514', 'EXAM_PAPER_TIME_INVALID', 400, 'EXAM_PAPER_TIME_INVALID'],
      ['22023', 'EXAM_PAPER_TIME_INVALID', 400, 'EXAM_PAPER_TIME_INVALID'],
      ['23514', 'EXAM_PAPER_TIME_REQUIRED', 400, 'EXAM_PAPER_TIME_REQUIRED'],
      ['22023', 'EXAM_PAPER_TIME_REQUIRED', 400, 'EXAM_PAPER_TIME_REQUIRED'],
      ['23514', 'EXAM_MARKS_INVALID', 400, 'EXAM_MARKS_INVALID'],
      ['22023', 'EXAM_MARKS_INVALID', 400, 'EXAM_MARKS_INVALID'],
      ['22023', 'EXAM_ACTION_INVALID', 400, 'EXAM_ACTION_INVALID'],
      ['23505', 'DUPLICATE_EXAM_BATCH', 409, 'DUPLICATE_EXAM_BATCH'],
      ['55000', 'EXAM_IMMUTABLE', 409, 'EXAM_IMMUTABLE'],
      ['55000', 'EXAM_TRANSITION_INVALID', 409, 'EXAM_TRANSITION_INVALID'],
    ];

    for (const [pgCode, message, status, appCode] of cases) {
      let caught: unknown;
      try {
        mapAcademicPgError({ code: pgCode, message });
      } catch (err) {
        caught = err;
      }
      expect(caught).toBeInstanceOf(AppError);
      expect((caught as AppError).status).toBe(status);
      expect((caught as AppError).code).toBe(appCode);
    }
  });
});
