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
      reason: `SUB-BE-06 fixture override for ${params.featureKey}`,
      created_by: params.actorId,
    },
    { onConflict: 'subscription_id,feature_id' },
  );
  if (error) throw error;
};

describeLive('SUB-BE-06 workforce and custom role quotas (local Supabase)', () => {
  it('configures approved workforce and role limits across all four published plans', async () => {
    const expected: Record<string, Record<string, number>> = {
      trial: {
        'employees.limit': 3,
        'staff_accounts.limit': 3,
        'professors.limit': 3,
        'custom_roles.limit': 3,
      },
      starter: {
        'employees.limit': 5,
        'staff_accounts.limit': 10,
        'professors.limit': 10,
        'custom_roles.limit': 20,
      },
      growth: {
        'employees.limit': 10,
        'staff_accounts.limit': 20,
        'professors.limit': 20,
        'custom_roles.limit': 30,
      },
      professional: {
        'employees.limit': 20,
        'staff_accounts.limit': 20,
        'professors.limit': 30,
        'custom_roles.limit': 40,
      },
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

      if (planCode === 'trial') {
        expect(version.price).toBe(0);
        expect(version.trial_days).toBe(30);
      }

      const { data: ents, error: eErr } = await adminDb()
        .from('platform_plan_entitlements')
        .select('is_enabled, limit_value, platform_features!inner(key, entitlement_scope, feature_type)')
        .eq('plan_version_id', version.id);
      if (eErr || !ents) throw eErr ?? new Error(`Entitlements missing for ${planCode}`);

      for (const [key, value] of Object.entries(limits)) {
        const match = ents.find((row) => {
          const f = row.platform_features as unknown as {
            key: string;
            entitlement_scope: string;
            feature_type: string;
          };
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

  it('enforces professor and custom role quotas atomically under concurrency and reports accurate usage', async () => {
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
    const email = `sub-be-06.${suffix}@example.com`;
    await request(app)
      .post('/v1/institutes/register')
      .send({
        first_name: 'Workforce',
        last_name: 'Owner',
        email,
        phone: `+91${randomInt(10_000_000, 99_999_999)}`,
        institute_name: `Workforce Institute ${suffix}`,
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
    if (trialErr || !trial) throw trialErr ?? new Error('Trial subscription missing');
    if (actorErr || !actor) throw actorErr ?? new Error('Platform actor missing');

    // Configure overrides: professors.limit = 2, custom_roles.limit = 2
    await Promise.all([
      upsertOverride({
        subscriptionId: trial.id,
        ownerAuthId: refs.authId,
        featureKey: 'professors.limit',
        isEnabled: true,
        limitValue: 2,
        actorId: actor.id,
      }),
      upsertOverride({
        subscriptionId: trial.id,
        ownerAuthId: refs.authId,
        featureKey: 'custom_roles.limit',
        isEnabled: true,
        limitValue: 2,
        actorId: actor.id,
      }),
    ]);

    // ---------------------------------------------------------------------
    // Professors: dual profile, external profile, concurrency, rollback
    // ---------------------------------------------------------------------
    const prof1Res = await request(app)
      .post(`/v1/institutes/${refs.instituteId}/professors`)
      .set('Authorization', `Bearer ${token}`)
      .send({
        member: {
          first_name: 'Faculty',
          last_name: 'One',
          email: `prof1.${suffix}@example.com`,
          branch_access_type: 'all',
        },
        qualifications: 'M.Sc Physics',
        teaching_experience_months: 36,
      })
      .expect(201);
    const prof1Id = prof1Res.body.data.professor.id as string;
    const prof1MemberId = prof1Res.body.data.professor.member_id as string;

    // Attach an employee profile to the same member -> consumes 1 employee & 1 professor
    await request(app)
      .post(`/v1/institutes/${refs.instituteId}/employees`)
      .set('Authorization', `Bearer ${token}`)
      .send({
        member_id: prof1MemberId,
        designation: 'Senior Faculty',
        employment_type: 'full_time',
      })
      .expect(201);

    // Concurrent professor creations with 1 slot remaining -> exact [201, 403], zero orphan
    const concAEmail = `prof.conc.a.${suffix}@example.com`;
    const concBEmail = `prof.conc.b.${suffix}@example.com`;
    const [pConc1, pConc2] = await Promise.all([
      request(app)
        .post(`/v1/institutes/${refs.instituteId}/professors`)
        .set('Authorization', `Bearer ${token}`)
        .send({
          member: {
            first_name: 'ConcProfA',
            email: concAEmail,
            branch_access_type: 'all',
          },
          qualifications: 'M.Sc Maths',
        }),
      request(app)
        .post(`/v1/institutes/${refs.instituteId}/professors`)
        .set('Authorization', `Bearer ${token}`)
        .send({
          member: {
            first_name: 'ConcProfB',
            email: concBEmail,
            branch_access_type: 'all',
          },
          qualifications: 'M.Sc Chemistry',
        }),
    ]);

    expect([pConc1.status, pConc2.status].sort((a, b) => a - b)).toEqual([201, 403]);
    const pFail = pConc1.status === 403 ? pConc1 : pConc2;
    const pWin = pConc1.status === 201 ? pConc1 : pConc2;
    expect(pFail.body.error.code).toBe('ENTITLEMENT_LIMIT_EXCEEDED');
    expect(pFail.body.error.message).toMatch(/professor/i);

    const failedProfEmail = pConc1.status === 403 ? concAEmail : concBEmail;
    const { data: orphanProfMembers } = await adminDb()
      .from('institute_members')
      .select('id')
      .eq('institute_id', refs.instituteId)
      .eq('email', failedProfEmail);
    expect(orphanProfMembers).toHaveLength(0);

    const { count: activeProfCount } = await adminDb()
      .from('institute_professors')
      .select('id', { count: 'exact', head: true })
      .eq('institute_id', refs.instituteId)
      .eq('status', 'active');
    expect(activeProfCount).toBe(2);

    // Usage-neutral edit at full capacity succeeds
    await request(app)
      .patch(`/v1/institutes/${refs.instituteId}/professors/${prof1Id}`)
      .set('Authorization', `Bearer ${token}`)
      .send({ bio: 'Updated at capacity' })
      .expect(200);

    // Deactivate releases capacity; replacement fills it; reactivate is blocked
    await request(app)
      .post(`/v1/institutes/${refs.instituteId}/professors/${prof1Id}/deactivate`)
      .set('Authorization', `Bearer ${token}`)
      .expect(200);

    await request(app)
      .post(`/v1/institutes/${refs.instituteId}/professors`)
      .set('Authorization', `Bearer ${token}`)
      .send({
        member: {
          first_name: 'ReplacementProf',
          email: `prof.repl.${suffix}@example.com`,
          branch_access_type: 'all',
        },
        qualifications: 'Ph.D Physics',
      })
      .expect(201);

    const profReactBlocked = await request(app)
      .post(`/v1/institutes/${refs.instituteId}/professors/${prof1Id}/reactivate`)
      .set('Authorization', `Bearer ${token}`)
      .expect(403);
    expect(profReactBlocked.body.error.code).toBe('ENTITLEMENT_LIMIT_EXCEEDED');

    // Over-quota existing data: lower override to 1 while 2 active
    await upsertOverride({
      subscriptionId: trial.id,
      ownerAuthId: refs.authId,
      featureKey: 'professors.limit',
      isEnabled: true,
      limitValue: 1,
      actorId: actor.id,
    });

    const overQuotaInstUsage = await request(app)
      .get(`/v1/institutes/${refs.instituteId}/usage`)
      .set('Authorization', `Bearer ${token}`)
      .expect(200);
    expect(overQuotaInstUsage.body.data.limits).toContainEqual(
      expect.objectContaining({
        feature_key: 'professors.limit',
        used: 2,
        limit_value: 1,
        remaining: 0,
        exceeded: true,
        tracked: true,
      }),
    );
    expect(overQuotaInstUsage.body.data.limits).toContainEqual(
      expect.objectContaining({
        feature_key: 'employees.limit',
        used: 1,
        limit_value: 3,
        remaining: 2,
        exceeded: false,
        tracked: true,
      }),
    );

    // Owner usage API reports tracked workforce counts and untracked staff_accounts.limit
    const ownerUsage = await request(app)
      .get('/v1/subscriptions/usage')
      .set('Authorization', `Bearer ${token}`)
      .expect(200);
    const instLimits = ownerUsage.body.data.institutes[0].limits;
    expect(instLimits).toContainEqual(
      expect.objectContaining({
        feature_key: 'professors.limit',
        used: 2,
        limit_value: 1,
        exceeded: true,
        tracked: true,
      }),
    );
    expect(instLimits).toContainEqual(
      expect.objectContaining({
        feature_key: 'staff_accounts.limit',
        used: null,
        limit_value: 3,
        remaining: null,
        tracked: false,
      }),
    );

    // Status-neutral edit on active professor still allowed when over quota
    await request(app)
      .patch(`/v1/institutes/${refs.instituteId}/professors/${pWin.body.data.professor.id}`)
      .set('Authorization', `Bearer ${token}`)
      .send({ bio: 'Neutral edit while over quota' })
      .expect(200);

    // ---------------------------------------------------------------------
    // Custom roles: system roles excluded, assignments excluded, concurrency
    // ---------------------------------------------------------------------
    const role1Res = await request(app)
      .post(`/v1/institutes/${refs.instituteId}/roles`)
      .set('Authorization', `Bearer ${token}`)
      .send({ name: `Role One ${suffix}`, description: 'Custom role 1' })
      .expect(201);
    const role1Id = role1Res.body.data.role.id as string;

    // Assign role1 to prof1MemberId -> must NOT consume additional role quota
    await request(app)
      .post(`/v1/institutes/${refs.instituteId}/members/${prof1MemberId}/roles`)
      .set('Authorization', `Bearer ${token}`)
      .send({ role_id: role1Id })
      .expect(200);

    // Concurrent custom role creates with 1 slot remaining -> exact [201, 403]
    const [rConc1, rConc2] = await Promise.all([
      request(app)
        .post(`/v1/institutes/${refs.instituteId}/roles`)
        .set('Authorization', `Bearer ${token}`)
        .send({ name: `Conc Role A ${suffix}` }),
      request(app)
        .post(`/v1/institutes/${refs.instituteId}/roles`)
        .set('Authorization', `Bearer ${token}`)
        .send({ name: `Conc Role B ${suffix}` }),
    ]);

    expect([rConc1.status, rConc2.status].sort((a, b) => a - b)).toEqual([201, 403]);
    const rFail = rConc1.status === 403 ? rConc1 : rConc2;
    const rWin = rConc1.status === 201 ? rConc1 : rConc2;
    expect(rFail.body.error.code).toBe('ENTITLEMENT_LIMIT_EXCEEDED');

    // Verify predefined roles do not count against custom_roles.limit
    const { count: customRoleCount } = await adminDb()
      .from('institute_roles')
      .select('id', { count: 'exact', head: true })
      .eq('institute_id', refs.instituteId)
      .is('system_key', null)
      .eq('status', 'active');
    expect(customRoleCount).toBe(2);

    // Updating existing role at full capacity remains allowed
    await request(app)
      .patch(`/v1/institutes/${refs.instituteId}/roles/${role1Id}`)
      .set('Authorization', `Bearer ${token}`)
      .send({ description: 'Updated at full capacity' })
      .expect(200);

    // Deactivating winning role frees 1 slot -> new role succeeds -> reactivating old fails
    const rWinId = rWin.body.data.role.id as string;
    await request(app)
      .patch(`/v1/institutes/${refs.instituteId}/roles/${rWinId}`)
      .set('Authorization', `Bearer ${token}`)
      .send({ status: 'inactive' })
      .expect(200);

    await request(app)
      .post(`/v1/institutes/${refs.instituteId}/roles`)
      .set('Authorization', `Bearer ${token}`)
      .send({ name: `Replacement Role ${suffix}` })
      .expect(201);

    const roleReactBlocked = await request(app)
      .patch(`/v1/institutes/${refs.instituteId}/roles/${rWinId}`)
      .set('Authorization', `Bearer ${token}`)
      .send({ status: 'active' })
      .expect(403);
    expect(roleReactBlocked.body.error.code).toBe('ENTITLEMENT_LIMIT_EXCEEDED');

    // Disabled entitlement denies creation
    await upsertOverride({
      subscriptionId: trial.id,
      ownerAuthId: refs.authId,
      featureKey: 'custom_roles.limit',
      isEnabled: false,
      limitValue: null,
      actorId: actor.id,
    });
    const roleDisabled = await request(app)
      .post(`/v1/institutes/${refs.instituteId}/roles`)
      .set('Authorization', `Bearer ${token}`)
      .send({ name: `Disabled Role ${suffix}` })
      .expect(403);
    expect(roleDisabled.body.error.code).toBe('ENTITLEMENT_DISABLED');

    // Unlimited override allows creation beyond previous cap
    await upsertOverride({
      subscriptionId: trial.id,
      ownerAuthId: refs.authId,
      featureKey: 'custom_roles.limit',
      isEnabled: true,
      limitValue: null,
      actorId: actor.id,
    });
    await request(app)
      .post(`/v1/institutes/${refs.instituteId}/roles`)
      .set('Authorization', `Bearer ${token}`)
      .send({ name: `Unlimited Role ${suffix}` })
      .expect(201);
  });
});
