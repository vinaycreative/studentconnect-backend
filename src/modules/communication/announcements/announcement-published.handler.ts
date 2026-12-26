import { z } from 'zod';
import { adminDb } from '../../../config/db.js';
import { CommunicationHandlerRegistry } from '../worker/handler-registry.js';

/** Register the announcement.published@1 outbox consumer (in-app notifications only). */
export function registerAnnouncementHandlers(registry: CommunicationHandlerRegistry): void {
  registry.register(
    'announcement.published',
    1,
    z.object({
      revision: z.number().int().positive(),
      source: z.enum(['api', 'system']),
    }).strict(),
    async (event, context) => {
      const request = adminDb().rpc('service_handle_announcement_published_notification', {
        p_event_id: event.id,
        p_worker_id: context.workerId,
        p_fencing_token: event.fencing_token,
      });
      const { data, error } = await request.abortSignal(context.signal);
      if (error) throw new Error(`Announcement notification handler failed (${error.code ?? 'DB_ERROR'})`);
      return data ? { kind: 'completed_atomically' } : { kind: 'retryable_failure', code: 'STALE_EVENT_LEASE' };
    },
  );
}
