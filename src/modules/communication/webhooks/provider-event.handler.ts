import { z } from 'zod';
import { adminDb } from '../../../config/db.js';
import type { CommunicationHandlerRegistry } from '../worker/handler-registry.js';

const emptyPayloadSchema = z.strictObject({});

export function registerProviderEventHandlers(registry: CommunicationHandlerRegistry): void {
  registry.register('communication.delivery_accounting_reconcile', 1, emptyPayloadSchema, async (event) => {
    const db = adminDb();
    const internalDb = db as unknown as { rpc: (name: string, args: Record<string, unknown>) => Promise<{ data: unknown; error: { message: string } | null }> };
    if (event.aggregate_type === 'delivery') {
      const { data: delivery, error } = await db.from('institute_notification_deliveries')
        .select('id,institute_id,status,last_error_code,provider,channel,provider_ownership_model,is_simulated,usage_reservation_id')
        .eq('id', event.aggregate_id).maybeSingle();
      if (error) return { kind: 'retryable_failure', code: 'DELIVERY_ACCOUNTING_LOOKUP_FAILED' };
      if (!delivery || !delivery.usage_reservation_id || delivery.is_simulated || delivery.provider !== 'resend'
        || delivery.channel !== 'email' || delivery.provider_ownership_model !== 'managed') return { kind: 'success' };
      const reason = delivery.status === 'cancelled' ? 'REQUEST_CANCELLED' : delivery.last_error_code;
      const { error: reconcileError } = await internalDb.rpc('service_reconcile_managed_resend_accounting', {
        p_institute_id: delivery.institute_id, p_delivery_id: delivery.id,
        p_evidence_kind: 'pre_execution_release', p_reason_code: reason,
      });
      if (reconcileError) {
        if (reconcileError.message.includes('PRE_EXECUTION_RELEASE_EVIDENCE_INVALID')) {
          return { kind: 'terminal_failure', code: 'PRE_EXECUTION_RELEASE_EVIDENCE_INVALID' };
        }
        return { kind: 'retryable_failure', code: 'DELIVERY_ACCOUNTING_RELEASE_FAILED' };
      }
      return { kind: 'success' };
    }
    const { data: attempt, error } = await db.from('communication_delivery_attempts')
      .select('id,institute_id,delivery_id,status,provider,is_simulated')
      .eq('id', event.aggregate_id).maybeSingle();
    if (error) return { kind: 'retryable_failure', code: 'DELIVERY_ACCOUNTING_LOOKUP_FAILED' };
    if (!attempt || attempt.provider !== 'resend' || attempt.is_simulated) return { kind: 'success' };
    if (attempt.status === 'accepted' || attempt.status === 'delivered') {
      const { error: reconcileError } = await internalDb.rpc('service_reconcile_managed_resend_accounting', {
        p_institute_id: attempt.institute_id, p_delivery_id: attempt.delivery_id,
        p_evidence_kind: 'accepted_attempt', p_attempt_id: attempt.id,
      });
      if (reconcileError) return { kind: 'retryable_failure', code: 'DELIVERY_ACCOUNTING_SETTLEMENT_FAILED' };
    } else if (attempt.status === 'uncertain') {
      const { error: reconcileError } = await internalDb.rpc('service_reconcile_managed_resend_accounting', {
        p_institute_id: attempt.institute_id, p_delivery_id: attempt.delivery_id,
        p_evidence_kind: 'uncertain_attempt', p_attempt_id: attempt.id,
      });
      if (reconcileError) return { kind: 'retryable_failure', code: 'DELIVERY_ACCOUNTING_UNCERTAIN_FAILED' };
    } else if (attempt.status === 'permanent_failed' || attempt.status === 'config_failed') {
      const { error: reconcileError } = await internalDb.rpc('service_reconcile_managed_resend_accounting', {
        p_institute_id: attempt.institute_id, p_delivery_id: attempt.delivery_id,
        p_evidence_kind: 'terminal_rejection', p_attempt_id: attempt.id,
      });
      // A non-authoritative terminal error remains reserved for investigation.
      if (reconcileError && !reconcileError.message.includes('RESEND_TERMINAL_REJECTION_EVIDENCE_INVALID')) {
        return { kind: 'retryable_failure', code: 'DELIVERY_ACCOUNTING_RELEASE_FAILED' };
      }
    }
    return { kind: 'success' };
  });

  registry.register('platform.communication.provider_event_received', 1, emptyPayloadSchema, async (event) => {
    const db = adminDb();
    const internalDb = db as unknown as { rpc: (name: string, args: Record<string, unknown>) => Promise<{ data: unknown; error: { message: string } | null }> };
    const { data: correlated, error: correlationError } = await internalDb.rpc('service_correlate_resend_event_by_delivery_tag', { p_event_id: event.aggregate_id });
    if (correlationError || correlated === 'conflict') return { kind: 'retryable_failure', code: 'PROVIDER_EVENT_CORRELATION_FAILED' };
    const { data, error } = await internalDb.rpc('service_apply_communication_provider_event', { p_event_id: event.aggregate_id });
    if (error || typeof data !== 'string') return { kind: 'retryable_failure', code: 'PROVIDER_EVENT_PROCESSING_FAILED' };
    if (data === 'unmatched') return { kind: 'retryable_failure', code: 'PROVIDER_EVENT_UNMATCHED' };
    if (data === 'processed') {
      const { data: providerEvent, error: eventError } = await db.from('communication_provider_events')
        .select('id,institute_id,delivery_id,billing_evidence,provider,channel,normalized_status,is_verified').eq('id', event.aggregate_id).maybeSingle();
      if (eventError) return { kind: 'retryable_failure', code: 'PROVIDER_EVENT_ACCOUNTING_LOOKUP_FAILED' };
      const evidence = providerEvent?.billing_evidence as Record<string, unknown> | null;
      if (providerEvent?.provider === 'resend' && providerEvent.channel === 'email' && providerEvent.is_verified
        && providerEvent.delivery_id && providerEvent.institute_id
        && ['accepted', 'sent', 'delivered', 'delayed', 'bounced', 'complained'].includes(providerEvent.normalized_status)) {
        const { error: reconcileError } = await internalDb.rpc('service_reconcile_managed_resend_accounting', {
          p_institute_id: providerEvent.institute_id, p_delivery_id: providerEvent.delivery_id,
          p_evidence_kind: 'accepted_event', p_provider_event_id: providerEvent.id,
        });
        if (reconcileError) return { kind: 'retryable_failure', code: 'PROVIDER_EVENT_ACCOUNTING_FAILED' };
      } else if (providerEvent?.provider !== 'resend' && providerEvent?.delivery_id && providerEvent.institute_id && typeof evidence?.billable === 'boolean') {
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
