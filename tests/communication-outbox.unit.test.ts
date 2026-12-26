import { describe, expect, it } from 'vitest';
import { academicCommunicationEventSchemas, feeCommunicationEventSchemas, outboxEventSchema, ownerOperationalEventSchemas } from '../src/modules/communication/outbox/contracts.js';

const id = '2f7a422e-e695-4ee2-a378-4bd4699b23b2';

describe('communication outbox event contract', () => {
  it('accepts an institute event with a bounded payload and defaults its version', () => {
    const event = outboxEventSchema.parse({
      institute_id: id,
      event_type: 'enquiry.created',
      aggregate_type: 'student_enquiry',
      aggregate_id: id,
      payload: { source: 'website', revision: 1 },
      idempotency_key: 'enquiry.created:abc123',
    });
    expect(event.event_version).toBe(1);
  });

  it('accepts a platform event without institute ownership', () => {
    expect(() => outboxEventSchema.parse({
      institute_id: null,
      event_type: 'platform.subscription.expired',
      aggregate_type: 'platform_subscription',
      aggregate_id: id,
      idempotency_key: 'subscription.expired:abc123',
    })).not.toThrow();
  });

  it('rejects unknown types, invalid ownership and unrestricted payload fields', () => {
    const base = {
      institute_id: id,
      event_type: 'enquiry.created',
      aggregate_type: 'student_enquiry',
      aggregate_id: id,
      idempotency_key: 'enquiry.created:abc123',
    };
    expect(() => outboxEventSchema.parse({ ...base, event_type: 'unknown.event' })).toThrow();
    expect(() => outboxEventSchema.parse({ ...base, institute_id: null })).toThrow();
    expect(() => outboxEventSchema.parse({ ...base, payload: { email: 'private@example.test' } })).toThrow();
    expect(() => outboxEventSchema.parse({ ...base, payload: { revision: -1 } })).toThrow();
    expect(() => outboxEventSchema.parse({ ...base, extra: true })).toThrow();
  });

  it('validates minimal fee event payloads and rejects financial snapshots or personal data', () => {
    expect(feeCommunicationEventSchemas['fees.payment_confirmed'].safeParse({ source: 'api' }).success).toBe(true);
    expect(feeCommunicationEventSchemas['fees.installment_reminder_due'].safeParse({ source: 'system' }).success).toBe(true);
    expect(feeCommunicationEventSchemas['fees.payment_confirmed'].safeParse({ source: 'api', payment_amount: 1000 }).success).toBe(false);
    expect(feeCommunicationEventSchemas['fees.refund_processed'].safeParse({ source: 'api', student_name: 'Student' }).success).toBe(false);
  });

  it('validates minimal academic event revisions and rejects private academic data', () => {
    expect(academicCommunicationEventSchemas['attendance.absence_finalized'].safeParse({ source: 'system', revision: 12 }).success).toBe(true);
    expect(academicCommunicationEventSchemas['exam.results_published'].safeParse({ source: 'system', revision: 123 }).success).toBe(true);
    expect(academicCommunicationEventSchemas['exam.results_published'].safeParse({ source: 'system', marks: 98 }).success).toBe(false);
  });

  it('validates website publication and verified purchase event payloads', () => {
    expect(ownerOperationalEventSchemas['website.publication_changed'].safeParse({ source: 'system', revision: 3 }).success).toBe(true);
    expect(ownerOperationalEventSchemas['website.publication_changed'].safeParse({ source: 'system', revision: 0 }).success).toBe(false);
    expect(ownerOperationalEventSchemas['communication.purchase_confirmed'].safeParse({ source: 'system' }).success).toBe(true);
    expect(ownerOperationalEventSchemas['communication.purchase_confirmed'].safeParse({ source: 'system', payment_id: 'secretish' }).success).toBe(false);
  });
});
