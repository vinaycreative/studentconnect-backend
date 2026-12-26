import { z } from 'zod';
import { adminDb } from '../../../config/db.js';
import type { CommunicationHandlerRegistry } from '../worker/handler-registry.js';

const emptyPayloadSchema = z.strictObject({});

export function registerProviderEventHandlers(registry: CommunicationHandlerRegistry): void {
  registry.register('platform.communication.provider_event_received', 1, emptyPayloadSchema, async (event) => {
    const { data, error } = await adminDb().rpc('service_apply_communication_provider_event', { p_event_id: event.aggregate_id });
    if (error || typeof data !== 'string') return { kind: 'retryable_failure', code: 'PROVIDER_EVENT_PROCESSING_FAILED' };
    if (data === 'unmatched') return { kind: 'retryable_failure', code: 'PROVIDER_EVENT_UNMATCHED' };
    if (data === 'processed' || data === 'ignored') return { kind: 'success' };
    return { kind: 'terminal_failure', code: 'PROVIDER_EVENT_MISSING' };
  });
}
