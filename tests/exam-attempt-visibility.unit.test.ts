import { describe, expect, it } from 'vitest';
import { areAnswersVisible, isResultVisible } from '../src/modules/academic/exam-attempts/visibility.js';

describe('online exam result and answer visibility', () => {
  const openExam = { status: 'in_progress', availability_ends_at: '2026-12-20T10:00:00.000Z', results_published_at: null };
  const completedExam = { status: 'completed', availability_ends_at: '2026-12-20T10:00:00.000Z', results_published_at: null };
  const now = new Date('2026-12-19T10:00:00.000Z');

  it('keeps results hidden until attempt completion, closure, or publication policy is met', () => {
    expect(isResultVisible(openExam, 'immediate_score', false, now)).toBe(false);
    expect(isResultVisible(openExam, 'immediate_score', true, now)).toBe(true);
    expect(isResultVisible(openExam, 'after_closing', true, now)).toBe(false);
    expect(isResultVisible(completedExam, 'after_closing', true, now)).toBe(true);
    expect(isResultVisible(openExam, 'after_publication', true, now)).toBe(false);
    expect(isResultVisible({ ...openExam, results_published_at: now.toISOString() }, 'after_publication', true, now)).toBe(true);
  });

  it('enforces the independent answer-key release policy', () => {
    expect(areAnswersVisible(openExam, 'after_submission', true, now)).toBe(true);
    expect(areAnswersVisible(openExam, 'after_closing', true, now)).toBe(false);
    expect(areAnswersVisible(completedExam, 'after_closing', true, now)).toBe(true);
    expect(areAnswersVisible(openExam, 'after_publication', true, now)).toBe(false);
    expect(areAnswersVisible({ ...openExam, results_published_at: now.toISOString() }, 'after_publication', true, now)).toBe(true);
    expect(areAnswersVisible(completedExam, 'never', true, now)).toBe(false);
  });
});
