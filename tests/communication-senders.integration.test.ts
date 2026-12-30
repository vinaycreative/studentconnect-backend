import { randomBytes, randomInt, randomUUID } from 'node:crypto';
import argon2 from 'argon2';
import request from 'supertest';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { adminDb, userDb } from '../src/config/db.js';
import { env } from '../src/config/env.js';
import { PLATFORM_JWT_AUDIENCE, PLATFORM_JWT_ISSUER } from '../src/middleware/platform-auth.middleware.js';
import { type ActivationNotice, createAuthService } from '../src/modules/auth/institute/index.js';
import { resolveSenderIdentity } from '../src/modules/communication/senders/resolver.service.js';
import { createInstitutesRouter } from '../src/modules/institutes/index.js';
import { signJwt } from '../src/utils/jwt.js';
import { describeLive } from './helpers/live-supabase.js';
import { getRegistrationRefs } from './helpers/registration.js';

describeLive('COM-BE-07 sender identity management', () => {
  const keyV1 = randomBytes(32).toString('hex');
  const notices: ActivationNotice[] = [];
  const auth = createAuthService({ sendActivation: (n) => { notices.push(n); } });
  const app = createApp({ institutesRouter: createInstitutesRouter({ auth, rateLimitEnabled: false }) });
  const bearer = (token: string) => ({ Authorization: `Bearer ${token}` });
  const createdInstitutes: string[] = [];
  const createdManagedProviderConfigIds: string[] = [];
  const createdPlatformSessionIds: string[] = [];
  const createdPlatformAuthIds: string[] = [];
  const createdPlatformRoleIds: string[] = [];

  async function registerOwner() {
    const email = `snd-${randomUUID()}@example.test`;
    await request(app).post('/v1/institutes/register').send({
      first_name: 'Sender',
      last_name: 'Owner',
      email,
      phone: '+919' + randomInt(100000000, 999999999),
      institute_name: 'Sender ' + randomUUID().slice(0, 8),
      city: 'Pune',
      state: 'MH',
    }).expect(201);
    const refs = await getRegistrationRefs(email);
    createdInstitutes.push(refs.instituteId);
    const activation = await request(app).post('/v1/institutes/activate').send({
      token: notices.find((n) => n.authId === refs.authId)!.token,
      password: 'OwnerPassword123!',
    }).expect(200);
    const token = activation.body.data.access_token as string;
    const base = `/v1/institutes/${refs.instituteId}`;
    return { ...refs, token, base, headers: bearer(token) };
  }

  async function createPlatformToken() {
    const db = adminDb();
    const { data: perm } = await db.from('platform_permissions').select('id').eq('key', 'communication.providers.manage').single().throwOnError();
    const { data: role } = await db.from('platform_roles').insert({
      name: `SenderTest ${randomUUID().slice(0, 8)}`,
      status: 'active',
    }).select('id').single().throwOnError();
    createdPlatformRoleIds.push(role.id);
    await db.from('platform_role_permissions').insert({ role_id: role.id, permission_id: perm.id }).throwOnError();
    const { data: account } = await db.from('platform_auth').insert({
      first_name: 'SenderAdmin',
      email: `snd-admin-${randomUUID()}@example.test`,
      email_verified_at: new Date().toISOString(),
      mfa_secret_encrypted: 'synthetic-test-mfa',
      mfa_enabled_at: new Date().toISOString(),
      password_hash: await argon2.hash('PlatformPass123!'),
      status: 'active',
    }).select('id').single().throwOnError();
    createdPlatformAuthIds.push(account.id);
    await db.from('platform_auth_roles').insert({ auth_id: account.id, role_id: role.id }).throwOnError();
    const { data: session } = await db.from('platform_auth_sessions').insert({
      auth_id: account.id,
      refresh_token_hash: randomBytes(32).toString('hex'),
      expires_at: new Date(Date.now() + 3600_000).toISOString(),
    }).select('id').single().throwOnError();
    createdPlatformSessionIds.push(session.id);
    const now = Math.floor(Date.now() / 1000);
    return signJwt({
      sub: account.id,
      role: 'authenticated',
      aud: PLATFORM_JWT_AUDIENCE,
      iss: PLATFORM_JWT_ISSUER,
      session_id: session.id,
      iat: now,
      exp: now + 900,
      app_metadata: { actor_type: 'platform' },
    }, env.SUPABASE_JWT_SECRET!);
  }

  let a: Awaited<ReturnType<typeof registerOwner>>;
  let b: Awaited<ReturnType<typeof registerOwner>>;
  let platformToken: string;

  beforeAll(async () => {
    (env as Record<string, unknown>).COMMUNICATION_CREDENTIAL_KEY_VERSION = 'v1';
    (env as Record<string, unknown>).COMMUNICATION_CREDENTIAL_ENCRYPTION_KEY = keyV1;
    (env as Record<string, unknown>).COMMUNICATION_CREDENTIAL_PREVIOUS_KEYS = undefined;
    a = await registerOwner();
    b = await registerOwner();
    platformToken = await createPlatformToken();
  }, 20_000);

  afterAll(async () => {
    const db = adminDb();
    if (createdInstitutes.length) {
      await db.from('communication_sender_defaults').delete().in('institute_id', createdInstitutes);
      await db.from('communication_sender_assignments').delete().in('institute_id', createdInstitutes);
      await db.from('communication_settings').update({
        email_provider_config_id: null,
        sms_provider_config_id: null,
        whatsapp_provider_config_id: null,
      }).in('institute_id', createdInstitutes);
      await db.from('institutes').update({ status: 'deactivated' }).in('id', createdInstitutes);
    }
    if (createdPlatformSessionIds.length) {
      await db.from('platform_auth_sessions').delete().in('id', createdPlatformSessionIds);
    }
    if (createdPlatformAuthIds.length) {
      await db.from('platform_auth').update({ status: 'disabled' }).in('id', createdPlatformAuthIds);
    }
    if (createdManagedProviderConfigIds.length) {
      await db.from('communication_provider_configs').update({ status: 'disabled' }).in('id', createdManagedProviderConfigIds);
    }
  });

  it('covers managed assignments, institute senders, lifecycle invalidation, defaults, resolver and isolation', async () => {
    const db = adminDb();

    // 1. Provision simulated managed SES provider + simulated institute SMTP provider + SMS + WhatsApp
    const managedProv = (await request(app).post('/v1/platform/communication/providers')
      .set(bearer(platformToken)).send({
        channel: 'email', provider: 'ses', account_label: 'Managed SES',
        provider_account_id: `ses-snd-${randomUUID().slice(0, 8)}`, is_simulated: true,
        config: { region: 'ap-south-1' },
        credentials: { access_key_id: 'AKIASYNTHETICSND0001', secret_access_key: 'synthetic-ses-secret-snd-0001' },
      }).expect(201)).body.data.id as string;
    createdManagedProviderConfigIds.push(managedProv);
    await request(app).post(`/v1/platform/communication/providers/${managedProv}/validate`).set(bearer(platformToken)).send({ simulate_verification: true }).expect(200);
    await request(app).post(`/v1/platform/communication/providers/${managedProv}/activate`).set(bearer(platformToken)).send({}).expect(200);

    const instEmailProv = (await request(app).post(`${a.base}/communication/providers`).set(a.headers).send({
      channel: 'email', provider: 'smtp', account_label: 'Inst SMTP',
      provider_account_id: `smtp-snd-${randomUUID().slice(0, 8)}`, is_simulated: true,
      config: { host: '127.0.0.1', port: 54325, secure: false },
      credentials: { username: 'user', password: 'synthetic-password-123' },
    }).expect(201)).body.data.id as string;
    await request(app).post(`${a.base}/communication/providers/${instEmailProv}/validate`).set(a.headers).send({ simulate_verification: true }).expect(200);
    await request(app).post(`${a.base}/communication/providers/${instEmailProv}/activate`).set(a.headers).send({}).expect(200);

    const smsProv = (await request(app).post(`${a.base}/communication/providers`).set(a.headers).send({
      channel: 'sms', provider: 'msg91', account_label: 'Inst SMS',
      provider_account_id: `sms-snd-${randomUUID().slice(0, 8)}`, is_simulated: true,
      config: { route: 'transactional', country_code: '91' },
      credentials: { auth_key: 'synthetic-msg91-key-1234' },
    }).expect(201)).body.data.id as string;

    const waProv = (await request(app).post(`${a.base}/communication/providers`).set(a.headers).send({
      channel: 'whatsapp', provider: 'meta_cloud', account_label: 'Inst WA',
      provider_account_id: `wa-snd-${randomUUID().slice(0, 8)}`, is_simulated: true,
      config: { waba_id: '1234567890' },
      credentials: { access_token: 'synthetic-meta-wa-token-12345' },
    }).expect(201)).body.data.id as string;

    // Enable email & select instEmailProv
    await request(app).patch(`${a.base}/communication/settings`).set(a.headers)
      .send({ expected_version: 0, channels: { email: true } }).expect(200);
    await request(app).post(`${a.base}/communication/providers/select`).set(a.headers)
      .send({ expected_version: 1, channel: 'email', provider_config_id: instEmailProv }).expect(200);

    // 2. Unauthorized platform & cross-institute access blocked
    await request(app).get('/v1/platform/communication/sender-identities').expect(401);
    await request(app).get('/v1/platform/communication/sender-identities').set(a.headers).expect(401);
    await request(app).get(`${a.base}/communication/sender-identities`).set(b.headers).expect(403);

    // 3. Create managed email sender; NOT visible to institute A until explicitly assigned
    const managedSender = (await request(app).post('/v1/platform/communication/sender-identities')
      .set(bearer(platformToken)).send({
        provider_config_id: managedProv,
        identity_type: 'email_address',
        display_name: 'StudentConnect Alerts',
        sender_value: `alerts-${randomUUID().slice(0, 6)}@studentconnect.local`,
        is_simulated: true,
      }).expect(201)).body.data;
    expect(managedSender.verification_status).toBe('unverified');
    expect(managedSender.activation_status).toBe('inactive');

    expect((await resolveSenderIdentity({
      instituteId: a.instituteId, channel: 'email', providerConfigId: managedProv, senderIdentityId: managedSender.id,
    })).reason).toBe('SENDER_NOT_AUTHORIZED');

    // Assign managed sender to institute A only (institute B still unauthorized!)
    await request(app).post(`/v1/platform/communication/sender-identities/${managedSender.id}/assignments`)
      .set(bearer(platformToken)).send({ institute_id: a.instituteId }).expect(201);
    expect((await request(app).get(`${a.base}/communication/sender-identities/available`).set(a.headers).expect(200))
      .body.data.sender_identities.some((s: { id: string }) => s.id === managedSender.id)).toBe(true);
    expect((await request(app).get(`${b.base}/communication/sender-identities/available`).set(b.headers).expect(200))
      .body.data.sender_identities.some((s: { id: string }) => s.id === managedSender.id)).toBe(false);

    // 4. Create synthetic email, SMS & WhatsApp institute senders
    const emailSender = (await request(app).post(`${a.base}/communication/sender-identities`).set(a.headers).send({
      provider_config_id: instEmailProv,
      identity_type: 'email_address',
      display_name: 'Alpha Coaching',
      sender_value: `info-${randomUUID().slice(0, 6)}@alpha.edu`,
      reply_to_email: 'help@alpha.edu',
      is_simulated: true,
    }).expect(201)).body.data;
    expect(emailSender.verification_status).toBe('unverified');

    // Duplicate identity prevented
    await request(app).post(`${a.base}/communication/sender-identities`).set(a.headers).send({
      provider_config_id: instEmailProv,
      identity_type: 'email_address',
      display_name: 'Duplicate',
      sender_value: emailSender.sender_value.toUpperCase(),
      is_simulated: true,
    }).expect(409);

    // Cross-institute provider reference rejected
    await request(app).post(`${b.base}/communication/sender-identities`).set(b.headers).send({
      provider_config_id: instEmailProv,
      identity_type: 'email_address',
      display_name: 'Steal Provider',
      sender_value: 'steal@evil.test',
      is_simulated: true,
    }).expect(404);

    // SMS + WhatsApp creation
    await request(app).post(`${a.base}/communication/sender-identities`).set(a.headers).send({
      provider_config_id: smsProv, identity_type: 'sms_sender_id', display_name: 'Alpha SMS',
      sender_value: 'ALPHAC', metadata: { dlt_entity_id: '1201159000000' }, is_simulated: true,
    }).expect(201);
    await request(app).post(`${a.base}/communication/sender-identities`).set(a.headers).send({
      provider_config_id: waProv, identity_type: 'whatsapp_phone', display_name: 'Alpha WA',
      sender_value: '+919876543210', provider_identity_ref: '109876543210',
      metadata: { waba_id: '1234567890' }, is_simulated: true,
    }).expect(201);

    // Direct update cannot bypass verification; cannot activate before verification
    await request(app).patch(`${a.base}/communication/sender-identities/${emailSender.id}`).set(a.headers)
      .send({ expected_version: 1, verification_status: 'verified' }).expect(400);
    await request(app).post(`${a.base}/communication/sender-identities/${emailSender.id}/activate`).set(a.headers)
      .send({}).expect(409);

    // Resolver returns SENDER_NOT_SELECTED before default set
    expect((await resolveSenderIdentity({ instituteId: a.instituteId, channel: 'email' })).reason).toBe('SENDER_NOT_SELECTED');

    // 5. Simulated verification -> activate -> set default -> resolve
    const verified = (await request(app).post(`${a.base}/communication/sender-identities/${emailSender.id}/simulate-verification`)
      .set(a.headers).send({ expected_version: 1, outcome: 'verified' }).expect(200)).body.data;
    expect(verified.verification_status).toBe('verified');
    expect(verified.verification_mode).toBe('simulated');

    await request(app).post(`${a.base}/communication/sender-identities/${emailSender.id}/activate`)
      .set(a.headers).send({}).expect(200);
    await request(app).put(`${a.base}/communication/sender-identities/defaults`).set(a.headers)
      .send({ channel: 'email', provider_config_id: instEmailProv, sender_identity_id: emailSender.id }).expect(200);

    const resolved = await resolveSenderIdentity({ instituteId: a.instituteId, channel: 'email' });
    expect(resolved).toMatchObject({
      available: false,
      simulated_available: true,
      reason: 'SIMULATED_ONLY',
      sender_identity_id: emailSender.id,
      display_name: 'Alpha Coaching',
    });

    // Cross-institute read denied + RLS check
    await request(app).get(`${b.base}/communication/sender-identities/${emailSender.id}`).set(b.headers).expect(404);
    expect((await userDb(b.token).from('communication_sender_identities').select('id').eq('id', emailSender.id)).data).toEqual([]);

    // Mismatched provider/channel resolution rejected cleanly
    expect((await resolveSenderIdentity({
      instituteId: a.instituteId, channel: 'sms', providerConfigId: smsProv, senderIdentityId: emailSender.id,
    })).reason).toBe('CHANNEL_MISMATCH');
    expect((await resolveSenderIdentity({
      instituteId: a.instituteId, channel: 'email', providerConfigId: managedProv, senderIdentityId: emailSender.id,
    })).reason).toBe('PROVIDER_MISMATCH');

    // 6. Changing verification-sensitive sender_value invalidates approval and deactivates!
    const changed = (await request(app).patch(`${a.base}/communication/sender-identities/${emailSender.id}`).set(a.headers)
      .send({ expected_version: 3, sender_value: `changed-${randomUUID().slice(0, 6)}@alpha.edu` }).expect(200)).body.data;
    expect(changed.verification_status).toBe('unverified');
    expect(changed.verification_mode).toBeNull();
    expect(changed.activation_status).toBe('inactive');
    expect((await resolveSenderIdentity({ instituteId: a.instituteId, channel: 'email' })).reason).toBe('SENDER_NOT_VERIFIED');

    // 7. Disable sender -> resolver reports SENDER_DISABLED
    await request(app).post(`${a.base}/communication/sender-identities/${emailSender.id}/disable`)
      .set(a.headers).send({}).expect(200);
    expect((await resolveSenderIdentity({ instituteId: a.instituteId, channel: 'email' })).reason).toBe('SENDER_DISABLED');

    // Direct DB write denied to authenticated users
    expect((await userDb(a.token).from('communication_sender_defaults').insert({
      institute_id: a.instituteId, channel: 'email', provider_config_id: instEmailProv,
      sender_identity_id: emailSender.id, updated_by_member_id: a.ownerMemberId,
    })).error).toBeTruthy();

    // Direct DB trigger rejects simulated=false on simulated provider
    const { error: simErr } = await db.from('communication_sender_identities').insert({
      ownership_model: 'institute', institute_id: a.instituteId, provider_config_id: instEmailProv,
      channel: 'email', provider: 'smtp', identity_type: 'email_address', display_name: 'Fake Real',
      sender_value: 'real@alpha.edu', is_simulated: false, created_by_member_id: a.ownerMemberId, updated_by_member_id: a.ownerMemberId,
    });
    expect(simErr).toBeTruthy();
  });
});
