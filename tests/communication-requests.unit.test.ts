import { describe, expect, it } from 'vitest';
import {
  communicationPreviewSchema,
  computeRequestHash,
  deduplicateManualTargets,
  manualTargetSchema,
  maskEmail,
  maskPhone,
  submitCommunicationRequestSchema,
} from '../src/modules/communication/requests/contracts.js';
import { assertTargetsRemainWithinContext } from '../src/modules/communication/requests/contextual-context.service.js';

const UUID_1 = '11111111-1111-4111-8111-111111111111';
const UUID_2 = '22222222-2222-4222-8222-222222222222';

describe('COM-BE-09 communication requests unit contracts', () => {
  it('validates target schemas and deduplicates targets', () => {
    expect(manualTargetSchema.safeParse({ audience_type: 'student', student_id: UUID_1 }).success).toBe(true);
    expect(manualTargetSchema.safeParse({ audience_type: 'enquiry', enquiry_id: UUID_1 }).success).toBe(true);
    expect(manualTargetSchema.safeParse({ audience_type: 'all_enquiries' }).success).toBe(true);
    expect(manualTargetSchema.safeParse({ audience_type: 'student', student_id: UUID_1, branch_id: UUID_2 }).success).toBe(false);
    expect(manualTargetSchema.safeParse({ audience_type: 'all_students', student_id: UUID_1 }).success).toBe(false);

    const deduped = deduplicateManualTargets([
      { audience_type: 'student', student_id: UUID_1 },
      { audience_type: 'student', student_id: UUID_1 },
      { audience_type: 'member', member_id: UUID_2 },
    ]);
    expect(deduped).toHaveLength(2);
  });

  it('accepts only a typed contextual source reference and binds it into the request hash', () => {
    const base = {
      request_type: 'individual', category: 'fees', channels: ['in_app'],
      recipient_categories: ['student'], targets: [{ audience_type: 'student', student_id: UUID_1 }],
      composition: { mode: 'custom', title: 'Fee reminder', content: 'A fee is due.' },
    } as const;
    const contextual = communicationPreviewSchema.parse({
      ...base, source_reference: { resource_type: 'fee_installment', resource_id: UUID_2 },
    });
    expect(contextual.source_reference).toEqual({ resource_type: 'fee_installment', resource_id: UUID_2 });
    expect(communicationPreviewSchema.safeParse({
      ...base, source_reference: { resource_type: 'fee_agreement', resource_id: UUID_2 },
    }).success).toBe(false);
    expect(computeRequestHash({ ...base, source_reference: null }))
      .not.toBe(computeRequestHash({ ...base, source_reference: { resource_type: 'fee_installment', resource_id: UUID_2 } }));
    const automaticTemplate = communicationPreviewSchema.parse({
      request_type: 'individual', category: 'fees', channels: ['in_app'], recipient_categories: [], targets: [],
      source_reference: { resource_type: 'fee_installment', resource_id: UUID_2 },
      composition: { mode: 'template', variables: {} },
    });
    expect(automaticTemplate.targets).toEqual([]);
    expect(automaticTemplate.recipient_categories).toEqual([]);
    expect(communicationPreviewSchema.safeParse({
      request_type: 'individual', category: 'student', channels: ['in_app'], recipient_categories: [], targets: [],
      composition: { mode: 'template', variables: {} },
    }).success).toBe(false);
  });

  it('prevents contextual target expansion outside the resolved business audience', () => {
    const context = {
      category: 'fees' as const,
      targets: [{ audience_type: 'student' as const, student_id: UUID_1 }],
      variables: { outstanding_amount: 42 },
    };
    expect(() => assertTargetsRemainWithinContext(context, [{ audience_type: 'student', student_id: UUID_1 }])).not.toThrow();
    expect(() => assertTargetsRemainWithinContext(context, [{ audience_type: 'student', student_id: UUID_2 }])).toThrow();
  });

  it('rejects unsafe custom markup, header injection and invalid idempotency keys', () => {
    const unsafe = communicationPreviewSchema.safeParse({
      request_type: 'individual',
      category: 'student',
      channels: ['in_app'],
      recipient_categories: ['student'],
      targets: [{ audience_type: 'student', student_id: UUID_1 }],
      composition: { mode: 'custom', title: 'Hi', content: '<script>alert(1)</script>' },
    });
    expect(unsafe.success).toBe(false);

    const headerInject = communicationPreviewSchema.safeParse({
      request_type: 'individual',
      category: 'student',
      channels: ['email'],
      recipient_categories: ['student'],
      targets: [{ audience_type: 'student', student_id: UUID_1 }],
      composition: { mode: 'custom', title: 'Line1\r\nBcc:evil@example.com', content: 'Hello' },
    });
    expect(headerInject.success).toBe(false);

    const badTemplate = submitCommunicationRequestSchema.safeParse({
      request_type: 'individual',
      category: 'student',
      channels: ['in_app'],
      recipient_categories: ['student'],
      targets: [{ audience_type: 'student', student_id: UUID_1 }],
      composition: { mode: 'template', language: 'en', variables: {} },
      idempotency_key: 'bad key with spaces',
    });
    expect(badTemplate.success).toBe(false);
  });

  it('masks contact destinations and computes canonical request hashes deterministically', () => {
    expect(maskEmail('aarav.sharma@example.com')).toBe('a***@example.com');
    expect(maskEmail(null)).toBeNull();
    expect(maskPhone('+919876543210')).toBe('********3210');
    expect(maskPhone(null)).toBeNull();

    const h1 = computeRequestHash({ b: 2, a: { y: 1, x: 2 } });
    const h2 = computeRequestHash({ a: { x: 2, y: 1 }, b: 2 });
    const h3 = computeRequestHash({ a: { x: 3, y: 1 }, b: 2 });
    expect(h1).toBe(h2);
    expect(h1).not.toBe(h3);
    expect(h1).toMatch(/^[a-f0-9]{64}$/);
  });
});
