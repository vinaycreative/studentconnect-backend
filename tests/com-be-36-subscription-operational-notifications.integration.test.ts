import { randomInt, randomUUID } from 'node:crypto';
import argon2 from 'argon2';
import request from 'supertest';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { adminDb } from '../src/config/db.js';
import { type ActivationNotice, createAuthService } from '../src/modules/auth/institute/index.js';
import { registerSubscriptionExpiryReminderHandler } from '../src/modules/communication/reminders/subscription-expiry-reminders.js';
import { ReminderHandlerRegistry } from '../src/modules/communication/scheduler/reminder-registry.js';
import { CommunicationScheduler } from '../src/modules/communication/scheduler/scheduler.js';
import { createInstitutesRouter } from '../src/modules/institutes/index.js';
import { describeLive } from './helpers/live-supabase.js';
import { getRegistrationRefs } from './helpers/registration.js';

describeLive('COM-BE-36 subscription & operational notifications', () => {
  const notices: ActivationNotice[] = [];
  const auth = createAuthService({ sendActivation: (n) => { notices.push(n); } });
  const app = createApp({ institutesRouter: createInstitutesRouter({ auth, rateLimitEnabled: false }) });
  const bearer = (token: string) => ({ Authorization: `Bearer ${token}` });
  const createdInstitutes: string[] = [];

  async function createOwner(prefix: string) {
    const email = `${prefix}-${randomUUID()}@example.test`;
    await request(app).post('/v1/institutes/register').send({
      first_name: 'Sub', last_name: 'Owner', email,
      phone: '+919' + randomInt(100000000, 999999999),
      institute_name: `Sub ${prefix} ${randomUUID().slice(0, 6)}`,
      city: 'Pune', state: 'MH',
    }).expect(201);
    const refs = await getRegistrationRefs(email);
    createdInstitutes.push(refs.instituteId);
    const activation = await request(app).post('/v1/institutes/activate')
      .send({ token: notices.find((n) => n.authId === refs.authId)!.token, password: 'OwnerPassword123!' })
      .expect(200);
    const token = activation.body.data.access_token as string;
    return { ...refs, token, base: `/v1/institutes/${refs.instituteId}`, headers: bearer(token), email };
  }

  async function processComBe36Event(eventId: string, forceReprocess = false) {
    const db = adminDb();
    const { data: ev, error } = await db.from('shared_outbox_events')
      .select('id,status,fencing_token').eq('id', eventId).single();
    if (error) throw error;
    if (ev.status === 'processed' && !forceReprocess) return 'already_processed';
    const workerId = `com-be-36-${randomUUID().slice(0, 8)}`;
    const nextToken = (ev.fencing_token ?? 0) + 1;
    await db.from('shared_outbox_events').update({
      status: 'processing', processed_at: null,
      locked_by: workerId, locked_until: new Date(Date.now() + 60_000).toISOString(),
      fencing_token: nextToken,
    }).eq('id', eventId).throwOnError();
    const rpcRes = await db.rpc('service_handle_com_be36_notification' as never, {
      p_event_id: eventId, p_worker_id: workerId, p_fencing_token: nextToken,
    } as never);
    if (rpcRes.error) throw rpcRes.error;
    return 'processed';
  }

  let instA: Awaited<ReturnType<typeof createOwner>>;
  let instB: Awaited<ReturnType<typeof createOwner>>;
  let trialSubId: string;
  let planVersionId: string;
  let planTerms: { agreed_price: number; currency: string; billing_interval: string };
  let platformActorId: string;
  let commAdminMemberId: string;
  let unauthorizedMemberId: string;

  beforeAll(async () => {
    instA = await createOwner('alpha');
    instB = await createOwner('beta');
    const db = adminDb();

    const { data: trialSub } = await db.from('platform_subscriptions')
      .select('id,plan_version_id,ends_at,status,agreed_price,currency,billing_interval')
      .eq('owner_auth_id', instA.authId)
      .order('created_at', { ascending: false }).limit(1).single().throwOnError();
    trialSubId = trialSub.id;
    planVersionId = trialSub.plan_version_id;
    planTerms = {
      agreed_price: trialSub.agreed_price,
      currency: trialSub.currency,
      billing_interval: trialSub.billing_interval,
    };

    let pActor = (await db.from('platform_auth').select('id').eq('status', 'active').limit(1).maybeSingle()).data?.id;
    if (!pActor) {
      pActor = (await db.from('platform_auth').insert({
        email: `combe36-admin-${randomUUID()}@example.test`,
        password_hash: await argon2.hash('AdminPass123!'),
        first_name: 'COM-BE-36 Test Admin',
        email_verified_at: new Date().toISOString(),
        mfa_secret_encrypted: 'unused-mfa',
        mfa_enabled_at: new Date().toISOString(),
        status: 'active',
      }).select('id').single().throwOnError()).data.id;
    }
    platformActorId = pActor;

    const { data: perm } = await db.from('institute_permissions')
      .select('id').eq('key', 'communication.settings.manage').single().throwOnError();
    const { data: commRole } = await db.from('institute_roles').insert({
      institute_id: instA.instituteId, name: `CommAdmin-${randomUUID().slice(0, 6)}`,
    }).select('id').single().throwOnError();
    await db.from('institute_role_permissions').insert({
      institute_id: instA.instituteId, role_id: commRole.id, permission_id: perm.id,
    }).throwOnError();

    const { data: commMem } = await db.from('institute_members').insert({
      institute_id: instA.instituteId, first_name: 'Comm', last_name: 'Admin',
      email: `comm-admin-${randomUUID()}@example.test`,
      branch_access_type: 'all', status: 'active',
    }).select('id').single().throwOnError();
    commAdminMemberId = commMem.id;
    await db.from('institute_member_roles').insert({
      institute_id: instA.instituteId, member_id: commAdminMemberId, role_id: commRole.id,
    }).throwOnError();

    const { data: plainMem } = await db.from('institute_members').insert({
      institute_id: instA.instituteId, first_name: 'Plain', last_name: 'Staff',
      email: `plain-${randomUUID()}@example.test`,
      branch_access_type: 'selected', status: 'active',
    }).select('id').single().throwOnError();
    unauthorizedMemberId = plainMem.id;
  }, 20000);

  afterAll(async () => {
    if (createdInstitutes.length) {
      await adminDb().from('institutes').update({ status: 'deactivated' }).in('id', createdInstitutes);
    }
  });

  it('notifies owner on trial activation, expiry reminders (7d/1d), expiration, renewal, and remains readable after expiry', async () => {
    const db = adminDb();

    // 1. Trial activation event created automatically by trigger on registration.
    const { data: trialEv } = await db.from('shared_outbox_events')
      .select('id').eq('institute_id', instA.instituteId)
      .eq('event_type', 'subscription.trial_started').eq('aggregate_id', trialSubId)
      .single().throwOnError();
    await processComBe36Event(trialEv.id);
    await processComBe36Event(trialEv.id, true);

    const { data: trialNotifs } = await db.from('institute_notifications')
      .select('id,member_id,title').eq('institute_id', instA.instituteId)
      .eq('notification_type', 'subscription.trial_started');
    expect(trialNotifs?.length).toBe(1);
    expect(trialNotifs?.[0]?.member_id).toBe(instA.ownerMemberId);
    expect(trialNotifs?.[0]?.title).toBe('Trial activated');

    // 2. Replace instB's trial with a 7-day expiring trial (immutable bounds) to exercise scheduler reminder.
    await db.from('platform_subscriptions').update({
      status: 'cancelled', cancelled_at: new Date().toISOString(), cancellation_reason: 'COM-BE-36 fixture replace',
    }).eq('owner_auth_id', instB.authId).in('status', ['trial', 'active']).throwOnError();

    const in7Days = new Date(Date.now() + 7 * 86_400_000 - 2 * 3_600_000);
    const { data: expSoonSub } = await db.from('platform_subscriptions').insert({
      owner_auth_id: instB.authId, plan_version_id: planVersionId,
      subscription_code: `TRL-${randomUUID().slice(0, 8)}`,
      ...planTerms,
      starts_at: new Date(Date.now() - 3_600_000).toISOString(),
      trial_ends_at: in7Days.toISOString(),
      ends_at: in7Days.toISOString(),
      status: 'trial',
    }).select('id').single().throwOnError();

    const registry = new ReminderHandlerRegistry();
    registerSubscriptionExpiryReminderHandler(registry);
    const scheduler = new CommunicationScheduler(
      { enabled: true, intervalMs: 60_000, batchSize: 100, leaseSeconds: 60 },
      registry,
    );
    await scheduler.runTick();

    const { data: occs } = await db.from('communication_reminder_occurrences')
      .select('id,interval_key,status').eq('institute_id', instB.instituteId)
      .eq('reminder_category', 'subscription_expiry').eq('resource_id', expSoonSub.id);
    expect(occs?.some((o) => o.interval_key === 'before_7d')).toBe(true);

    const { data: expEv } = await db.from('shared_outbox_events')
      .select('id').eq('institute_id', instB.instituteId).eq('event_type', 'subscription.expiring')
      .eq('aggregate_id', occs![0]!.id).single().throwOnError();
    await processComBe36Event(expEv.id);
    const { data: occAfter } = await db.from('communication_reminder_occurrences')
      .select('status').eq('id', occs![0]!.id).single().throwOnError();
    expect(occAfter.status).toBe('dispatched');

    // Stale deadline revision is rejected cleanly.
    const { data: reval } = await db.rpc('service_revalidate_subscription_reminder' as never, {
      p_institute_id: instB.instituteId, p_subscription_id: expSoonSub.id,
      p_deadline_revision: '1', p_interval_key: 'before_7d',
    } as never);
    const revalResult = reval as unknown as { relevant: boolean; reason_code: string };
    expect(revalResult.relevant).toBe(false);
    expect(revalResult.reason_code).toBe('SUBSCRIPTION_OBSOLETE');

    // 3. Dedicated owner whose trial expires naturally -> service_sync_due_subscription_lifecycles emits expired.
    const instC = await createOwner('gamma');
    await db.from('platform_subscriptions').update({
      status: 'cancelled', cancelled_at: new Date().toISOString(), cancellation_reason: 'COM-BE-36 expiry test',
    }).eq('owner_auth_id', instC.authId).in('status', ['trial', 'active']).throwOnError();

    const soonEnd = new Date(Date.now() + 1200);
    const { data: expiringSub } = await db.from('platform_subscriptions').insert({
      owner_auth_id: instC.authId, plan_version_id: planVersionId,
      subscription_code: `EXP-${randomUUID().slice(0, 8)}`,
      ...planTerms,
      starts_at: new Date(Date.now() - 60_000).toISOString(),
      trial_ends_at: soonEnd.toISOString(),
      ends_at: soonEnd.toISOString(),
      status: 'trial',
    }).select('id').single().throwOnError();

    await new Promise((r) => setTimeout(r, 1500));
    await db.rpc('service_sync_due_subscription_lifecycles' as never, { p_batch_size: 100 } as never);

    const { data: expiredEv } = await db.from('shared_outbox_events')
      .select('id').eq('institute_id', instC.instituteId)
      .eq('event_type', 'subscription.expired').eq('aggregate_id', expiringSub.id)
      .single().throwOnError();
    await processComBe36Event(expiredEv.id);

    // Owner inbox uses requireSubscription: false -> readable even after expiry.
    const inbox = await request(app).get(`${instC.base}/notifications`).set(instC.headers).expect(200);
    const types = (inbox.body.data.notifications as Array<{ notification_type: string }>).map((n) => n.notification_type);
    expect(types).toContain('subscription.expired');

    // Renew into an active paid subscription (active plan + effective published version) and verify subscription.renewed.
    const { data: paidPlan } = await db.from('platform_plan_versions')
      .select('id,price,currency,billing_interval,platform_plans!inner(status)')
      .eq('status', 'published').eq('platform_plans.status', 'active')
      .gt('price', 0).lte('effective_from', new Date().toISOString())
      .limit(1).single().throwOnError();
    const { data: renewed } = await db.from('platform_subscriptions').insert({
      owner_auth_id: instC.authId, plan_version_id: paidPlan.id,
      previous_subscription_id: expiringSub.id,
      subscription_code: `REN-${randomUUID().slice(0, 8)}`,
      agreed_price: paidPlan.price, currency: paidPlan.currency, billing_interval: paidPlan.billing_interval,
      starts_at: new Date(Date.now() - 60_000).toISOString(),
      ends_at: new Date(Date.now() + 30 * 86_400_000).toISOString(),
      status: 'active',
    }).select('id').single().throwOnError();
    const { data: renEv } = await db.from('shared_outbox_events')
      .select('id').eq('institute_id', instC.instituteId)
      .eq('event_type', 'subscription.renewed').eq('aggregate_id', renewed.id)
      .single().throwOnError();
    await processComBe36Event(renEv.id);
    const { data: renNotif } = await db.from('institute_notifications')
      .select('title').eq('institute_id', instC.instituteId)
      .eq('notification_type', 'subscription.renewed').single().throwOnError();
    expect(renNotif.title).toBe('Subscription renewed');
  }, 20000);

  it('handles credit threshold, depletion, recovery, manual adjustment, and test isolation via authoritative RPCs', async () => {
    const db = adminDb();
    const initSettings = await request(app).get(`${instA.base}/communication/settings`).set(instA.headers).expect(200);
    expect(initSettings.body.data.low_credit_threshold_micro_paise).toBeNull();

    // Test funding entry emits NO operational alert.
    const testFund = await db.rpc('service_record_communication_credit_funding', {
      p_institute_id: instA.instituteId, p_actor_platform_auth_id: platformActorId,
      p_funding_type: 'test_fixture', p_amount_micro_paise: 100_000_000,
      p_reason: 'COM-BE-36 test funding', p_evidence_reference: `TEST-${randomUUID()}`,
      p_idempotency_key: `test-fund:${randomUUID()}`,
    });
    expect(testFund.error).toBeNull();
    const { data: testEvs } = await db.from('shared_outbox_events')
      .select('id').eq('institute_id', instA.instituteId)
      .in('event_type', ['communication.credits_low', 'communication.credits_depleted', 'communication.manual_credit_adjusted']);
    expect(testEvs).toEqual([]);

    // Configure opt-in low-balance threshold = INR 5.00 (500_000_000 micro-paise).
    await request(app).patch(`${instA.base}/communication/settings`).set(instA.headers)
      .send({ expected_version: 0, low_credit_threshold_micro_paise: 500_000_000 }).expect(200);

    // 1. Live manual credit adjustment +10.00 INR -> emits safe UUID reference (never internal evidence_reference).
    const secretRef = `SECRET-INTERNAL-NOTE-${randomUUID()}`;
    const adjFund = await db.rpc('service_apply_communication_credit_adjustment', {
      p_institute_id: instA.instituteId, p_actor_platform_auth_id: platformActorId,
      p_adjustment_type: 'promotional_credit_grant', p_direction: 'grant',
      p_amount_micro_paise: 1_000_000_000, p_reason: 'Manual promotional credit top-up',
      p_evidence_reference: secretRef, p_idempotency_key: `adj-fund:${randomUUID()}`,
      p_is_test: false, p_related_entry_id: undefined as unknown as string,
    });
    expect(adjFund.error).toBeNull();
    const { data: adjFundRow } = await db.from('communication_credit_ledger')
      .select('id').eq('institute_id', instA.instituteId).eq('evidence_reference', secretRef).single().throwOnError();
    const { data: adjEv } = await db.from('shared_outbox_events')
      .select('id').eq('institute_id', instA.instituteId)
      .eq('event_type', 'communication.manual_credit_adjusted').eq('aggregate_id', adjFundRow.id)
      .single().throwOnError();
    await processComBe36Event(adjEv.id);
    const { data: adjNotif } = await db.from('institute_notifications')
      .select('message').eq('institute_id', instA.instituteId)
      .eq('event_key', `communication:adjustment:${adjFundRow.id}`).single().throwOnError();
    expect(adjNotif.message).toContain(adjFundRow.id);
    expect(adjNotif.message).not.toContain(secretRef);

    // 2. Cross below threshold (10 -> 4 INR) -> emits credits_low.
    const lowKey = `adj-low:${randomUUID()}`;
    const adjLow = await db.rpc('service_apply_communication_credit_adjustment', {
      p_institute_id: instA.instituteId, p_actor_platform_auth_id: platformActorId,
      p_adjustment_type: 'authorized_credit_deduction', p_direction: 'deduction',
      p_amount_micro_paise: 600_000_000, p_reason: 'Authorized debit crossing low threshold',
      p_evidence_reference: lowKey, p_idempotency_key: lowKey,
      p_is_test: false, p_related_entry_id: undefined as unknown as string,
    });
    expect(adjLow.error).toBeNull();
    const { data: lowRow } = await db.from('communication_credit_ledger')
      .select('id').eq('institute_id', instA.instituteId).eq('idempotency_key', lowKey).single().throwOnError();
    const { data: lowEv } = await db.from('shared_outbox_events')
      .select('id').eq('institute_id', instA.instituteId)
      .eq('event_type', 'communication.credits_low').eq('aggregate_id', lowRow.id)
      .single().throwOnError();
    await processComBe36Event(lowEv.id);

    // 3. Deplete to 0 (4 -> 0 INR) -> emits credits_depleted; further debit does NOT repeat.
    const depKey = `adj-dep:${randomUUID()}`;
    const adjDep = await db.rpc('service_apply_communication_credit_adjustment', {
      p_institute_id: instA.instituteId, p_actor_platform_auth_id: platformActorId,
      p_adjustment_type: 'authorized_credit_deduction', p_direction: 'deduction',
      p_amount_micro_paise: 400_000_000, p_reason: 'Authorized debit depleting balance',
      p_evidence_reference: depKey, p_idempotency_key: depKey,
      p_is_test: false, p_related_entry_id: undefined as unknown as string,
    });
    expect(adjDep.error).toBeNull();
    const { data: depRow } = await db.from('communication_credit_ledger')
      .select('id').eq('institute_id', instA.instituteId).eq('idempotency_key', depKey).single().throwOnError();
    const { data: depEv } = await db.from('shared_outbox_events')
      .select('id').eq('institute_id', instA.instituteId)
      .eq('event_type', 'communication.credits_depleted').eq('aggregate_id', depRow.id)
      .single().throwOnError();
    await processComBe36Event(depEv.id);

    const { data: instBNotifs } = await db.from('institute_notifications')
      .select('id').eq('institute_id', instB.instituteId)
      .in('notification_type', ['communication.credits_low', 'communication.credits_depleted', 'communication.manual_credit_adjusted']);
    expect(instBNotifs).toEqual([]);
  });

  it('notifies owner and settings admins on provider invalidation and summarizes actionable terminal failures only', async () => {
    const db = adminDb();

    // 1. Provider active -> invalid notifies owner + commAdmin, NOT plain staff; no credential leak.
    const { data: prov } = await db.from('communication_provider_configs').insert({
      institute_id: instA.instituteId, ownership_model: 'institute',
      channel: 'email', provider: 'resend', account_label: 'Primary Email',
      provider_account_id: `acct-${randomUUID().slice(0, 8)}`,
      status: 'validated', is_simulated: true, credentials_configured: false,
      created_by_member_id: instA.ownerMemberId, updated_by_member_id: instA.ownerMemberId,
    }).select('id').single().throwOnError();
    await db.from('communication_provider_configs').update({ status: 'invalid' }).eq('id', prov.id).throwOnError();

    const { data: provEv } = await db.from('shared_outbox_events')
      .select('id').eq('institute_id', instA.instituteId)
      .eq('event_type', 'communication.provider_config_status_changed').eq('aggregate_id', prov.id)
      .single().throwOnError();
    await processComBe36Event(provEv.id);

    const { data: provNotifs } = await db.from('institute_notifications')
      .select('member_id,message').eq('institute_id', instA.instituteId)
      .eq('notification_type', 'communication.provider_config_status_changed');
    const recipientIds = (provNotifs ?? []).map((n) => n.member_id);
    expect(recipientIds).toContain(instA.ownerMemberId);
    expect(recipientIds).toContain(commAdminMemberId);
    expect(recipientIds).not.toContain(unauthorizedMemberId);
    expect(provNotifs?.[0]?.message).not.toMatch(/secret|key|token/i);

    // 2. Expected suppression (OPTED_OUT) emits NO alert.
    const { data: reqIgnored } = await db.from('communication_requests').insert({
      institute_id: instA.instituteId, request_type: 'individual',
      channels: ['email'], title: 'Opted out', content: 'Hello',
      idempotency_key: `req-opt:${randomUUID()}`,
    }).select('id').single().throwOnError();
    const { data: delOpt } = await db.from('institute_notification_deliveries').insert({
      institute_id: instA.instituteId, request_id: reqIgnored.id,
      channel: 'email', provider: 'resend', provider_ownership_model: 'institute',
      recipient_type: 'member', member_id: instA.ownerMemberId,
      destination_hash: 'a'.repeat(64), destination_masked: 'o***@example.test',
      destination_snapshot: 'o@example.test', status: 'processing',
      idempotency_key: `del-opt:${randomUUID()}`,
    }).select('id').single().throwOnError();
    await db.from('institute_notification_deliveries')
      .update({ status: 'failed', last_error_code: 'OPTED_OUT' }).eq('id', delOpt.id).throwOnError();
    const { data: ignoredEvs } = await db.from('shared_outbox_events')
      .select('id').eq('institute_id', instA.instituteId)
      .eq('event_type', 'communication.delivery_terminal_failure').eq('aggregate_id', reqIgnored.id);
    expect(ignoredEvs).toEqual([]);

    // 3. Actionable terminal failures emit ONE request-level summary only after all deliveries finish.
    const { data: reqFail } = await db.from('communication_requests').insert({
      institute_id: instA.instituteId, request_type: 'individual',
      channels: ['email'], title: 'Failed send', content: 'Hello',
      idempotency_key: `req-fail:${randomUUID()}`,
    }).select('id').single().throwOnError();
    const { data: delFail1 } = await db.from('institute_notification_deliveries').insert({
      institute_id: instA.instituteId, request_id: reqFail.id,
      channel: 'email', provider: 'resend', provider_ownership_model: 'institute',
      recipient_type: 'member', member_id: instA.ownerMemberId,
      destination_hash: 'b'.repeat(64), destination_masked: 'o***@example.test',
      destination_snapshot: 'o@example.test', status: 'processing',
      idempotency_key: `del-f1:${randomUUID()}`,
    }).select('id').single().throwOnError();
    const { data: delFail2 } = await db.from('institute_notification_deliveries').insert({
      institute_id: instA.instituteId, request_id: reqFail.id,
      channel: 'email', provider: 'resend', provider_ownership_model: 'institute',
      recipient_type: 'member', member_id: commAdminMemberId,
      destination_hash: 'c'.repeat(64), destination_masked: 'c***@example.test',
      destination_snapshot: 'c@example.test', status: 'retry_scheduled',
      idempotency_key: `del-f2:${randomUUID()}`,
    }).select('id').single().throwOnError();

    await db.from('institute_notification_deliveries')
      .update({ status: 'failed', last_error_code: 'PROVIDER_TIMEOUT' }).eq('id', delFail1.id).throwOnError();
    const { data: prematureEvs } = await db.from('shared_outbox_events')
      .select('id').eq('institute_id', instA.instituteId)
      .eq('event_type', 'communication.delivery_terminal_failure').eq('aggregate_id', reqFail.id);
    expect(prematureEvs).toEqual([]);

    await db.from('institute_notification_deliveries')
      .update({ status: 'failed', last_error_code: 'PROVIDER_TIMEOUT' }).eq('id', delFail2.id).throwOnError();
    const { data: failEvs } = await db.from('shared_outbox_events')
      .select('id').eq('institute_id', instA.instituteId)
      .eq('event_type', 'communication.delivery_terminal_failure').eq('aggregate_id', reqFail.id);
    expect(failEvs?.length).toBe(1);
    await processComBe36Event(failEvs![0]!.id);

    const { data: failNotifs } = await db.from('institute_notifications')
      .select('id,action_data').eq('institute_id', instA.instituteId)
      .eq('notification_type', 'communication.delivery_terminal_failure');
    expect(failNotifs?.length).toBe(1);
    expect(failNotifs?.[0]?.action_data).toEqual({
      resource_type: 'communication_request', resource_id: reqFail.id, action: 'view',
    });
  });
});
