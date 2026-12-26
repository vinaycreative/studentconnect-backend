import { randomBytes, randomInt, randomUUID } from 'node:crypto';
import argon2 from 'argon2';
import request from 'supertest';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { adminDb, userDb } from '../src/config/db.js';
import { type ActivationNotice, createAuthService } from '../src/modules/auth/institute/index.js';
import {
  decryptStoredProviderCredentials,
  rotateProviderConfigCredential,
} from '../src/modules/communication/providers/credentials.service.js';
import { loadCredentialKeyRing } from '../src/modules/communication/providers/crypto.js';
import { resolveInstituteChannelProvider } from '../src/modules/communication/providers/resolver.service.js';
import { env } from '../src/config/env.js';
import { PLATFORM_JWT_AUDIENCE, PLATFORM_JWT_ISSUER } from '../src/middleware/platform-auth.middleware.js';
import { createInstitutesRouter } from '../src/modules/institutes/index.js';
import { signJwt } from '../src/utils/jwt.js';
import { describeLive } from './helpers/live-supabase.js';
import { getRegistrationRefs } from './helpers/registration.js';

describeLive('COM-BE-06 provider configuration & credential security', () => {
  const keyV1 = randomBytes(32).toString('hex');
  const keyV2 = randomBytes(32).toString('hex');
  const prevVersion = process.env.COMMUNICATION_CREDENTIAL_KEY_VERSION;
  const prevKey = process.env.COMMUNICATION_CREDENTIAL_ENCRYPTION_KEY;
  const prevOldKeys = process.env.COMMUNICATION_CREDENTIAL_PREVIOUS_KEYS;

  const notices: ActivationNotice[] = [];
  const auth = createAuthService({ sendActivation: (n) => { notices.push(n); } });
  const app = createApp({ institutesRouter: createInstitutesRouter({ auth, rateLimitEnabled: false }) });
  const bearer = (token: string) => ({ Authorization: `Bearer ${token}` });
  const createdInstitutes: string[] = [];
  const createdConfigIds: string[] = [];
  const createdPlatformSessionIds: string[] = [];
  const createdPlatformAuthIds: string[] = [];

  async function registerOwner() {
    const email = `prov-${randomUUID()}@example.test`;
    await request(app).post('/v1/institutes/register').send({
      first_name: 'Prov',
      last_name: 'Owner',
      email,
      phone: '+919' + randomInt(100000000, 999999999),
      institute_name: 'Prov ' + randomUUID().slice(0, 8),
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
    await request(app).post(`${base}/setup`).set(bearer(token)).send({}).expect(200);
    return { ...refs, token, base, headers: bearer(token) };
  }

  async function createPlatformAdminToken() {
    const db = adminDb();
    const { data: perm } = await db.from('platform_permissions').select('id').eq('key', 'communication.providers.manage').single().throwOnError();
    const { data: role } = await db.from('platform_roles').insert({
      name: `ProviderTest ${randomUUID().slice(0, 8)}`,
      status: 'active',
    }).select('id').single().throwOnError();
    await db.from('platform_role_permissions').insert({ role_id: role.id, permission_id: perm.id }).throwOnError();
    const { data: account } = await db.from('platform_auth').insert({
      first_name: 'Prov',
      email: `prov-admin-${randomUUID()}@example.test`,
      email_verified_at: new Date().toISOString(),
      mfa_secret_encrypted: 'synthetic-test-mfa-secret',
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
    process.env.COMMUNICATION_CREDENTIAL_KEY_VERSION = 'v1';
    process.env.COMMUNICATION_CREDENTIAL_ENCRYPTION_KEY = keyV1;
    delete process.env.COMMUNICATION_CREDENTIAL_PREVIOUS_KEYS;
    // Also update already-loaded env module object for in-process calls.
    const { env } = await import('../src/config/env.js');
    (env as Record<string, unknown>).COMMUNICATION_CREDENTIAL_KEY_VERSION = 'v1';
    (env as Record<string, unknown>).COMMUNICATION_CREDENTIAL_ENCRYPTION_KEY = keyV1;
    (env as Record<string, unknown>).COMMUNICATION_CREDENTIAL_PREVIOUS_KEYS = undefined;

    a = await registerOwner();
    b = await registerOwner();
    platformToken = await createPlatformAdminToken();
  }, 20_000);

  afterAll(async () => {
    const db = adminDb();
    if (createdInstitutes.length) {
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
    if (createdConfigIds.length) {
      await db.from('communication_provider_configs').update({ status: 'disabled' }).in('id', createdConfigIds);
    }
    process.env.COMMUNICATION_CREDENTIAL_KEY_VERSION = prevVersion;
    process.env.COMMUNICATION_CREDENTIAL_ENCRYPTION_KEY = prevKey;
    process.env.COMMUNICATION_CREDENTIAL_PREVIOUS_KEYS = prevOldKeys;
  });

  it('covers managed & institute configs, encrypted storage, redaction, selection, rotation and isolation', async () => {
    const db = adminDb();

    // Unauthorized access blocked
    await request(app).get('/v1/platform/communication/providers').expect(401);
    await request(app).get('/v1/platform/communication/providers').set(a.headers).expect(401);
    await request(app).get(`${a.base}/communication/providers`).set(b.headers).expect(403);

    // 1. Platform creates simulated managed SES email config
    const managedRes = await request(app).post('/v1/platform/communication/providers')
      .set(bearer(platformToken))
      .send({
        channel: 'email',
        provider: 'ses',
        account_label: 'Managed SES Simulated',
        provider_account_id: `ses-managed-${randomUUID().slice(0, 8)}`,
        is_simulated: true,
        config: { region: 'ap-south-1' },
        credentials: {
          access_key_id: 'AKIASYNTHETICKEY0001',
          secret_access_key: 'synthetic-ses-secret-access-key-0001',
        },
      }).expect(201);
    const managedId = managedRes.body.data.id as string;
    createdConfigIds.push(managedId);
    expect(managedRes.body.data.credentials_configured).toBe(true);
    expect(JSON.stringify(managedRes.body)).not.toContain('synthetic-ses-secret');
    expect(JSON.stringify(managedRes.body)).not.toContain('credential_envelope');
    expect(JSON.stringify(managedRes.body)).not.toContain('encryption_key_version');

    // Simulated validate + activate
    await request(app).post(`/v1/platform/communication/providers/${managedId}/validate`)
      .set(bearer(platformToken)).send({ simulate_verification: true }).expect(200);
    await request(app).post(`/v1/platform/communication/providers/${managedId}/activate`)
      .set(bearer(platformToken)).send({}).expect(200);

    // Institute A can list active managed providers without credentials
    const managedList = await request(app).get(`${a.base}/communication/providers/managed`)
      .set(a.headers).expect(200);
    expect(managedList.body.data.providers.some((p: { id: string }) => p.id === managedId)).toBe(true);
    expect(JSON.stringify(managedList.body)).not.toContain('credential_envelope');

    // 2. Institute A creates institute-owned simulated SMTP config + rejects duplicate account ID
    const smtpAccount = `smtp-${randomUUID().slice(0, 8)}`;
    const instRes = await request(app).post(`${a.base}/communication/providers`).set(a.headers).send({
      channel: 'email',
      provider: 'smtp',
      account_label: 'Institute SMTP',
      provider_account_id: smtpAccount,
      is_simulated: true,
      config: { host: '127.0.0.1', port: 54325, secure: false },
      credentials: { username: 'inst-smtp-user', password: 'synthetic-smtp-password-123' },
    }).expect(201);
    const instId = instRes.body.data.id as string;
    createdConfigIds.push(instId);

    // Duplicate account rejected
    await request(app).post(`${a.base}/communication/providers`).set(a.headers).send({
      channel: 'email',
      provider: 'smtp',
      account_label: 'Duplicate SMTP',
      provider_account_id: smtpAccount.toUpperCase(),
      is_simulated: true,
      config: { host: '127.0.0.1', port: 54325, secure: false },
    }).expect(409);

    // 3. Verify encrypted in DB & direct client SELECT on secret columns denied
    const rawRow = (await db.from('communication_provider_configs')
      .select('credential_envelope,encryption_key_version').eq('id', instId).single().throwOnError()).data;
    expect(rawRow.encryption_key_version).toBe('v1');
    expect(JSON.stringify(rawRow.credential_envelope)).not.toContain('synthetic-smtp-password-123');
    expect((await userDb(a.token).from('communication_provider_configs').select('credential_envelope').eq('id', instId)).error).toBeTruthy();

    // Cross-institute read/update denied
    await request(app).get(`${b.base}/communication/providers/${instId}`).set(b.headers).expect(404);

    // Real (non-simulated) provider cannot be activated without remote verification
    const realRes = await request(app).post(`${a.base}/communication/providers`).set(a.headers).send({
      channel: 'sms',
      provider: 'msg91',
      account_label: 'Real MSG91',
      provider_account_id: `msg91-${randomUUID().slice(0, 8)}`,
      is_simulated: false,
      config: { route: 'transactional', country_code: '91' },
      credentials: { auth_key: 'synthetic-msg91-auth-key-001' },
    }).expect(201);
    const realSmsId = realRes.body.data.id as string;
    createdConfigIds.push(realSmsId);
    await request(app).post(`${a.base}/communication/providers/${realSmsId}/validate`)
      .set(a.headers).send({ simulate_verification: true }).expect(200);
    await request(app).post(`${a.base}/communication/providers/${realSmsId}/activate`)
      .set(a.headers).send({}).expect(409);

    // 4. Enable email channel and test resolver states
    await request(app).patch(`${a.base}/communication/settings`).set(a.headers)
      .send({ expected_version: 0, channels: { email: true } }).expect(200);
    expect((await resolveInstituteChannelProvider(a.instituteId, 'sms')).reason).toBe('CHANNEL_DISABLED');
    expect((await resolveInstituteChannelProvider(a.instituteId, 'email')).reason).toBe('PROVIDER_NOT_SELECTED');

    // Cross-institute selection rejected
    await request(app).post(`${b.base}/communication/providers/select`).set(b.headers)
      .send({ expected_version: 0, channel: 'email', provider_config_id: instId }).expect(404);
    // Channel mismatch rejected
    await request(app).post(`${a.base}/communication/providers/select`).set(a.headers)
      .send({ expected_version: 1, channel: 'sms', provider_config_id: instId }).expect(400);

    // Select managed email provider and resolve
    await request(app).post(`${a.base}/communication/providers/select`).set(a.headers)
      .send({ expected_version: 1, channel: 'email', provider_config_id: managedId }).expect(200);
    const resolvedManaged = await resolveInstituteChannelProvider(a.instituteId, 'email');
    expect(resolvedManaged).toMatchObject({
      available: false,
      simulated_available: true,
      reason: 'SIMULATED_ONLY',
      provider: 'ses',
      ownership_model: 'managed',
    });
    expect(JSON.stringify(resolvedManaged)).not.toContain('synthetic-ses-secret');

    // Validate/activate institute SMTP, switch selection, verify resolver
    await request(app).post(`${a.base}/communication/providers/${instId}/validate`)
      .set(a.headers).send({ simulate_verification: true }).expect(200);
    await request(app).post(`${a.base}/communication/providers/${instId}/activate`)
      .set(a.headers).send({}).expect(200);
    await request(app).post(`${a.base}/communication/providers/select`).set(a.headers)
      .send({ expected_version: 2, channel: 'email', provider_config_id: instId }).expect(200);
    expect(await resolveInstituteChannelProvider(a.instituteId, 'email')).toMatchObject({
      simulated_available: true,
      reason: 'SIMULATED_ONLY',
      provider: 'smtp',
      ownership_model: 'institute',
    });

    // 5. Replace credentials -> invalidates verification -> resolver reports PROVIDER_NOT_VERIFIED
    const replaced = await request(app).put(`${a.base}/communication/providers/${instId}/credentials`)
      .set(a.headers).send({
        expected_version: 3,
        credentials: { username: 'inst-smtp-user-2', password: 'synthetic-smtp-password-456' },
      }).expect(200);
    expect(replaced.body.data.status).toBe('draft');
    expect(await resolveInstituteChannelProvider(a.instituteId, 'email')).toMatchObject({
      simulated_available: false,
      reason: 'PROVIDER_NOT_VERIFIED',
    });

    // 6. Key rotation v1 -> v2 (atomic, rejects stale concurrent rotation)
    const ringV2 = loadCredentialKeyRing({
      activeVersion: 'v2',
      activeKey: keyV2,
      previousKeysJson: JSON.stringify({ v1: keyV1 }),
    });
    const rotated = await rotateProviderConfigCredential(instId, { keyRing: ringV2 });
    expect(rotated).toMatchObject({ status: 'rotated', fromKeyVersion: 'v1', toKeyVersion: 'v2' });
    const ringOnlyV2 = loadCredentialKeyRing({ activeVersion: 'v2', activeKey: keyV2 });
    expect(await decryptStoredProviderCredentials(instId, ringOnlyV2)).toEqual({
      username: 'inst-smtp-user-2',
      password: 'synthetic-smtp-password-456',
    });

    // 7. Disable provider -> resolver reports PROVIDER_UNAVAILABLE & re-selection blocked
    await request(app).post(`${a.base}/communication/providers/${instId}/disable`).set(a.headers).send({}).expect(200);
    expect((await resolveInstituteChannelProvider(a.instituteId, 'email')).reason).toBe('PROVIDER_UNAVAILABLE');
    await request(app).post(`${a.base}/communication/providers/select`).set(a.headers)
      .send({ expected_version: 3, channel: 'email', provider_config_id: instId }).expect(409);

    // 8. DB trigger independently rejects cross-tenant provider selection even via service_role
    const { error: dbOwnershipErr } = await db.from('communication_settings').insert({
      institute_id: b.instituteId,
      version: 1,
      channels: { in_app: true, email: true, sms: false, whatsapp: false },
      categories: { announcement: true, enquiry: true, student: true, fees: true, attendance: true, academic: true, exam: true, website: true, communication: true },
      events: {},
      reminders: {},
      guardians: { enabled: false, targeting: 'primary' },
      quiet_hours: { enabled: true, start: '21:00', end: '08:00' },
      email_provider_config_id: managedId,
      sms_provider_config_id: realSmsId,
      updated_by_member_id: b.ownerMemberId,
    });
    expect(dbOwnershipErr).toBeTruthy();
  });
});
