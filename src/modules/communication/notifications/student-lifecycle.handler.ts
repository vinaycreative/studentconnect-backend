import { z } from 'zod';
import { adminDb } from '../../../config/db.js';
import { CommunicationHandlerRegistry } from '../worker/handler-registry.js';

const lifecyclePayload = z.object({ source: z.enum(['api', 'website', 'system']) }).strict();

/** Register policy-gated in-app consumers for the lifecycle events with approved templates/actions. */
export function registerStudentLifecycleHandlers(registry: CommunicationHandlerRegistry): void {
  for (const eventType of [
    'enquiry.created',
    'student.admission_confirmed',
    'student.batch_assignment_changed',
  ] as const) {
    registry.register(eventType, 1, lifecyclePayload, async (event, context) => {
      const { data, error } = await adminDb().rpc('service_handle_student_lifecycle_notification', {
        p_event_id: event.id,
        p_worker_id: context.workerId,
        p_fencing_token: event.fencing_token,
      }).abortSignal(context.signal);
      if (error) throw new Error(`Student lifecycle notification failed (${error.code ?? 'DB_ERROR'})`);
      return data ? { kind: 'completed_atomically' } : { kind: 'retryable_failure', code: 'STALE_EVENT_LEASE' };
    });
  }
}
