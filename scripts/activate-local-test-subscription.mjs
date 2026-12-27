import { localEnv } from './local-env.mjs';

const [instituteId, ...extraArgs] = process.argv.slice(2);
if (!instituteId || extraArgs.length > 0 || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(instituteId)) {
  throw new Error('Usage: node --import tsx scripts/activate-local-test-subscription.mjs <institute-uuid>');
}

if (process.env.NODE_ENV === 'production') throw new Error('This script cannot run in production');

// localEnv() calls `supabase status`, validates the loopback API hostname, and
// injects the local service-role key. No caller-supplied database URL is used.
Object.assign(process.env, localEnv(), { NODE_ENV: 'test', LOG_LEVEL: 'silent' });
const { adminDb } = await import('../src/config/db.ts');
const db = adminDb();

const unwrap = ({ data, error }, label) => {
  if (error) throw new Error(`${label}: ${error.message}`);
  return data;
};

const institute = unwrap(
  await db.from('institutes').select('id, owner_member_id, status').eq('id', instituteId).maybeSingle(),
  'Read institute',
);
if (!institute) throw new Error('Institute was not found in local Supabase');
if (institute.status !== 'active') throw new Error(`Institute must be active; current status is ${institute.status}`);

const ownerMember = unwrap(
  await db.from('institute_members').select('id, auth_id, status').eq('id', institute.owner_member_id).eq('institute_id', instituteId).maybeSingle(),
  'Read institute owner membership',
);
if (!ownerMember || ownerMember.status !== 'active') throw new Error('Active institute owner membership was not found');

const owner = unwrap(
  await db.from('institute_auth').select('id, status').eq('id', ownerMember.auth_id).maybeSingle(),
  'Read institute owner account',
);
if (!owner || owner.status !== 'active') throw new Error('Active institute owner account was not found');

const now = new Date().toISOString();
const effectiveSubscription = unwrap(
  await db
    .from('platform_subscriptions')
    .select('id, plan_version_id, status, ends_at')
    .eq('owner_auth_id', owner.id)
    .in('status', ['active', 'trial', 'past_due', 'scheduled'])
    .gt('ends_at', now)
    .order('ends_at', { ascending: false })
    .limit(1)
    .maybeSingle(),
  'Read current owner subscription',
);

const shortId = instituteId.replaceAll('-', '').slice(0, 8);
const planCode = `local-test-higher-${shortId}`;
const planName = `Local Test Higher ${shortId}`;
const paymentReference = `LOCAL-TEST-NO-CHARGE-${shortId}`;

if (effectiveSubscription) {
  const version = unwrap(
    await db.from('platform_plan_versions').select('plan_id').eq('id', effectiveSubscription.plan_version_id).single(),
    'Read current plan version',
  );
  const currentPlan = unwrap(
    await db.from('platform_plans').select('code, name').eq('id', version.plan_id).single(),
    'Read current plan',
  );
  if (currentPlan.code === planCode) {
    console.log(JSON.stringify({ result: 'already_active', institute_id: instituteId, plan: currentPlan.name, subscription_status: effectiveSubscription.status, ends_at: effectiveSubscription.ends_at, payment_reference: paymentReference, real_payment_charged: false }, null, 2));
    process.exit(0);
  }
  throw new Error(`An effective ${currentPlan.name} subscription already exists; this script will not replace or renew it`);
}

const actor = unwrap(
  await db.from('platform_auth').select('id').limit(1).maybeSingle(),
  'Find local platform actor for plan version audit attribution',
);
if (!actor) throw new Error('No local platform account exists; run the normal local seed before this script');

let plan = unwrap(
  await db.from('platform_plans').select('id, code, name, status').eq('code', planCode).maybeSingle(),
  'Find existing local test plan',
);
if (!plan) {
  plan = unwrap(
    await db.from('platform_plans').insert({
      code: planCode,
      name: planName,
      description: 'Local-only test plan. Synthetic payment reference; no real charge or provider call.',
      status: 'active',
    }).select('id, code, name, status').single(),
    'Create local test plan',
  );
}
if (plan.status !== 'active') throw new Error(`Local test plan exists but is ${plan.status}; refusing to reactivate it`);

let version = unwrap(
  await db
    .from('platform_plan_versions')
    .select('id, version_number, status, effective_from')
    .eq('plan_id', plan.id)
    .eq('billing_interval', 'monthly')
    .order('version_number', { ascending: false })
    .limit(1)
    .maybeSingle(),
  'Find local test plan version',
);
if (!version || version.status === 'retired') {
  version = unwrap(
    await db.from('platform_plan_versions').insert({
      plan_id: plan.id,
      version_number: (version?.version_number ?? 0) + 1,
      billing_interval: 'monthly',
      price: 100,
      currency: 'INR',
      trial_days: 0,
      effective_from: now,
      status: 'draft',
      created_by: actor.id,
    }).select('id, version_number, status, effective_from').single(),
    'Create local test plan version',
  );
}

if (version.status === 'draft') {
  const features = unwrap(
    await db.from('platform_features').select('id, feature_type').eq('status', 'active'),
    'Read active plan features',
  );
  if (features.length === 0) throw new Error('No active subscription features are configured');
  unwrap(
    await db.from('platform_plan_entitlements').upsert(
      features.map((feature) => ({
        plan_version_id: version.id,
        feature_id: feature.id,
        is_enabled: true,
        limit_value: feature.feature_type === 'limit' ? 1000 : null,
      })),
      { onConflict: 'plan_version_id,feature_id' },
    ),
    'Configure local test entitlements',
  );
  version = unwrap(
    await db.from('platform_plan_versions').update({ status: 'published' }).eq('id', version.id).select('id, version_number, status, effective_from').single(),
    'Publish local test plan version',
  );
}
if (version.status !== 'published' || new Date(version.effective_from).getTime() > Date.now()) {
  throw new Error('Local test plan version is not currently effective and published');
}

const subscription = unwrap(
  await db.rpc('service_activate_owner_subscription', {
    p_owner_auth_id: owner.id,
    p_plan_version_id: version.id,
    p_payment_confirmed: true,
    p_payment_reference: paymentReference,
    p_agreed_price: 100,
  }),
  'Activate local test subscription',
);

console.log(JSON.stringify({
  result: 'activated',
  institute_id: instituteId,
  plan: plan.name,
  plan_version_id: version.id,
  billing_interval: 'monthly',
  test_plan_price_inr: '100.00',
  subscription_id: subscription.id,
  subscription_status: subscription.status,
  starts_at: subscription.starts_at,
  ends_at: subscription.ends_at,
  payment_reference: paymentReference,
  real_payment_charged: false,
  real_provider_called: false,
}, null, 2));
