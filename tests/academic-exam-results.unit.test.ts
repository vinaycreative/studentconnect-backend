import { describe, expect, it } from 'vitest';
import { AppError } from '../src/middleware/error.middleware.js';
import { mapAcademicPgError } from '../src/modules/academic/academic.helper.js';
import {
  evaluateEnrollmentResult,
  evaluatePaperResult,
  roundHalfUpPercentage,
  type PaperCalculationInput,
} from '../src/modules/academic/exam-results/exam-results.calculator.js';
import {
  bulkMarksEntrySchema,
  correctResultSchema,
  listExamResultsQuerySchema,
  paperBulkMarksSchema,
  reviewResultsSchema,
} from '../src/modules/academic/exam-results/exam-results.schema.js';

const paperA = '11111111-1111-4111-8111-111111111111';
const paperB = '22222222-2222-4222-8222-222222222222';
const enrollA = '33333333-3333-4333-8333-333333333333';
const enrollB = '44444444-4444-4444-8444-444444444444';
const resultA = '55555555-5555-4555-8555-555555555555';
const resultB = '66666666-6666-4666-8666-666666666666';

const makePaper = (overrides: Partial<PaperCalculationInput>): PaperCalculationInput => ({
  exam_subject_id: paperA,
  subject_id: null,
  title: 'Paper A',
  max_marks: 100,
  passing_marks: 35,
  sort_order: 0,
  result_id: resultA,
  attendance_status: 'present',
  marks_obtained: 50,
  remarks: null,
  entered_by: null,
  reviewed_by: null,
  reviewed_at: null,
  ...overrides,
});

