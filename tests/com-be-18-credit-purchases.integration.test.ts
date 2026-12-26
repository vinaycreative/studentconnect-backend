import { createHmac, randomInt, randomUUID } from 'node:crypto';
import { createClient } from '@supabase/supabase-js';
import request from 'supertest';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { adminDb } from '../src/config/db.js';
import { env } from '../src/config/env.js';
import { type ActivationNotice, createAuthService } from '../src/modules/auth/institute/index.js';
import { createInstitutesRouter } from '../src/modules/institutes/index.js';
import { describeLive } from './helpers/live-supabase.js';
import { getRegistrationRefs } from './helpers/registration.js';

describeLive('COM-BE-18 communication credit purchase transaction', () => {
  const notices: ActivationNotice[] = [];
  const app = createApp({ institutesRouter: createInstitutesRouter({ auth: createAuthService({ sendActivation: (notice) => { notices.push(notice); } }), rateLimitEnabled: false }) });
  // RPC signatures are refreshed from the local schema by the verification workflow.
  const db = adminDb() as unknown as {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    rpc: (name: string, args: Record<string, unknown>) => Promise<{ data: any; error: { message: string } | null }>;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    from: (table: string) => any;
  };
  let instituteId = '';
  let memberId = '';
  const testOutboxKeys: string[] = [];
  const headers = (token: string) => ({ Authorization: `Bearer ${token}` });

  beforeAll(async () => {
    Object.assign(env, { RAZORPAY_MODE: 'test', RAZORPAY_KEY_ID: 'rzp_test_local', RAZORPAY_KEY_SECRET: 'local-key-secret', RAZORPAY_WEBHOOK_SECRET: 'local-webhook-secret' });
    const email = `com-be-18-${randomUUID()}@example.test`;
    await request(app).post('/v1/institutes/register').send({ first_name: 'Credit', last_name: 'Owner', email, phone: '+919' + randomInt(100000000, 999999999), institute_name: `Credit ${randomUUID().slice(0, 8)}`, city: 'Pune', state: 'MH' }).expect(201);
    const refs = await getRegistrationRefs(email); instituteId = refs.instituteId; memberId = refs.ownerMemberId;
    const activation = await request(app).post('/v1/institutes/activate').send({ token: notices.find((notice) => notice.authId === refs.authId)!.token, password: 'CreditOwnerPassword123!' }).expect(200);
    await request(app).post(`/v1/institutes/${instituteId}/setup`).set(headers(activation.body.data.access_token)).send({}).expect(200);
  }, 25_000);

  afterAll(async () => {
    if (testOutboxKeys.length) await db.from('shared_outbox_events').update({ status: 'processed', processed_at: new Date().toISOString() }).in('idempotency_key', testOutboxKeys);
    if (instituteId) await adminDb().from('institutes').update({ status: 'deactivated' }).eq('id', instituteId);
  });

  it('funds once atomically and rolls back mismatched payment evidence', async () => {
    const idempotencyKey = `be18-${randomUUID()}`;
    const receipt = `sc${randomUUID().replaceAll('-', '')}`;
    const created = await db.rpc('service_create_communication_credit_purchase', {
      p_institute_id: instituteId, p_member_id: memberId, p_environment: 'test', p_account_scope: 'platform:test',
      p_credit_micro_paise: '100000000', p_tax_micro_paise: '0', p_fee_micro_paise: '0',
      p_credit_paise: 100, p_tax_paise: 0, p_fee_paise: 0, p_idempotency_key: idempotencyKey,
      p_fingerprint: 'a'.repeat(64), p_receipt: receipt,
    });
    expect(created.error).toBeNull();
    const purchaseId = created.data.id as string;
    const publicDb = createClient(env.SUPABASE_URL!, env.SUPABASE_PUBLISHABLE_KEY!, { auth: { persistSession: false, autoRefreshToken: false } });
    const publicRead = await publicDb.from('communication_credit_purchases').select('id').eq('id', purchaseId);
    expect(publicRead.error).not.toBeNull();
    const duplicateInitialization = await db.rpc('service_create_communication_credit_purchase', {
      p_institute_id: instituteId, p_member_id: memberId, p_environment: 'test', p_account_scope: 'platform:test',
      p_credit_micro_paise: '100000000', p_tax_micro_paise: '0', p_fee_micro_paise: '0',
      p_credit_paise: 100, p_tax_paise: 0, p_fee_paise: 0, p_idempotency_key: idempotencyKey,
      p_fingerprint: 'a'.repeat(64), p_receipt: `sc${randomUUID().replaceAll('-', '')}`,
    });
    expect(duplicateInitialization.error).toBeNull(); expect(duplicateInitialization.data.id).toBe(purchaseId);
    const conflict = await db.rpc('service_create_communication_credit_purchase', {
      p_institute_id: instituteId, p_member_id: memberId, p_environment: 'test', p_account_scope: 'platform:test',
      p_credit_micro_paise: '200000000', p_tax_micro_paise: '0', p_fee_micro_paise: '0',
      p_credit_paise: 200, p_tax_paise: 0, p_fee_paise: 0, p_idempotency_key: idempotencyKey,
      p_fingerprint: 'b'.repeat(64), p_receipt: `sc${randomUUID().replaceAll('-', '')}`,
    });
    expect(conflict.error).not.toBeNull();
    const order = await db.rpc('service_attach_communication_credit_order', { p_purchase_id: purchaseId, p_order_id: `order_${randomUUID().replaceAll('-', '')}` });
    expect(order.error).toBeNull();

    const invalid = await db.rpc('service_complete_communication_credit_purchase', {
      p_purchase_id: purchaseId, p_payment_id: `pay_${randomUUID().replaceAll('-', '')}`, p_is_test: true,
      p_verified_metadata: { order_id: order.data.gateway_order_id, amount_paise: '99', currency: 'INR', status: 'captured' },
    });
    expect(invalid.error).not.toBeNull();
    const afterRollback = await db.from('communication_credit_purchases').select('funding_status,ledger_entry_id').eq('id', purchaseId).single();
    expect(afterRollback.data).toMatchObject({ funding_status: 'not_funded', ledger_entry_id: null });

    const paymentId = `pay_${randomUUID().replaceAll('-', '')}`;
    const evidence = { order_id: order.data.gateway_order_id, amount_paise: '100', currency: 'INR', status: 'captured' };
    const funded = await db.rpc('service_complete_communication_credit_purchase', { p_purchase_id: purchaseId, p_payment_id: paymentId, p_is_test: true, p_verified_metadata: evidence });
    expect(funded.error).toBeNull(); expect(funded.data.funding_status).toBe('funded');
    const duplicate = await db.rpc('service_complete_communication_credit_purchase', { p_purchase_id: purchaseId, p_payment_id: paymentId, p_is_test: true, p_verified_metadata: evidence });
    expect(duplicate.error).toBeNull();
    const ledger = await db.from('communication_credit_ledger').select('id,amount_micro_paise').eq('credit_purchase_id', purchaseId);
    expect(ledger.data).toHaveLength(1); expect(ledger.data?.[0]?.amount_micro_paise).toBe(100000000);
    const event = await db.from('shared_outbox_events').select('id').eq('idempotency_key', `communication.purchase-confirmed:${purchaseId}`);
    expect(event.data).toHaveLength(1);
    testOutboxKeys.push(`communication.purchase-confirmed:${purchaseId}`);

    const webhookBody = JSON.stringify({ event: 'payment.captured', payload: { payment: { entity: { id: paymentId, order_id: order.data.gateway_order_id, amount: 100, currency: 'INR', status: 'captured', captured: true } } } });
    const signature = createHmac('sha256', 'local-webhook-secret').update(Buffer.from(webhookBody)).digest('hex');
    const eventId = `evt_${randomUUID().replaceAll('-', '')}`;
    testOutboxKeys.push(`razorpay-event:test:platform:test:${eventId}`);
    const signedWebhook = () => request(app).post('/v1/webhooks/payments/razorpay').set('content-type', 'application/json').set('x-razorpay-signature', signature).set('x-razorpay-event-id', eventId).send(webhookBody);
    await signedWebhook().expect(200);
    await signedWebhook().expect(200);
    const conflictingBody = JSON.stringify({ event: 'payment.captured', payload: { payment: { entity: { id: paymentId, order_id: order.data.gateway_order_id, amount: 101, currency: 'INR', status: 'captured', captured: true } } } });
    const conflictingSignature = createHmac('sha256', 'local-webhook-secret').update(Buffer.from(conflictingBody)).digest('hex');
    await request(app).post('/v1/webhooks/payments/razorpay').set('content-type', 'application/json').set('x-razorpay-signature', conflictingSignature).set('x-razorpay-event-id', eventId).send(conflictingBody).expect(503);
    const paymentEvents = await db.from('communication_credit_payment_events').select('id').eq('gateway_event_id', eventId);
    expect(paymentEvents.data).toHaveLength(1);

    const pending = await db.rpc('service_create_communication_credit_purchase', {
      p_institute_id: instituteId, p_member_id: memberId, p_environment: 'test', p_account_scope: 'platform:test',
      p_credit_micro_paise: '100000000', p_tax_micro_paise: '0', p_fee_micro_paise: '0', p_credit_paise: 100, p_tax_paise: 0, p_fee_paise: 0,
      p_idempotency_key: `be18-reconcile-${randomUUID()}`, p_fingerprint: 'c'.repeat(64), p_receipt: `sc${randomUUID().replaceAll('-', '')}`,
    });
    expect(pending.error).toBeNull();
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const claim = await db.rpc('service_claim_communication_credit_purchase_reconciliation', { p_purchase_id: pending.data.id });
      expect(claim).toMatchObject({ data: true, error: null });
    }
    const exhausted = await db.rpc('service_claim_communication_credit_purchase_reconciliation', { p_purchase_id: pending.data.id });
    expect(exhausted).toMatchObject({ data: false, error: null });
    const exception = await db.from('communication_credit_purchases').select('purchase_status,reconciliation_attempt_count').eq('id', pending.data.id).single();
    expect(exception.data).toMatchObject({ purchase_status: 'financial_exception', reconciliation_attempt_count: 5 });
  }, 25_000);
});
