import { randomInt, randomUUID } from 'node:crypto';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { adminDb } from '../src/config/db.js';
import { env } from '../src/config/env.js';
import { createAuthService, type ActivationNotice } from '../src/modules/auth/institute/index.js';
import { resolveCommunicationUsagePeriod, getReadOnlyAccountingEstimate } from '../src/modules/communication/accounting/accounting.service.js';
import { resolveCommunicationEntitlements } from '../src/modules/communication/pricing/entitlements.service.js';
import { createInstitutesRouter } from '../src/modules/institutes/index.js';
import { getRegistrationRefs } from './helpers/registration.js';

const live = Boolean(
  env.SUPABASE_URL &&
    env.SUPABASE_PUBLISHABLE_KEY &&
    (env.SUPABASE_SECRET_KEY || env.SUPABASE_SERVICE_ROLE_KEY) &&
    env.SUPABASE_JWT_SECRET,
);
const describeLive = live ? describe : describe.skip;

describeLive('SUB-BE-11 communication allowance and trial consumption (local Supabase)', () => {
  it('configures approved trial-wide and paid monthly communication allowances across all four plans', async () => {
    const { data: plans, error: pErr } = await adminDb()
      .from('platform_plans')
      .select('id, code')
      .in('code', ['trial', 'starter', 'growth', 'professional']);
    if (pErr || !plans) throw pErr ?? new Error('Plans query failed');

    const loadEntitlements = async (code: string) => {
      const plan = plans.find((p) => p.code === code)!;
      const { data: version, error: vErr } = await adminDb()
        .from('platform_plan_versions')
        .select('id, price, trial_days')
        .eq('plan_id', plan.id)
        .eq('billing_interval', 'annual')
        .eq('status', 'published')
        .order('version_number', { ascending: false })
        .limit(1)
        .single();
      if (vErr || !version) throw vErr ?? new Error(`Version missing for ${code}`);

      const { data: ents, error: eErr } = await adminDb()
        .from('platform_plan_entitlements')
        .select('is_enabled, limit_value, platform_features!inner(key, entitlement_scope)')
        .eq('plan_version_id', version.id);
      if (eErr || !ents) throw eErr ?? new Error(`Entitlements missing for ${code}`);

      const map = new Map<string, { is_enabled: boolean; limit_value: number | null; scope: string }>();
      for (const row of ents) {
        const f = row.platform_features as unknown as { key: string; entitlement_scope: string };
        map.set(f.key, {
          is_enabled: row.is_enabled,
          limit_value: row.limit_value,
          scope: f.entitlement_scope,
        });
      }
      return { version, map };
    };

    // Trial: 100 trial-wide email recipients, NO monthly email allowance, 0 SMS/WhatsApp, prepaid enabled
    const trial = await loadEntitlements('trial');
    expect(trial.version.price).toBe(0);
    expect(trial.version.trial_days).toBe(30);
    expect(trial.map.get('communication.email.trial_allowance')).toEqual({
      is_enabled: true,
      limit_value: 100,
      scope: 'institute',
    });
    expect(trial.map.get('communication.email.monthly_allowance')).toBeUndefined();
    expect(trial.map.get('communication.sms.monthly_allowance')?.limit_value).toBe(0);
    expect(trial.map.get('communication.whatsapp.monthly_allowance')?.limit_value).toBe(0);
    expect(trial.map.get('communication.prepaid_credits.enabled')?.is_enabled).toBe(true);

    // Paid plans: 500 / 1000 / 2000 monthly email recipients, 0 SMS/WhatsApp, prepaid enabled
    for (const [code, emailLimit] of [
      ['starter', 500],
      ['growth', 1000],
      ['professional', 2000],
    ] as const) {
      const paid = await loadEntitlements(code);
      expect(paid.map.get('communication.email.monthly_allowance')).toEqual({
        is_enabled: true,
        limit_value: emailLimit,
        scope: 'institute',
      });
      expect(paid.map.get('communication.email.trial_allowance')).toBeUndefined();
      expect(paid.map.get('communication.sms.monthly_allowance')?.limit_value).toBe(0);
      expect(paid.map.get('communication.whatsapp.monthly_allowance')?.limit_value).toBe(0);
      expect(paid.map.get('communication.prepaid_credits.enabled')?.is_enabled).toBe(true);
    }
  });

  it('uses a single trial_period across month, year, and timezone changes while keeping SMS/WhatsApp enabled with 0 allowance', async () => {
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
    const email = `sub-be-11.${suffix}@example.com`;
    await request(app)
      .post('/v1/institutes/register')
      .send({
        first_name: 'Allowance',
        last_name: 'Owner',
        email,
        phone: `+91${randomInt(10_000_000, 99_999_999)}`,
        institute_name: `Allowance Institute ${suffix}`,
        city: 'Pune',
        state: 'MH',
      })
      .expect(201);

    const refs = await getRegistrationRefs(email);
    const notice = notices.find((item) => item.email === email);
    if (!notice) throw new Error('Missing activation notice');

    await request(app)
      .post('/v1/institutes/activate')
      .send({ token: notice.token, password: 'OwnerPassword123!' })
      .expect(200);

    const entitlements = await resolveCommunicationEntitlements(refs.instituteId);
    const emailEnt = entitlements.channels.find((c) => c.channel === 'email')!;
    const smsEnt = entitlements.channels.find((c) => c.channel === 'sms')!;
    const waEnt = entitlements.channels.find((c) => c.channel === 'whatsapp')!;

    // Trial email resolves to trial_period with limit 100
    expect(emailEnt.enabled).toBe(true);
    expect(emailEnt.included_monthly_allowance.period).toBe('trial_period');
    expect(emailEnt.included_monthly_allowance.limit).toBe(100);
    expect(emailEnt.included_monthly_allowance.configured).toBe(true);

    // Zero included SMS/WhatsApp does NOT disable channel entitlements
    expect(smsEnt.enabled).toBe(true);
    expect(smsEnt.included_monthly_allowance.limit).toBe(0);
    expect(waEnt.enabled).toBe(true);
    expect(waEnt.included_monthly_allowance.limit).toBe(0);

    // Resolve trial email period in Jan, Feb, and next year -> must return the EXACT SAME row
    const janPeriod = (await resolveCommunicationUsagePeriod(
      refs.instituteId,
      'email',
      new Date('2027-01-20T10:00:00.000Z'),
      true,
    )) as { id: string; period_type: string; included_allowance_limit: number; period_start: string; period_end: string };
    expect(janPeriod.period_type).toBe('trial_period');
    expect(janPeriod.included_allowance_limit).toBe(100);
    expect(new Date(janPeriod.period_start).toISOString()).toBe(
      new Date(entitlements.subscription_starts_at!).toISOString(),
    );
    expect(new Date(janPeriod.period_end).toISOString()).toBe(
      new Date(entitlements.subscription_ends_at!).toISOString(),
    );

    const febPeriod = (await resolveCommunicationUsagePeriod(
      refs.instituteId,
      'email',
      new Date('2027-02-05T10:00:00.000Z'),
      true,
    )) as { id: string };
    expect(febPeriod.id).toBe(janPeriod.id);

    const nextYearPeriod = (await resolveCommunicationUsagePeriod(
      refs.instituteId,
      'email',
      new Date('2028-01-05T10:00:00.000Z'),
      true,
    )) as { id: string };
    expect(nextYearPeriod.id).toBe(janPeriod.id);

    // Changing institute timezone must NOT reset or fail the trial period
    await adminDb().from('institutes').update({ timezone: 'UTC' }).eq('id', refs.instituteId);
    const afterTzPeriod = (await resolveCommunicationUsagePeriod(
      refs.instituteId,
      'email',
      new Date('2027-02-10T10:00:00.000Z'),
      true,
    )) as { id: string };
    expect(afterTzPeriod.id).toBe(janPeriod.id);

    // Read-only accounting estimate reflects trial_period for email
    const estimate = await getReadOnlyAccountingEstimate(refs.instituteId, entitlements);
    expect(estimate.channels.email).toMatchObject({
      period_type: 'trial_period',
      limit: 100,
      remaining: 100,
      configured: true,
    });
    expect(estimate.channels.sms).toMatchObject({
      period_type: 'calendar_month',
      limit: 0,
      remaining: 0,
      configured: true,
    });
  });
});
