import { randomInt, randomUUID } from 'node:crypto';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { adminDb } from '../src/config/db.js';
import { env } from '../src/config/env.js';
import { createAuthService, type ActivationNotice } from '../src/modules/auth/institute/index.js';
import { createInstitutesRouter } from '../src/modules/institutes/index.js';
import { createPublicEnquiriesRouter } from '../src/modules/students/enquiries/public-enquiries.routes.js';
import { getRegistrationRefs, retireTrialForFixture } from './helpers/registration.js';

const live = Boolean(
  env.SUPABASE_URL &&
    env.SUPABASE_PUBLISHABLE_KEY &&
    (env.SUPABASE_SECRET_KEY || env.SUPABASE_SERVICE_ROLE_KEY) &&
    env.SUPABASE_JWT_SECRET,
);
const describeLive = live ? describe : describe.skip;

describeLive('Milestone 02 — BE-12 public website enquiry submission (local Supabase)', () => {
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

  const registerInstitute = async (prefix: string) => {
    const suffix = randomUUID().slice(0, 8);
    const email = `${prefix}.${suffix}@example.com`;
    await request(app)
      .post('/v1/institutes/register')
      .send({
        first_name: 'Web',
        last_name: 'Owner',
        email,
        phone: `+91${randomInt(10_000_000, 99_999_999)}`,
        institute_name: `Web Inst ${prefix} ${suffix}`,
        city: 'Pune',
        state: 'MH',
      })
      .expect(201);

    const refs = await getRegistrationRefs(email);
    const notice = notices.find((item) => item.email === email);
    if (!notice) throw new Error(`Missing activation notice for ${email}`);
    const activation = await request(app)
      .post('/v1/institutes/activate')
      .send({ token: notice.token, password: 'OwnerPassword123!' })
      .expect(200);
    const token = activation.body.data.access_token as string;
    await request(app)
      .post(`/v1/institutes/${refs.instituteId}/setup`)
      .set('Authorization', `Bearer ${token}`)
      .send({})
      .expect(200);

    const { data: instRow, error: instErr } = await adminDb()
      .from('institutes')
      .select('slug')
      .eq('id', refs.instituteId)
      .single();
    if (instErr || !instRow) throw instErr ?? new Error('Institute slug lookup failed');

    return { ...refs, token, suffix, email, slug: instRow.slug };
  };

  const activateOwnerPlan = async (
    ownerAuthId: string,
    codePrefix: string,
    options: { websiteEnabled?: boolean } = {},
  ) => {
    await retireTrialForFixture(ownerAuthId);
    const { data: plan, error: planErr } = await adminDb()
      .from('platform_plans')
      .insert({ code: `${codePrefix.toLowerCase()}-plan`, name: `${codePrefix} Plan`, status: 'active' })
      .select('id')
      .single();
    if (planErr || !plan) throw planErr ?? new Error('Plan insert failed');

    const { data: platformActor, error: paErr } = await adminDb()
      .from('platform_auth')
      .select('id')
      .limit(1)
      .single();
    if (paErr || !platformActor) throw paErr ?? new Error('Missing platform_auth actor');

    const { data: version, error: verErr } = await adminDb()
      .from('platform_plan_versions')
      .insert({
        plan_id: plan.id,
        version_number: 1,
        billing_interval: 'monthly',
        price: 1999,
        currency: 'INR',
        status: 'draft',
        effective_from: new Date(Date.now() - 60_000).toISOString(),
        created_by: platformActor.id,
      })
      .select('id')
      .single();
    if (verErr || !version) throw verErr ?? new Error('Version insert failed');

    const { data: features, error: featErr } = await adminDb()
      .from('platform_features')
      .select('id, key, feature_type');
    if (featErr) throw featErr;

    const entitlementsPayload = (features ?? []).map((f) => ({
      plan_version_id: version.id,
      feature_id: f.id,
      is_enabled: f.key === 'website.enabled' && options.websiteEnabled === false ? false : true,
      limit_value: f.feature_type === 'limit' ? 50 : null,
    }));
    const { error: entErr } = await adminDb().from('platform_plan_entitlements').insert(entitlementsPayload);
    if (entErr) throw entErr;
    const { error: pubErr } = await adminDb()
      .from('platform_plan_versions')
      .update({ status: 'published' })
      .eq('id', version.id);
    if (pubErr) throw pubErr;

    const { error: subErr } = await adminDb().rpc('service_activate_owner_subscription', {
      p_owner_auth_id: ownerAuthId,
      p_plan_version_id: version.id,
      p_payment_confirmed: true,
      p_payment_reference: `TEST-PUB-ENQ-${codePrefix}`,
    });
    if (subErr) throw subErr;
  };

  it('submits public website enquiries, prevents duplicates/spam, enforces tenant/entitlement boundaries, and supports CRM follow-up and admission conversion', async () => {
    const instA = await registerInstitute('pub-a');
    const instB = await registerInstitute('pub-b');

    const { data: coursesA, error: cAErr } = await adminDb()
      .from('academic_courses')
      .insert([
        { institute_id: instA.instituteId, code: `PA1-${instA.suffix}`, name: 'JEE Main', base_fee: 5000, branch_availability_type: 'all', status: 'active' },
        { institute_id: instA.instituteId, code: `PA2-${instA.suffix}`, name: 'NEET Plus', base_fee: 6000, branch_availability_type: 'all', status: 'active' },
        { institute_id: instA.instituteId, code: `PAI-${instA.suffix}`, name: 'Inactive Course', base_fee: 3000, branch_availability_type: 'all', status: 'inactive' },
      ])
      .select('id,code');
    if (cAErr || !coursesA?.length) throw cAErr ?? new Error('Courses A insert failed');
    const courseA1 = coursesA.find((c) => c.code === `PA1-${instA.suffix}`)!.id;
    const courseA2 = coursesA.find((c) => c.code === `PA2-${instA.suffix}`)!.id;
    const inactiveCourseA = coursesA.find((c) => c.code === `PAI-${instA.suffix}`)!.id;

    const { data: courseB, error: cBErr } = await adminDb()
      .from('academic_courses')
      .insert({ institute_id: instB.instituteId, code: `PB1-${instB.suffix}`, name: 'Other Inst Course', base_fee: 4000, branch_availability_type: 'all', status: 'active' })
      .select('id')
      .single();
    if (cBErr || !courseB) throw cBErr ?? new Error('Course B insert failed');

    // 1. Minimal unauthenticated submission (required fields only, ignoring untrusted Origin/Host headers)
    const minRes = await request(app)
      .post(`/v1/public/institutes/${instA.slug}/enquiries`)
      .set('Origin', 'https://evil-tenant.example.com')
      .set('Host', 'evil-tenant.example.com')
      .send({
        student_name: 'Tanvi Patil',
        phone: '+91 98111 22334',
      })
      .expect(201);
    expect(minRes.body.data.replayed).toBe(false);
    expect(minRes.body.data.enquiry.enquiry_code).toMatch(/^ENQ-/);
    expect(minRes.body.data.enquiry.institute_slug).toBe(instA.slug);
    expect(minRes.body.data.enquiry.status).toBe('new');
    // Minimal response must not leak internal IDs
    expect(minRes.body.data.enquiry.id).toBeUndefined();
    expect(minRes.body.data.enquiry.institute_id).toBeUndefined();

    // 2. Complete submission with guardian info, multiple courses, branch selection, message, and idempotency key
    const fullPayload = {
      student_name: 'Aditya Deshpande',
      email: `aditya.${instA.suffix}@example.com`,
      phone: '+919811122335',
      guardian_name: 'Sanjay Deshpande',
      guardian_phone: '+919811122336',
      branch_id: instA.mainBranchId,
      course_ids: [courseA1, courseA2],
      message: 'Please share batch timings and fee structure.',
      idempotency_key: `pub-enq-key-${instA.suffix}`,
    };
    const fullRes = await request(app)
      .post(`/v1/public/institutes/${instA.slug}/enquiries`)
      .send(fullPayload)
      .expect(201);
    expect(fullRes.body.data.replayed).toBe(false);
    const fullCode = fullRes.body.data.enquiry.enquiry_code as string;

    // 3. Idempotent network retry returns original enquiry without creating a duplicate
    const retryRes = await request(app)
      .post(`/v1/public/institutes/${instA.slug}/enquiries`)
      .send(fullPayload)
      .expect(201);
    expect(retryRes.body.data.replayed).toBe(true);
    expect(retryRes.body.data.enquiry.enquiry_code).toBe(fullCode);

    // Incompatible idempotency key reuse -> 409
    await request(app)
      .post(`/v1/public/institutes/${instA.slug}/enquiries`)
      .send({
        ...fullPayload,
        student_name: 'Different Person',
      })
      .expect(409);

    // 4. Rapid double-click duplicate without idempotency_key deduplicates cleanly
    const dblPayload = {
      student_name: 'Double Click Student',
      phone: '+919811122339',
      course_ids: [courseA1],
      message: 'Call me back',
    };
    const click1 = await request(app)
      .post(`/v1/public/institutes/${instA.slug}/enquiries`)
      .send(dblPayload)
      .expect(201);
    const click2 = await request(app)
      .post(`/v1/public/institutes/${instA.slug}/enquiries`)
      .send(dblPayload)
      .expect(201);
    expect(click1.body.data.replayed).toBe(false);
    expect(click2.body.data.replayed).toBe(true);
    expect(click2.body.data.enquiry.enquiry_code).toBe(click1.body.data.enquiry.enquiry_code);

    // 5. Legitimate repeat enquiry using same phone for another sibling/course is NOT blocked
    const siblingRes = await request(app)
      .post(`/v1/public/institutes/${instA.slug}/enquiries`)
      .send({
        student_name: 'Sibling Student',
        phone: '+919811122339',
        course_ids: [courseA2],
      })
      .expect(201);
    expect(siblingRes.body.data.replayed).toBe(false);
    expect(siblingRes.body.data.enquiry.enquiry_code).not.toBe(click1.body.data.enquiry.enquiry_code);

    // 6. Verify NO student, enrollment, fee agreement, or draft was created during public submission
    const [stuRes, enrRes, agrRes, drfRes] = await Promise.all([
      adminDb().from('students').select('id').eq('institute_id', instA.instituteId),
      adminDb().from('student_enrollments').select('id').eq('institute_id', instA.instituteId),
      adminDb().from('student_fee_agreements').select('id').eq('institute_id', instA.instituteId),
      adminDb().from('admission_drafts' as never).select('id').eq('institute_id', instA.instituteId),
    ]);
    expect(stuRes.data).toEqual([]);
    expect(enrRes.data).toEqual([]);
    expect(agrRes.data).toEqual([]);
    expect(drfRes.data).toEqual([]);

    // 7. Website enquiry appears in CRM list, supports follow-up, and converts into admission
    const crmList = await request(app)
      .get(`/v1/institutes/${instA.instituteId}/enquiries`)
      .query({ source: 'website', search: fullCode })
      .set('Authorization', `Bearer ${instA.token}`)
      .expect(200);
    expect(crmList.body.data.enquiries).toHaveLength(1);
    const crmEnquiry = crmList.body.data.enquiries[0];
    expect(crmEnquiry.source).toBe('website');
    expect(crmEnquiry.status).toBe('new');
    expect(crmEnquiry.created_by).toBeNull();
    expect(crmEnquiry.course_ids.sort()).toEqual([courseA1, courseA2].sort());

    // Create follow-up on website enquiry
    await request(app)
      .post(`/v1/institutes/${instA.instituteId}/enquiries/${crmEnquiry.id}/followups`)
      .set('Authorization', `Bearer ${instA.token}`)
      .send({
        member_id: instA.ownerMemberId,
        interaction_type: 'call',
        notes: 'Spoke with guardian',
        followup_at: '2026-12-20T10:00:00Z',
        status: 'pending',
      })
      .expect(201);

    // Convert website enquiry into admission
    const admissionRes = await request(app)
      .post(`/v1/institutes/${instA.instituteId}/admissions`)
      .set('Authorization', `Bearer ${instA.token}`)
      .send({
        course_id: courseA1,
        branch_id: instA.mainBranchId,
        enquiry_id: crmEnquiry.id,
        idempotency_key: `web-adm-${instA.suffix}`,
        student: { address: 'Kothrud, Pune' },
      })
      .expect(201);
    expect(admissionRes.body.data.enrollment.enquiry_id).toBe(crmEnquiry.id);

    const convertedEnq = await request(app)
      .get(`/v1/institutes/${instA.instituteId}/enquiries/${crmEnquiry.id}`)
      .set('Authorization', `Bearer ${instA.token}`)
      .expect(200);
    expect(convertedEnq.body.data.enquiry.status).toBe('converted');

    // Website enquiry submitted to instA does NOT appear in instB CRM
    const instBCrm = await request(app)
      .get(`/v1/institutes/${instB.instituteId}/enquiries`)
      .query({ search: fullCode })
      .set('Authorization', `Bearer ${instB.token}`)
      .expect(200);
    expect(instBCrm.body.data.enquiries).toEqual([]);

    // 8. Reject cross-tenant branch, cross-tenant course, inactive course, invalid institute, unauthorized internal fields
    await request(app)
      .post(`/v1/public/institutes/${instA.slug}/enquiries`)
      .send({ student_name: 'CrossBranch', phone: '+919811122340', branch_id: instB.mainBranchId })
      .expect(400);

    await request(app)
      .post(`/v1/public/institutes/${instA.slug}/enquiries`)
      .send({ student_name: 'CrossCourse', phone: '+919811122341', course_ids: [courseB.id] })
      .expect(400);

    await request(app)
      .post(`/v1/public/institutes/${instA.slug}/enquiries`)
      .send({ student_name: 'InactiveCourse', phone: '+919811122342', course_ids: [inactiveCourseA] })
      .expect(400);

    await request(app)
      .post('/v1/public/institutes/nonexistent-institute-slug/enquiries')
      .send({ student_name: 'NoInst', phone: '+919811122343' })
      .expect(404);

    await request(app)
      .post(`/v1/public/institutes/${instA.slug}/enquiries`)
      .send({
        student_name: 'InternalTamper',
        phone: '+919811122344',
        assigned_member_id: instA.ownerMemberId,
        status: 'converted',
      })
      .expect(400);

    // 9. Inactive institute, website.enabled=false, and expired/unsubscribed institute return 403
    const instNoWeb = await registerInstitute('pub-noweb');
    await activateOwnerPlan(instNoWeb.authId, `noweb-${instNoWeb.suffix}`, { websiteEnabled: false });
    await request(app)
      .post(`/v1/public/institutes/${instNoWeb.slug}/enquiries`)
      .send({ student_name: 'NoWebFeature', phone: '+919811122345' })
      .expect(403);

    await retireTrialForFixture(instB.authId);
    await request(app)
      .post(`/v1/public/institutes/${instB.slug}/enquiries`)
      .send({ student_name: 'UnsubInst', phone: '+919811122346' })
      .expect(403);

    await adminDb().from('institutes').update({ status: 'suspended' }).eq('id', instA.instituteId);
    await request(app)
      .post(`/v1/public/institutes/${instA.slug}/enquiries`)
      .send({ student_name: 'SuspendedInst', phone: '+919811122347' })
      .expect(403);

    // 10. Rate limit enforcement on public endpoint
    const rateLimitedApp = createApp({
      publicEnquiriesRouter: createPublicEnquiriesRouter({
        rateLimitEnabled: true,
        rateLimitMax: 2,
        rateLimitWindowMs: 60_000,
      }),
    });
    const instC = await registerInstitute('pub-rl');
    await request(rateLimitedApp)
      .post(`/v1/public/institutes/${instC.slug}/enquiries`)
      .send({ student_name: 'RL1', phone: '+919811122350' })
      .expect(201);
    await request(rateLimitedApp)
      .post(`/v1/public/institutes/${instC.slug}/enquiries`)
      .send({ student_name: 'RL2', phone: '+919811122351' })
      .expect(201);
    await request(rateLimitedApp)
      .post(`/v1/public/institutes/${instC.slug}/enquiries`)
      .send({ student_name: 'RL3', phone: '+919811122352' })
      .expect(429);
  }, 45_000);
});
