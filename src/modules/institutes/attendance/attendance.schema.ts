import { z } from 'zod';
import { isValidIsoCalendarDate } from '../../academic/academic.helper.js';

const isoDate = z.string().trim().refine(isValidIsoCalendarDate, 'Expected a valid YYYY-MM-DD date');
const timestamp = z.string().datetime({ offset: true });
const cardToken = z.string().trim().min(1).max(256);
const reason = z.string().trim().min(1).max(1000);

export const attendanceInstituteParamsSchema = z.object({ instituteId: z.uuid() });
export const attendanceStudentParamsSchema = attendanceInstituteParamsSchema.extend({ studentId: z.uuid() });
export const attendanceVisitParamsSchema = attendanceInstituteParamsSchema.extend({ visitId: z.uuid() });

const scanSchema = z.object({
  branch_id: z.uuid(), card_token: cardToken,
  lecture_id: z.uuid().optional(), enrollment_id: z.uuid().optional(),
}).strict();
export const checkInSchema = scanSchema;
export const checkOutSchema = z.object({ branch_id: z.uuid(), card_token: cardToken }).strict();

export const manualVisitSchema = z.object({
  branch_id: z.uuid(),
  student_id: z.uuid(),
  checked_in_at: timestamp.optional(),
  checked_out_at: timestamp.optional(),
  reason,
  lecture_id: z.uuid().optional(),
  enrollment_id: z.uuid().optional(),
}).strict().refine((value) => !value.checked_out_at || !value.checked_in_at || Date.parse(value.checked_out_at) > Date.parse(value.checked_in_at), {
  message: 'checked_out_at must follow checked_in_at', path: ['checked_out_at'],
});

export const feeDecisionSchema = z.object({
  branch_id: z.uuid(),
  card_token: cardToken.optional(),
  student_id: z.uuid().optional(),
  visit_id: z.uuid(),
  lecture_id: z.uuid(),
  enrollment_id: z.uuid(),
  decision: z.enum(['approve', 'deny']),
  reason,
  idempotency_key: z.uuid(),
}).strict().refine((value) => Boolean(value.card_token) !== Boolean(value.student_id), {
  message: 'Provide exactly one of card_token or student_id', path: ['student_id'],
});

export const correctVisitSchema = z.object({
  checked_in_at: timestamp.optional(),
  checked_out_at: timestamp.optional(),
  void: z.boolean().optional(),
  reason,
}).strict().refine((value) => value.void || value.checked_in_at !== undefined || value.checked_out_at !== undefined, {
  message: 'Provide a timestamp correction or void=true',
}).refine((value) => !value.checked_in_at || !value.checked_out_at || Date.parse(value.checked_out_at) > Date.parse(value.checked_in_at), {
  message: 'checked_out_at must follow checked_in_at', path: ['checked_out_at'],
}).refine((value) => !value.void || (value.checked_in_at === undefined && value.checked_out_at === undefined), {
  message: 'A visit cannot be voided and time-corrected in the same request',
});

export const listVisitsSchema = z.object({
  attendance_date: isoDate,
  branch_id: z.uuid().optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
  offset: z.coerce.number().int().min(0).default(0),
});

export const listOnPremisesSchema = z.object({
  branch_id: z.uuid().optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
  offset: z.coerce.number().int().min(0).default(0),
});

export const studentVisitsQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(50),
  offset: z.coerce.number().int().min(0).default(0),
});

export type CheckInInput = z.infer<typeof checkInSchema>;
export type CheckOutInput = z.infer<typeof checkOutSchema>;
export type ManualVisitInput = z.infer<typeof manualVisitSchema>;
export type CorrectVisitInput = z.infer<typeof correctVisitSchema>;
export type FeeDecisionInput = z.infer<typeof feeDecisionSchema>;
export type ListVisitsQuery = z.infer<typeof listVisitsSchema>;
export type ListOnPremisesQuery = z.infer<typeof listOnPremisesSchema>;
export type StudentVisitsQuery = z.infer<typeof studentVisitsQuerySchema>;
