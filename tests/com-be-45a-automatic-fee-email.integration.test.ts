import { randomBytes, randomInt, randomUUID } from 'node:crypto';
import argon2 from 'argon2';
import request from 'supertest';
import { afterAll, expect, it, vi } from 'vitest';
import { createApp } from '../src/app.js';
import { adminDb } from '../src/config/db.js';
import { env } from '../src/config/env.js';
import { type ActivationNotice, createAuthService } from '../src/modules/auth/institute/index.js';
import { ResendEmailAdapter } from '../src/modules/communication/deliveries/email/resend-adapter.js';
import { DeliveryWorker } from '../src/modules/communication/deliveries/delivery-worker.js';
import { parseDeliveryWorkerConfig } from '../src/modules/communication/deliveries/config.js';
import { encryptCredentialEnvelope, loadCredentialKeyRing } from '../src/modules/communication/providers/crypto.js';
import { registerFeeCommunicationHandlers } from '../src/modules/communication/notifications/fee-communication.handler.js';
import { registerFeeInstallmentReminderHandlers } from '../src/modules/communication/reminders/fee-installment-reminders.js';
import { prepareFeeReminderEmail } from '../src/modules/communication/reminders/fee-installment-email.js';
import { ReminderHandlerRegistry, type DomainReminderHandler } from '../src/modules/communication/scheduler/reminder-registry.js';
import { CommunicationScheduler } from '../src/modules/communication/scheduler/scheduler.js';
import { CommunicationHandlerRegistry } from '../src/modules/communication/worker/handler-registry.js';
import type { ClaimedOutboxEvent } from '../src/modules/communication/worker/types.js';
import { createInstitutesRouter } from '../src/modules/institutes/index.js';
import { describeLive } from './helpers/live-supabase.js';
import { getRegistrationRefs } from './helpers/registration.js';

function localDate(offsetDays: number, timeZone = 'Asia/Kolkata'): string {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date());
  const get = (type: string) => Number(parts.find((part) => part.type === type)?.value);
  return new Date(Date.UTC(get('year'), get('month') - 1, get('day') + offsetDays)).toISOString().slice(0, 10);
}

