import { describe, expect, it } from 'vitest';
import {
  createExamSchema,
  examBatchesSchema,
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
    expect(examPapersSchema.safeParse({ papers: [{ ...valid, passing_marks: 101 }] }).success).toBe(false);
    expect(examPapersSchema.safeParse({ papers: [{ ...valid, max_marks: 0 }] }).success).toBe(false);
    expect(examPapersSchema.safeParse({ papers: [{ title: 'Mathematics', max_marks: 100, starts_at: valid.starts_at }] }).success).toBe(false);
    expect(examPapersSchema.safeParse({ papers: [{ ...valid, ends_at: valid.starts_at }] }).success).toBe(false);
    expect(examPapersSchema.safeParse({ papers: [{ ...valid, starts_at: '2026-12-20T04:00:00' }] }).success).toBe(false);
  });

  it('bounds list pagination and validates filters', () => {
    expect(listExamsSchema.parse({ status: 'scheduled', exam_type: 'final', limit: '25' })).toMatchObject({ status: 'scheduled', exam_type: 'final', limit: 25, offset: 0 });
    expect(listExamsSchema.safeParse({ status: 'archived' }).success).toBe(false);
    expect(listExamsSchema.safeParse({ limit: '500' }).success).toBe(false);
    expect(listExamsSchema.safeParse({ start_from: '2026-12-22', start_through: '2026-12-20' }).success).toBe(false);
  });
});