describe('BE-12 exam result calculation rules (DEC-2026-042)', () => {
  it('handles zero marks, passing boundaries, absent, excused, pending, and ungraded present accurately', () => {
    expect(evaluatePaperResult(makePaper({ marks_obtained: 0 })).outcome).toBe('failed');
    expect(evaluatePaperResult(makePaper({ marks_obtained: 34.99 })).outcome).toBe('failed');
    expect(evaluatePaperResult(makePaper({ marks_obtained: 35 })).outcome).toBe('passed');
    expect(evaluatePaperResult(makePaper({ passing_marks: null, marks_obtained: 0 }))).toMatchObject({
      outcome: 'scored',
      effective_obtained_marks: 0,
      counted_in_totals: true,
    });
    expect(evaluatePaperResult(makePaper({ attendance_status: 'absent', marks_obtained: null }))).toMatchObject({
      outcome: 'failed',
      effective_obtained_marks: 0,
      counted_in_totals: true,
    });
    expect(evaluatePaperResult(makePaper({ attendance_status: 'excused', marks_obtained: null }))).toMatchObject({
      outcome: 'excused',
      effective_obtained_marks: null,
      counted_in_totals: false,
    });
    expect(evaluatePaperResult(makePaper({ attendance_status: 'pending', marks_obtained: null }))).toMatchObject({
      outcome: 'incomplete',
      counted_in_totals: false,
    });
    expect(evaluatePaperResult(makePaper({ attendance_status: 'present', marks_obtained: null }))).toMatchObject({
      outcome: 'incomplete',
      counted_in_totals: false,
    });
  });

  it('calculates overall totals, half-up rounding, excused exclusion, and incomplete results without grades', () => {
    // Passed with excused paper excluded from denominator
    const passedWithExcused = evaluateEnrollmentResult([
      makePaper({ exam_subject_id: paperA, max_marks: 100, passing_marks: 35, marks_obtained: 80 }),
      makePaper({ exam_subject_id: paperB, result_id: resultB, max_marks: 100, passing_marks: 35, attendance_status: 'excused', marks_obtained: null }),
    ]);
    expect(passedWithExcused).toMatchObject({
      total_max_marks: 100,
      total_obtained_marks: 80,
      percentage: 80,
      result_status: 'passed',
      excused_papers: 1,
    });
    expect('grade' in passedWithExcused).toBe(false);

    // Failed when one paper fails even if aggregate is high
    const failedOnePaper = evaluateEnrollmentResult([
      makePaper({ exam_subject_id: paperA, max_marks: 100, passing_marks: 35, marks_obtained: 95 }),
      makePaper({ exam_subject_id: paperB, result_id: resultB, max_marks: 100, passing_marks: 35, marks_obtained: 34 }),
    ]);
    expect(failedOnePaper).toMatchObject({
      total_max_marks: 200,
      total_obtained_marks: 129,
      percentage: 64.5,
      result_status: 'failed',
    });

    // Absent counts as 0/max and fails
    const absentFail = evaluateEnrollmentResult([
      makePaper({ exam_subject_id: paperA, max_marks: 100, passing_marks: 35, marks_obtained: 90 }),
      makePaper({ exam_subject_id: paperB, result_id: resultB, max_marks: 50, passing_marks: 20, attendance_status: 'absent', marks_obtained: null }),
    ]);
    expect(absentFail).toMatchObject({
      total_max_marks: 150,
      total_obtained_marks: 90,
      percentage: 60,
      result_status: 'failed',
      absent_papers: 1,
    });

    // Incomplete suppresses final totals & percentage
    const incomplete = evaluateEnrollmentResult([
      makePaper({ exam_subject_id: paperA, marks_obtained: 80 }),
      makePaper({ exam_subject_id: paperB, result_id: resultB, attendance_status: 'pending', marks_obtained: null }),
    ]);
    expect(incomplete).toMatchObject({
      total_max_marks: null,
      total_obtained_marks: null,
      percentage: null,
      result_status: 'incomplete',
      pending_papers: 1,
    });

    // All excused yields null percentage
    const allExcused = evaluateEnrollmentResult([
      makePaper({ attendance_status: 'excused', marks_obtained: null }),
    ]);
    expect(allExcused).toMatchObject({
      total_max_marks: 0,
      total_obtained_marks: 0,
      percentage: null,
      result_status: 'excused',
    });

    // Exact decimal addition & half-up rounding
    const decimals = evaluateEnrollmentResult([
      makePaper({ exam_subject_id: paperA, max_marks: 10, passing_marks: 3, marks_obtained: 0.1 }),
      makePaper({ exam_subject_id: paperB, result_id: resultB, max_marks: 20, passing_marks: 0, marks_obtained: 0.2 }),
    ]);
    expect(decimals.total_obtained_marks).toBe(0.3);
    expect(decimals.total_max_marks).toBe(30);
    expect(decimals.percentage).toBe(1);
    expect(roundHalfUpPercentage(100, 300)).toBe(33.33);
    expect(roundHalfUpPercentage(200, 300)).toBe(66.67);
    expect(roundHalfUpPercentage(100, 0)).toBeNull();
  });
});

