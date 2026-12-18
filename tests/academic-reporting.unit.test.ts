import { describe, expect, it } from 'vitest';
import { AppError } from '../src/middleware/error.middleware.js';
import { mapAcademicPgError } from '../src/modules/academic/academic.helper.js';
import {
  batchReportQuerySchema,
  courseReportQuerySchema,
  overviewReportQuerySchema,
  studentReportQuerySchema,
  subjectReportQuerySchema,
} from '../src/modules/academic/reporting/reporting.schema.js';

const uuid = '11111111-1111-4111-8111-111111111111';

describe('BE-13 academic reporting validation and error mapping', () => {
  it('validates overview, student, batch, course, and subject report filters', () => {
    expect(overviewReportQuerySchema.safeParse({ branch_id: uuid, from_date: '2026-12-01', to_date: '2026-12-31' }).success).toBe(true);
    expect(overviewReportQuerySchema.safeParse({ from_date: '2026-12-31', to_date: '2026-12-01' }).success).toBe(false);
    expect(overviewReportQuerySchema.safeParse({ extra: 'nope' }).success).toBe(false);

    expect(studentReportQuerySchema.safeParse({ course_id: uuid, batch_id: uuid, subject_id: uuid }).success).toBe(true);
    expect(studentReportQuerySchema.safeParse({ from_date: '2026-12-20', to_date: '2026-12-10' }).success).toBe(false);

    expect(batchReportQuerySchema.parse({ limit: '10', offset: '5' })).toEqual({ limit: 10, offset: 5 });
    expect(batchReportQuerySchema.safeParse({ limit: '200' }).success).toBe(false);
    expect(batchReportQuerySchema.safeParse({ offset: '-1' }).success).toBe(false);

    expect(courseReportQuerySchema.safeParse({ subject_id: uuid }).success).toBe(true);
    expect(subjectReportQuerySchema.safeParse({ course_id: uuid, batch_id: uuid }).success).toBe(true);
  });

  it('maps INVALID_DATE_RANGE and PAGINATION_INVALID cleanly', () => {
    for (const [msg, code] of [
      ['INVALID_DATE_RANGE', 'INVALID_DATE_RANGE'],
      ['PAGINATION_INVALID', 'PAGINATION_INVALID'],
    ] as const) {
      let caught: unknown;
      try {
        mapAcademicPgError({ code: '22023', message: msg });
      } catch (err) {
        caught = err;
      }
      expect(caught).toBeInstanceOf(AppError);
      expect((caught as AppError).status).toBe(400);
      expect((caught as AppError).code).toBe(code);
    }
  });
});
