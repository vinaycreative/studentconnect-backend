import { z } from 'zod';
import { adminDb } from '../../../config/db.js';
import { CommunicationHandlerRegistry } from '../worker/handler-registry.js';

/** Register the communication.request_submitted@1 outbox consumer (in-app notifications only). */
export function registerManualCommunicationHandlers(registry: CommunicationHandlerRegistry): void {
  registry.register(
    'communication.request_submitted',
    1,
    z.object({
      revision: z.number().int().positive(),
      source: z.enum(['api', 'system']),
    }).strict(),
    async (event, context) => {
      const req = adminDb().rpc('service_handle_communication_request_submitted', {
        p_event_id: event.id,
        p_worker_id: context.workerId,
        p_fencing_token: event.fencing_token,
      });
      const { data, error } = await req.abortSignal(context.signal);
      if (error) throw new Error(`Communication request handler failed (${error.code ?? 'DB_ERROR'})`);
      return data ? { kind: 'completed_atomically' } : { kind: 'retryable_failure', code: 'STALE_EVENT_LEASE' };
    },
  );
}
