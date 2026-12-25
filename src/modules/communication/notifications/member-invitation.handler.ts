import { z } from 'zod';
import { adminDb } from '../../../config/db.js';
import { CommunicationHandlerRegistry } from '../worker/handler-registry.js';

/** Register the first member-notification consumer. Producer changes stay in their owning domain task. */
export function registerMemberNotificationHandlers(registry: CommunicationHandlerRegistry): void {
  registry.register('auth.member_invitation_issued', 1, z.object({}).strict(), async (event, context) => {
    const request = adminDb().rpc('service_handle_member_invitation_notification', {
      p_event_id: event.id,
      p_worker_id: context.workerId,
      p_fencing_token: event.fencing_token,
    });
    const { data, error } = await request.abortSignal(context.signal);
    if (error) throw new Error(`Member invitation notification failed (${error.code ?? 'DB_ERROR'})`);
    return data ? { kind: 'completed_atomically' } : { kind: 'retryable_failure', code: 'STALE_EVENT_LEASE' };
  });
}