describeLive('COM-BE-45A automatic fee reminder email positive integration', () => {
  const notices: ActivationNotice[] = [];
  const app = createApp({ institutesRouter: createInstitutesRouter({
    auth: createAuthService({ sendActivation: (notice) => { notices.push(notice); } }), rateLimitEnabled: false,
  }) });
  const db = adminDb();
  const createdInstituteIds: string[] = [];
  const createdPlanIds: string[] = [];
  const createdSubscriptionIds: string[] = [];
  const createdPriceIds: string[] = [];
  const createdProviderIds: string[] = [];
  const createdSenderIds: string[] = [];
  const createdPlatformAuthIds: string[] = [];
  const previousKeyVersion = process.env.COMMUNICATION_CREDENTIAL_KEY_VERSION;
  const previousEncryptionKey = process.env.COMMUNICATION_CREDENTIAL_ENCRYPTION_KEY;
  const previousKeys = process.env.COMMUNICATION_CREDENTIAL_PREVIOUS_KEYS;

  afterAll(async () => {
    if (createdInstituteIds.length) {
      await db.from('communication_sender_defaults').delete().in('institute_id', createdInstituteIds);
      await db.from('communication_sender_assignments').delete().in('institute_id', createdInstituteIds);
      await db.from('institutes').update({ status: 'deactivated' }).in('id', createdInstituteIds);
    }
    if (createdSenderIds.length) await db.from('communication_sender_identities').update({ activation_status: 'disabled' }).in('id', createdSenderIds);
    if (createdProviderIds.length) await db.from('communication_provider_configs').update({ status: 'disabled' }).in('id', createdProviderIds);
    if (createdSubscriptionIds.length) await db.from('platform_subscriptions')
      .update({ status: 'cancelled', cancelled_at: new Date().toISOString() }).in('id', createdSubscriptionIds);
    if (createdPlanIds.length) await db.from('platform_plans').update({ status: 'archived' }).in('id', createdPlanIds);
    if (createdPriceIds.length && createdPlatformAuthIds[0]) {
      for (const priceId of createdPriceIds) await db.rpc('service_retire_communication_price', {
        p_actor_platform_auth_id: createdPlatformAuthIds[0], p_price_id: priceId,
        p_reason: 'COM-BE-45A local synthetic integration cleanup',
      });
    }
    if (createdPlatformAuthIds.length) await db.from('platform_auth').update({ status: 'inactive' }).in('id', createdPlatformAuthIds);
    if (previousKeyVersion === undefined) delete process.env.COMMUNICATION_CREDENTIAL_KEY_VERSION;
    else process.env.COMMUNICATION_CREDENTIAL_KEY_VERSION = previousKeyVersion;
    if (previousEncryptionKey === undefined) delete process.env.COMMUNICATION_CREDENTIAL_ENCRYPTION_KEY;
    else process.env.COMMUNICATION_CREDENTIAL_ENCRYPTION_KEY = previousEncryptionKey;
    if (previousKeys === undefined) delete process.env.COMMUNICATION_CREDENTIAL_PREVIOUS_KEYS;
    else process.env.COMMUNICATION_CREDENTIAL_PREVIOUS_KEYS = previousKeys;
    (env as Record<string, unknown>).COMMUNICATION_CREDENTIAL_KEY_VERSION = previousKeyVersion;
    (env as Record<string, unknown>).COMMUNICATION_CREDENTIAL_ENCRYPTION_KEY = previousEncryptionKey;
    (env as Record<string, unknown>).COMMUNICATION_CREDENTIAL_PREVIOUS_KEYS = previousKeys;
  });

  it('prepares, claims, accepts, settles and reuses one allowance-funded automatic delivery', async () => {
    const syntheticKey = randomBytes(32).toString('hex');
    process.env.COMMUNICATION_CREDENTIAL_KEY_VERSION = 'com-be-45a-test';
    process.env.COMMUNICATION_CREDENTIAL_ENCRYPTION_KEY = syntheticKey;
    (env as Record<string, unknown>).COMMUNICATION_CREDENTIAL_KEY_VERSION = 'com-be-45a-test';
    (env as Record<string, unknown>).COMMUNICATION_CREDENTIAL_ENCRYPTION_KEY = syntheticKey;

    const email = `combe45a-${randomUUID()}@example.test`;
    await request(app).post('/v1/institutes/register').send({ first_name: 'Auto', last_name: 'Fee', email,
      phone: `+919${randomInt(100000000, 999999999)}`, institute_name: `Auto Fee ${randomUUID().slice(0, 8)}`,
      city: 'Pune', state: 'MH' }).expect(201);
    const refs = await getRegistrationRefs(email);
    createdInstituteIds.push(refs.instituteId);
    const activation = await request(app).post('/v1/institutes/activate').send({
      token: notices.find((notice) => notice.authId === refs.authId)!.token, password: 'AutomaticFeeOwner123!',
    }).expect(200);
    const accessToken = activation.body.data.access_token as string;
    const headers = { Authorization: `Bearer ${accessToken}` };
    const base = `/v1/institutes/${refs.instituteId}`;
    // Registration creates a trial for this synthetic account. Retire only that
    // fixture trial so the test can attach its purpose-built email entitlement plan.
    await db.from('platform_subscriptions').update({ status: 'cancelled', cancelled_at: new Date().toISOString(),
      cancellation_reason: 'Replaced by COM-BE-45A synthetic integration plan' })
      .eq('owner_auth_id', refs.authId).in('status', ['trial', 'active', 'past_due', 'scheduled']).throwOnError();

    const { data: platformActor } = await db.from('platform_auth').insert({
      first_name: 'COM-BE-45A test', email: `combe45a-platform-${randomUUID()}@example.test`,
      email_verified_at: new Date().toISOString(), mfa_secret_encrypted: 'synthetic-combe45a-mfa',
      mfa_enabled_at: new Date().toISOString(), password_hash: 'synthetic-combe45a-password', status: 'active',
    }).select('id').single().throwOnError();
    createdPlatformAuthIds.push(platformActor.id);

    const plan = (await db.from('platform_plans').insert({ code: `combe45a-${randomUUID().slice(0, 8)}`,
      name: 'COM-BE-45A synthetic email plan', status: 'active' }).select('id').single().throwOnError()).data;
    createdPlanIds.push(plan.id);
    const version = (await db.from('platform_plan_versions').insert({ plan_id: plan.id, version_number: 1,
      billing_interval: 'monthly', price: 100, currency: 'INR', trial_days: 0,
      effective_from: new Date(Date.now() - 60_000).toISOString(), status: 'draft', created_by: platformActor.id,
    }).select('id').single().throwOnError()).data;
    const features = (await db.from('platform_features').select('id,key,feature_type').eq('status', 'active').throwOnError()).data;
    const enabled = new Set(['communication.email.enabled', 'communication.email.managed_provider',
      'communication.email.monthly_allowance', 'communication.prepaid_credits.enabled',
      'student_portal.enabled', 'fees.enabled', 'students.limit', 'courses.limit', 'enrollments.limit', 'storage.bytes.limit']);
    await db.from('platform_plan_entitlements').insert(features.map((feature: { id: string; key: string; feature_type: string }) => ({
      plan_version_id: version.id, feature_id: feature.id, is_enabled: enabled.has(feature.key),
      limit_value: feature.key === 'communication.email.monthly_allowance' ? 1 : feature.feature_type === 'limit' ? 100 : null,
    }))).throwOnError();
    await db.from('platform_plan_versions').update({ status: 'published' }).eq('id', version.id).throwOnError();
    const subscription = (await db.rpc('service_activate_owner_subscription', {
      p_owner_auth_id: refs.authId, p_plan_version_id: version.id, p_payment_confirmed: true,
      p_payment_reference: `COMBE45A-LOCAL-NO-CHARGE-${randomUUID()}`, p_agreed_price: 100,
    }).throwOnError()).data as { id: string };
    createdSubscriptionIds.push(subscription.id);

    const providerId = randomUUID();
    const keyRing = loadCredentialKeyRing({ activeVersion: 'com-be-45a-test', activeKey: syntheticKey });
    const encrypted = encryptCredentialEnvelope({ configId: providerId, ownershipModel: 'managed', instituteId: null,
      channel: 'email', provider: 'resend' }, { api_key: 're_combe45a_synthetic_credential_1234567890' }, keyRing);
    await db.from('communication_provider_configs').insert({ id: providerId, ownership_model: 'managed', institute_id: null,
      channel: 'email', provider: 'resend', account_label: 'COM-BE-45A synthetic managed Resend',
      provider_account_id: `combe45a-${randomUUID()}`, is_simulated: false, status: 'active',
      config: { sending_domain: 'example.test' }, credentials_configured: true, credential_envelope: encrypted.envelope,
      encryption_key_version: encrypted.keyVersion, credentials_updated_at: new Date().toISOString(), version: 1,
      validated_at: new Date().toISOString(), verified_at: new Date().toISOString(), verification_mode: 'remote',
      created_by_platform_auth_id: platformActor.id, updated_by_platform_auth_id: platformActor.id,
    }).throwOnError();
    createdProviderIds.push(providerId);
    const senderId = randomUUID();
    await db.from('communication_sender_identities').insert({ id: senderId, ownership_model: 'managed', institute_id: null,
      provider_config_id: providerId, channel: 'email', provider: 'resend', identity_type: 'email_address',
      display_name: 'COM-BE-45A Fee Reminders', sender_value: 'fees@example.test', reply_to_email: null,
      is_simulated: false, verification_status: 'verified', verification_mode: 'remote', verified_at: new Date().toISOString(),
      activation_status: 'active', version: 1, created_by_platform_auth_id: platformActor.id,
      updated_by_platform_auth_id: platformActor.id,
    }).throwOnError();
    createdSenderIds.push(senderId);
    await db.from('communication_sender_assignments').insert({ institute_id: refs.instituteId,
      sender_identity_id: senderId, assigned_by_platform_auth_id: platformActor.id }).throwOnError();
    const settingsPath = `${base}/communication/settings`;
    const initialSettings = (await request(app).get(settingsPath).set(headers).expect(200)).body.data;
    const configured = await request(app).patch(settingsPath).set(headers).send({ expected_version: initialSettings.version,
      channels: { email: true }, category_channels: { fees: { email: true } }, quiet_hours: { enabled: false } }).expect(200);
    await request(app).post(`${base}/communication/providers/select`).set(headers).send({
      expected_version: configured.body.data.version, channel: 'email', provider_config_id: providerId,
    }).expect(200);
    await request(app).put(`${base}/communication/sender-identities/defaults`).set(headers).send({
      channel: 'email', provider_config_id: providerId, sender_identity_id: senderId,
    }).expect(200);
    const afterProvider = (await request(app).get(settingsPath).set(headers).expect(200)).body.data;
    await request(app).patch(`${base}/communication/events`).set(headers).send({ expected_version: afterProvider.version,
      events: { 'fees.installment_reminder_due': { enabled: true, channels: ['email'], recipients: ['student'] } },
    }).expect(200);

    const course = (await db.from('academic_courses').insert({ institute_id: refs.instituteId,
      code: `C${randomUUID().slice(0, 8)}`, name: 'Automatic Fee Course', base_fee: 2000 }).select('id').single().throwOnError()).data;
    const loginCode = `SC${randomUUID().replaceAll('-', '').slice(0, 14)}`;
    const studentAccount = (await db.from('student_auth').insert({ login_code: loginCode, status: 'active',
      password_hash: await argon2.hash('Student-password-123!'), email: `${loginCode.toLowerCase()}@example.test`,
      email_verified_at: new Date().toISOString() }).select('id').single().throwOnError()).data;
    const studentEmail = `${loginCode.toLowerCase()}@example.test`;
    const studentPassword = 'Student-password-123!';
    const student = (await db.from('students').insert({ auth_id: studentAccount.id, institute_id: refs.instituteId,
      first_name: 'Fee Student', student_code: loginCode, status: 'active', email: studentEmail,
    }).select('id').single().throwOnError()).data;
    const studentSession = (await request(app).post('/v1/auth/student/login')
      .send({ identifier: loginCode, password: studentPassword }).expect(200)).body.data.access_token as string;
    const enrollment = (await db.from('student_enrollments').insert({ institute_id: refs.instituteId,
      student_id: student.id, course_id: course.id, branch_id: refs.mainBranchId,
      enrollment_code: `E-${randomUUID().slice(0, 8)}`, status: 'active', admission_date: localDate(-30),
      admitted_by: refs.ownerMemberId, idempotency_key: randomUUID(),
    }).select('id').single().throwOnError()).data;
    await request(app).patch(`/v1/student/institutes/${refs.instituteId}/communication-preferences`)
      .set({ Authorization: `Bearer ${studentSession}` }).send({ channels: { email: true } }).expect(200);
    const agreement = (await db.from('student_fee_agreements').insert({ institute_id: refs.instituteId,
      enrollment_id: enrollment.id, base_amount: 3000, discount_amount: 0, scholarship_amount: 0,
      agreed_amount: 3000, currency: 'INR', agreed_by: refs.ownerMemberId,
    }).select('id').single().throwOnError()).data;
    const dueDate = localDate(3);
    const installments = (await db.from('student_fee_installments').insert([1, 2, 3].map((number) => ({
      institute_id: refs.instituteId, fee_agreement_id: agreement.id, installment_number: number,
      name: `Installment ${number}`, amount: 1000, due_date: dueDate, created_by: refs.ownerMemberId,
    }))).select('id').throwOnError()).data as Array<{ id: string }>;

    const price = (await db.rpc('service_create_communication_price', { p_actor_platform_auth_id: platformActor.id,
      p_channel: 'email', p_provider: 'resend', p_provider_ownership_model: 'managed', p_destination_scope: 'GLOBAL',
      p_category: 'standard', p_billable_unit: 'email_recipient', p_currency: 'INR',
      p_provider_cost_micro_units: null, p_provider_cost_currency: null, p_selling_price_micro_paise: 1000000,
      p_effective_from: new Date(Date.now() - 60_000).toISOString(), p_effective_to: null,
    }).throwOnError()).data;
    createdPriceIds.push(price.id);
    await db.rpc('service_apply_communication_credit_adjustment', {
      p_institute_id: refs.instituteId, p_actor_platform_auth_id: platformActor.id,
      p_adjustment_type: 'promotional_credit_grant', p_direction: 'grant', p_amount_micro_paise: 1000000,
      p_reason: 'Synthetic prepaid credit for COM-BE-45A integration',
      p_evidence_reference: 'local-test-only/no-payment', p_idempotency_key: `combe45a-credit-${randomUUID()}`,
      p_is_test: false,
    }).throwOnError();

    const consentPath = `${base}/students/${student.id}/communication-consent`;
    const contact = (await request(app).get(consentPath).set(headers).query({ category: 'fees', channel: 'email' }).expect(200)).body.data.contacts[0];
    const file = (await db.from('shared_files').insert({ institute_id: refs.instituteId, storage_provider: 'test-private',
      storage_key: randomUUID(), original_filename: 'fee-email-consent.pdf', mime_type: 'application/pdf', size_bytes: 64,
      visibility: 'private', status: 'available', uploaded_by_member_id: refs.ownerMemberId }).select('id').single().throwOnError()).data;
    const evidence = (await db.from('student_documents').insert({ institute_id: refs.instituteId, student_id: student.id,
      file_id: file.id, document_type: 'communication_consent', name: 'Email consent', verification_status: 'verified',
      verified_by: refs.ownerMemberId, verified_at: new Date().toISOString(), uploaded_by: refs.ownerMemberId,
    }).select('id').single().throwOnError()).data;
    await request(app).patch(consentPath).set(headers).send({ category: 'fees', channel: 'email',
      contact_ref: contact.contact_ref, action: 'consent', evidence_document_id: evidence.id }).expect(200);

    const scheduler = new CommunicationScheduler({ enabled: true, intervalMs: 60_000, batchSize: 200, leaseSeconds: 60 },
      (() => {
        const all = new ReminderHandlerRegistry();
        registerFeeInstallmentReminderHandlers(all);
        const scoped = new ReminderHandlerRegistry();
        for (const category of all.listCategories()) {
          const handler = all.get(category)!;
          const wrapped: DomainReminderHandler = {
            category: handler.category,
            listDueResources: async (input) => (await handler.listDueResources({ ...input, limit: 200 }))
              .filter((candidate) => candidate.instituteId === refs.instituteId),
            revalidate: (input) => handler.revalidate(input),
            ...(handler.recordOccurrence ? { recordOccurrence: (input) => handler.recordOccurrence!(input) } : {}),
          };
          scoped.register(wrapped);
        }
        return scoped;
      })());
    const tick = await scheduler.runTick();
    expect(tick.remindersRecorded).toBeGreaterThanOrEqual(installments.length);

    const fetchEvent = async (installmentId: string) => (await db.from('shared_outbox_events').select('*')
      .eq('institute_id', refs.instituteId).eq('event_type', 'fees.installment_reminder_due')
      .eq('aggregate_id', installmentId).order('created_at', { ascending: false }).limit(1).single().throwOnError()).data;
    const handlerRegistry = new CommunicationHandlerRegistry();
    registerFeeCommunicationHandlers(handlerRegistry);
    const dispatchEvent = async (raw: { id: string; fencing_token: number } & Record<string, unknown>) => {
      const workerId = `combe45a-outbox-${randomUUID()}`;
      const fencingToken = Number(raw.fencing_token) + 1;
      await db.from('shared_outbox_events').update({ status: 'processing', processed_at: null, locked_by: workerId,
        locked_until: new Date(Date.now() + 60_000).toISOString(), fencing_token: fencingToken }).eq('id', raw.id).throwOnError();
      const claimed = { ...raw, status: 'processing', locked_by: workerId, fencing_token: fencingToken } as unknown as ClaimedOutboxEvent;
      const resolved = handlerRegistry.resolve(claimed);
      if (resolved.kind !== 'handler') throw new Error(`Unexpected automatic fee handler resolution: ${resolved.kind}`);
      await expect(resolved.execute(claimed, { workerId, attempt: 1, signal: new AbortController().signal }))
        .resolves.toMatchObject({ kind: 'completed_atomically' });
      return claimed;
    };
    const resendFetch = vi.fn<typeof fetch>().mockImplementation(async () =>
      new Response(JSON.stringify({ id: `re_combe45a_${randomUUID()}` }), { status: 200 }));
    const deliveryWorker = new DeliveryWorker(parseDeliveryWorkerConfig({ realDispatchEnabled: true, batchSize: 20 }),
      undefined, () => new Date(), { claimInstituteId: refs.instituteId,
        resendAdapter: new ResendEmailAdapter({ fetchImpl: resendFetch, endpoint: 'https://resend.invalid/emails' }) });

    const firstInstallment = installments[0]!;
    const events = await Promise.all(installments.map(({ id }) => fetchEvent(id)));
    const firstEventIndex = events.findIndex((event: { aggregate_id: string }) => event.aggregate_id === firstInstallment.id);
    expect(firstEventIndex).toBeGreaterThanOrEqual(0);
    const firstEvent = events[firstEventIndex]!;
    const firstClaimed = await dispatchEvent(firstEvent);
    const [preparationA, preparationB] = await Promise.all([
      prepareFeeReminderEmail(firstClaimed), prepareFeeReminderEmail(firstClaimed),
    ]);
    expect(preparationA.status).toBe('prepared');
    expect(preparationB).toEqual(preparationA);
    const { data: automaticRequest } = await db.from('communication_requests').select('*')
      .eq('institute_id', refs.instituteId).eq('idempotency_key', `auto:fees.installment_reminder_due:${firstEvent.idempotency_key.slice('fee_reminder:'.length)}`)
      .single().throwOnError();
    expect(automaticRequest).toMatchObject({ request_type: 'automated', status: 'published', channels: ['email'] });
    expect((automaticRequest.audience_criteria as Record<string, unknown>).automatic_source).toMatchObject({
      event_type: 'fees.installment_reminder_due', event_id: firstEvent.id, resource_id: firstInstallment.id,
    });
    const { data: firstRecipientRows } = await db.from('communication_request_recipients').select('id,student_id,channel_summary')
      .eq('institute_id', refs.instituteId).eq('request_id', automaticRequest.id).throwOnError();
    expect(firstRecipientRows).toHaveLength(1);
    expect(firstRecipientRows[0]).toMatchObject({ student_id: student.id, channel_summary: { email: { status: 'eligible' } } });
    const { data: firstDelivery } = await db.from('institute_notification_deliveries').select('*')
      .eq('institute_id', refs.instituteId).eq('request_id', automaticRequest.id).single().throwOnError();
    expect(firstDelivery).toMatchObject({ channel: 'email', provider: 'resend', provider_ownership_model: 'managed',
      is_simulated: false, status: 'queued', price_id: price.id, price_micro_paise: 1000000,
      reserved_allowance_units: 1, reserved_credit_micro_paise: 0, reservation_status: 'reserved' });
    expect(firstDelivery.rendered_subject).toContain('Fee reminder');
    expect(String((firstDelivery.rendered_content as Record<string, unknown>).text)).toContain(new Date(`${dueDate}T00:00:00.000Z`).toLocaleDateString('en-GB', {
      day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC',
    }));

    const { data: inAppBeforeWorker } = await db.from('institute_notifications').select('id')
      .eq('institute_id', refs.instituteId).eq('student_id', student.id)
      .eq('notification_type', 'fee_installment_reminder').throwOnError();
    expect(inAppBeforeWorker.length).toBeGreaterThan(0);
    const workerResult = await deliveryWorker.runOnce();
    expect(workerResult).toMatchObject({ claimed: 1, accepted: 1 });
    expect(resendFetch).toHaveBeenCalledOnce();
    const { data: acceptedDelivery } = await db.from('institute_notification_deliveries').select('status,attempt_count,provider_message_id')
      .eq('id', firstDelivery.id).single().throwOnError();
    expect(acceptedDelivery).toMatchObject({ status: 'provider_accepted', attempt_count: 1 });
    const { data: attempt } = await db.from('communication_delivery_attempts').select('id,status')
      .eq('delivery_id', firstDelivery.id).single().throwOnError();
    expect(attempt.status).toBe('accepted');
    const reconciled = (await db.rpc('service_reconcile_managed_resend_accounting' as never, {
      p_institute_id: refs.instituteId, p_delivery_id: firstDelivery.id,
      p_evidence_kind: 'accepted_attempt', p_attempt_id: attempt.id,
    } as never).throwOnError()).data;
    expect(reconciled).toMatchObject({ status: 'settled' });
    const { data: settled } = await db.from('communication_usage_reservations').select('status,settled_units,settled_allowance_units,settled_credit_micro_paise')
      .eq('institute_id', refs.instituteId).eq('delivery_id', firstDelivery.id).single().throwOnError();
    expect(settled).toMatchObject({ status: 'settled', settled_units: 1, settled_allowance_units: 1, settled_credit_micro_paise: 0 });

    // Replaying the same source after settlement reuses request, recipient, delivery and reservation.
    const retry = await prepareFeeReminderEmail(firstClaimed);
    expect(retry).toMatchObject({ status: 'blocked', reason: 'COMMUNICATION_RESERVATION_NOT_ACTIVE' });
    const { data: replayRecipients } = await db.from('communication_request_recipients').select('id')
      .eq('request_id', automaticRequest.id).throwOnError();
    const { data: replayDeliveries } = await db.from('institute_notification_deliveries').select('id')
      .eq('request_id', automaticRequest.id).throwOnError();
    const { data: replayReservations } = await db.from('communication_usage_reservations').select('id')
      .eq('request_id', automaticRequest.id).eq('delivery_id', firstDelivery.id).throwOnError();
    expect(replayRecipients).toHaveLength(1);
    expect(replayDeliveries).toHaveLength(1);
    expect(replayReservations).toHaveLength(1);
    const replayWorker = await deliveryWorker.runOnce();
    expect(replayWorker.claimed).toBe(0);
    expect(resendFetch).toHaveBeenCalledOnce();
    const { data: notifications } = await db.from('institute_notifications').select('id')
      .eq('institute_id', refs.instituteId).eq('student_id', student.id)
      .eq('notification_type', 'fee_installment_reminder').throwOnError();
    expect(notifications).toHaveLength(inAppBeforeWorker.length);

    // The next reminder consumes the synthetic prepaid grant after the monthly
    // allowance is exhausted. A third reminder has neither funding source and
    // must remain unclaimed, so the provider adapter is never called for it.
    const secondEvent = events.find((event: { aggregate_id: string }) => event.aggregate_id === installments[1]!.id)!;
    const secondClaimed = await dispatchEvent(secondEvent);
    const secondPreparation = await prepareFeeReminderEmail(secondClaimed);
    expect(secondPreparation.status).toBe('prepared');
    const { data: secondRequest } = await db.from('communication_requests').select('id')
      .eq('institute_id', refs.instituteId).eq('idempotency_key', `auto:fees.installment_reminder_due:${secondEvent.idempotency_key.slice('fee_reminder:'.length)}`)
      .single().throwOnError();
    const { data: secondDelivery } = await db.from('institute_notification_deliveries').select('*')
      .eq('institute_id', refs.instituteId).eq('request_id', secondRequest.id).single().throwOnError();
    expect(secondDelivery).toMatchObject({ status: 'queued', reserved_allowance_units: 0,
      reserved_credit_micro_paise: 1000000, reservation_status: 'reserved' });
    expect(await deliveryWorker.runOnce()).toMatchObject({ claimed: 1, accepted: 1 });
    expect(resendFetch).toHaveBeenCalledTimes(2);
    const { data: secondAttempt } = await db.from('communication_delivery_attempts').select('id,status')
      .eq('delivery_id', secondDelivery.id).single().throwOnError();
    expect(secondAttempt.status).toBe('accepted');
    expect(await db.rpc('service_reconcile_managed_resend_accounting' as never, {
      p_institute_id: refs.instituteId, p_delivery_id: secondDelivery.id,
      p_evidence_kind: 'accepted_attempt', p_attempt_id: secondAttempt.id,
    } as never).throwOnError()).toMatchObject({ data: { status: 'settled' } });
    const { data: secondSettled } = await db.from('communication_usage_reservations').select('status,settled_units,settled_allowance_units,settled_credit_micro_paise')
      .eq('institute_id', refs.instituteId).eq('delivery_id', secondDelivery.id).single().throwOnError();
    expect(secondSettled).toMatchObject({ status: 'settled', settled_units: 1,
      settled_allowance_units: 0, settled_credit_micro_paise: 1000000 });
    const { data: secondReservation } = await db.from('communication_usage_reservations').select('id,usage_period_id')
      .eq('institute_id', refs.instituteId).eq('delivery_id', secondDelivery.id).single().throwOnError();
    const { data: settlementLedger } = await db.from('communication_credit_ledger').select('id,transaction_type,amount_micro_paise')
      .eq('institute_id', refs.instituteId).eq('reservation_id', secondReservation.id).eq('transaction_type', 'settlement').throwOnError();
    expect(settlementLedger).toEqual([{ id: expect.any(String), transaction_type: 'settlement', amount_micro_paise: 1000000 }]);
    const { data: usagePeriod } = await db.from('communication_usage_periods').select('consumed_units,reserved_units')
      .eq('institute_id', refs.instituteId).eq('id', secondReservation.usage_period_id).single().throwOnError();
    expect(usagePeriod.consumed_units).toBe(1);

    const thirdEvent = events.find((event: { aggregate_id: string }) => event.aggregate_id === installments[2]!.id)!;
    const thirdClaimed = await dispatchEvent(thirdEvent);
    expect(await prepareFeeReminderEmail(thirdClaimed)).toMatchObject({ status: 'blocked' });
    const { data: thirdRequest } = await db.from('communication_requests').select('id')
      .eq('institute_id', refs.instituteId).eq('idempotency_key', `auto:fees.installment_reminder_due:${thirdEvent.idempotency_key.slice('fee_reminder:'.length)}`)
      .single().throwOnError();
    const { data: thirdDelivery } = await db.from('institute_notification_deliveries').select('id,status,reservation_status')
      .eq('institute_id', refs.instituteId).eq('request_id', thirdRequest.id).single().throwOnError();
    // The request records the blocked preparation while leaving its generated
    // delivery unreserved. Worker claims are reservation-gated.
    expect(thirdDelivery).toMatchObject({ status: 'queued', reservation_status: null });
    const { data: thirdReservations } = await db.from('communication_usage_reservations').select('id')
      .eq('institute_id', refs.instituteId).eq('delivery_id', thirdDelivery.id).throwOnError();
    expect(thirdReservations).toHaveLength(0);
    expect(await deliveryWorker.runOnce()).toMatchObject({ claimed: 0, accepted: 0 });
    expect(resendFetch).toHaveBeenCalledTimes(2);
  }, 60_000);
});
