import type { InstituteContext } from '../../../shared/express.d.js';
import * as repo from './id-cards.repository.js';
import type {
  IssueStudentIdCardsInput,
  ReplaceStudentIdCardInput,
  RevokeStudentIdCardInput,
  ResolveStudentIdCardInput,
} from './id-cards.schema.js';

export const createStudentIdCardsService = () => ({
  issue: (token: string, context: InstituteContext, input: IssueStudentIdCardsInput) =>
    repo.issueStudentIdCards(token, context.instituteId, input),
  list: (token: string, context: InstituteContext, studentId: string) =>
    repo.listStudentIdCards(token, context.instituteId, studentId),
  replace: (token: string, context: InstituteContext, cardId: string, input: ReplaceStudentIdCardInput) =>
    repo.replaceStudentIdCard(token, context.instituteId, cardId, input),
  revoke: (token: string, context: InstituteContext, cardId: string, input: RevokeStudentIdCardInput) =>
    repo.revokeStudentIdCard(token, context.instituteId, cardId, input),
  resolve: (token: string, context: InstituteContext, input: ResolveStudentIdCardInput) =>
    repo.resolveStudentIdCard(token, context.instituteId, input),
});

export type StudentIdCardsService = ReturnType<typeof createStudentIdCardsService>;
export const studentIdCardsService = createStudentIdCardsService();
