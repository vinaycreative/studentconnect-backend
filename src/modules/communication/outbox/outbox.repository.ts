import { adminDb } from '../../../config/db.js';
import type { OutboxEvent, OutboxPublishResult } from './contracts.js';

export type PublishOutboxEventInput = Omit<OutboxEvent, 'event_version' | 'payload'> & {
  event_version?: OutboxEvent['event_version'];
  payload?: OutboxEvent['payload'];
};

export async function publishOutboxEventRecord(event: OutboxEvent): Promise<unknown> {
  const { data, error } = await adminDb().rpc('service_publish_outbox_event', {
    p_institute_id: event.institute_id,
    p_event_type: event.event_type,
    p_aggregate_type: event.aggregate_type,
    p_aggregate_id: event.aggregate_id,
    p_event_version: event.event_version,
    p_payload: event.payload,
    p_idempotency_key: event.idempotency_key,
    p_available_at: event.available_at ?? null,
  });
  if (error) {
    if (error.message.includes('OUTBOX_IDEMPOTENCY_CONFLICT')) {
      throw new Error('An outbox idempotency key was reused with different event content');
    }
    throw new Error('Unable to publish communication outbox event');
  }
  return data as OutboxPublishResult[];
}
