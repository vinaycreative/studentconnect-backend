import { randomInt, randomUUID } from 'node:crypto';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { adminDb } from '../src/config/db.js';
import { env } from '../src/config/env.js';
import { createAuthService, type ActivationNotice } from '../src/modules/auth/institute/index.js';
import { createInstitutesRouter } from '../src/modules/institutes/index.js';
import { getRegistrationRefs } from './helpers/registration.js';

const live = Boolean(
  env.SUPABASE_URL &&
    env.SUPABASE_PUBLISHABLE_KEY &&
    (env.SUPABASE_SECRET_KEY || env.SUPABASE_SERVICE_ROLE_KEY) &&
    env.SUPABASE_JWT_SECRET,
);
const describeLive = live ? describe : describe.skip;

const upsertOverride = async (params: {
  subscriptionId: string;
  ownerAuthId: string;
  featureKey: string;
  isEnabled: boolean;
  limitValue: number | null;
  actorId: string;
}) => {
  const { data: feature, error: fErr } = await adminDb()
    .from('platform_features')
    .select('id')
    .eq('key', params.featureKey)
    .single();
  if (fErr || !feature) throw fErr ?? new Error(`Feature missing: ${params.featureKey}`);

  const { error } = await adminDb().from('platform_subscription_overrides').upsert(
    {
      subscription_id: params.subscriptionId,
      owner_auth_id: params.ownerAuthId,
      feature_id: feature.id,
      is_enabled: params.isEnabled,
      limit_value: params.limitValue,
      reason: `SUB-BE-09 fixture override for ${params.featureKey}`,
      created_by: params.actorId,
    },
    { onConflict: 'subscription_id,feature_id' },
  );
  if (error) throw error;
};

