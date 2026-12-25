import { outboxEventSchema, OUTBOX_EVENT_TYPES, type OutboxEvent } from '../outbox/contracts.js';
import type { ClaimedOutboxEvent, HandlerContext, HandlerOutcome, WorkerEventHandler } from './types.js';
import { z } from 'zod';

type RegisteredHandler = {
  payloadSchema: z.ZodType;
  execute: (event: ClaimedOutboxEvent, context: HandlerContext) => Promise<HandlerOutcome>;
};

export type HandlerResolution =
  | { kind: 'handler'; execute: (event: ClaimedOutboxEvent, context: HandlerContext) => Promise<HandlerOutcome> }
  | { kind: 'invalid'; code: 'INVALID_EVENT_ENVELOPE' | 'INVALID_EVENT_PAYLOAD' }
  | { kind: 'unsupported'; code: 'UNSUPPORTED_EVENT_TYPE' | 'UNSUPPORTED_EVENT_VERSION' };

const keyOf = (eventType: string, version: number) => `${eventType}@${version}`;

export class CommunicationHandlerRegistry {
  private readonly handlers = new Map<string, RegisteredHandler>();

  register<TPayload>(
    eventType: OutboxEvent['event_type'],
    eventVersion: number,
    payloadSchema: z.ZodType<TPayload>,
    handler: WorkerEventHandler<TPayload>,
  ): void {
    if (!Number.isInteger(eventVersion) || eventVersion < 1) throw new Error('Event handler version must be a positive integer');
    const key = keyOf(eventType, eventVersion);
    if (this.handlers.has(key)) throw new Error('An event handler is already registered for this type and version');
    this.handlers.set(key, {
      payloadSchema,
      execute: (event, context) => handler(event as ClaimedOutboxEvent & { payload: TPayload }, context),
    });
  }

  resolve(event: ClaimedOutboxEvent): HandlerResolution {
    if (!(OUTBOX_EVENT_TYPES as readonly string[]).includes(event.event_type)) {
      return { kind: 'unsupported', code: 'UNSUPPORTED_EVENT_TYPE' };
    }
    const registered = this.handlers.get(keyOf(event.event_type, event.event_version));
    if (!registered) return { kind: 'unsupported', code: 'UNSUPPORTED_EVENT_VERSION' };

    const envelope = outboxEventSchema.safeParse({
      institute_id: event.institute_id,
      event_type: event.event_type,
      event_version: event.event_version,
      aggregate_type: event.aggregate_type,
      aggregate_id: event.aggregate_id,
      payload: event.payload,
      idempotency_key: event.idempotency_key,
    });
    if (!envelope.success) return { kind: 'invalid', code: 'INVALID_EVENT_ENVELOPE' };
    const payload = registered.payloadSchema.safeParse(event.payload);
    if (!payload.success) return { kind: 'invalid', code: 'INVALID_EVENT_PAYLOAD' };

    return {
      kind: 'handler',
      execute: (claimedEvent, context) => registered.execute({ ...claimedEvent, payload: payload.data }, context),
    };
  }
}
