import { z } from 'zod';
import { adminDb } from '../../../config/db.js';

export const MEMBER_NOTIFICATION_TYPES = ['member_invitation_issued'] as const;
const actionSchema = z.object({
  resource_type: z.enum(['institute_member_invitation', 'enquiry', 'student', 'academic_exam']),
  resource_id: z.uuid(),
  action: z.enum(['view']),
}).strict();
const inputSchema = z.object({
  instituteId: z.uuid(), memberIds: z.array(z.uuid()).min(1).max(500),
  notificationType: z.enum(MEMBER_NOTIFICATION_TYPES),
  title: z.string().trim().min(1).max(200), message: z.string().trim().min(1).max(2000),
  eventKey: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._:/-]{0,199}$/),
  actionData: actionSchema.optional(),
  expiresAt: z.iso.datetime({ offset: true }).nullable().default(null),
}).strict();

export type CreateMemberNotificationsInput = z.input<typeof inputSchema>;
export type CreateMemberNotificationsResult = { created_count: number; recipient_count: number };

/** Internal service boundary; callers must be trusted backend code, never an HTTP endpoint. */
export async function createMemberNotifications(input: CreateMemberNotificationsInput): Promise<CreateMemberNotificationsResult> {
  const value = inputSchema.parse(input);
  const { data, error } = await adminDb().rpc('service_create_member_notifications', {
    p_institute_id: value.instituteId,
    p_member_ids: [...new Set(value.memberIds)],
    p_notification_type: value.notificationType,
    p_title: value.title,
    p_message: value.message,
    p_event_key: value.eventKey,
    p_action_data: value.actionData ?? {},
    p_expires_at: value.expiresAt,
  });
  if (error) throw new Error(`Member notification creation failed (${error.code ?? 'DB_ERROR'})`);
  const result = z.object({ created_count: z.number().int().nonnegative(), recipient_count: z.number().int().nonnegative() }).strict().parse(data);
  return result;
}
