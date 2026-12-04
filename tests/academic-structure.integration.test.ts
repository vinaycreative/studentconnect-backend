import { randomInt, randomUUID } from 'node:crypto';
import request from 'supertest';
import { afterAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { adminDb, userDb } from '../src/config/db.js';
import { env } from '../src/config/env.js';
import { type ActivationNotice, createAuthService } from '../src/modules/auth/institute/index.js';
import {
  createInstitutesRouter,
  type MemberInvitationNotice,
} from '../src/modules/institutes/index.js';

const hasLiveSupabase = Boolean(
  env.SUPABASE_URL &&
    env.SUPABASE_PUBLISHABLE_KEY &&
    (env.SUPABASE_SECRET_KEY || env.SUPABASE_SERVICE_ROLE_KEY) &&
    env.SUPABASE_JWT_SECRET,
);

const describeLive = hasLiveSupabase ? describe : describe.skip;

describeLive('Task 12 — Academic Sessions, Courses and Subjects (live Supabase)', () => {
  const activationNotices: ActivationNotice[] = [];
  const invitationNotices: MemberInvitationNotice[] = [];
  const createdAuthIds: string[] = [];
  const createdInstituteIds: string[] = [];
  const createdPlanIds: string[] = [];
  const createdSubscriptionIds: string[] = [];

  const authService = createAuthService({
    sendActivation: (notice) => {
      activationNotices.push(notice);
    },
  });

  const app = createApp({
    institutesRouter: createInstitutesRouter({
      auth: authService,
      sendMemberInvitation: (notice) => {
        invitationNotices.push(notice);
      },
      rateLimitEnabled: false,
    }),
  });

  const randPhone = (prefix: string) => `+91${prefix}${randomInt(10_000_000, 99_999_999)}`;

  const registerActivateAndSetup = async (
    email: string,
    phone: string,
    instituteName: string,
  ): Promise<{
    authId: string;
    instituteId: string;
    ownerMemberId: string;
    mainBranchId: string;
    accessToken: string;
  }> => {
    const reg = await request(app)
      .post('/v1/institutes/register')
      .send({
        first_name: 'Owner',
        last_name: 'Academic',
        email,
        phone,
        institute_name: instituteName,
        city: 'Pune',
        state: 'MH',
      })
      .expect(201);

    const authId = reg.body.data.account.id as string;
    const instituteId = reg.body.data.institute.id as string;
    const ownerMemberId = reg.body.data.owner_membership.id as string;
    const mainBranchId = reg.body.data.default_branch.id as string;
    createdAuthIds.push(authId);
    createdInstituteIds.push(instituteId);

    const token = [...activationNotices].reverse().find((n) => n.authId === authId)!.token;
    const act = await request(app)
      .post('/v1/institutes/activate')
      .send({ token, password: 'OwnerPassword123!' })
      .expect(200);

    const accessToken = act.body.data.access_token as string;
    await request(app)
      .post(`/v1/institutes/${instituteId}/setup`)
      .set('Authorization', `Bearer ${accessToken}`)
      .send({})
      .expect(200);

    return { authId, instituteId, ownerMemberId, mainBranchId, accessToken };
  };

  const activateOwnerSubscription = async (
    ownerAuthId: string,
    codePrefix: string,
    options: { academicEnabled: boolean; branchesLimit?: number },
  ): Promise<string> => {
    const { data: plan, error: planErr } = await adminDb()
      .from('platform_plans')
      .insert({
        code: `${codePrefix.toLowerCase()}-plan`,
        name: `${codePrefix} Plan`,
        status: 'active',
      })
      .select('id')
      .single();
    if (planErr || !plan) throw planErr ?? new Error('Plan insert failed');
    createdPlanIds.push(plan.id);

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
      is_enabled: f.key === 'academic.enabled' ? options.academicEnabled : true,
      limit_value:
        f.feature_type !== 'limit'
          ? null
          : f.key === 'branches.limit'
            ? (options.branchesLimit ?? 10)
            : 20,
    }));
    if (entitlementsPayload.length > 0) {
      const { error: entErr } = await adminDb()
        .from('platform_plan_entitlements')
        .insert(entitlementsPayload);
      if (entErr) throw entErr;
    }

    const { error: pubErr } = await adminDb()
      .from('platform_plan_versions')
      .update({ status: 'published' })
      .eq('id', version.id);
    if (pubErr) throw pubErr;

    const { data: sub, error: subErr } = await adminDb().rpc(
      'service_activate_owner_subscription',
      {
        p_owner_auth_id: ownerAuthId,
        p_plan_version_id: version.id,
        p_payment_confirmed: true,
        p_payment_reference: `TEST-PAY-${codePrefix}`,
      },
    );
    if (subErr || !sub) throw subErr ?? new Error('Subscription activation failed');
    const subObj = sub as { id: string };
    createdSubscriptionIds.push(subObj.id);
    return subObj.id;
  };

  afterAll(async () => {
    if (createdSubscriptionIds.length > 0) {
      await adminDb()
        .from('platform_subscriptions')
        .update({ status: 'cancelled', cancelled_at: new Date().toISOString() })
        .in('id', createdSubscriptionIds);
    }
    if (createdInstituteIds.length > 0) {
      await adminDb()
        .from('institutes')
        .update({ status: 'deactivated' })
        .in('id', createdInstituteIds);
    }
    if (createdAuthIds.length > 0) {
      await adminDb().from('institute_auth').update({ status: 'disabled' }).in('id', createdAuthIds);
    }
  }, 20_000);

  it(
    'verifies sessions, courses, branch availability/pricing, subjects, course-subjects, entitlements, permissions, branch scope, and RLS',
    async () => {
      const uid = randomUUID().slice(0, 8);
      const [instA, instB] = await Promise.all([
        registerActivateAndSetup(
          `acad.owner.a.${uid}@example.com`,
          randPhone('73'),
          `Academic Academy A ${uid}`,
        ),
        registerActivateAndSetup(
          `acad.owner.b.${uid}@example.com`,
          randPhone('74'),
          `Academic Academy B ${uid}`,
        ),
      ]);

      // 1. Unsubscribed Institute A allows GETs but blocks academic mutations (403 SUBSCRIPTION_REQUIRED)
      await request(app)
        .get(`/v1/institutes/${instA.instituteId}/academic-sessions`)
        .set('Authorization', `Bearer ${instA.accessToken}`)
        .expect(200);
      await request(app)
        .get(`/v1/institutes/${instA.instituteId}/courses`)
        .set('Authorization', `Bearer ${instA.accessToken}`)
        .expect(200);
      await request(app)
        .get(`/v1/institutes/${instA.instituteId}/subjects`)
        .set('Authorization', `Bearer ${instA.accessToken}`)
        .expect(200);

      const unsubCourse = await request(app)
        .post(`/v1/institutes/${instA.instituteId}/courses`)
        .set('Authorization', `Bearer ${instA.accessToken}`)
        .send({ name: 'Unsubscribed Course', base_fee: 1000 })
        .expect(403);
      expect(unsubCourse.body.error.code).toBe('SUBSCRIPTION_REQUIRED');

      // 2. Activate subscriptions for A & B, then test academic.enabled = false via override (403 ENTITLEMENT_DISABLED)
      const [subAId] = await Promise.all([
        activateOwnerSubscription(instA.authId, `acada-${uid}`, {
          academicEnabled: true,
          branchesLimit: 10,
        }),
        activateOwnerSubscription(instB.authId, `acadb-${uid}`, {
          academicEnabled: true,
          branchesLimit: 5,
        }),
      ]);

      const { data: acadFeat, error: acadFeatErr } = await adminDb()
        .from('platform_features')
        .select('id')
        .eq('key', 'academic.enabled')
        .single();
      if (acadFeatErr || !acadFeat) throw acadFeatErr ?? new Error('Missing academic.enabled feature');

      const { data: platformActor, error: paErr } = await adminDb()
        .from('platform_auth')
        .select('id')
        .limit(1)
        .single();
      if (paErr || !platformActor) throw paErr ?? new Error('Missing platform_auth actor');

      const { error: ovErr } = await adminDb()
        .from('platform_subscription_overrides')
        .insert({
          owner_auth_id: instA.authId,
          subscription_id: subAId,
          feature_id: acadFeat.id,
          is_enabled: false,
          reason: 'Verify academic.enabled entitlement enforcement',
          created_by: platformActor.id,
        });
      if (ovErr) throw ovErr;

      const entDisabledSess = await request(app)
        .post(`/v1/institutes/${instA.instituteId}/academic-sessions`)
        .set('Authorization', `Bearer ${instA.accessToken}`)
        .send({ name: '2026-27', start_date: '2026-04-01', end_date: '2027-03-31' })
        .expect(403);
      expect(entDisabledSess.body.error.code).toBe('ENTITLEMENT_DISABLED');

      const entDisabledSubj = await request(app)
        .post(`/v1/institutes/${instA.instituteId}/subjects`)
        .set('Authorization', `Bearer ${instA.accessToken}`)
        .send({ name: 'Physics' })
        .expect(403);
      expect(entDisabledSubj.body.error.code).toBe('ENTITLEMENT_DISABLED');

      // Also verify RPC-level academic.enabled check directly via userDb
      const { error: rpcDisabledErr } = await userDb(instA.accessToken).rpc(
        'create_academic_course',
        {
          p_institute_id: instA.instituteId,
          p_name: 'Direct RPC Blocked',
          p_base_fee: 1000,
        },
      );
      expect(rpcDisabledErr).not.toBeNull();
      expect(rpcDisabledErr?.message).toContain('ENTITLEMENT_DISABLED');

      // Remove override so academic.enabled becomes true for Institute A
      const { error: delOvErr } = await adminDb()
        .from('platform_subscription_overrides')
        .delete()
        .eq('subscription_id', subAId)
        .eq('feature_id', acadFeat.id);
      if (delOvErr) throw delOvErr;

      // 3. Verify academic permissions & predefined role mappings
      const permsRes = await request(app)
        .get(`/v1/institutes/${instA.instituteId}/permissions`)
        .set('Authorization', `Bearer ${instA.accessToken}`)
        .expect(200);
      const academicGroup = (
        permsRes.body.data.modules as Array<{
          module: string;
          permissions: Array<{ id: string; key: string }>;
        }>
      ).find((m) => m.module === 'academic');
      expect(academicGroup).toBeDefined();
      const academicKeys = academicGroup!.permissions.map((p) => p.key).sort();
      expect(academicKeys).toEqual(
        expect.arrayContaining([
          'academic.courses.manage',
          'academic.courses.read',
          'academic.sessions.manage',
          'academic.sessions.read',
          'academic.subjects.manage',
          'academic.subjects.read',
        ]),
      );

      const rolesRes = await request(app)
        .get(`/v1/institutes/${instA.instituteId}/roles`)
        .set('Authorization', `Bearer ${instA.accessToken}`)
        .expect(200);
      const roles = rolesRes.body.data.roles as Array<{
        id: string;
        system_key: string | null;
        permissions: Array<{ key: string }>;
      }>;
      const adminRole = roles.find((r) => r.system_key === 'administrator')!;
      const profRole = roles.find((r) => r.system_key === 'professor')!;
      const counselorRole = roles.find((r) => r.system_key === 'counselor')!;

      expect(adminRole.permissions.map((p) => p.key)).toEqual(
        expect.arrayContaining(academicKeys),
      );
      for (const nonAdmin of [profRole, counselorRole]) {
        const keys = nonAdmin.permissions.map((p) => p.key);
        expect(keys).toEqual(
          expect.arrayContaining([
            'academic.sessions.read',
            'academic.courses.read',
            'academic.subjects.read',
          ]),
        );
        expect(keys).not.toContain('academic.courses.manage');
        expect(keys).not.toContain('academic.sessions.manage');
        expect(keys).not.toContain('academic.subjects.manage');
      }

      // 4. Create additional Branch 1 and Inactive Branch (Branch 2 created later to verify dynamic 'all' availability)
      const branch1Res = await request(app)
        .post(`/v1/institutes/${instA.instituteId}/branches`)
        .set('Authorization', `Bearer ${instA.accessToken}`)
        .send({ name: 'Branch One', city: 'Pune', state: 'MH' })
        .expect(201);
      const branch1Id = branch1Res.body.data.branch.id as string;

      const inactiveBranchRes = await request(app)
        .post(`/v1/institutes/${instA.instituteId}/branches`)
        .set('Authorization', `Bearer ${instA.accessToken}`)
        .send({ name: 'Dormant Branch', city: 'Pune', state: 'MH' })
        .expect(201);
      const inactiveBranchId = inactiveBranchRes.body.data.branch.id as string;
      await request(app)
        .post(`/v1/institutes/${instA.instituteId}/branches/${inactiveBranchId}/deactivate`)
        .set('Authorization', `Bearer ${instA.accessToken}`)
        .send({})
        .expect(200);

      // 5. Academic Sessions: create, overlapping/multiple active, update, lifecycle, search/filters/pagination
      const sess1Res = await request(app)
        .post(`/v1/institutes/${instA.instituteId}/academic-sessions`)
        .set('Authorization', `Bearer ${instA.accessToken}`)
        .send({
          name: '2026-2027 Regular',
          start_date: '2026-04-01',
          end_date: '2027-03-31',
        })
        .expect(201);
      const sess1 = sess1Res.body.data.session as { id: string; status: string };
      expect(sess1.status).toBe('upcoming');

      // Overlapping session allowed
      const sess2Res = await request(app)
        .post(`/v1/institutes/${instA.instituteId}/academic-sessions`)
        .set('Authorization', `Bearer ${instA.accessToken}`)
        .send({
          name: '2026 Summer Intensive',
          start_date: '2026-05-01',
          end_date: '2026-08-31',
        })
        .expect(201);
      const sess2Id = sess2Res.body.data.session.id as string;

      // Duplicate session name rejected (409)
      const dupSess = await request(app)
        .post(`/v1/institutes/${instA.instituteId}/academic-sessions`)
        .set('Authorization', `Bearer ${instA.accessToken}`)
        .send({
          name: '2026-2027 Regular',
          start_date: '2026-04-01',
          end_date: '2027-03-31',
        })
        .expect(409);
      expect(dupSess.body.error.code).toBe('SESSION_NAME_CONFLICT');

      // Multiple active overlapping sessions permitted
      await request(app)
        .post(`/v1/institutes/${instA.instituteId}/academic-sessions/${sess1.id}/activate`)
        .set('Authorization', `Bearer ${instA.accessToken}`)
        .expect(200);
      await request(app)
        .post(`/v1/institutes/${instA.instituteId}/academic-sessions/${sess2Id}/activate`)
        .set('Authorization', `Bearer ${instA.accessToken}`)
        .expect(200);

      // Update session dates (validate end_date >= existing start_date)
      const badDateUpd = await request(app)
        .patch(`/v1/institutes/${instA.instituteId}/academic-sessions/${sess2Id}`)
        .set('Authorization', `Bearer ${instA.accessToken}`)
        .send({ end_date: '2026-04-30' })
        .expect(400);
      expect(badDateUpd.body.error.code).toBe('VALIDATION_ERROR');

      const goodSessUpd = await request(app)
        .patch(`/v1/institutes/${instA.instituteId}/academic-sessions/${sess2Id}`)
        .set('Authorization', `Bearer ${instA.accessToken}`)
        .send({ name: '2026 Summer Bootcamp', end_date: '2026-09-15' })
        .expect(200);
      expect(goodSessUpd.body.data.session.name).toBe('2026 Summer Bootcamp');

      // Complete and archive lifecycle
      const completedSess = await request(app)
        .post(`/v1/institutes/${instA.instituteId}/academic-sessions/${sess2Id}/complete`)
        .set('Authorization', `Bearer ${instA.accessToken}`)
        .expect(200);
      expect(completedSess.body.data.session.status).toBe('completed');

      const reactivateCompleted = await request(app)
        .post(`/v1/institutes/${instA.instituteId}/academic-sessions/${sess2Id}/activate`)
        .set('Authorization', `Bearer ${instA.accessToken}`)
        .expect(409);
      expect(reactivateCompleted.body.error.code).toBe('SESSION_COMPLETED');

      const archivedSess = await request(app)
        .post(`/v1/institutes/${instA.instituteId}/academic-sessions/${sess2Id}/archive`)
        .set('Authorization', `Bearer ${instA.accessToken}`)
        .expect(200);
      expect(archivedSess.body.data.session.status).toBe('archived');

      // Archived session cannot be updated
      const updArchSess = await request(app)
        .patch(`/v1/institutes/${instA.instituteId}/academic-sessions/${sess2Id}`)
        .set('Authorization', `Bearer ${instA.accessToken}`)
        .send({ name: 'Nope' })
        .expect(409);
      expect(updArchSess.body.error.code).toBe('SESSION_ARCHIVED');

      // List sessions filtering & include_archived
      const activeSessionsRes = await request(app)
        .get(`/v1/institutes/${instA.instituteId}/academic-sessions?status=active&search=Regular`)
        .set('Authorization', `Bearer ${instA.accessToken}`)
        .expect(200);
      expect(activeSessionsRes.body.data.sessions).toHaveLength(1);
      expect(activeSessionsRes.body.pagination.total).toBe(1);

      const allSessionsRes = await request(app)
        .get(`/v1/institutes/${instA.instituteId}/academic-sessions?include_archived=true`)
        .set('Authorization', `Bearer ${instA.accessToken}`)
        .expect(200);
      expect(allSessionsRes.body.data.sessions).toHaveLength(2);

      // 6. Subjects: create, auto code, update, lifecycle, search
      const subj1Res = await request(app)
        .post(`/v1/institutes/${instA.instituteId}/subjects`)
        .set('Authorization', `Bearer ${instA.accessToken}`)
        .send({ name: 'Physics', description: 'Classical & Modern Physics' })
        .expect(201);
      const subj1 = subj1Res.body.data.subject as { id: string; code: string; status: string };
      expect(subj1.code).toMatch(/^SUB-[A-F0-9]{8}$/);
      expect(subj1.status).toBe('active');

      const subj2Res = await request(app)
        .post(`/v1/institutes/${instA.instituteId}/subjects`)
        .set('Authorization', `Bearer ${instA.accessToken}`)
        .send({ name: 'Mathematics' })
        .expect(201);
      const subj2 = subj2Res.body.data.subject as { id: string; code: string };

      const subj3Res = await request(app)
        .post(`/v1/institutes/${instA.instituteId}/subjects`)
        .set('Authorization', `Bearer ${instA.accessToken}`)
        .send({ name: 'Archived Biology' })
        .expect(201);
      const subj3Id = subj3Res.body.data.subject.id as string;

      await request(app)
        .post(`/v1/institutes/${instA.instituteId}/subjects/${subj3Id}/deactivate`)
        .set('Authorization', `Bearer ${instA.accessToken}`)
        .expect(200);
      await request(app)
        .post(`/v1/institutes/${instA.instituteId}/subjects/${subj3Id}/reactivate`)
        .set('Authorization', `Bearer ${instA.accessToken}`)
        .expect(200);
      await request(app)
        .post(`/v1/institutes/${instA.instituteId}/subjects/${subj3Id}/archive`)
        .set('Authorization', `Bearer ${instA.accessToken}`)
        .expect(200);

      // 7. Courses: create without subjects, auto code, 'all' availability including newly created branches
      const course1Res = await request(app)
        .post(`/v1/institutes/${instA.instituteId}/courses`)
        .set('Authorization', `Bearer ${instA.accessToken}`)
        .send({
          name: 'JEE Main Foundation',
          description: 'Complete 1-year program',
          duration_value: 12,
          duration_unit: 'months',
          base_fee: 25000,
        })
        .expect(201);
      const course1 = course1Res.body.data.course as {
        id: string;
        code: string;
        base_fee: string;
        branch_availability_type: string;
        branches: Array<{ branch_id: string; effective_fee: string; fee_override: string | null }>;
        subjects: unknown[];
      };
      expect(course1.code).toMatch(/^CRS-[A-F0-9]{8}$/);
      expect(course1.base_fee).toBe('25000.00');
      expect(course1.branch_availability_type).toBe('all');
      expect(course1.subjects).toEqual([]);
      // Active branches (Main + Branch 1) receive course; inactiveBranchId excluded
      expect(course1.branches.map((b) => b.branch_id).sort()).toEqual(
        [instA.mainBranchId, branch1Id].sort(),
      );
      expect(course1.branches.every((b) => b.effective_fee === '25000.00')).toBe(true);

      // Create Branch 2 AFTER course1 -> course1 is automatically available at Branch 2!
      const branch2Res = await request(app)
        .post(`/v1/institutes/${instA.instituteId}/branches`)
        .set('Authorization', `Bearer ${instA.accessToken}`)
        .send({ name: 'Branch Two', city: 'Mumbai', state: 'MH' })
        .expect(201);
      const branch2Id = branch2Res.body.data.branch.id as string;

      const course1BranchesRes = await request(app)
        .get(`/v1/institutes/${instA.instituteId}/courses/${course1.id}/branches`)
        .set('Authorization', `Bearer ${instA.accessToken}`)
        .expect(200);
      const c1BranchIds = (course1BranchesRes.body.data.branches as Array<{ branch_id: string }>).map(
        (b) => b.branch_id,
      );
      expect(c1BranchIds.sort()).toEqual([instA.mainBranchId, branch1Id, branch2Id].sort());

      // Set fee_override = 0 (free) on Branch 1 and 18000 on Branch 2; verify effective_fee
      const freeOverrideRes = await request(app)
        .put(`/v1/institutes/${instA.instituteId}/courses/${course1.id}/branches/${branch1Id}`)
        .set('Authorization', `Bearer ${instA.accessToken}`)
        .send({ fee_override: 0 })
        .expect(200);
      expect(freeOverrideRes.body.data.branch.fee_override).toBe('0.00');
      expect(freeOverrideRes.body.data.branch.effective_fee).toBe('0.00');
      expect(freeOverrideRes.body.data.branch.is_fee_overridden).toBe(true);

      // Clear override with null -> inherits base_fee
      const clearOverrideRes = await request(app)
        .put(`/v1/institutes/${instA.instituteId}/courses/${course1.id}/branches/${branch1Id}`)
        .set('Authorization', `Bearer ${instA.accessToken}`)
        .send({ fee_override: null })
        .expect(200);
      expect(clearOverrideRes.body.data.branch.fee_override).toBeNull();
      expect(clearOverrideRes.body.data.branch.effective_fee).toBe('25000.00');
      expect(clearOverrideRes.body.data.branch.is_fee_overridden).toBe(false);

      // Set override 19500 on Branch 1, then switch atomically to 'selected' (Branch 1 only)
      const selBranchesRes = await request(app)
        .put(`/v1/institutes/${instA.instituteId}/courses/${course1.id}/branches`)
        .set('Authorization', `Bearer ${instA.accessToken}`)
        .send({
          branch_availability_type: 'selected',
          branches: [{ branch_id: branch1Id, fee_override: 19500 }],
        })
        .expect(200);
      expect(selBranchesRes.body.data.branch_availability_type).toBe('selected');
      expect(selBranchesRes.body.data.branches).toHaveLength(1);
      expect(selBranchesRes.body.data.branches[0]).toMatchObject({
        branch_id: branch1Id,
        fee_override: '19500.00',
        effective_fee: '19500.00',
      });

      // Inactive branch assignment rejected
      const inactiveAssign = await request(app)
        .put(`/v1/institutes/${instA.instituteId}/courses/${course1.id}/branches`)
        .set('Authorization', `Bearer ${instA.accessToken}`)
        .send({
          branch_availability_type: 'selected',
          branches: [{ branch_id: inactiveBranchId }],
        })
        .expect(409);
      expect(inactiveAssign.body.error.code).toBe('BRANCH_NOT_ACTIVE');

      // Filter GET /courses by branch_id: Branch 1 includes course1 with branch_pricing; Branch 2 excludes course1
      const b1CoursesRes = await request(app)
        .get(`/v1/institutes/${instA.instituteId}/courses?branch_id=${branch1Id}`)
        .set('Authorization', `Bearer ${instA.accessToken}`)
        .expect(200);
      expect(b1CoursesRes.body.data.courses).toHaveLength(1);
      expect(b1CoursesRes.body.data.courses[0].branch_pricing).toEqual({
        branch_id: branch1Id,
        fee_override: '19500.00',
        effective_fee: '19500.00',
        is_fee_overridden: true,
      });

      const b2CoursesRes = await request(app)
        .get(`/v1/institutes/${instA.instituteId}/courses?branch_id=${branch2Id}`)
        .set('Authorization', `Bearer ${instA.accessToken}`)
        .expect(200);
      expect(b2CoursesRes.body.data.courses).toHaveLength(0);

      // 8. Course Subjects: assign, prevent duplicate/archived, reuse across courses, reorder, remove
      const assign1 = await request(app)
        .post(`/v1/institutes/${instA.instituteId}/courses/${course1.id}/subjects`)
        .set('Authorization', `Bearer ${instA.accessToken}`)
        .send({ subject_id: subj1.id })
        .expect(201);
      expect(assign1.body.data.subject.sort_order).toBe(0);

      await request(app)
        .post(`/v1/institutes/${instA.instituteId}/courses/${course1.id}/subjects`)
        .set('Authorization', `Bearer ${instA.accessToken}`)
        .send({ subject_id: subj2.id, sort_order: 1 })
        .expect(201);

      // Duplicate course-subject rejected (409)
      const dupCs = await request(app)
        .post(`/v1/institutes/${instA.instituteId}/courses/${course1.id}/subjects`)
        .set('Authorization', `Bearer ${instA.accessToken}`)
        .send({ subject_id: subj1.id })
        .expect(409);
      expect(dupCs.body.error.code).toBe('COURSE_SUBJECT_ALREADY_ASSIGNED');

      // Archived subject rejected (409 SUBJECT_NOT_ACTIVE)
      const archCs = await request(app)
        .post(`/v1/institutes/${instA.instituteId}/courses/${course1.id}/subjects`)
        .set('Authorization', `Bearer ${instA.accessToken}`)
        .send({ subject_id: subj3Id })
        .expect(409);
      expect(archCs.body.error.code).toBe('SUBJECT_NOT_ACTIVE');

      // Reorder subjects (subj2 -> 0, subj1 -> 5)
      const reordered = await request(app)
        .put(`/v1/institutes/${instA.instituteId}/courses/${course1.id}/subjects/reorder`)
        .set('Authorization', `Bearer ${instA.accessToken}`)
        .send({
          subjects: [
            { subject_id: subj2.id, sort_order: 0 },
            { subject_id: subj1.id, sort_order: 5 },
          ],
        })
        .expect(200);
      expect(
        (reordered.body.data.subjects as Array<{ subject_id: string; sort_order: number }>).map(
          (s) => [s.subject_id, s.sort_order],
        ),
      ).toEqual([
        [subj2.id, 0],
        [subj1.id, 5],
      ]);

      // Reuse subj1 on a second 'all'-mode course
      const course2Res = await request(app)
        .post(`/v1/institutes/${instA.instituteId}/courses`)
        .set('Authorization', `Bearer ${instA.accessToken}`)
        .send({
          name: 'NEET Crash Program',
          base_fee: 15000,
          subjects: [{ subject_id: subj1.id, sort_order: 0 }],
        })
        .expect(201);
      const course2Id = course2Res.body.data.course.id as string;

      // Remove subj1 from course1 -> subj1 still exists and stays on course2
      const removed = await request(app)
        .delete(`/v1/institutes/${instA.instituteId}/courses/${course1.id}/subjects/${subj1.id}`)
        .set('Authorization', `Bearer ${instA.accessToken}`)
        .expect(200);
      expect(removed.body.data.subjects).toHaveLength(1);

      const subj1StillExists = await request(app)
        .get(`/v1/institutes/${instA.instituteId}/subjects/${subj1.id}`)
        .set('Authorization', `Bearer ${instA.accessToken}`)
        .expect(200);
      expect(subj1StillExists.body.data.subject.status).toBe('active');

      const c2Subjects = await request(app)
        .get(`/v1/institutes/${instA.instituteId}/courses/${course2Id}/subjects`)
        .set('Authorization', `Bearer ${instA.accessToken}`)
        .expect(200);
      expect(c2Subjects.body.data.subjects).toHaveLength(1);

      // 9. Authorization: Selected-branch manager vs Professor read-only vs Cross-tenant isolation
      const customMgrRoleRes = await request(app)
        .post(`/v1/institutes/${instA.instituteId}/roles`)
        .set('Authorization', `Bearer ${instA.accessToken}`)
        .send({
          name: 'Branch Academic Manager',
          permission_ids: academicGroup!.permissions.map((p) => p.id),
        })
        .expect(201);
      const academicMgrRoleId = customMgrRoleRes.body.data.role.id as string;

      // Create member with selected branch = Branch 1 and academic.* permissions, and activate via invitation
      const b1MgrMemberRes = await request(app)
        .post(`/v1/institutes/${instA.instituteId}/members`)
        .set('Authorization', `Bearer ${instA.accessToken}`)
        .send({
          first_name: 'BranchOne',
          last_name: 'Manager',
          email: `b1.acad.mgr.${uid}@example.com`,
          branch_access_type: 'selected',
          branch_ids: [branch1Id],
          role_ids: [academicMgrRoleId],
        })
        .expect(201);
      const b1MgrId = b1MgrMemberRes.body.data.member.id as string;

      await request(app)
        .post(`/v1/institutes/${instA.instituteId}/members/${b1MgrId}/invite`)
        .set('Authorization', `Bearer ${instA.accessToken}`)
        .send({})
        .expect(201);
      const b1InviteTok = invitationNotices.find((n) => n.memberId === b1MgrId)!.token;
      const b1AcceptRes = await request(app)
        .post('/v1/institutes/invitations/accept')
        .send({ token: b1InviteTok, password: 'BranchMgrPassword123!' })
        .expect(200);
      const b1MgrToken = b1AcceptRes.body.data.access_token as string;
      createdAuthIds.push(b1AcceptRes.body.data.account.id as string);

      // Selected-branch manager CANNOT perform institute-wide operations
      const selCreateSess = await request(app)
        .post(`/v1/institutes/${instA.instituteId}/academic-sessions`)
        .set('Authorization', `Bearer ${b1MgrToken}`)
        .send({ name: 'Unauthorized Session', start_date: '2026-07-01', end_date: '2026-08-01' })
        .expect(403);
      expect(selCreateSess.body.error.code).toBe('BRANCH_ACCESS_DENIED');

      const selCreateCourse = await request(app)
        .post(`/v1/institutes/${instA.instituteId}/courses`)
        .set('Authorization', `Bearer ${b1MgrToken}`)
        .send({ name: 'Unauthorized Course', base_fee: 100 })
        .expect(403);
      expect(selCreateCourse.body.error.code).toBe('BRANCH_ACCESS_DENIED');

      const selSetBranches = await request(app)
        .put(`/v1/institutes/${instA.instituteId}/courses/${course1.id}/branches`)
        .set('Authorization', `Bearer ${b1MgrToken}`)
        .send({ branch_availability_type: 'all', branches: [] })
        .expect(403);
      expect(selSetBranches.body.error.code).toBe('BRANCH_ACCESS_DENIED');

      // Selected-branch manager CANNOT modify Branch 2 pricing or filter by Branch 2
      const selOtherBranchPrice = await request(app)
        .put(`/v1/institutes/${instA.instituteId}/courses/${course2Id}/branches/${branch2Id}`)
        .set('Authorization', `Bearer ${b1MgrToken}`)
        .send({ fee_override: 999 })
        .expect(403);
      expect(selOtherBranchPrice.body.error.code).toBe('BRANCH_ACCESS_DENIED');

      await request(app)
        .get(`/v1/institutes/${instA.instituteId}/courses?branch_id=${branch2Id}`)
        .set('Authorization', `Bearer ${b1MgrToken}`)
        .expect(403);

      // Selected-branch manager CAN update pricing on their own assigned Branch 1!
      const selOwnBranchPrice = await request(app)
        .put(`/v1/institutes/${instA.instituteId}/courses/${course1.id}/branches/${branch1Id}`)
        .set('Authorization', `Bearer ${b1MgrToken}`)
        .send({ fee_override: 21000 })
        .expect(200);
      expect(selOwnBranchPrice.body.data.branch.effective_fee).toBe('21000.00');

      // Selected-branch manager gets only Branch 1 in GET /courses/:courseId/branches
      const selVisibleBranches = await request(app)
        .get(`/v1/institutes/${instA.instituteId}/courses/${course2Id}/branches`)
        .set('Authorization', `Bearer ${b1MgrToken}`)
        .expect(200);
      expect(
        (selVisibleBranches.body.data.branches as Array<{ branch_id: string }>).map(
          (b) => b.branch_id,
        ),
      ).toEqual([branch1Id]);

      // Professor role member can read but cannot write
      const profMemberRes = await request(app)
        .post(`/v1/institutes/${instA.instituteId}/members`)
        .set('Authorization', `Bearer ${instA.accessToken}`)
        .send({
          first_name: 'Prof',
          last_name: 'Reader',
          email: `prof.reader.${uid}@example.com`,
          branch_access_type: 'all',
          role_ids: [profRole.id],
        })
        .expect(201);
      const profMemberId = profMemberRes.body.data.member.id as string;
      await request(app)
        .post(`/v1/institutes/${instA.instituteId}/members/${profMemberId}/invite`)
        .set('Authorization', `Bearer ${instA.accessToken}`)
        .send({})
        .expect(201);
      const profInvTok = invitationNotices.find((n) => n.memberId === profMemberId)!.token;
      const profAccRes = await request(app)
        .post('/v1/institutes/invitations/accept')
        .send({ token: profInvTok, password: 'ProfPassword123!' })
        .expect(200);
      const profToken = profAccRes.body.data.access_token as string;
      createdAuthIds.push(profAccRes.body.data.account.id as string);

      await request(app)
        .get(`/v1/institutes/${instA.instituteId}/courses`)
        .set('Authorization', `Bearer ${profToken}`)
        .expect(200);
      const profMutate = await request(app)
        .post(`/v1/institutes/${instA.instituteId}/subjects`)
        .set('Authorization', `Bearer ${profToken}`)
        .send({ name: 'Blocked' })
        .expect(403);
      expect(profMutate.body.error.code).toBe('PERMISSION_DENIED');

      // Cross-institute isolation & direct Supabase RLS enforcement
      const instBCourseRes = await request(app)
        .post(`/v1/institutes/${instB.instituteId}/courses`)
        .set('Authorization', `Bearer ${instB.accessToken}`)
        .send({ name: 'Inst B Course', base_fee: 5000 })
        .expect(201);
      const instBCourseId = instBCourseRes.body.data.course.id as string;

      const instBSubjRes = await request(app)
        .post(`/v1/institutes/${instB.instituteId}/subjects`)
        .set('Authorization', `Bearer ${instB.accessToken}`)
        .send({ name: 'Inst B Subject' })
        .expect(201);
      const instBSubjectId = instBSubjRes.body.data.subject.id as string;

      // Cross-institute subject assignment rejected (404 SUBJECT_NOT_FOUND)
      const crossSubjAssign = await request(app)
        .post(`/v1/institutes/${instA.instituteId}/courses/${course1.id}/subjects`)
        .set('Authorization', `Bearer ${instA.accessToken}`)
        .send({ subject_id: instBSubjectId })
        .expect(404);
      expect(crossSubjAssign.body.error.code).toBe('SUBJECT_NOT_FOUND');

      // Cross-institute branch assignment rejected (404 BRANCH_NOT_FOUND)
      const crossBranchAssign = await request(app)
        .put(`/v1/institutes/${instA.instituteId}/courses/${course1.id}/branches`)
        .set('Authorization', `Bearer ${instA.accessToken}`)
        .send({
          branch_availability_type: 'selected',
          branches: [{ branch_id: instB.mainBranchId }],
        })
        .expect(404);
      expect(crossBranchAssign.body.error.code).toBe('BRANCH_NOT_FOUND');

      // Direct RLS: Inst B owner cannot read Inst A courses or insert into Inst A academic tables
      const { data: rlsCrossCourses } = await userDb(instB.accessToken)
        .from('academic_courses')
        .select('id')
        .eq('institute_id', instA.instituteId);
      expect(rlsCrossCourses ?? []).toEqual([]);

      const { error: rlsCrossInsert } = await userDb(instB.accessToken)
        .from('academic_sessions')
        .insert({
          institute_id: instA.instituteId,
          name: 'Cross Bypass',
          start_date: '2026-01-01',
          end_date: '2026-02-01',
        });
      expect(rlsCrossInsert).not.toBeNull();

      // Direct RLS: Selected-branch manager cannot insert their branch into a 'selected' course directly
      const { error: rlsSelCourseBranchInsert } = await userDb(b1MgrToken)
        .from('academic_course_branches')
        .insert({
          institute_id: instA.instituteId,
          course_id: course1.id,
          branch_id: branch2Id,
          fee_override: 100,
        });
      expect(rlsSelCourseBranchInsert).not.toBeNull();

      // Course lifecycle: deactivate, reactivate, archive (archived immutable)
      const deactCourse = await request(app)
        .post(`/v1/institutes/${instA.instituteId}/courses/${course1.id}/deactivate`)
        .set('Authorization', `Bearer ${instA.accessToken}`)
        .expect(200);
      expect(deactCourse.body.data.course.status).toBe('inactive');

      const reactCourse = await request(app)
        .post(`/v1/institutes/${instA.instituteId}/courses/${course1.id}/reactivate`)
        .set('Authorization', `Bearer ${instA.accessToken}`)
        .expect(200);
      expect(reactCourse.body.data.course.status).toBe('active');

      const archCourse = await request(app)
        .post(`/v1/institutes/${instA.instituteId}/courses/${course1.id}/archive`)
        .set('Authorization', `Bearer ${instA.accessToken}`)
        .expect(200);
      expect(archCourse.body.data.course.status).toBe('archived');

      const updArchCourse = await request(app)
        .patch(`/v1/institutes/${instA.instituteId}/courses/${course1.id}`)
        .set('Authorization', `Bearer ${instA.accessToken}`)
        .send({ name: 'Mutated After Archive' })
        .expect(409);
      expect(updArchCourse.body.error.code).toBe('COURSE_ARCHIVED');

      // Verify Inst B's course remains untouched
      const instBGet = await request(app)
        .get(`/v1/institutes/${instB.instituteId}/courses/${instBCourseId}`)
        .set('Authorization', `Bearer ${instB.accessToken}`)
        .expect(200);
      expect(instBGet.body.data.course.status).toBe('active');
    },
    300_000,
  );
});