describe('BE-12 validation and error mapping', () => {
  it('validates bulk marks, duplicates, precision, status pairing, and correction reasons', () => {
    expect(bulkMarksEntrySchema.safeParse({
      entries: [{ exam_subject_id: paperA, enrollment_id: enrollA, attendance_status: 'present', marks_obtained: 82.25 }],
    }).success).toBe(true);
    expect(bulkMarksEntrySchema.safeParse({
      entries: [{ exam_subject_id: paperA, enrollment_id: enrollA, attendance_status: 'present', marks_obtained: 82.255 }],
    }).success).toBe(false);
    expect(bulkMarksEntrySchema.safeParse({
      entries: [{ exam_subject_id: paperA, enrollment_id: enrollA, attendance_status: 'present', marks_obtained: -1 }],
    }).success).toBe(false);
    expect(bulkMarksEntrySchema.safeParse({
      entries: [{ exam_subject_id: paperA, enrollment_id: enrollA, attendance_status: 'absent', marks_obtained: 0 }],
    }).success).toBe(false);
    expect(bulkMarksEntrySchema.safeParse({
      entries: [
        { exam_subject_id: paperA, enrollment_id: enrollA, attendance_status: 'present', marks_obtained: 10 },
        { exam_subject_id: paperA, enrollment_id: enrollA, attendance_status: 'present', marks_obtained: 20 },
      ],
    }).success).toBe(false);
    expect(paperBulkMarksSchema.safeParse({
      entries: [
        { enrollment_id: enrollA, attendance_status: 'present', marks_obtained: 0 },
        { enrollment_id: enrollB, attendance_status: 'excused', marks_obtained: null },
      ],
    }).success).toBe(true);
    expect(reviewResultsSchema.safeParse({ result_ids: [resultA, resultA] }).success).toBe(false);
    expect(correctResultSchema.safeParse({ attendance_status: 'present', marks_obtained: 50, reason: '' }).success).toBe(false);
    expect(correctResultSchema.safeParse({ attendance_status: 'present', marks_obtained: null, reason: 'Fix' }).success).toBe(false);
    expect(correctResultSchema.safeParse({ attendance_status: 'absent', marks_obtained: null, reason: 'Verified absent' }).success).toBe(true);
    expect(listExamResultsQuerySchema.parse({ result_status: 'passed', limit: '20' })).toMatchObject({ result_status: 'passed', limit: 20, offset: 0 });
  });

  it('maps BE-12 PostgreSQL error codes accurately', () => {
    const cases: Array<[string, string, number, string]> = [
      ['P0002', 'EXAM_PAPER_NOT_FOUND', 404, 'EXAM_PAPER_NOT_FOUND'],
      ['P0002', 'STUDENT_NOT_IN_EXAM_ROSTER', 404, 'STUDENT_NOT_IN_EXAM_ROSTER'],
      ['P0002', 'EXAM_RESULT_NOT_FOUND', 404, 'EXAM_RESULT_NOT_FOUND'],
      ['42501', 'PROFESSOR_SUBJECT_SCOPE_DENIED', 403, 'PROFESSOR_SUBJECT_SCOPE_DENIED'],
      ['23505', 'DUPLICATE_RESULT_ENTRY', 409, 'DUPLICATE_RESULT_ENTRY'],
      ['23514', 'MARKS_NOT_ALLOWED_FOR_STATUS', 400, 'MARKS_NOT_ALLOWED_FOR_STATUS'],
      ['23514', 'EXAM_ROSTER_EMPTY', 409, 'EXAM_ROSTER_EMPTY'],
      ['23514', 'EXAM_RESULTS_INCOMPLETE', 409, 'EXAM_RESULTS_INCOMPLETE'],
      ['22023', 'INVALID_MARKS', 400, 'INVALID_MARKS'],
      ['22023', 'CORRECTION_REASON_REQUIRED', 400, 'CORRECTION_REASON_REQUIRED'],
      ['55000', 'EXAM_NOT_GRADABLE', 409, 'EXAM_NOT_GRADABLE'],
      ['55000', 'EXAM_NOT_COMPLETED', 409, 'EXAM_NOT_COMPLETED'],
      ['55000', 'EXAM_RESULTS_ALREADY_PUBLISHED', 409, 'EXAM_RESULTS_ALREADY_PUBLISHED'],
      ['55000', 'EXAM_RESULTS_NOT_PUBLISHED', 409, 'EXAM_RESULTS_NOT_PUBLISHED'],
      ['55000', 'EXAM_RESULT_IDENTITY_IMMUTABLE', 409, 'EXAM_RESULT_IDENTITY_IMMUTABLE'],
      ['55000', 'EXAM_RESULT_EVENT_IMMUTABLE', 409, 'EXAM_RESULT_EVENT_IMMUTABLE'],
    ];
    for (const [pgCode, msg, status, appCode] of cases) {
      let caught: unknown;
      try {
        mapAcademicPgError({ code: pgCode, message: msg });
      } catch (err) {
        caught = err;
      }
      expect(caught).toBeInstanceOf(AppError);
      expect((caught as AppError).status).toBe(status);
      expect((caught as AppError).code).toBe(appCode);
    }
  });
});
