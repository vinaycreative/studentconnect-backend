import { z } from 'zod';
import { adminDb } from '../../../config/db.js';
import type { CommunicationHandlerRegistry } from '../worker/handler-registry.js';

const emptyPayloadSchema = z.strictObject({});

export function registerProviderEventHandlers(registry: CommunicationHandlerRegistry): void {
  registry.register('platform.communication.provider_event_received', 1, emptyPayloadSchema, async (event) => {
    const db = adminDb();
    const internalDb = db as unknown as { rpc: (name: string, args: Record<string, unknown>) => Promise<{ data: unknown; error: { message: string } | null }> };
    const { data, error } = await internalDb.rpc('service_apply_communication_provider_event', { p_event_id: event.aggregate_id });
    if (error || typeof data !== 'string') return { kind: 'retryable_failure', code: 'PROVIDER_EVENT_PROCESSING_FAILED' };
    if (data === 'unmatched') return { kind: 'retryable_failure', code: 'PROVIDER_EVENT_UNMATCHED' };
    if (data === 'processed') {
      const { data: providerEvent, error: eventError } = await db.from('communication_provider_events')
        .select('id,institute_id,delivery_id,billing_evidence').eq('id', event.aggregate_id).maybeSingle();
      if (eventError) return { kind: 'retryable_failure', code: 'PROVIDER_EVENT_ACCOUNTING_LOOKUP_FAILED' };
      const evidence = providerEvent?.billing_evidence as Record<string, unknown> | null;
      if (providerEvent?.delivery_id && providerEvent.institute_id && typeof evidence?.billable === 'boolean') {
        const { data: delivery, error: deliveryError } = await db.from('institute_notification_deliveries')
          .select('usage_reservation_id,estimated_units,is_simulated').eq('institute_id', providerEvent.institute_id).eq('id', providerEvent.delivery_id).maybeSingle();
        if (deliveryError) return { kind: 'retryable_failure', code: 'PROVIDER_EVENT_ACCOUNTING_LOOKUP_FAILED' };
        const accountingDelivery = delivery as unknown as { usage_reservation_id: string | null; estimated_units: number | null; is_simulated: boolean } | null;
        if (accountingDelivery?.usage_reservation_id) {
          const { error: accountingError } = await internalDb.rpc('service_resolve_communication_usage_reservation', {
            p_institute_id: providerEvent.institute_id,
            p_reservation_id: accountingDelivery.usage_reservation_id,
            p_outcome: evidence.billable ? 'billable' : 'non_billable',
            p_actual_units: evidence.billable ? accountingDelivery.estimated_units : null,
            p_evidence_reference: `provider-event:${providerEvent.id}`,
            p_is_test: accountingDelivery.is_simulated,
          });
          if (accountingError) return { kind: 'retryable_failure', code: 'PROVIDER_EVENT_ACCOUNTING_FAILED' };
        }
      }
      return { kind: 'success' };
    }
    if (data === 'ignored') return { kind: 'success' };
    return { kind: 'terminal_failure', code: 'PROVIDER_EVENT_MISSING' };
  });
}
