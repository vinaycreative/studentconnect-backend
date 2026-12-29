import { randomInt, randomUUID } from 'node:crypto';
import request from 'supertest';
import { afterAll, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { adminDb } from '../src/config/db.js';
import { type ActivationNotice, createAuthService } from '../src/modules/auth/institute/index.js';
import { createInstitutesRouter } from '../src/modules/institutes/index.js';
import { describeLive } from './helpers/live-supabase.js';
import { getRegistrationRefs } from './helpers/registration.js';

describeLive('COM-BE-42 managed delivery accounting reservation', () => {
  const notices: ActivationNotice[] = [];
  const app = createApp({ institutesRouter: createInstitutesRouter({ auth: createAuthService({ sendActivation: (notice) => { notices.push(notice); } }), rateLimitEnabled: false }) });
  let instituteId: string | undefined;
  let platformAuthId: string | undefined;
  let priceId: string | undefined;
  let providerConfigId: string | undefined;

  afterAll(async () => {
    const db = adminDb();
    if (instituteId) await db.from('institutes').update({ status: 'deactivated' }).eq('id', instituteId);
    if (priceId && platformAuthId) await db.rpc('service_retire_communication_price', {
      p_actor_platform_auth_id: platformAuthId, p_price_id: priceId, p_reason: 'COM-BE-42 local integration cleanup',
    });
    if (providerConfigId && platformAuthId) await db.from('communication_provider_configs')
      .update({ status: 'disabled', updated_by_platform_auth_id: platformAuthId }).eq('id', providerConfigId);
    if (platformAuthId) await db.from('platform_auth').update({ status: 'inactive' }).eq('id', platformAuthId);
  });

  it('rolls back unaffordable batches and reuses reservations under concurrent retries in test scope', async () => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const db = adminDb() as any;
    const email = `be42-${randomUUID()}@example.test`;
    await request(app).post('/v1/institutes/register').send({
      first_name: 'Accounting', last_name: 'Test', email,
      phone: '+919' + randomInt(100000000, 999999999),
      institute_name: `Accounting ${randomUUID().slice(0, 8)}`, city: 'Pune', state: 'MH',
    }).expect(201);
    const refs = await getRegistrationRefs(email);
    instituteId = refs.instituteId;
    await request(app).post('/v1/institutes/activate').send({
      token: notices.find((notice) => notice.authId === refs.authId)!.token,
      password: 'AccountingTestPassword123!',
    }).expect(200);

    const { data: actor } = await db.from('platform_auth').insert({
      first_name: 'COM-BE-42 test', email: `be42-platform-${randomUUID()}@example.test`,
      email_verified_at: new Date().toISOString(), mfa_secret_encrypted: 'synthetic-test-mfa-secret',
      mfa_enabled_at: new Date().toISOString(), password_hash: 'synthetic-test-password-hash', status: 'active',
    }).select('id').single().throwOnError();
    platformAuthId = actor.id;
    const { data: providerConfig } = await db.from('communication_provider_configs').insert({
      ownership_model: 'managed', institute_id: null, channel: 'email', provider: 'resend',
      account_label: 'COM-BE-44 synthetic test config', provider_account_id: `be44-${randomUUID()}`,
      is_simulated: false, status: 'draft', config: {}, credentials_configured: false,
      created_by_platform_auth_id: actor.id, updated_by_platform_auth_id: actor.id,
    }).select('id').single().throwOnError();
    providerConfigId = providerConfig.id;
    const category = `be42_${randomUUID().replaceAll('-', '').slice(0, 12)}`;
    const { data: price, error: priceError } = await db.rpc('service_create_communication_price', {
      p_actor_platform_auth_id: actor.id, p_channel: 'email', p_provider: 'resend',
      p_provider_ownership_model: 'managed', p_destination_scope: 'GLOBAL', p_category: category,
      p_billable_unit: 'email_recipient', p_currency: 'INR', p_provider_cost_micro_units: null,
      p_provider_cost_currency: null, p_selling_price_micro_paise: '1000000',
      p_effective_from: new Date(Date.now() - 60_000).toISOString(), p_effective_to: null,
    });
    expect(priceError).toBeNull();
    priceId = price.id;

    const { data: req } = await db.from('communication_requests').insert({
      institute_id: instituteId, request_type: 'individual', status: 'queued', category: 'communication',
      title: 'COM-BE-42 accounting fixture', content: 'Synthetic test content', channels: ['email'],
      idempotency_key: `be42-request-${randomUUID()}`, created_by_member_id: refs.ownerMemberId,
    }).select('id').single().throwOnError();
    const { data: deliveries } = await db.from('institute_notification_deliveries').insert([0, 1].map((index) => ({
      institute_id: instituteId, request_id: req.id, recipient_type: 'student', channel: 'email',
      destination_hash: String(index).padStart(64, '0'), destination_masked: `t***${index}@example.test`,
      destination_snapshot: `be42-${index}@example.test`, provider: 'resend', provider_ownership_model: 'managed',
      is_simulated: true, idempotency_key: `be42-delivery-${randomUUID()}`, status: 'queued',
    }))).select('id').throwOnError();
    const [first, second] = deliveries.map((delivery: { id: string }) => delivery.id);
    const { data: period, error: periodError } = await db.rpc('service_resolve_communication_usage_period', {
      p_institute_id: instituteId, p_channel: 'email', p_at: new Date().toISOString(),
      p_included_allowance_limit: 1, p_subscription_id: null, p_plan_version_id: null, p_is_test: true,
    });
    expect(periodError).toBeNull();
    const item = (deliveryId: string) => ({ delivery_id: deliveryId, usage_period_id: period.id,
      price_id: price.id, billable_unit: 'email_recipient', estimated_units: 1 });
    const reserve = (items: unknown[]) => db.rpc('service_reserve_communication_usage_batch', {
      p_institute_id: instituteId, p_is_test: true, p_prepaid_credits_eligible: false, p_items: items,
    });

    const failedBatch = await reserve([item(first), item(second)]);
    expect(failedBatch.error?.message).toContain('COMMUNICATION_PREPAID_CREDITS_NOT_ENTITLED');
    const afterRollback = await db.from('communication_usage_reservations').select('id').eq('institute_id', instituteId).eq('is_test', true);
    expect(afterRollback.data).toHaveLength(0);
    const { data: unchangedPeriod } = await db.from('communication_usage_periods').select('reserved_units').eq('id', period.id).single();
    expect(unchangedPeriod.reserved_units).toBe(0);

    const [firstTry, retry] = await Promise.all([reserve([item(first)]), reserve([item(first)])]);
    expect(firstTry.error).toBeNull();
    expect(retry.error).toBeNull();
    expect(firstTry.data[0].reservation_id).toBe(retry.data[0].reservation_id);
    expect([firstTry.data[0].already_reserved, retry.data[0].already_reserved].sort()).toEqual([false, true]);
    const { data: reservations } = await db.from('communication_usage_reservations').select('id,delivery_id,price_id,price_version,price_micro_paise,estimated_units,reserved_allowance_units,reserved_credit_micro_paise,is_test')
      .eq('institute_id', instituteId).eq('delivery_id', first);
    expect(reservations).toHaveLength(1);
    expect(reservations[0]).toMatchObject({ price_id: price.id, price_version: price.version, price_micro_paise: 1000000,
      estimated_units: 1, reserved_allowance_units: 1, reserved_credit_micro_paise: 0, is_test: true });
    const { data: snapshot } = await db.from('institute_notification_deliveries')
      .select('usage_reservation_id,price_id,price_version,price_micro_paise,estimated_amount_micro_paise,currency,billable_unit,reservation_status')
      .eq('institute_id', instituteId).eq('id', first).single();
    expect(snapshot).toMatchObject({ usage_reservation_id: reservations[0].id, price_id: price.id, price_version: price.version,
      price_micro_paise: 1000000, estimated_amount_micro_paise: 1000000, currency: 'INR',
      billable_unit: 'email_recipient', reservation_status: 'reserved' });

    // Real PostgreSQL settlement path with an isolated test reservation. No
    // provider request or production credit balance is involved.
    const { data: accountingDelivery } = await db.from('institute_notification_deliveries').insert({
      institute_id: instituteId, request_id: req.id, recipient_type: 'student', channel: 'email',
      destination_hash: 'f'.repeat(64), destination_masked: 'a***@example.test',
      destination_snapshot: `be44-${randomUUID()}@example.test`, provider: 'resend', provider_ownership_model: 'managed',
      provider_config_id: providerConfig.id, is_simulated: false, idempotency_key: `be44-delivery-${randomUUID()}`, status: 'queued',
    }).select('id').single().throwOnError();
    const { data: accountingPeriod } = await db.rpc('service_resolve_communication_usage_period', {
      p_institute_id: instituteId, p_channel: 'email', p_at: new Date().toISOString(),
      p_included_allowance_limit: 1, p_subscription_id: null, p_plan_version_id: null, p_is_test: false,
    });
    const { data: accountingReserve, error: accountingReserveError } = await db.rpc('service_reserve_communication_usage_batch', {
      p_institute_id: instituteId, p_is_test: false, p_prepaid_credits_eligible: false,
      p_items: [{ delivery_id: accountingDelivery.id, usage_period_id: accountingPeriod.id,
        price_id: price.id, billable_unit: 'email_recipient', estimated_units: 1 }],
    });
    expect(accountingReserveError).toBeNull();
    const accountingReservationId = accountingReserve[0].reservation_id;
    const { data: attempt } = await db.from('communication_delivery_attempts').insert({
      institute_id: instituteId, delivery_id: accountingDelivery.id, attempt_number: 1, provider: 'resend',
      provider_config_id: providerConfig.id, worker_id: 'com-be-44-test', fencing_token: 1, status: 'started',
      request_correlation_id: `corr-${randomUUID()}`, is_simulated: false,
    }).select('id').single().throwOnError();
    await db.from('institute_notification_deliveries').update({ status: 'processing', locked_by: 'com-be-44-test',
      locked_until: new Date(Date.now() + 60_000).toISOString(), fencing_token: 1 }).eq('id', accountingDelivery.id).throwOnError();
    const providerMessageId = `resend-${randomUUID()}`;
    const { data: finished, error: finishError } = await db.rpc('service_finish_delivery_attempt', {
      p_delivery_id: accountingDelivery.id, p_attempt_id: attempt.id, p_worker_id: 'com-be-44-test',
      p_fencing_token: 1, p_attempt_status: 'accepted', p_delivery_status: 'provider_accepted',
      p_provider_message_id: providerMessageId, p_error_code: null, p_error_message: null,
      p_safe_meta: { provider: 'resend', status_code: 200 }, p_retryable: false, p_uncertain: false, p_next_retry_at: null,
    });
    expect(finishError).toBeNull();
    expect(finished).toBe(true);
    const { data: acceptedOutbox } = await db.from('shared_outbox_events').select('id')
      .eq('idempotency_key', `delivery-accounting:attempt:${attempt.id}`).maybeSingle();
    expect(acceptedOutbox?.id).toBeDefined();
    const resolve = () => db.rpc('service_reconcile_managed_resend_accounting', {
      p_institute_id: instituteId, p_delivery_id: accountingDelivery.id, p_evidence_kind: 'accepted_attempt', p_attempt_id: attempt.id,
    });
    const [settlement, duplicateSettlement] = await Promise.all([resolve(), resolve()]);
    expect(settlement.error).toBeNull();
    expect(duplicateSettlement.error).toBeNull();
    expect([settlement.data.status, duplicateSettlement.data.status]).toEqual(['settled', 'settled']);
    const { data: settledReservation } = await db.from('communication_usage_reservations')
      .select('status,settled_units,settled_allowance_units,settled_credit_micro_paise')
      .eq('institute_id', instituteId).eq('id', accountingReservationId).single();
    expect(settledReservation).toMatchObject({ status: 'settled', settled_units: 1, settled_allowance_units: 1, settled_credit_micro_paise: 0 });
    const { data: settledPeriod } = await db.from('communication_usage_periods').select('reserved_units,consumed_units').eq('id', accountingPeriod.id).single();
    expect(settledPeriod).toMatchObject({ reserved_units: 0, consumed_units: 1 });

    const { data: releaseDelivery } = await db.from('institute_notification_deliveries').insert({
      institute_id: instituteId, request_id: req.id, recipient_type: 'student', channel: 'email',
      destination_hash: 'e'.repeat(64), destination_masked: 'b***@example.test',
      destination_snapshot: `be44-release-${randomUUID()}@example.test`, provider: 'resend', provider_ownership_model: 'managed',
      provider_config_id: providerConfig.id, is_simulated: false, idempotency_key: `be44-release-${randomUUID()}`, status: 'queued',
    }).select('id').single().throwOnError();
    const { data: releasePeriod } = await db.rpc('service_resolve_communication_usage_period', {
      p_institute_id: instituteId, p_channel: 'email', p_at: new Date(Date.now() + 35 * 86_400_000).toISOString(),
      p_included_allowance_limit: 1, p_subscription_id: null, p_plan_version_id: null, p_is_test: false,
    });
    const { data: releaseReservation, error: reserveReleaseError } = await db.rpc('service_reserve_communication_usage_batch', {
      p_institute_id: instituteId, p_is_test: false, p_prepaid_credits_eligible: false,
      p_items: [{ delivery_id: releaseDelivery.id, usage_period_id: releasePeriod.id,
        price_id: price.id, billable_unit: 'email_recipient', estimated_units: 1 }],
    });
    expect(reserveReleaseError).toBeNull();
    await db.from('institute_notification_deliveries').update({ status: 'cancelled' }).eq('id', releaseDelivery.id).throwOnError();
    const { data: released } = await db.rpc('service_reconcile_managed_resend_accounting', {
      p_institute_id: instituteId, p_delivery_id: releaseDelivery.id,
      p_evidence_kind: 'pre_execution_release', p_reason_code: 'REQUEST_CANCELLED',
    });
    expect(released).toMatchObject({ status: 'released' });
    const { data: releasedReservation } = await db.from('communication_usage_reservations')
      .select('status,released_allowance_units').eq('id', releaseReservation[0].reservation_id).single();
    expect(releasedReservation).toMatchObject({ status: 'released', released_allowance_units: 1 });

    const { data: uncertainDelivery } = await db.from('institute_notification_deliveries').insert({
      institute_id: instituteId, request_id: req.id, recipient_type: 'student', channel: 'email',
      destination_hash: 'd'.repeat(64), destination_masked: 'c***@example.test',
      destination_snapshot: `be44-uncertain-${randomUUID()}@example.test`, provider: 'resend', provider_ownership_model: 'managed',
      provider_config_id: providerConfig.id, is_simulated: false, idempotency_key: `be44-uncertain-${randomUUID()}`, status: 'queued',
    }).select('id').single().throwOnError();
    const { data: uncertainPeriod } = await db.rpc('service_resolve_communication_usage_period', {
      p_institute_id: instituteId, p_channel: 'email', p_at: new Date(Date.now() + 70 * 86_400_000).toISOString(),
      p_included_allowance_limit: 1, p_subscription_id: null, p_plan_version_id: null, p_is_test: false,
    });
    const { data: uncertainReservation, error: reserveUncertainError } = await db.rpc('service_reserve_communication_usage_batch', {
      p_institute_id: instituteId, p_is_test: false, p_prepaid_credits_eligible: false,
      p_items: [{ delivery_id: uncertainDelivery.id, usage_period_id: uncertainPeriod.id,
        price_id: price.id, billable_unit: 'email_recipient', estimated_units: 1 }],
    });
    expect(reserveUncertainError).toBeNull();
    await db.from('institute_notification_deliveries').update({ status: 'uncertain' }).eq('id', uncertainDelivery.id).throwOnError();
    const { data: uncertainAttempt } = await db.from('communication_delivery_attempts').insert({
      institute_id: instituteId, delivery_id: uncertainDelivery.id, attempt_number: 1, provider: 'resend',
      provider_config_id: providerConfig.id, worker_id: 'com-be-44-recovery-test', fencing_token: 2, status: 'started',
      request_correlation_id: `corr-${randomUUID()}`, is_simulated: false,
    }).select('id').single().throwOnError();
    await db.from('communication_delivery_attempts').update({ status: 'uncertain', completed_at: new Date().toISOString(),
      error_code: 'WORKER_CRASH_UNKNOWN_OUTCOME', error_message: 'synthetic interrupted attempt', uncertain: true, retryable: false })
      .eq('id', uncertainAttempt.id).throwOnError();
    const { data: recoveryEvent } = await db.from('shared_outbox_events').select('id')
      .eq('idempotency_key', `delivery-accounting:attempt:${uncertainAttempt.id}`).maybeSingle();
    expect(recoveryEvent?.id).toBeDefined();
    const { data: held } = await db.rpc('service_reconcile_managed_resend_accounting', {
      p_institute_id: instituteId, p_delivery_id: uncertainDelivery.id,
      p_evidence_kind: 'uncertain_attempt', p_attempt_id: uncertainAttempt.id,
    });
    expect(held).toMatchObject({ status: 'uncertain' });
    const { data: heldReservation } = await db.from('communication_usage_reservations')
      .select('status').eq('id', uncertainReservation[0].reservation_id).single();
    expect(heldReservation).toMatchObject({ status: 'uncertain' });
  }, 30_000);
});
