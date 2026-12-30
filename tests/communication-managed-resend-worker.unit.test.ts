import { beforeEach, describe, expect, it, vi } from 'vitest';

const dbHarness = vi.hoisted(() => ({ rpc: vi.fn(), from: vi.fn() }));
vi.mock('../src/config/db.js', () => ({ adminDb: () => dbHarness }));

import { DeliveryWorker } from '../src/modules/communication/deliveries/delivery-worker.js';
import { parseDeliveryWorkerConfig } from '../src/modules/communication/deliveries/config.js';
import { ResendEmailAdapter } from '../src/modules/communication/deliveries/email/resend-adapter.js';

const delivery = {
  id: '00000000-0000-4000-8000-000000000101',
  institute_id: '00000000-0000-4000-8000-000000000102',
  request_id: '00000000-0000-4000-8000-000000000103',
  request_recipient_id: '00000000-0000-4000-8000-000000000104',
  request_type: 'individual', request_status: 'published', request_category: 'student',
  channel: 'email', provider: 'resend', provider_config_id: '00000000-0000-4000-8000-000000000105',
  provider_ownership_model: 'managed', sender_identity_id: '00000000-0000-4000-8000-000000000106',
  template_id: null, template_approval_id: null, recipient_type: 'student', student_id: null,
  member_id: null, guardian_slot: null, enquiry_id: null,
  destination_hash: 'a'.repeat(64), destination_snapshot: 'student@example.test',
  destination_masked: 's***@example.test', rendered_subject: 'Update',
  rendered_content: { text: 'A test message' }, is_simulated: false,
  usage_reservation_id: '00000000-0000-4000-8000-000000000107', reservation_status: 'reserved',
  reserved_allowance_units: 1, reserved_credit_micro_paise: 0,
  price_id: '00000000-0000-4000-8000-000000000108', price_version: 1,
  price_micro_paise: 1_000_000, estimated_amount_micro_paise: 1_000_000,
  currency: 'INR', billable_unit: 'email_recipient', estimated_units: 1,
  attempt_count: 0, max_attempts: 3, fencing_token: 2, idempotency_key: 'test-delivery-key',
};

function mockDatabase(claimed = [delivery]) {
  const calls: Array<{ name: string; args: Record<string, unknown> }> = [];
  dbHarness.rpc.mockImplementation(async (name: string, args: Record<string, unknown>) => {
    calls.push({ name, args });
    if (name === 'service_claim_due_deliveries_scoped') return { data: claimed, error: null };
    if (name === 'service_start_managed_resend_delivery_attempt') {
      return { data: { started: true, attempt_id: '00000000-0000-4000-8000-000000000109', attempt_number: 1 }, error: null };
    }
    if (name === 'service_start_delivery_attempt') {
      return { data: { started: true, attempt_id: '00000000-0000-4000-8000-000000000110', attempt_number: 1 }, error: null };
    }
    return { data: null, error: null };
  });
  dbHarness.from.mockImplementation((table: string) => {
    const query = {
      select: () => query,
      eq: () => query,
      maybeSingle: async () => ({
        data: table === 'communication_requests' ? { status: 'published' } : null,
        error: null,
      }),
    };
    return query;
  });
  return calls;
}

