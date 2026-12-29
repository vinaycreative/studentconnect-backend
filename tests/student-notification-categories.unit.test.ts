import { describe, expect, it } from 'vitest';
import {
  normalizeStudentNotificationCategory,
  resolveStudentNotificationTypeFilter,
} from '../src/modules/academic/exam-attempts/student-notifications.routes.js';

describe('student notification category compatibility', () => {
  it('normalizes legacy and canonical fee reminder types in response categories', () => {
    expect(normalizeStudentNotificationCategory('fee_installment_reminder')).toBe('installment_reminder_due');
    expect(normalizeStudentNotificationCategory('installment_reminder_due')).toBe('installment_reminder_due');
  });

  it('matches both stored fee reminder types from either category filter', () => {
    const expected = ['fee_installment_reminder', 'installment_reminder_due'];
    expect(resolveStudentNotificationTypeFilter('installment_reminder_due')).toEqual(expected);
    expect(resolveStudentNotificationTypeFilter('fee_installment_reminder')).toEqual(expected);
  });

  it('leaves unrelated notification categories unchanged', () => {
    expect(resolveStudentNotificationTypeFilter('payment_confirmed')).toEqual(['payment_confirmed']);
    expect(normalizeStudentNotificationCategory('payment_confirmed')).toBe('payment_confirmed');
  });
});