describeLive('SUB-BE-09 communication resource quotas (local Supabase)', () => {
  it('configures approved template and sender limits across all four published plans', async () => {
    const expected: Record<string, Record<string, number | null>> = {
      trial: { 'communication.templates.limit': 5, 'communication.senders.limit': 5 },
      starter: { 'communication.templates.limit': null, 'communication.senders.limit': null },
      growth: { 'communication.templates.limit': null, 'communication.senders.limit': null },
      professional: { 'communication.templates.limit': null, 'communication.senders.limit': null },
    };

    const { data: plans, error: pErr } = await adminDb()
      .from('platform_plans')
      .select('id, code')
      .in('code', Object.keys(expected));
    if (pErr || !plans) throw pErr ?? new Error('Plans query failed');

    for (const [planCode, limits] of Object.entries(expected)) {
      const plan = plans.find((p) => p.code === planCode);
      expect(plan).toBeDefined();

      const { data: version, error: vErr } = await adminDb()
        .from('platform_plan_versions')
        .select('id, billing_interval, status, trial_days, price')
        .eq('plan_id', plan!.id)
        .eq('billing_interval', 'annual')
        .eq('status', 'published')
        .order('version_number', { ascending: false })
        .limit(1)
        .single();
      if (vErr || !version) throw vErr ?? new Error(`Published version missing for ${planCode}`);

      const { data: ents, error: eErr } = await adminDb()
        .from('platform_plan_entitlements')
        .select('is_enabled, limit_value, platform_features!inner(key, entitlement_scope, feature_type)')
        .eq('plan_version_id', version.id);
      if (eErr || !ents) throw eErr ?? new Error(`Entitlements missing for ${planCode}`);

      for (const [key, value] of Object.entries(limits)) {
        const match = ents.find((row) => {
          const f = row.platform_features as unknown as { key: string };
          return f.key === key;
        });
        expect(match, `${planCode} missing ${key}`).toBeDefined();
        expect(match!.is_enabled).toBe(true);
        expect(match!.limit_value).toBe(value);
        const feat = match!.platform_features as unknown as {
          entitlement_scope: string;
          feature_type: string;
        };
        expect(feat.entitlement_scope).toBe('institute');
        expect(feat.feature_type).toBe('limit');
      }
    }
  });

  it('enforces logical template and sender quotas atomically under concurrency and reports accurate usage', async () => {
    const notices: ActivationNotice[] = [];
    const app = createApp({
      institutesRouter: createInstitutesRouter({
        auth: createAuthService({
          sendActivation: (notice) => {
            notices.push(notice);
          },
        }),
        rateLimitEnabled: false,
      }),
    });

    const suffix = randomUUID().slice(0, 8);
    const email = `sub-be-09.${suffix}@example.com`;
    await request(app)
      .post('/v1/institutes/register')
      .send({
        first_name: 'Comm',
        last_name: 'Owner',
        email,
        phone: `+91${randomInt(10_000_000, 99_999_999)}`,
        institute_name: `Comm Institute ${suffix}`,
        city: 'Pune',
        state: 'MH',
      })
      .expect(201);

    const refs = await getRegistrationRefs(email);
    const notice = notices.find((item) => item.email === email);
    if (!notice) throw new Error('Missing activation notice');

    const activation = await request(app)
      .post('/v1/institutes/activate')
      .send({ token: notice.token, password: 'OwnerPassword123!' })
      .expect(200);
    const token = activation.body.data.access_token as string;

    const [{ data: trial, error: trialErr }, { data: actor, error: actorErr }] = await Promise.all([
      adminDb()
        .from('platform_subscriptions')
        .select('id')
        .eq('owner_auth_id', refs.authId)
        .eq('status', 'trial')
        .single(),
      adminDb().from('platform_auth').select('id').limit(1).single(),
    ]);
    if (trialErr || !trial) throw trialErr ?? new Error('Trial missing');
    if (actorErr || !actor) throw actorErr ?? new Error('Platform actor missing');

    // Override both limits to 2 for isolated boundary testing
    await Promise.all([
      upsertOverride({
        subscriptionId: trial.id,
        ownerAuthId: refs.authId,
        featureKey: 'communication.templates.limit',
        isEnabled: true,
        limitValue: 2,
        actorId: actor.id,
      }),
      upsertOverride({
        subscriptionId: trial.id,
        ownerAuthId: refs.authId,
        featureKey: 'communication.senders.limit',
        isEnabled: true,
        limitValue: 2,
        actorId: actor.id,
      }),
    ]);

    // ---------------------------------------------------------------------
    // 1. Communication templates: versioning exempt, concurrency safe
    // ---------------------------------------------------------------------
    const tplBase = {
      ownership_model: 'institute' as const,
      institute_id: refs.instituteId,
      category: 'announcement',
      channel: 'in_app',
      language: 'en',
      content: { title: 'Hello', body: 'World' },
      created_by_member_id: refs.ownerMemberId,
      updated_by_member_id: refs.ownerMemberId,
    };

    const { error: t1Err } = await adminDb()
      .from('communication_templates')
      .insert({ ...tplBase, template_key: `tpl.one.${suffix}`, name: 'Template 1', version_number: 1, status: 'active', activated_at: new Date().toISOString() });
    expect(t1Err).toBeNull();

    // New version of the SAME logical template must NOT consume extra quota
    const { error: t1v2Err } = await adminDb()
      .from('communication_templates')
      .insert({ ...tplBase, template_key: `tpl.one.${suffix}`, name: 'Template 1 v2', version_number: 2, status: 'draft' });
    expect(t1v2Err).toBeNull();

    // Race 2 DIFFERENT logical templates for the 1 remaining slot -> exactly 1 succeeds
    const [tRaceA, tRaceB] = await Promise.all([
      adminDb()
        .from('communication_templates')
        .insert({ ...tplBase, template_key: `tpl.race.a.${suffix}`, name: 'Race A', version_number: 1, status: 'draft' }),
      adminDb()
        .from('communication_templates')
        .insert({ ...tplBase, template_key: `tpl.race.b.${suffix}`, name: 'Race B', version_number: 1, status: 'draft' }),
    ]);
    expect([tRaceA.error, tRaceB.error].filter(Boolean)).toHaveLength(1);
    expect([tRaceA.error, tRaceB.error].find(Boolean)!.message).toContain(
      'ENTITLEMENT_LIMIT_EXCEEDED',
    );

    // ---------------------------------------------------------------------
    // 2. Communication senders: simulated institute provider, concurrency safe
    // ---------------------------------------------------------------------
    const { data: simProvider, error: provErr } = await adminDb()
      .from('communication_provider_configs')
      .insert({
        ownership_model: 'institute',
        institute_id: refs.instituteId,
        channel: 'email',
        provider: 'ses',
        account_label: `Simulated SES ${suffix}`,
        provider_account_id: `sim-ses-${suffix}`,
        config: {},
        is_simulated: true,
        status: 'draft',
        created_by_member_id: refs.ownerMemberId,
        updated_by_member_id: refs.ownerMemberId,
      })
      .select('id')
      .single();
    if (provErr || !simProvider) throw provErr ?? new Error('Simulated provider insert failed');

    const senderBase = {
      ownership_model: 'institute' as const,
      institute_id: refs.instituteId,
      provider_config_id: simProvider.id,
      channel: 'email',
      provider: 'ses',
      identity_type: 'email_address',
      is_simulated: true,
      verification_status: 'unverified',
      activation_status: 'inactive',
      created_by_member_id: refs.ownerMemberId,
      updated_by_member_id: refs.ownerMemberId,
    };

    const { data: s1, error: s1Err } = await adminDb()
      .from('communication_sender_identities')
      .insert({ ...senderBase, display_name: 'Sender 1', sender_value: `s1.${suffix}@example.com` })
      .select('id')
      .single();
    expect(s1Err).toBeNull();

    // Verification status update must NOT consume extra sender capacity
    const { error: verifyErr } = await adminDb()
      .from('communication_sender_identities')
      .update({
        verification_status: 'verified',
        verification_mode: 'simulated',
        verified_at: new Date().toISOString(),
        activation_status: 'active',
      })
      .eq('id', s1!.id);
    expect(verifyErr).toBeNull();

    // Race 2 sender creations for the 1 remaining slot -> exactly 1 succeeds
    const [sRaceA, sRaceB] = await Promise.all([
      adminDb()
        .from('communication_sender_identities')
        .insert({ ...senderBase, display_name: 'Sender A', sender_value: `sa.${suffix}@example.com` }),
      adminDb()
        .from('communication_sender_identities')
        .insert({ ...senderBase, display_name: 'Sender B', sender_value: `sb.${suffix}@example.com` }),
    ]);
    expect([sRaceA.error, sRaceB.error].filter(Boolean)).toHaveLength(1);
    expect([sRaceA.error, sRaceB.error].find(Boolean)!.message).toContain(
      'ENTITLEMENT_LIMIT_EXCEEDED',
    );

    // ---------------------------------------------------------------------
    // 3. Usage APIs report exact deduplicated counts
    // ---------------------------------------------------------------------
    const instUsage = await request(app)
      .get(`/v1/institutes/${refs.instituteId}/usage`)
      .set('Authorization', `Bearer ${token}`)
      .expect(200);
    const limits = instUsage.body.data.limits as Array<Record<string, unknown>>;

    expect(limits).toContainEqual(
      expect.objectContaining({
        feature_key: 'communication.templates.limit',
        used: 2, // 3 rows across 2 logical templates!
        limit_value: 2,
        remaining: 0,
        exceeded: false,
        tracked: true,
      }),
    );
    expect(limits).toContainEqual(
      expect.objectContaining({
        feature_key: 'communication.senders.limit',
        used: 2,
        limit_value: 2,
        remaining: 0,
        exceeded: false,
        tracked: true,
      }),
    );

    const ownerUsage = await request(app)
      .get('/v1/subscriptions/usage')
      .set('Authorization', `Bearer ${token}`)
      .expect(200);
    expect(ownerUsage.body.data.institutes[0].limits).toContainEqual(
      expect.objectContaining({
        feature_key: 'communication.templates.limit',
        used: 2,
        limit_value: 2,
        tracked: true,
      }),
    );
    expect(ownerUsage.body.data.institutes[0].limits).toContainEqual(
      expect.objectContaining({
        feature_key: 'communication.senders.limit',
        used: 2,
        limit_value: 2,
        tracked: true,
      }),
    );

    // Unlimited override allows creation beyond previous finite cap
    await upsertOverride({
      subscriptionId: trial.id,
      ownerAuthId: refs.authId,
      featureKey: 'communication.templates.limit',
      isEnabled: true,
      limitValue: null,
      actorId: actor.id,
    });
    const { error: unlimTplErr } = await adminDb()
      .from('communication_templates')
      .insert({ ...tplBase, template_key: `tpl.unlim.${suffix}`, name: 'Unlimited Template', version_number: 1, status: 'draft' });
    expect(unlimTplErr).toBeNull();
  });
});
