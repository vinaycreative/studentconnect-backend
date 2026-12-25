import { describe, expect, it } from 'vitest';
import { createMemberNotifications } from '../src/modules/communication/notifications/member-notifications.service.js';
import { CommunicationHandlerRegistry } from '../src/modules/communication/worker/handler-registry.js';
import { registerMemberNotificationHandlers } from '../src/modules/communication/notifications/member-invitation.handler.js';

describe('COM-BE-03 member notifications', () => {
  it('rejects invalid notification types and unsafe action data before database access', async () => {
    await expect(createMemberNotifications({
      instituteId: '00000000-0000-4000-8000-000000000001',
      memberIds: ['00000000-0000-4000-8000-000000000002'],
      notificationType: 'bad type', title: 'Title', message: 'Message', eventKey: 'test:1',
    } as never)).rejects.toThrow();
    await expect(createMemberNotifications({
      instituteId: '00000000-0000-4000-8000-000000000001',
      memberIds: ['00000000-0000-4000-8000-000000000002'],
      notificationType: 'valid_but_unapproved', title: 'Title', message: 'Message', eventKey: 'test:1',
    } as never)).rejects.toThrow();
    await expect(createMemberNotifications({
      instituteId: '00000000-0000-4000-8000-000000000001',
      memberIds: ['00000000-0000-4000-8000-000000000002'],
      notificationType: 'valid_type', title: 'Title', message: 'Message', eventKey: 'test:1',
      actionData: { resource_type: 'enquiry', resource_id: '00000000-0000-4000-8000-000000000003', action: 'view', url: 'https://example.com' } as never,
    } as never)).rejects.toThrow();
  });

  it('registers only the approved, versioned member invitation notification event', () => {
    const registry = new CommunicationHandlerRegistry();
    registerMemberNotificationHandlers(registry);
    expect(registry.resolve({
      id: '00000000-0000-4000-8000-000000000001',
      institute_id: '00000000-0000-4000-8000-000000000002',
      event_type: 'auth.member_invitation_issued', event_version: 1,
      aggregate_type: 'member_invitation', aggregate_id: '00000000-0000-4000-8000-000000000003',
      idempotency_key: 'invitation:1', payload: {}, attempt_count: 1, fencing_token: 1,
      status: 'processing', locked_by: 'worker-1',
    }).kind).toBe('handler');
    expect(registry.resolve({
      id: '00000000-0000-4000-8000-000000000001',
      institute_id: '00000000-0000-4000-8000-000000000002',
      event_type: 'auth.member_invitation_issued', event_version: 2,
      aggregate_type: 'member_invitation', aggregate_id: '00000000-0000-4000-8000-000000000003',
      idempotency_key: 'invitation:1', payload: {}, attempt_count: 1, fencing_token: 1,
      status: 'processing', locked_by: 'worker-1',
    }).kind).toBe('unsupported');
  });
});
