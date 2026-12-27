import { describe, expect, it } from 'vitest';
import { studentLifecycleEventSchemas } from '../src/modules/communication/outbox/contracts.js';

describe('COM-BE-19 student lifecycle event contracts', () => {
  it('accepts minimal event metadata and rejects personal data in payloads', () => {
    expect(studentLifecycleEventSchemas['enquiry.created'].safeParse({ source: 'website' }).success).toBe(true);
    expect(studentLifecycleEventSchemas['enquiry.created'].safeParse({ source: 'api', email: 'student@example.test' }).success).toBe(false);
    expect(studentLifecycleEventSchemas['enquiry.assigned'].safeParse({ source: 'api', revision: 1 }).success).toBe(true);
    expect(studentLifecycleEventSchemas['enquiry.assigned'].safeParse({ source: 'website', revision: 1 }).success).toBe(false);
    expect(studentLifecycleEventSchemas['enquiry.assigned'].safeParse({ source: 'api', revision: 1, student_name: 'Nope' }).success).toBe(false);
  });

  it('requires a positive reminder revision and system source', () => {
    const schema = studentLifecycleEventSchemas['enquiry.follow_up_due'];
    expect(schema.safeParse({ revision: 1, source: 'system' }).success).toBe(true);
    expect(schema.safeParse({ revision: 0, source: 'system' }).success).toBe(false);
    expect(schema.safeParse({ revision: 1, source: 'api' }).success).toBe(false);
  });

  it('keeps lifecycle payloads strict', () => {
    for (const eventType of [
      'student.admission_confirmed',
      'student.enrollment_created',
      'student.batch_assignment_changed',
    ] as const) {
      expect(studentLifecycleEventSchemas[eventType].safeParse({ source: 'api' }).success).toBe(true);
      expect(studentLifecycleEventSchemas[eventType].safeParse({ source: 'api', student_name: 'Sensitive' }).success).toBe(false);
    }
  });
});
