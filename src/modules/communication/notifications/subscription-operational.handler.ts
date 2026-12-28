import { z } from 'zod';
import { adminDb } from '../../../config/db.js';
import { CommunicationHandlerRegistry } from '../worker/handler-registry.js';
import type { ClaimedOutboxEvent, HandlerContext, HandlerOutcome } from '../worker/types.js';

const payload = z.object({ source: z.enum(['system', 'platform']) }).strict();

export function registerSubscriptionOperationalHandlers(registry: CommunicationHandlerRegistry): void {
  const execute = async (event: ClaimedOutboxEvent, context: HandlerContext): Promise<HandlerOutcome> => {
    const { data, error } = await adminDb().rpc('service_handle_com_be36_notification' as never, {
      p_event_id: event.id, p_worker_id: context.workerId, p_fencing_token: event.fencing_token,
    } as never).abortSignal(context.signal);
    if (error) throw new Error(`Subscription operational notification failed (${error.code ?? 'DB_ERROR'})`);
    return data ? { kind: 'completed_atomically' } : { kind: 'retryable_failure', code: 'STALE_EVENT_LEASE' };
  };
  for (const eventType of [
    'subscription.trial_started', 'subscription.expiring', 'subscription.expired', 'subscription.renewed',
    'communication.credits_low', 'communication.credits_depleted', 'communication.manual_credit_adjusted',
    'communication.provider_config_status_changed', 'communication.delivery_terminal_failure',
  ] as const) registry.register(eventType, 1, payload, execute);
}
