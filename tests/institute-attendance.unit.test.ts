import { describe, expect, it } from 'vitest';
import {
  checkInSchema,
  checkOutSchema,
  correctVisitSchema,
  listVisitsSchema,
  manualVisitSchema,
} from '../src/modules/institutes/attendance/attendance.schema.js';

const branchId = '5cd8ce0b-99b5-4f75-868f-a3b1a167c8c6';
const studentId = '88c5c9d4-2a3d-431f-8bf0-65891fb7a580';

describe('institute reception attendance validation', () => {
  it('requires an explicit scan direction payload and branch', () => {
    expect(checkInSchema.parse({ branch_id: branchId, card_token: 'SC-opaque' }).card_token).toBe('SC-opaque');
    expect(checkOutSchema.parse({ branch_id: branchId, card_token: 'SC-opaque' }).branch_id).toBe(branchId);
    expect(() => checkInSchema.parse({ card_token: 'SC-opaque' })).toThrow();
    expect(() => checkOutSchema.parse({ branch_id: branchId, card_token: ' ' })).toThrow();
  });

  it('validates manual timestamp order and requires a correction reason', () => {
    expect(manualVisitSchema.parse({ branch_id: branchId, student_id: studentId, reason: 'Paper register' }).student_id).toBe(studentId);
    expect(() => manualVisitSchema.parse({
      branch_id: branchId, student_id: studentId,
      checked_in_at: '2026-12-17T10:00:00+05:30', checked_out_at: '2026-12-17T09:00:00+05:30', reason: 'Mistake',
    })).toThrow();
    expect(() => correctVisitSchema.parse({ checked_in_at: '2026-12-17T10:00:00Z' })).toThrow();
    expect(correctVisitSchema.parse({ void: true, reason: 'Duplicate entry' }).void).toBe(true);
  });

  it('requires an institute-local date for daily listing and bounds pagination', () => {
    expect(listVisitsSchema.parse({ attendance_date: '2026-12-17' }).limit).toBe(50);
    expect(() => listVisitsSchema.parse({ attendance_date: '2026-02-30' })).toThrow();
    expect(() => listVisitsSchema.parse({ attendance_date: '2026-12-17', limit: 101 })).toThrow();
  });
});
