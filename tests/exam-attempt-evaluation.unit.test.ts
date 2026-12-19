import { describe, expect, it } from 'vitest';
import { evaluateExam } from '../src/modules/academic/exam-attempts/evaluation.js';

describe('online examination evaluation', () => {
  const questions = [
    { id: 'single', type: 'single_choice' as const, correctOptionIds: ['a'], marks: 4, negativeMarks: 1, subjectId: 'math' },
    { id: 'multi', type: 'multiple_choice' as const, correctOptionIds: ['b', 'c'], marks: 3, negativeMarks: 0.5, subjectId: 'science' },
    { id: 'blank', type: 'single_choice' as const, correctOptionIds: ['z'], marks: 2, negativeMarks: 0, subjectId: 'math' },
  ];

  it('scores exact matches, deductions, unanswered questions, and subject summaries', () => {
    const result = evaluateExam(questions, new Map([
      ['single', ['a']],
      ['multi', ['b']],
    ]));
    expect(result).toMatchObject({
      totalQuestions: 3, attemptedQuestions: 2, correctAnswers: 1, incorrectAnswers: 1,
      unansweredQuestions: 1, maximumMarks: 9, positiveMarks: 4, negativeMarks: 0.5,
      obtainedMarks: 3.5, percentage: 38.89,
    });
    expect(result.subjects.math).toMatchObject({ questions: 2, correct: 1, unanswered: 1, obtainedMarks: 4 });
    expect(result.subjects.science).toMatchObject({ questions: 1, incorrect: 1, obtainedMarks: -0.5 });
  });

  it('requires exact multiple choice selections and permits a negative total', () => {
    const result = evaluateExam(questions.slice(1, 2), new Map([['multi', ['c', 'b', 'b']]]));
    expect(result.correctAnswers).toBe(1);
    const negative = evaluateExam(questions.slice(0, 1), new Map([['single', ['wrong']]]));
    expect(negative.obtainedMarks).toBe(-1);
    expect(negative.percentage).toBe(-25);
  });
});
