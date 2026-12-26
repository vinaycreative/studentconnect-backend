import { randomBytes, randomInt, randomUUID } from 'node:crypto';
import argon2 from 'argon2';
import request from 'supertest';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { adminDb, userDb } from '../src/config/db.js';
import { env } from '../src/config/env.js';
import { PLATFORM_JWT_AUDIENCE, PLATFORM_JWT_ISSUER } from '../src/middleware/platform-auth.middleware.js';
import { type ActivationNotice, createAuthService } from '../src/modules/auth/institute/index.js';
import { resolveTemplate } from '../src/modules/communication/templates/resolver.service.js';
import { createInstitutesRouter } from '../src/modules/institutes/index.js';
import { signJwt } from '../src/utils/jwt.js';
import { describeLive } from './helpers/live-supabase.js';
import { getRegistrationRefs } from './helpers/registration.js';

describeLive('COM-BE-08 message templates & provider approvals', () => {
  const keyV1 = randomBytes(32).toString('hex');
  const notices: ActivationNotice[] = [];
  const auth = createAuthService({ sendActivation: (n) => { notices.push(n); } });
  const app = createApp({ institutesRouter: createInstitutesRouter({ auth, rateLimitEnabled: false }) });
  const bearer = (token: string) => ({ Authorization: `Bearer ${token}` });
  const createdInstitutes: string[] = [];
  const createdPlatformSessionIds: string[] = [];
  const createdPlatformAuthIds: string[] = [];

  async function registerOwner() {
    const email = `tpl-${randomUUID()}@example.test`;
    await request(app).post('/v1/institutes/register').send({
      first_name: 'Tpl',
      last_name: 'Owner',
      email,
      phone: '+919' + randomInt(100000000, 999999999),
      institute_name: 'Tpl ' + randomUUID().slice(0, 8),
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

  async function createPlatformToken() {
    const db = adminDb();
    const { data: perm } = await db.from('platform_permissions').select('id').eq('key', 'communication.templates.manage').single().throwOnError();
    const { data: role } = await db.from('platform_roles').insert({
      name: `TplTest ${randomUUID().slice(0, 8)}`,
      status: 'active',
    }).select('id').single().throwOnError();
    await db.from('platform_role_permissions').insert({ role_id: role.id, permission_id: perm.id }).throwOnError();
    const { data: account } = await db.from('platform_auth').insert({
      first_name: 'TplAdmin',
      email: `tpl-admin-${randomUUID()}@example.test`,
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
      await db.from('institutes').update({ status: 'deactivated' }).in('id', createdInstitutes);
    }
    if (createdPlatformSessionIds.length) {
      await db.from('platform_auth_sessions').delete().in('id', createdPlatformSessionIds);
    }
    if (createdPlatformAuthIds.length) {
      await db.from('platform_auth').update({ status: 'disabled' }).in('id', createdPlatformAuthIds);
    }
  });

  it('covers system catalogue, preview, customization, versioning, approvals, precedence, fallback and isolation', async () => {
    const db = adminDb();

    // Unauthorized access denied
    await request(app).get('/v1/platform/communication/templates').expect(401);
    await request(app).get('/v1/platform/communication/templates').set(a.headers).expect(401);
    await request(app).get(`${a.base}/communication/templates`).set(b.headers).expect(403);

    // 1. Retrieve seeded system templates (including SMS, WhatsApp, Hindi email, protected operational template)
    const sysList = (await request(app).get(`${a.base}/communication/templates`).set(a.headers)
      .query({ template_key: 'student.admission_confirmed', limit: 20 }).expect(200)).body.data.templates as Array<{
      id: string; channel: string; language: string; ownership_model: string;
    }>;
    const smsSystem = sysList.find((t) => t.channel === 'sms' && t.language === 'en')!;
    expect(smsSystem).toBeDefined();
    expect(sysList.some((t) => t.channel === 'email' && t.language === 'hi')).toBe(true);

    // Preview system template safely
    const preview = (await request(app).post(`${a.base}/communication/templates/${smsSystem.id}/preview`)
      .set(a.headers).send({}).expect(200)).body.data;
    expect(preview.informational_only).toBe(true);
    expect(String(preview.rendered.body)).toContain('Aarav Sharma');

    // Institute cannot edit global system template or customize protected operational template
    await request(app).patch(`${a.base}/communication/templates/${smsSystem.id}`).set(a.headers)
      .send({ expected_revision: 1, name: 'Hacked' }).expect(403);
    const protectedList = (await request(app).get(`${a.base}/communication/templates`).set(a.headers)
      .query({ template_key: 'communication.credits_low' }).expect(200)).body.data.templates;
    await request(app).post(`${a.base}/communication/templates/customize`).set(a.headers).send({
      system_template_id: protectedList[0].id,
      content: { title: 'Custom', message: 'Balance {{balance_amount}}' },
    }).expect(403);

    // 2. Customize SMS system template (rejects missing mandatory variable!)
    await request(app).post(`${a.base}/communication/templates/customize`).set(a.headers).send({
      system_template_id: smsSystem.id,
      content: { body: 'Missing student name {{course_name}}' },
    }).expect(400);

    const v1 = (await request(app).post(`${a.base}/communication/templates/customize`).set(a.headers).send({
      system_template_id: smsSystem.id,
      name: 'Alpha Admission SMS v1',
      content: { body: 'Hi {{student_name}}, welcome to {{course_name}} at {{institute_name}}!' },
    }).expect(201)).body.data;
    expect(v1.version_number).toBe(1);
    expect(v1.status).toBe('draft');

    // Provision simulated MSG91 SMS provider for institute A + second account for isolation test
    const smsProv1 = (await request(app).post(`${a.base}/communication/providers`).set(a.headers).send({
      channel: 'sms', provider: 'msg91', account_label: 'SMS 1',
      provider_account_id: `tpl-sms1-${randomUUID().slice(0, 8)}`, is_simulated: true,
      config: { route: 'transactional', country_code: '91' },
      credentials: { auth_key: 'synthetic-msg91-key-1111' },
    }).expect(201)).body.data.id as string;
    const smsProv2 = (await request(app).post(`${a.base}/communication/providers`).set(a.headers).send({
      channel: 'sms', provider: 'msg91', account_label: 'SMS 2',
      provider_account_id: `tpl-sms2-${randomUUID().slice(0, 8)}`, is_simulated: true,
      config: { route: 'transactional', country_code: '91' },
      credentials: { auth_key: 'synthetic-msg91-key-2222' },
    }).expect(201)).body.data.id as string;

    // 3. Create approval for v1 + smsProv1 -> initially not_submitted -> approve simulated
    const approval = (await request(app).post(`${a.base}/communication/templates/approvals`).set(a.headers).send({
      template_id: v1.id, provider_config_id: smsProv1, provider_template_ref: 'DLT-10001',
      provider_template_category: 'transactional', is_simulated: true,
    }).expect(201)).body.data;
    expect(approval.approval_status).toBe('not_submitted');

    await request(app).post(`${a.base}/communication/templates/approvals/${approval.id}/simulate-outcome`)
      .set(a.headers).send({ expected_version: 1, outcome: 'approved' }).expect(200);

    // 4. Activate v1 -> resolver picks institute override with SIMULATED_ONLY on smsProv1
    await request(app).post(`${a.base}/communication/templates/${v1.id}/activate`)
      .set(a.headers).send({ expected_revision: 1 }).expect(200);

    const resProv1 = await resolveTemplate({
      instituteId: a.instituteId, templateKey: 'student.admission_confirmed', channel: 'sms',
      language: 'en', providerConfigId: smsProv1, provider: 'msg91',
    });
    expect(resProv1).toMatchObject({
      available: false, simulated_available: true, reason: 'SIMULATED_ONLY',
      template_id: v1.id, ownership_model: 'institute', provider_template_ref: 'DLT-10001',
    });

    // Approval on smsProv1 does NOT authorize smsProv2!
    const resProv2 = await resolveTemplate({
      instituteId: a.instituteId, templateKey: 'student.admission_confirmed', channel: 'sms',
      language: 'en', providerConfigId: smsProv2, provider: 'msg91',
    });
    expect(resProv2.reason).toBe('APPROVAL_NOT_FOUND');

    // Activated v1 is permanently immutable (API and direct DB!) and cannot be deleted
    await request(app).patch(`${a.base}/communication/templates/${v1.id}`).set(a.headers)
      .send({ expected_revision: 2, content: { body: 'Tampered {{student_name}} {{course_name}}' } }).expect(409);
    expect((await db.from('communication_templates').update({
      content: { body: 'DB Tamper {{student_name}} {{course_name}}' },
    }).eq('id', v1.id)).error).toBeTruthy();
    expect((await db.from('communication_templates').delete().eq('id', v1.id)).error).toBeTruthy();

    // 5. Create v2 and activate -> previous v1 approval is NOT inherited!
    const v2 = (await request(app).post(`${a.base}/communication/templates/${v1.id}/versions`).set(a.headers).send({
      content: { body: 'Updated {{student_name}}, enrolled in {{course_name}}!' },
    }).expect(201)).body.data;
    expect(v2.version_number).toBe(2);
    await request(app).post(`${a.base}/communication/templates/${v2.id}/activate`)
      .set(a.headers).send({ expected_revision: 1 }).expect(200);

    const resV2 = await resolveTemplate({
      instituteId: a.instituteId, templateKey: 'student.admission_confirmed', channel: 'sms',
      language: 'en', providerConfigId: smsProv1, provider: 'msg91',
    });
    expect(resV2).toMatchObject({ template_id: v2.id, version_number: 2, reason: 'APPROVAL_NOT_FOUND' });

    // Cross-institute access blocked (HTTP + RLS)
    await request(app).get(`${b.base}/communication/templates/${v1.id}`).set(b.headers).expect(404);
    expect((await userDb(b.token).from('communication_templates').select('id').eq('id', v1.id)).data).toEqual([]);

    // 6. Language fallback (request 'mr' falls back to active system 'en' email template without approval requirement)
    const fallback = await resolveTemplate({
      instituteId: a.instituteId, templateKey: 'student.admission_confirmed', channel: 'email',
      language: 'mr', provider: 'ses', allowLanguageFallback: true,
    });
    expect(fallback).toMatchObject({ available: true, language_fallback_used: true, language: 'en', reason: 'RESOLVED' });

    // Exact Hindi email template resolves without fallback
    const hindi = await resolveTemplate({
      instituteId: a.instituteId, templateKey: 'student.admission_confirmed', channel: 'email',
      language: 'hi', provider: 'ses',
    });
    expect(hindi).toMatchObject({ available: true, language_fallback_used: false, language: 'hi', reason: 'RESOLVED' });

    // 7. Restore system default disables institute override
    const restored = (await request(app).post(`${a.base}/communication/templates/restore-default`).set(a.headers)
      .send({ template_key: 'student.admission_confirmed', channel: 'sms', language: 'en' }).expect(200)).body.data;
    expect(restored.disabled_override_count).toBe(1);
    const afterRestore = await resolveTemplate({
      instituteId: a.instituteId, templateKey: 'student.admission_confirmed', channel: 'sms',
      language: 'en', providerConfigId: smsProv1, provider: 'msg91',
    });
    expect(afterRestore.ownership_model).toBe('system');

    // Platform can list system templates cleanly
    expect((await request(app).get('/v1/platform/communication/templates').set(bearer(platformToken)).expect(200))
      .body.data.templates.length).toBeGreaterThan(20);
  });
});
