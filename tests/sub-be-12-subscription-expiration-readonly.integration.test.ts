import { randomInt, randomUUID } from 'node:crypto';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { adminDb } from '../src/config/db.js';
import { env } from '../src/config/env.js';
import { createAuthService, type ActivationNotice } from '../src/modules/auth/institute/index.js';
import { createInstitutesRouter } from '../src/modules/institutes/index.js';
import { getRegistrationRefs, retireTrialForFixture } from './helpers/registration.js';

const live = Boolean(
  env.SUPABASE_URL &&
    env.SUPABASE_PUBLISHABLE_KEY &&
    (env.SUPABASE_SECRET_KEY || env.SUPABASE_SERVICE_ROLE_KEY) &&
    env.SUPABASE_JWT_SECRET,
);
const describeLive = live ? describe : describe.skip;

describeLive('SUB-BE-12 subscription access_mode API exposure (local Supabase)', () => {
  it('exposes access_mode=full for an active 30-day trial on current, entitlements, and usage endpoints', async () => {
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
    const email = `sub-be-12.${suffix}@example.com`;
    await request(app)
      .post('/v1/institutes/register')
      .send({
        first_name: 'Expiry',
        last_name: 'Owner',
        email,
        phone: `+91${randomInt(10_000_000, 99_999_999)}`,
        institute_name: `Expiry Institute ${suffix}`,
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

    const current = await request(app)
      .get('/v1/subscriptions/current')
      .set('Authorization', `Bearer ${token}`)
      .expect(200);
    expect(current.body.data.subscription_status).toBe('active');
    expect(current.body.data.access_mode).toBe('full');
    expect(current.body.data.usage.access_mode).toBe('full');
    expect(current.body.data.current_subscription.is_trial).toBe(true);

    const ownerUsage = await request(app)
      .get('/v1/subscriptions/usage')
      .set('Authorization', `Bearer ${token}`)
      .expect(200);
    expect(ownerUsage.body.data.access_mode).toBe('full');

    const { data: starter, error: starterError } = await adminDb()
      .from('platform_plans')
      .select('id')
      .eq('code', 'starter')
      .single();
    if (starterError || !starter) throw starterError ?? new Error('Published Starter plan missing');
    const { data: paidVersion, error: versionError } = await adminDb()
      .from('platform_plan_versions')
      .select('id')
      .eq('plan_id', starter.id)
      .eq('billing_interval', 'annual')
      .eq('status', 'published')
      .order('version_number', { ascending: false })
      .limit(1)
      .single();
    if (versionError || !paidVersion) throw versionError ?? new Error('Published Starter version missing');

    const activatePaid = async (paymentReference: string) => {
      const { error } = await adminDb().rpc('service_activate_owner_subscription', {
        p_owner_auth_id: refs.authId,
        p_plan_version_id: paidVersion.id,
        p_payment_confirmed: true,
        p_payment_reference: paymentReference,
      });
      if (error) throw error;
    };

    await retireTrialForFixture(refs.authId);
    await activatePaid(`SUB-BE-15-PAID-${randomUUID()}`);
    const paid = await request(app)
      .get('/v1/subscriptions/current')
      .set('Authorization', `Bearer ${token}`)
      .expect(200);
    expect(paid.body.data.access_mode).toBe('full');
    expect(paid.body.data.usage.access_mode).toBe('full');
    expect(paid.body.data.current_subscription.subscription_type).toBe('paid');
    expect(paid.body.data.current_subscription.is_trial).toBe(false);
    const paidUsage = await request(app)
      .get('/v1/subscriptions/usage')
      .set('Authorization', `Bearer ${token}`)
      .expect(200);
    expect(paidUsage.body.data.access_mode).toBe('full');

    const paidSubscriptionId = paid.body.data.current_subscription.id as string;
    const { error: expiryError } = await adminDb()
      .from('platform_subscriptions')
      .update({ status: 'expired' })
      .eq('id', paidSubscriptionId);
    if (expiryError) throw expiryError;

    const expired = await request(app)
      .get('/v1/subscriptions/current')
      .set('Authorization', `Bearer ${token}`)
      .expect(200);
    expect(expired.body.data.access_mode).toBe('read_only');
    expect(expired.body.data.usage.access_mode).toBe('read_only');
    const expiredUsage = await request(app)
      .get('/v1/subscriptions/usage')
      .set('Authorization', `Bearer ${token}`)
      .expect(200);
    expect(expiredUsage.body.data.access_mode).toBe('read_only');

    await activatePaid(`SUB-BE-15-RESTORED-${randomUUID()}`);
    const restored = await request(app)
      .get('/v1/subscriptions/current')
      .set('Authorization', `Bearer ${token}`)
      .expect(200);
    expect(restored.body.data.access_mode).toBe('full');
    expect(restored.body.data.usage.access_mode).toBe('full');
    const restoredUsage = await request(app)
      .get('/v1/subscriptions/usage')
      .set('Authorization', `Bearer ${token}`)
      .expect(200);
    expect(restoredUsage.body.data.access_mode).toBe('full');

    const ent = await request(app)
      .get(`/v1/institutes/${refs.instituteId}/entitlements`)
      .set('Authorization', `Bearer ${token}`)
      .expect(200);
    expect(ent.body.data.subscription_status).toBe('active');
    expect(ent.body.data.access_mode).toBe('full');

    const usage = await request(app)
      .get(`/v1/institutes/${refs.instituteId}/usage`)
      .set('Authorization', `Bearer ${token}`)
      .expect(200);
    expect(usage.body.data.subscription_status).toBe('active');
    expect(usage.body.data.access_mode).toBe('full');

    // Admission drafts list remains accessible under read-only-capable middleware
    await request(app)
      .get(`/v1/institutes/${refs.instituteId}/admission-drafts`)
      .set('Authorization', `Bearer ${token}`)
      .expect(200);

    // Public plan discovery requires no auth
    await request(app).get('/v1/plans').expect(200);
  });
});
