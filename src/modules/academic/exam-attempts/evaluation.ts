export type QuestionKind = 'single_choice' | 'multiple_choice';

export interface EvaluationQuestion {
  id: string;
  type: QuestionKind;
  correctOptionIds: string[];
  marks: number;
  negativeMarks: number;
  subjectId: string | null;
}

export interface EvaluatedAnswer {
  questionId: string;
  selectedOptionIds: string[];
  status: 'correct' | 'incorrect' | 'unanswered';
  awardedMarks: number;
}

export interface ExamEvaluation {
  answers: EvaluatedAnswer[];
  totalQuestions: number;
  attemptedQuestions: number;
  correctAnswers: number;
  incorrectAnswers: number;
  unansweredQuestions: number;
  maximumMarks: number;
  positiveMarks: number;
  negativeMarks: number;
  obtainedMarks: number;
  percentage: number | null;
  subjects: Record<string, { questions: number; correct: number; incorrect: number; unanswered: number; maximumMarks: number; obtainedMarks: number }>;
}

const roundHundredths = (value: number): number => Math.sign(value) * Math.round(Math.abs(value) * 100) / 100;

export function evaluateExam(questions: EvaluationQuestion[], selections: ReadonlyMap<string, string[]>): ExamEvaluation {
  const answers = questions.map((question): EvaluatedAnswer => {
    const selectedOptionIds = [...new Set(selections.get(question.id) ?? [])].sort();
    if (selectedOptionIds.length === 0) return { questionId: question.id, selectedOptionIds, status: 'unanswered', awardedMarks: 0 };
    const expected = [...new Set(question.correctOptionIds)].sort();
    const correct = selectedOptionIds.length === expected.length && selectedOptionIds.every((id, index) => id === expected[index]);
    return {
      questionId: question.id,
      selectedOptionIds,
      status: correct ? 'correct' : 'incorrect',
      awardedMarks: correct ? question.marks : -question.negativeMarks,
    };
  });
  const byId = new Map(answers.map((answer) => [answer.questionId, answer]));
  let positiveMarks = 0;
  let negativeMarks = 0;
  let correctAnswers = 0;
  let incorrectAnswers = 0;
  let unansweredQuestions = 0;
  let maximumMarks = 0;
  const subjects: ExamEvaluation['subjects'] = {};
  for (const question of questions) {
    const answer = byId.get(question.id)!;
    maximumMarks += question.marks;
    if (answer.status === 'correct') { positiveMarks += question.marks; correctAnswers += 1; }
    else if (answer.status === 'incorrect') { negativeMarks += question.negativeMarks; incorrectAnswers += 1; }
    else unansweredQuestions += 1;
    if (question.subjectId) {
      const item = subjects[question.subjectId] ??= { questions: 0, correct: 0, incorrect: 0, unanswered: 0, maximumMarks: 0, obtainedMarks: 0 };
      item.questions += 1;
      item[answer.status === 'correct' ? 'correct' : answer.status === 'incorrect' ? 'incorrect' : 'unanswered'] += 1;
      item.maximumMarks += question.marks;
      item.obtainedMarks += answer.awardedMarks;
    }
  }
  const obtainedMarks = roundHundredths(positiveMarks - negativeMarks);
  for (const subject of Object.values(subjects)) {
    subject.maximumMarks = roundHundredths(subject.maximumMarks);
    subject.obtainedMarks = roundHundredths(subject.obtainedMarks);
  }
  return {
    answers,
    totalQuestions: questions.length,
    attemptedQuestions: correctAnswers + incorrectAnswers,
    correctAnswers,
    incorrectAnswers,
    unansweredQuestions,
    maximumMarks: roundHundredths(maximumMarks),
    positiveMarks: roundHundredths(positiveMarks),
    negativeMarks: roundHundredths(negativeMarks),
    obtainedMarks,
    percentage: maximumMarks === 0 ? null : roundHundredths(obtainedMarks / maximumMarks * 100),
    subjects,
  };
}
