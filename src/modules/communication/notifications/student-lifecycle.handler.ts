import { z } from 'zod';
import { adminDb } from '../../../config/db.js';
import { CommunicationHandlerRegistry } from '../worker/handler-registry.js';

const lifecyclePayload = z.object({ source: z.enum(['api', 'website', 'system']) }).strict();
const assignedPayload = z.object({
  source: z.enum(['api', 'system']),
  revision: z.number().int().min(0).max(2_147_483_647),
}).strict();
const followUpDuePayload = z.object({
  source: z.literal('system'),
  revision: z.number().int().positive().max(2_147_483_647),
}).strict();

/** Register policy-gated in-app consumers for the lifecycle and enquiry events. */
export function registerStudentLifecycleHandlers(registry: CommunicationHandlerRegistry): void {
  const execute = async (
    event: { id: string; fencing_token: number },
    context: { workerId: string; signal: AbortSignal },
  ) => {
    const { data, error } = await adminDb().rpc('service_handle_student_lifecycle_notification', {
      p_event_id: event.id,
      p_worker_id: context.workerId,
      p_fencing_token: event.fencing_token,
    }).abortSignal(context.signal);
    if (error) throw new Error(`Student lifecycle notification failed (${error.code ?? 'DB_ERROR'})`);
    return data ? { kind: 'completed_atomically' as const } : { kind: 'retryable_failure' as const, code: 'STALE_EVENT_LEASE' };
  };

  for (const eventType of [
    'enquiry.created',
    'student.admission_confirmed',
    'student.batch_assignment_changed',
  ] as const) {
    registry.register(eventType, 1, lifecyclePayload, execute);
  }
  registry.register('enquiry.assigned', 1, assignedPayload, execute);
  registry.register('enquiry.follow_up_due', 1, followUpDuePayload, execute);
}
