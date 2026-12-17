import { z } from 'zod';

const uuid = z.uuid('Invalid ID');
const identifier = z.string().min(1).max(256).refine((value) => value.trim().length > 0, 'Identifier cannot be blank');

export const idCardInstituteParamsSchema = z.object({ instituteId: uuid });
export const idCardParamsSchema = idCardInstituteParamsSchema.extend({ cardId: uuid });
export const idCardStudentParamsSchema = idCardInstituteParamsSchema.extend({ studentId: uuid });

const issueCardItemSchema = z.object({
  student_id: uuid,
  external_identifier: identifier.optional(),
}).strict();

export const issueStudentIdCardsSchema = z.object({
  cards: z.array(issueCardItemSchema).min(1).max(100),
}).strict().refine((input) => new Set(input.cards.map((card) => card.student_id)).size === input.cards.length, {
  message: 'A student may appear only once in an issuance request',
  path: ['cards'],
});

export const replaceStudentIdCardSchema = z.object({ external_identifier: identifier.optional() }).strict();
export const revokeStudentIdCardSchema = z.object({ reason: z.string().trim().min(1).max(500) }).strict();
export const resolveStudentIdCardSchema = z.object({ card_token: identifier }).strict();

export type IssueStudentIdCardsInput = z.infer<typeof issueStudentIdCardsSchema>;
export type ReplaceStudentIdCardInput = z.infer<typeof replaceStudentIdCardSchema>;
export type RevokeStudentIdCardInput = z.infer<typeof revokeStudentIdCardSchema>;
export type ResolveStudentIdCardInput = z.infer<typeof resolveStudentIdCardSchema>;
