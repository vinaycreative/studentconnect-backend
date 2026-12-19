export type ResultVisibility = 'immediate_score' | 'after_closing' | 'after_publication';
export type AnswerVisibility = 'after_submission' | 'after_closing' | 'after_publication' | 'never';

export interface ExamVisibilityState {
  status: string;
  availability_ends_at: string | null;
  results_published_at: string | null;
}

const isClosed = (exam: ExamVisibilityState, now: Date) =>
  exam.status === 'completed' || Boolean(exam.availability_ends_at && Date.parse(exam.availability_ends_at) <= now.getTime());

export function isResultVisible(exam: ExamVisibilityState, policy: ResultVisibility, completed: boolean, now = new Date()) {
  if (!completed) return false;
  if (policy === 'immediate_score') return true;
  if (policy === 'after_closing') return isClosed(exam, now);
  return Boolean(exam.results_published_at);
}

export function areAnswersVisible(exam: ExamVisibilityState, policy: AnswerVisibility, completed: boolean, now = new Date()) {
  if (!completed || policy === 'never') return false;
  if (policy === 'after_submission') return true;
  if (policy === 'after_closing') return isClosed(exam, now);
  return Boolean(exam.results_published_at);
}
