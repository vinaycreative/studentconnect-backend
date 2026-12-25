import { outboxEventSchema, outboxPublishResultSchema, type OutboxEvent } from './contracts.js';
import { publishOutboxEventRecord, type PublishOutboxEventInput } from './outbox.repository.js';

export async function publishOutboxEvent(input: PublishOutboxEventInput) {
  const event: OutboxEvent = outboxEventSchema.parse(input);
  const result = await publishOutboxEventRecord(event);
  if (!Array.isArray(result) || result.length !== 1) {
    throw new Error('Outbox publisher returned an invalid result');
  }
  return outboxPublishResultSchema.parse(result[0]);
}
