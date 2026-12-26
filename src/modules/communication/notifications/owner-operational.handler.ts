import { z } from 'zod';
import { adminDb } from '../../../config/db.js';
import { CommunicationHandlerRegistry } from '../worker/handler-registry.js';

const ownerNotificationPayload = z.object({
  source: z.literal('system'),
  revision: z.number().int().nonnegative().max(2_147_483_647).optional(),
}).strict();

/** Owner-only in-app notices for the supported website and verified purchase transitions. */
export function registerOwnerOperationalNotificationHandlers(registry: CommunicationHandlerRegistry): void {
  for (const eventType of ['website.publication_changed', 'communication.purchase_confirmed'] as const) {
    registry.register(eventType, 1, ownerNotificationPayload, async (event, context) => {
      const { data, error } = await adminDb().rpc('service_handle_com_be22_owner_notification', {
        p_event_id: event.id,
        p_worker_id: context.workerId,
        p_fencing_token: event.fencing_token,
      }).abortSignal(context.signal);
      if (error) throw new Error(`Owner operational notification failed (${error.code ?? 'DB_ERROR'})`);
      return data ? { kind: 'completed_atomically' } : { kind: 'retryable_failure', code: 'STALE_EVENT_LEASE' };
    });
  }
}
