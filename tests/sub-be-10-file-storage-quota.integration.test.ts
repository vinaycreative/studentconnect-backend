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
      reason: `SUB-BE-10 fixture override for ${params.featureKey}`,
      created_by: params.actorId,
    },
    { onConflict: 'subscription_id,feature_id' },
  );
  if (error) throw error;
};

describeLive('SUB-BE-10 file storage quota management (local Supabase)', () => {
  it('configures approved decimal-GB byte limits across all four published plans', async () => {
    const expected: Record<string, number> = {
      trial: 5_000_000_000,
      starter: 50_000_000_000,
      growth: 100_000_000_000,
      professional: 200_000_000_000,
    };

    const { data: plans, error: pErr } = await adminDb()
      .from('platform_plans')
      .select('id, code')
      .in('code', Object.keys(expected));
    if (pErr || !plans) throw pErr ?? new Error('Plans query failed');

    for (const [planCode, limitBytes] of Object.entries(expected)) {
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
        .select('is_enabled, limit_value, platform_features!inner(key, entitlement_scope, feature_type, unit)')
        .eq('plan_version_id', version.id);
      if (eErr || !ents) throw eErr ?? new Error(`Entitlements missing for ${planCode}`);

      const match = ents.find((row) => {
        const f = row.platform_features as unknown as { key: string };
        return f.key === 'storage.bytes.limit';
      });
      expect(match, `${planCode} missing storage.bytes.limit`).toBeDefined();
      expect(match!.is_enabled).toBe(true);
      expect(Number(match!.limit_value)).toBe(limitBytes);
      const feat = match!.platform_features as unknown as {
        entitlement_scope: string;
        feature_type: string;
        unit: string;
      };
      expect(feat.entitlement_scope).toBe('institute');
      expect(feat.feature_type).toBe('limit');
      expect(feat.unit).toBe('bytes');
    }
  });

  it('enforces byte-level reservations atomically under concurrency, handles deletion release, over-quota, and reports accurate usage', async () => {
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
    const email = `sub-be-10.${suffix}@example.com`;
    await request(app)
      .post('/v1/institutes/register')
      .send({
        first_name: 'Storage',
        last_name: 'Owner',
        email,
        phone: `+91${randomInt(10_000_000, 99_999_999)}`,
        institute_name: `Storage Institute ${suffix}`,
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

    // Override storage limit to 10,000 bytes for isolated boundary testing
    await upsertOverride({
      subscriptionId: trial.id,
      ownerAuthId: refs.authId,
      featureKey: 'storage.bytes.limit',
      isEnabled: true,
      limitValue: 10_000,
      actorId: actor.id,
    });

    const baseFile = {
      institute_id: refs.instituteId,
      storage_provider: 'supabase-storage',
      mime_type: 'application/pdf',
      visibility: 'private' as const,
      uploaded_by_member_id: refs.ownerMemberId,
    };

    // 1. Insert committed file of 4,000 bytes
    const file1Id = randomUUID();
    const { error: f1Err } = await adminDb().from('shared_files').insert({
      ...baseFile,
      id: file1Id,
      storage_key: `${refs.instituteId}/${file1Id}`,
      original_filename: 'file1.pdf',
      size_bytes: 4_000,
      status: 'available',
    });
    expect(f1Err).toBeNull();

    // 2. Concurrent pending upload reservations: two 4,000-byte requests compete for 6,000 remaining bytes
    const rAId = randomUUID();
    const rBId = randomUUID();
    const [resA, resB] = await Promise.all([
      adminDb().from('shared_files').insert({
        ...baseFile,
        id: rAId,
        storage_key: `${refs.instituteId}/${rAId}`,
        original_filename: 'race-a.pdf',
        size_bytes: 4_000,
        status: 'pending',
      }),
      adminDb().from('shared_files').insert({
        ...baseFile,
        id: rBId,
        storage_key: `${refs.instituteId}/${rBId}`,
        original_filename: 'race-b.pdf',
        size_bytes: 4_000,
        status: 'pending',
      }),
    ]);
    expect([resA.error, resB.error].filter(Boolean)).toHaveLength(1);
    expect([resA.error, resB.error].find(Boolean)!.message).toContain(
      'ENTITLEMENT_LIMIT_EXCEEDED',
    );
    const winningId = resA.error ? rBId : rAId;

    // 3. Finalizing pending -> available with same size does NOT double-count (8,000/10,000)
    const { error: finalizeErr } = await adminDb()
      .from('shared_files')
      .update({ status: 'available' })
      .eq('id', winningId);
    expect(finalizeErr).toBeNull();

    // 4. Exact remaining-capacity upload (2,000 bytes -> 10,000/10,000) succeeds
    const exactId = randomUUID();
    const { error: exactErr } = await adminDb().from('shared_files').insert({
      ...baseFile,
      id: exactId,
      storage_key: `${refs.instituteId}/${exactId}`,
      original_filename: 'exact.pdf',
      size_bytes: 2_000,
      status: 'available',
    });
    expect(exactErr).toBeNull();

    // 5. Verify both usage APIs report exact 10,000 / 10,000 bytes
    const instUsage = await request(app)
      .get(`/v1/institutes/${refs.instituteId}/usage`)
      .set('Authorization', `Bearer ${token}`)
      .expect(200);
    expect(instUsage.body.data.limits).toContainEqual(
      expect.objectContaining({
        feature_key: 'storage.bytes.limit',
        used: 10_000,
        limit_value: 10_000,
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
        feature_key: 'storage.bytes.limit',
        used: 10_000,
        limit_value: 10_000,
        remaining: 0,
        exceeded: false,
        tracked: true,
      }),
    );

    // 6. Failed/deleted file releases capacity immediately
    await adminDb()
      .from('shared_files')
      .update({ status: 'deleted', deleted_at: new Date().toISOString() })
      .eq('id', exactId);

    const replacementId = randomUUID();
    const { error: replErr } = await adminDb().from('shared_files').insert({
      ...baseFile,
      id: replacementId,
      storage_key: `${refs.instituteId}/${replacementId}`,
      original_filename: 'replacement.pdf',
      size_bytes: 2_000,
      status: 'available',
    });
    expect(replErr).toBeNull();

    // 7. Over-quota existing data (lower override to 5,000 while 10,000 committed)
    await upsertOverride({
      subscriptionId: trial.id,
      ownerAuthId: refs.authId,
      featureKey: 'storage.bytes.limit',
      isEnabled: true,
      limitValue: 5_000,
      actorId: actor.id,
    });
    const overUsage = await request(app)
      .get(`/v1/institutes/${refs.instituteId}/usage`)
      .set('Authorization', `Bearer ${token}`)
      .expect(200);
    expect(overUsage.body.data.limits).toContainEqual(
      expect.objectContaining({
        feature_key: 'storage.bytes.limit',
        used: 10_000,
        limit_value: 5_000,
        remaining: 0,
        exceeded: true,
      }),
    );

    // New upload while over quota is rejected
    const overId = randomUUID();
    const { error: overErr } = await adminDb().from('shared_files').insert({
      ...baseFile,
      id: overId,
      storage_key: `${refs.instituteId}/${overId}`,
      original_filename: 'over.pdf',
      size_bytes: 1,
      status: 'pending',
    });
    expect(overErr).not.toBeNull();
    expect(overErr!.message).toContain('ENTITLEMENT_LIMIT_EXCEEDED');

    // Deletion remains allowed while over quota
    const { error: delWhileOverErr } = await adminDb()
      .from('shared_files')
      .update({ status: 'deleted', deleted_at: new Date().toISOString() })
      .eq('id', file1Id);
    expect(delWhileOverErr).toBeNull();
  });
});