describe('COM-BE-43A managed Resend worker path', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('sends through the existing Resend adapter with mocked transport and persists acceptance', async () => {
    const calls = mockDatabase();
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(new Response(JSON.stringify({ id: 're_mocked_1' }), { status: 200 }));
    const runtime = vi.fn().mockResolvedValue({
      ok: true,
      credentials: { api_key: 're_mocked_secret_1234567890' },
      attachments: [],
      sender: { fromAddress: 'notices@example.test', fromName: 'Test Institute' },
    });
    const worker = new DeliveryWorker(parseDeliveryWorkerConfig({ realDispatchEnabled: true }), undefined, () => new Date(), {
      claimInstituteId: delivery.institute_id,
      resolveManagedResend: runtime,
      resendAdapter: new ResendEmailAdapter({ fetchImpl, endpoint: 'https://resend.invalid/emails' }),
    });

    await expect(worker.runOnce()).resolves.toMatchObject({ claimed: 1, accepted: 1 });
    expect(fetchImpl).toHaveBeenCalledOnce();
    expect(runtime).toHaveBeenCalledOnce();
    expect(calls.find((call) => call.name === 'service_claim_due_deliveries_scoped')?.args)
      .toMatchObject({ p_claim_scope: 'managed_resend_email', p_institute_id: delivery.institute_id });
    expect(calls.find((call) => call.name === 'service_finish_delivery_attempt')?.args)
      .toMatchObject({ p_delivery_status: 'provider_accepted', p_provider_message_id: 're_mocked_1' });
    expect(JSON.stringify(calls)).not.toContain('re_mocked_secret_1234567890');
  });

  it('suppresses an ineligible delivery before attempt creation or provider transport', async () => {
    const calls = mockDatabase();
    const fetchImpl = vi.fn<typeof fetch>();
    const runtime = vi.fn().mockResolvedValue({ ok: false, reason: 'CONSENT_REVOKED', status: 'suppressed' });
    const worker = new DeliveryWorker(parseDeliveryWorkerConfig({ realDispatchEnabled: true }), undefined, () => new Date(), {
      claimInstituteId: delivery.institute_id,
      resolveManagedResend: runtime,
      resendAdapter: new ResendEmailAdapter({ fetchImpl, endpoint: 'https://resend.invalid/emails' }),
    });

    await expect(worker.runOnce()).resolves.toMatchObject({ claimed: 1, suppressed: 1 });
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(calls.some((call) => call.name === 'service_start_managed_resend_delivery_attempt')).toBe(false);
    expect(calls.find((call) => call.name === 'service_defer_or_suppress_delivery')?.args)
      .toMatchObject({ p_next_status: 'suppressed', p_reason_code: 'CONSENT_REVOKED' });
  });

  it('uses scoped local SMTP only for a reserved test delivery and resolves test accounting from SMTP acceptance', async () => {
    const smtpDelivery = { ...delivery, provider: 'smtp', is_simulated: true,
      destination_snapshot: 'herossix@gmail.com', reservation_status: 'reserved' };
    const calls = mockDatabase([smtpDelivery]);
    const send = vi.fn().mockResolvedValue({ kind: 'accepted', providerMessageId: '<local-smtp-1>',
      safeMeta: { provider: 'smtp', local_test: true } });
    const authorize = vi.fn().mockResolvedValue(true);
    const worker = new DeliveryWorker(parseDeliveryWorkerConfig({ batchSize: 1 }), undefined, () => new Date(), {
      claimInstituteId: delivery.institute_id,
      localSmtpTest: { instituteId: delivery.institute_id, recipient: 'herossix@gmail.com',
        adapter: { send }, context: { host: 'smtp.invalid', port: 465, secure: true, fromAddress: 'sender@example.test' }, authorize },
    });
    await expect(worker.runOnce()).resolves.toMatchObject({ claimed: 1, accepted: 1 });
    expect(send).toHaveBeenCalledOnce();
    expect(authorize).toHaveBeenCalledOnce();
    expect(calls.find((call) => call.name === 'service_resolve_communication_usage_reservation')?.args)
      .toMatchObject({ p_outcome: 'billable', p_actual_units: 1, p_is_test: true });
  });

  it('keeps production configuration on simulated-only claims', async () => {
    const calls = mockDatabase([]);
    const config = parseDeliveryWorkerConfig({});
    const worker = new DeliveryWorker(config);
    await worker.runOnce();
    expect(config.realDispatchEnabled).toBe(false);
    expect(calls.find((call) => call.name === 'service_claim_due_deliveries_scoped')?.args.p_claim_scope).toBe('simulated');
  });
});
