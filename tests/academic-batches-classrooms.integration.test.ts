import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { adminDb, userDb } from '../src/config/db.js';
import { env } from '../src/config/env.js';
import { type ActivationNotice, createAuthService } from '../src/modules/auth/institute/index.js';
import {
  createInstitutesRouter,
  type MemberInvitationNotice,
} from '../src/modules/institutes/index.js';
import { getRegistrationRefs, retireTrialForFixture } from './helpers/registration.js';

const hasLiveSupabase = Boolean(
  env.SUPABASE_URL &&
    env.SUPABASE_PUBLISHABLE_KEY &&
    (env.SUPABASE_SECRET_KEY || env.SUPABASE_SERVICE_ROLE_KEY) &&
    env.SUPABASE_JWT_SECRET,
);

const describeLive = hasLiveSupabase ? describe : describe.skip;

describeLive('Task 13 — Batch and Classroom Management (live Supabase)', () => {
  const activationNotices: ActivationNotice[] = [];
  const invitationNotices: MemberInvitationNotice[] = [];
  const createdSessionIds: string[] = [];
  const createdCourseIds: string[] = [];
  const createdBatchIds: string[] = [];
  const createdClassroomIds: string[] = [];
  const createdOverrideKeys: Array<{ subscriptionId: string; featureId: string }> = [];

  const FIXTURE_PASSWORD = 'FixturePassword123!';
  const uid = randomUUID().slice(0, 8);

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

  interface OwnerFixture {
    authId: string;
    instituteId: string;
    mainBranchId: string;
    accessToken: string;
  }

  let instA!: OwnerFixture;
  let instB!: OwnerFixture;
  let instUnsub!: OwnerFixture;
  let subAId!: string;
  let branch2Id!: string;
  let inactiveBranchId!: string;
  let activeSessionId!: string;
  let completedSessionId!: string;
  let courseAllId!: string;
  let courseSelId!: string;
  let courseInactiveId!: string;
  let adminRoleId!: string;
  let profRoleId!: string;
  let sharedMainBatchId!: string;
  let sharedBranch2BatchId!: string;

  const ensureReusableOwnerInstitute = async (
    email: string,
    phone: string,
    instituteName: string,
  ): Promise<OwnerFixture> => {
    const loginRes = await request(app)
      .post('/v1/auth/institute/login')
      .send({ identifier: email, password: FIXTURE_PASSWORD });

    if (loginRes.status === 200) {
      const accessToken = loginRes.body.data.access_token as string;
      const authId = loginRes.body.data.account.id as string;
      const listRes = await request(app)
        .get('/v1/institutes')
        .set('Authorization', `Bearer ${accessToken}`)
        .expect(200);

      const inst = (listRes.body.data.institutes as Array<{ id: string; status: string }>).find(
        (i) => i.status === 'active',
      );

      if (inst) {
        const branchesRes = await request(app)
          .get(`/v1/institutes/${inst.id}/branches`)
          .set('Authorization', `Bearer ${accessToken}`)
          .expect(200);
        const mainBranch =
          (branchesRes.body.data.branches as Array<{ id: string; is_default: boolean }>).find(
            (b) => b.is_default,
          ) ?? branchesRes.body.data.branches[0];

        return {
          authId,
          instituteId: inst.id,
          mainBranchId: mainBranch.id,
          accessToken,
        };
      }
    }

    await request(app)
      .post('/v1/institutes/register')
      .send({
        first_name: 'Fixture',
        last_name: 'Owner',
        email,
        phone,
        institute_name: instituteName,
        city: 'Pune',
        state: 'MH',
      })
      .expect(201);

    const { authId, instituteId, mainBranchId } = await getRegistrationRefs(email);
    const token = [...activationNotices].reverse().find((n) => n.authId === authId)!.token;

    const act = await request(app)
      .post('/v1/institutes/activate')
      .send({ token, password: FIXTURE_PASSWORD })
      .expect(200);
    const accessToken = act.body.data.access_token as string;
    await retireTrialForFixture(authId);

    await request(app)
      .post(`/v1/institutes/${instituteId}/setup`)
      .set('Authorization', `Bearer ${accessToken}`)
      .send({})
      .expect(200);

    return { authId, instituteId, mainBranchId, accessToken };
  };

  const ensureReusablePlanVersionId = async (): Promise<string> => {
    const { data: planExisting } = await adminDb()
      .from('platform_plans')
      .select('id')
      .eq('code', 'task13-fixture-plan')
      .maybeSingle();

    let planId = planExisting?.id;
    if (!planId) {
      const { data: plan, error: planErr } = await adminDb()
        .from('platform_plans')
        .upsert(
          {
            code: 'task13-fixture-plan',
            name: 'Task 13 Fixture Plan',
            status: 'active',
          },
          { onConflict: 'code' },
        )
        .select('id')
        .single();
      if (planErr || !plan) throw planErr ?? new Error('Fixture plan insert failed');
      planId = plan.id;
    }

    const { data: existingVersion } = await adminDb()
      .from('platform_plan_versions')
      .select('id')
      .eq('plan_id', planId)
      .eq('status', 'published')
      .limit(1)
      .maybeSingle();

    if (existingVersion) {
      return existingVersion.id;
    }

    const { data: platformActor, error: paErr } = await adminDb()
      .from('platform_auth')
      .select('id')
      .limit(1)
      .single();
    if (paErr || !platformActor) throw paErr ?? new Error('Missing platform_auth actor');

    const { data: version, error: verErr } = await adminDb()
      .from('platform_plan_versions')
      .insert({
        plan_id: planId,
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
    if (verErr || !version) throw verErr ?? new Error('Fixture plan version insert failed');

    const { data: features, error: featErr } = await adminDb()
      .from('platform_features')
      .select('id, feature_type');
    if (featErr) throw featErr;

    const entitlementsPayload = (features ?? []).map((f) => ({
      plan_version_id: version.id,
      feature_id: f.id,
      is_enabled: true,
      limit_value: f.feature_type !== 'limit' ? null : 50,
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
    return version.id;
  };

  const ensureReusableActiveSubscription = async (
    ownerAuthId: string,
    planVersionId: string,
  ): Promise<string> => {
    const { data: existingSub } = await adminDb()
      .from('platform_subscriptions')
      .select('id')
      .eq('owner_auth_id', ownerAuthId)
      .eq('status', 'active')
      .maybeSingle();

    if (existingSub) {
      return existingSub.id;
    }

    const { data: sub, error: subErr } = await adminDb().rpc(
      'service_activate_owner_subscription',
      {
        p_owner_auth_id: ownerAuthId,
        p_plan_version_id: planVersionId,
        p_payment_confirmed: true,
        p_payment_reference: `FIXTURE-PAY-${ownerAuthId.slice(0, 8)}`,
      },
    );
    if (subErr || !sub) throw subErr ?? new Error('Subscription activation failed');
    return (sub as { id: string }).id;
  };

  const ensureReusableBranch = async (
    instituteId: string,
    accessToken: string,
    name: string,
    targetStatus: 'active' | 'inactive' = 'active',
  ): Promise<string> => {
    const res = await request(app)
      .get(`/v1/institutes/${instituteId}/branches?limit=100`)
      .set('Authorization', `Bearer ${accessToken}`)
      .expect(200);

    const existing = (
      res.body.data.branches as Array<{ id: string; name: string; status: string }>
    ).find((b) => b.name === name);

    if (existing) {
      if (existing.status !== targetStatus) {
        const action = targetStatus === 'active' ? 'activate' : 'deactivate';
        await request(app)
          .post(`/v1/institutes/${instituteId}/branches/${existing.id}/${action}`)
          .set('Authorization', `Bearer ${accessToken}`)
          .send({})
          .expect(200);
      }
      return existing.id;
    }

    const created = await request(app)
      .post(`/v1/institutes/${instituteId}/branches`)
      .set('Authorization', `Bearer ${accessToken}`)
      .send({ name, city: 'Pune', state: 'MH' })
      .expect(201);
    const branchId = created.body.data.branch.id as string;

    if (targetStatus === 'inactive') {
      await request(app)
        .post(`/v1/institutes/${instituteId}/branches/${branchId}/deactivate`)
        .set('Authorization', `Bearer ${accessToken}`)
        .send({})
        .expect(200);
    }

    return branchId;
  };

  const ensureReusableStaffMember = async (options: {
    instituteId: string;
    ownerAccessToken: string;
    firstName: string;
    lastName: string;
    email: string;
    branchAccessType: 'all' | 'selected';
    branchIds?: string[];
    roleIds: string[];
  }): Promise<string> => {
    const loginRes = await request(app)
      .post('/v1/auth/institute/login')
      .send({ identifier: options.email, password: FIXTURE_PASSWORD });

    if (loginRes.status === 200) {
      return loginRes.body.data.access_token as string;
    }

    const memberRes = await request(app)
      .post(`/v1/institutes/${options.instituteId}/members`)
      .set('Authorization', `Bearer ${options.ownerAccessToken}`)
      .send({
        first_name: options.firstName,
        last_name: options.lastName,
        email: options.email,
        branch_access_type: options.branchAccessType,
        ...(options.branchIds ? { branch_ids: options.branchIds } : {}),
        role_ids: options.roleIds,
      })
      .expect(201);
    const memberId = memberRes.body.data.member.id as string;

    await request(app)
      .post(`/v1/institutes/${options.instituteId}/members/${memberId}/invite`)
      .set('Authorization', `Bearer ${options.ownerAccessToken}`)
      .send({})
      .expect(201);

    const invToken = [...invitationNotices].reverse().find((n) => n.memberId === memberId)!.token;
    const acceptRes = await request(app)
      .post('/v1/institutes/invitations/accept')
      .send({ token: invToken, password: FIXTURE_PASSWORD })
      .expect(200);

    return acceptRes.body.data.access_token as string;
  };

  beforeAll(async () => {
    [instA, instB, instUnsub] = await Promise.all([
      ensureReusableOwnerInstitute(
        'task13.fixture.owner.a@example.com',
        '+919870001301',
        'Task 13 Fixture Academy A',
      ),
      ensureReusableOwnerInstitute(
        'task13.fixture.owner.b@example.com',
        '+919870001302',
        'Task 13 Fixture Academy B',
      ),
      ensureReusableOwnerInstitute(
        'task13.fixture.owner.unsub@example.com',
        '+919870001303',
        'Task 13 Fixture Unsub Academy',
      ),
    ]);

    const fixturePlanVersionId = await ensureReusablePlanVersionId();
    [subAId] = await Promise.all([
      ensureReusableActiveSubscription(instA.authId, fixturePlanVersionId),
      ensureReusableActiveSubscription(instB.authId, fixturePlanVersionId),
    ]);

    const [b2, bInact, activeSessRes, closedSessRes, cAllRes, cSelRes, cInactRes] =
      await Promise.all([
        ensureReusableBranch(instA.instituteId, instA.accessToken, 'Task 13 Branch Two', 'active'),
        ensureReusableBranch(
          instA.instituteId,
          instA.accessToken,
          'Task 13 Dormant Branch',
          'inactive',
        ),
        request(app)
          .post(`/v1/institutes/${instA.instituteId}/academic-sessions`)
          .set('Authorization', `Bearer ${instA.accessToken}`)
          .send({ name: `Session ${uid}`, start_date: '2026-04-01', end_date: '2027-03-31' })
          .expect(201),
        request(app)
          .post(`/v1/institutes/${instA.instituteId}/academic-sessions`)
          .set('Authorization', `Bearer ${instA.accessToken}`)
          .send({
            name: `Closed Session ${uid}`,
            start_date: '2025-04-01',
            end_date: '2026-03-31',
          })
          .expect(201),
        request(app)
          .post(`/v1/institutes/${instA.instituteId}/courses`)
          .set('Authorization', `Bearer ${instA.accessToken}`)
          .send({
            name: `All-Branch Course ${uid}`,
            base_fee: 15000,
            branch_availability_type: 'all',
          })
          .expect(201),
        request(app)
          .post(`/v1/institutes/${instA.instituteId}/courses`)
          .set('Authorization', `Bearer ${instA.accessToken}`)
          .send({
            name: `Main-Only Course ${uid}`,
            base_fee: 20000,
            branch_availability_type: 'selected',
            branches: [{ branch_id: instA.mainBranchId }],
          })
          .expect(201),
        request(app)
          .post(`/v1/institutes/${instA.instituteId}/courses`)
          .set('Authorization', `Bearer ${instA.accessToken}`)
          .send({
            name: `Inactive Course ${uid}`,
            base_fee: 10000,
            branch_availability_type: 'all',
          })
          .expect(201),
      ]);

    branch2Id = b2;
    inactiveBranchId = bInact;
    activeSessionId = activeSessRes.body.data.session.id as string;
    completedSessionId = closedSessRes.body.data.session.id as string;
    courseAllId = cAllRes.body.data.course.id as string;
    courseSelId = cSelRes.body.data.course.id as string;
    courseInactiveId = cInactRes.body.data.course.id as string;
    createdSessionIds.push(activeSessionId, completedSessionId);
    createdCourseIds.push(courseAllId, courseSelId, courseInactiveId);

    await Promise.all([
      request(app)
        .post(`/v1/institutes/${instA.instituteId}/academic-sessions/${activeSessionId}/activate`)
        .set('Authorization', `Bearer ${instA.accessToken}`)
        .expect(200),
      request(app)
        .post(
          `/v1/institutes/${instA.instituteId}/academic-sessions/${completedSessionId}/complete`,
        )
        .set('Authorization', `Bearer ${instA.accessToken}`)
        .expect(200),
      request(app)
        .post(`/v1/institutes/${instA.instituteId}/courses/${courseInactiveId}/deactivate`)
        .set('Authorization', `Bearer ${instA.accessToken}`)
        .expect(200),
    ]);
  }, 120_000);

  afterAll(async () => {
    for (const ov of createdOverrideKeys) {
      await adminDb()
        .from('platform_subscription_overrides')
        .delete()
        .eq('subscription_id', ov.subscriptionId)
        .eq('feature_id', ov.featureId);
    }
    if (createdClassroomIds.length > 0) {
      await adminDb().from('institute_classrooms').delete().in('id', createdClassroomIds);
    }
    if (createdBatchIds.length > 0) {
      await adminDb().from('academic_batches').delete().in('id', createdBatchIds);
    }
    if (createdCourseIds.length > 0) {
      await adminDb().from('academic_course_branches').delete().in('course_id', createdCourseIds);
      await adminDb().from('academic_courses').delete().in('id', createdCourseIds);
    }
    if (createdSessionIds.length > 0) {
      await adminDb().from('academic_sessions').delete().in('id', createdSessionIds);
    }
  }, 20_000);

  it(
    'enforces subscription gating, academic.enabled entitlement, permissions, and predefined role mappings',
    async () => {
      // Unsubscribed institute allows GETs (200) and blocks mutations (403 SUBSCRIPTION_REQUIRED)
      const [unsubGetB, unsubGetR, unsubPostB, unsubPostR] = await Promise.all([
        request(app)
          .get(`/v1/institutes/${instUnsub.instituteId}/batches`)
          .set('Authorization', `Bearer ${instUnsub.accessToken}`),
        request(app)
          .get(`/v1/institutes/${instUnsub.instituteId}/classrooms`)
          .set('Authorization', `Bearer ${instUnsub.accessToken}`),
        request(app)
          .post(`/v1/institutes/${instUnsub.instituteId}/batches`)
          .set('Authorization', `Bearer ${instUnsub.accessToken}`)
          .send({
            branch_id: instUnsub.mainBranchId,
            course_id: courseAllId,
            name: 'Blocked Batch',
          }),
        request(app)
          .post(`/v1/institutes/${instUnsub.instituteId}/classrooms`)
          .set('Authorization', `Bearer ${instUnsub.accessToken}`)
          .send({ branch_id: instUnsub.mainBranchId, name: 'Blocked Room' }),
      ]);
      expect(unsubGetB.status).toBe(200);
      expect(unsubGetR.status).toBe(200);
      expect(unsubPostB.status).toBe(403);
      expect(unsubPostB.body.error.code).toBe('SUBSCRIPTION_REQUIRED');
      expect(unsubPostR.status).toBe(403);
      expect(unsubPostR.body.error.code).toBe('SUBSCRIPTION_REQUIRED');

      // academic.enabled = false override blocks batch & classroom mutations (HTTP + RPC)
      const [{ data: acadFeat }, { data: platformActor }] = await Promise.all([
        adminDb().from('platform_features').select('id').eq('key', 'academic.enabled').single(),
        adminDb().from('platform_auth').select('id').limit(1).single(),
      ]);
      if (!acadFeat || !platformActor) throw new Error('Missing feature or platform actor');

      await adminDb().from('platform_subscription_overrides').upsert(
        {
          owner_auth_id: instA.authId,
          subscription_id: subAId,
          feature_id: acadFeat.id,
          is_enabled: false,
          reason: 'Task 13 academic.enabled check',
          created_by: platformActor.id,
        },
        { onConflict: 'subscription_id,feature_id' },
      );
      createdOverrideKeys.push({ subscriptionId: subAId, featureId: acadFeat.id });

      const [entBatch, entRoom, rpcDisabled] = await Promise.all([
        request(app)
          .post(`/v1/institutes/${instA.instituteId}/batches`)
          .set('Authorization', `Bearer ${instA.accessToken}`)
          .send({
            branch_id: instA.mainBranchId,
            course_id: courseAllId,
            name: 'Blocked Entitlement Batch',
          }),
        request(app)
          .post(`/v1/institutes/${instA.instituteId}/classrooms`)
          .set('Authorization', `Bearer ${instA.accessToken}`)
          .send({ branch_id: instA.mainBranchId, name: 'Blocked Entitlement Room' }),
        userDb(instA.accessToken).rpc('create_academic_batch', {
          p_institute_id: instA.instituteId,
          p_branch_id: instA.mainBranchId,
          p_course_id: courseAllId,
          p_name: 'RPC Blocked',
        }),
      ]);
      expect(entBatch.status).toBe(403);
      expect(entBatch.body.error.code).toBe('ENTITLEMENT_DISABLED');
      expect(entRoom.status).toBe(403);
      expect(entRoom.body.error.code).toBe('ENTITLEMENT_DISABLED');
      expect(rpcDisabled.error?.message).toContain('ENTITLEMENT_DISABLED');

      await adminDb()
        .from('platform_subscription_overrides')
        .delete()
        .eq('subscription_id', subAId)
        .eq('feature_id', acadFeat.id);

      // Verify permissions catalog & predefined role mappings
      const [permsRes, rolesRes] = await Promise.all([
        request(app)
          .get(`/v1/institutes/${instA.instituteId}/permissions`)
          .set('Authorization', `Bearer ${instA.accessToken}`)
          .expect(200),
        request(app)
          .get(`/v1/institutes/${instA.instituteId}/roles`)
          .set('Authorization', `Bearer ${instA.accessToken}`)
          .expect(200),
      ]);

      const academicGroup = (
        permsRes.body.data.modules as Array<{
          module: string;
          permissions: Array<{ id: string; key: string }>;
        }>
      ).find((m) => m.module === 'academic')!;
      expect(academicGroup.permissions.map((p) => p.key)).toEqual(
        expect.arrayContaining([
          'academic.batches.read',
          'academic.batches.manage',
          'academic.classrooms.read',
          'academic.classrooms.manage',
        ]),
      );

      const roles = rolesRes.body.data.roles as Array<{
        id: string;
        system_key: string | null;
        permissions: Array<{ key: string }>;
      }>;
      const adminRole = roles.find((r) => r.system_key === 'administrator')!;
      const profRole = roles.find((r) => r.system_key === 'professor')!;
      const recRole = roles.find((r) => r.system_key === 'receptionist')!;
      const accRole = roles.find((r) => r.system_key === 'accountant')!;
      const counRole = roles.find((r) => r.system_key === 'counselor')!;
      adminRoleId = adminRole.id;
      profRoleId = profRole.id;

      expect(adminRole.permissions.map((p) => p.key)).toEqual(
        expect.arrayContaining([
          'academic.batches.read',
          'academic.batches.manage',
          'academic.classrooms.read',
          'academic.classrooms.manage',
        ]),
      );
      for (const nonAdmin of [profRole, recRole, accRole, counRole]) {
        const keys = nonAdmin.permissions.map((p) => p.key);
        expect(keys).toEqual(
          expect.arrayContaining(['academic.batches.read', 'academic.classrooms.read']),
        );
        expect(keys).not.toContain('academic.batches.manage');
        expect(keys).not.toContain('academic.classrooms.manage');
      }
    },
    120_000,
  );

  it(
    'validates batch creation, course availability preservation, dates/capacity, lifecycle transitions, and filtering',
    async () => {
      // Negative creation rules in parallel
      const [inactBranchRes, unavailRes, inactCourseRes, closedSessRes] = await Promise.all([
        request(app)
          .post(`/v1/institutes/${instA.instituteId}/batches`)
          .set('Authorization', `Bearer ${instA.accessToken}`)
          .send({ branch_id: inactiveBranchId, course_id: courseAllId, name: 'Inactive Branch' }),
        request(app)
          .post(`/v1/institutes/${instA.instituteId}/batches`)
          .set('Authorization', `Bearer ${instA.accessToken}`)
          .send({ branch_id: branch2Id, course_id: courseSelId, name: 'Unavailable Course' }),
        request(app)
          .post(`/v1/institutes/${instA.instituteId}/batches`)
          .set('Authorization', `Bearer ${instA.accessToken}`)
          .send({
            branch_id: instA.mainBranchId,
            course_id: courseInactiveId,
            name: 'Inactive Course',
          }),
        request(app)
          .post(`/v1/institutes/${instA.instituteId}/batches`)
          .set('Authorization', `Bearer ${instA.accessToken}`)
          .send({
            branch_id: instA.mainBranchId,
            course_id: courseAllId,
            session_id: completedSessionId,
            name: 'Closed Session',
          }),
      ]);
      expect(inactBranchRes.status).toBe(403);
      expect(unavailRes.status).toBe(409);
      expect(unavailRes.body.error.code).toBe('COURSE_NOT_AVAILABLE_AT_BRANCH');
      expect(inactCourseRes.status).toBe(409);
      expect(inactCourseRes.body.error.code).toBe('COURSE_NOT_ACTIVE');
      expect(closedSessRes.status).toBe(409);
      expect(closedSessRes.body.error.code).toBe('SESSION_NOT_ASSIGNABLE');

      // Create Batch 1 (default active, no session, null capacity) & Batch 2 (upcoming, session, capacity 30) & Batch 3 (for cancel)
      const [batch1Res, batch2Res, batch3Res] = await Promise.all([
        request(app)
          .post(`/v1/institutes/${instA.instituteId}/batches`)
          .set('Authorization', `Bearer ${instA.accessToken}`)
          .send({
            branch_id: instA.mainBranchId,
            course_id: courseSelId,
            name: `Main Batch ${uid}`,
            description: 'Default active unlimited batch',
          })
          .expect(201),
        request(app)
          .post(`/v1/institutes/${instA.instituteId}/batches`)
          .set('Authorization', `Bearer ${instA.accessToken}`)
          .send({
            branch_id: branch2Id,
            course_id: courseAllId,
            session_id: activeSessionId,
            name: `Branch2 Upcoming ${uid}`,
            capacity: 30,
            start_date: '2026-06-01',
            end_date: '2026-12-31',
            status: 'upcoming',
          })
          .expect(201),
        request(app)
          .post(`/v1/institutes/${instA.instituteId}/batches`)
          .set('Authorization', `Bearer ${instA.accessToken}`)
          .send({
            branch_id: instA.mainBranchId,
            course_id: courseAllId,
            name: `Batch Cancel ${uid}`,
            status: 'upcoming',
          })
          .expect(201),
      ]);

      const batch1 = batch1Res.body.data.batch as {
        id: string;
        code: string;
        status: string;
        capacity: number | null;
        session_id: string | null;
        branch: { id: string };
        course: { id: string };
      };
      sharedMainBatchId = batch1.id;
      const batch2Id = batch2Res.body.data.batch.id as string;
      sharedBranch2BatchId = batch2Id;
      const batch3Id = batch3Res.body.data.batch.id as string;
      createdBatchIds.push(batch1.id, batch2Id, batch3Id);

      expect(batch1.code).toMatch(/^BAT-[A-Z0-9]{8}$/);
      expect(batch1.status).toBe('active');
      expect(batch1.capacity).toBeNull();
      expect(batch1.session_id).toBeNull();
      expect(batch1.branch.id).toBe(instA.mainBranchId);
      expect(batch1.course.id).toBe(courseSelId);
      expect(batch2Res.body.data.batch.status).toBe('upcoming');
      expect(batch2Res.body.data.batch.session.id).toBe(activeSessionId);

      // Remove Main Branch from courseSel -> existing Batch 1 preserved, new incompatible batch rejected
      await request(app)
        .put(`/v1/institutes/${instA.instituteId}/courses/${courseSelId}/branches`)
        .set('Authorization', `Bearer ${instA.accessToken}`)
        .send({ branch_availability_type: 'selected', branches: [{ branch_id: branch2Id }] })
        .expect(200);

      const [preservedGet, incompatNew] = await Promise.all([
        request(app)
          .get(`/v1/institutes/${instA.instituteId}/batches/${batch1.id}`)
          .set('Authorization', `Bearer ${instA.accessToken}`),
        request(app)
          .post(`/v1/institutes/${instA.instituteId}/batches`)
          .set('Authorization', `Bearer ${instA.accessToken}`)
          .send({
            branch_id: instA.mainBranchId,
            course_id: courseSelId,
            name: 'Incompatible New Batch',
          }),
      ]);
      expect(preservedGet.status).toBe(200);
      expect(incompatNew.status).toBe(409);
      expect(incompatNew.body.error.code).toBe('COURSE_NOT_AVAILABLE_AT_BRANCH');

      // Update Batch 2 (date range check vs existing start_date + capacity update)
      await request(app)
        .patch(`/v1/institutes/${instA.instituteId}/batches/${batch2Id}`)
        .set('Authorization', `Bearer ${instA.accessToken}`)
        .send({ end_date: '2026-05-01' })
        .expect(400);

      const batch2Upd = await request(app)
        .patch(`/v1/institutes/${instA.instituteId}/batches/${batch2Id}`)
        .set('Authorization', `Bearer ${instA.accessToken}`)
        .send({ capacity: 25, name: `Branch2 Updated ${uid}` })
        .expect(200);
      expect(batch2Upd.body.data.batch.capacity).toBe(25);

      // Lifecycle: upcoming -> complete blocked; upcoming -> activate -> complete -> archive
      const completeUpcoming = await request(app)
        .post(`/v1/institutes/${instA.instituteId}/batches/${batch2Id}/complete`)
        .set('Authorization', `Bearer ${instA.accessToken}`)
        .expect(409);
      expect(completeUpcoming.body.error.code).toBe('BATCH_NOT_ACTIVE');

      await request(app)
        .post(`/v1/institutes/${instA.instituteId}/batches/${batch2Id}/activate`)
        .set('Authorization', `Bearer ${instA.accessToken}`)
        .expect(200);
      await request(app)
        .post(`/v1/institutes/${instA.instituteId}/batches/${batch2Id}/complete`)
        .set('Authorization', `Bearer ${instA.accessToken}`)
        .expect(200);

      const patchCompleted = await request(app)
        .patch(`/v1/institutes/${instA.instituteId}/batches/${batch2Id}`)
        .set('Authorization', `Bearer ${instA.accessToken}`)
        .send({ name: 'Cannot Edit Completed' })
        .expect(409);
      expect(patchCompleted.body.error.code).toBe('BATCH_COMPLETED');

      await request(app)
        .post(`/v1/institutes/${instA.instituteId}/batches/${batch2Id}/archive`)
        .set('Authorization', `Bearer ${instA.accessToken}`)
        .expect(200);

      // Cancel Batch 3 -> cannot activate
      const cancelB3 = await request(app)
        .post(`/v1/institutes/${instA.instituteId}/batches/${batch3Id}/cancel`)
        .set('Authorization', `Bearer ${instA.accessToken}`)
        .expect(200);
      expect(cancelB3.body.data.batch.status).toBe('cancelled');
      await request(app)
        .post(`/v1/institutes/${instA.instituteId}/batches/${batch3Id}/activate`)
        .set('Authorization', `Bearer ${instA.accessToken}`)
        .expect(409);

      // Search & filters
      const [listFiltered, listArchived] = await Promise.all([
        request(app)
          .get(
            `/v1/institutes/${instA.instituteId}/batches?branch_id=${instA.mainBranchId}&course_id=${courseSelId}&status=active&search=${uid}`,
          )
          .set('Authorization', `Bearer ${instA.accessToken}`)
          .expect(200),
        request(app)
          .get(
            `/v1/institutes/${instA.instituteId}/batches?session_id=${activeSessionId}&include_archived=true`,
          )
          .set('Authorization', `Bearer ${instA.accessToken}`)
          .expect(200),
      ]);
      expect(listFiltered.body.data.batches.map((b: { id: string }) => b.id)).toEqual([batch1.id]);
      expect(listArchived.body.data.batches.some((b: { id: string }) => b.id === batch2Id)).toBe(
        true,
      );
    },
    120_000,
  );

  it(
    'validates classroom creation, JSONB amenities, lifecycle transitions, and filtering',
    async () => {
      const [badHttp, badRpc, room1Res, room2Res] = await Promise.all([
        request(app)
          .post(`/v1/institutes/${instA.instituteId}/classrooms`)
          .set('Authorization', `Bearer ${instA.accessToken}`)
          .send({
            branch_id: instA.mainBranchId,
            name: 'Bad Amenities Room',
            amenities: { unauthorized_key: true },
          }),
        userDb(instA.accessToken).rpc('create_institute_classroom', {
          p_institute_id: instA.instituteId,
          p_branch_id: instA.mainBranchId,
          p_name: 'RPC Bad Amenities',
          p_amenities: { unknown: 'nope' },
        }),
        request(app)
          .post(`/v1/institutes/${instA.instituteId}/classrooms`)
          .set('Authorization', `Bearer ${instA.accessToken}`)
          .send({
            branch_id: instA.mainBranchId,
            name: `Hall A ${uid}`,
            capacity: 50,
            description: 'Primary lecture hall',
            amenities: {
              has_projector: true,
              has_ac: true,
              seating_type: 'desks',
              equipment: ['Smart Board', 'Mic'],
            },
          })
          .expect(201),
        request(app)
          .post(`/v1/institutes/${instA.instituteId}/classrooms`)
          .set('Authorization', `Bearer ${instA.accessToken}`)
          .send({
            branch_id: branch2Id,
            name: `Hall B ${uid}`,
            capacity: 35,
          })
          .expect(201),
      ]);

      expect(badHttp.status).toBe(400);
      expect(badRpc.error?.message).toContain('INVALID_CLASSROOM_AMENITIES');

      const room1 = room1Res.body.data.classroom as { id: string; code: string; status: string };
      const room2Id = room2Res.body.data.classroom.id as string;
      createdClassroomIds.push(room1.id, room2Id);
      expect(room1.code).toMatch(/^CLS-[A-Z0-9]{8}$/);
      expect(room1.status).toBe('active');

      // Update & lifecycle: deactivate -> reactivate; archive -> immutable
      const room1Upd = await request(app)
        .patch(`/v1/institutes/${instA.instituteId}/classrooms/${room1.id}`)
        .set('Authorization', `Bearer ${instA.accessToken}`)
        .send({ capacity: 55, amenities: { has_wifi: true, seating_type: 'auditorium' } })
        .expect(200);
      expect(room1Upd.body.data.classroom.capacity).toBe(55);
      expect(room1Upd.body.data.classroom.amenities.seating_type).toBe('auditorium');

      const deactRoom = await request(app)
        .post(`/v1/institutes/${instA.instituteId}/classrooms/${room1.id}/deactivate`)
        .set('Authorization', `Bearer ${instA.accessToken}`)
        .expect(200);
      expect(deactRoom.body.data.classroom.status).toBe('inactive');

      const reactRoom = await request(app)
        .post(`/v1/institutes/${instA.instituteId}/classrooms/${room1.id}/reactivate`)
        .set('Authorization', `Bearer ${instA.accessToken}`)
        .expect(200);
      expect(reactRoom.body.data.classroom.status).toBe('active');

      const archRoom2 = await request(app)
        .post(`/v1/institutes/${instA.instituteId}/classrooms/${room2Id}/archive`)
        .set('Authorization', `Bearer ${instA.accessToken}`)
        .expect(200);
      expect(archRoom2.body.data.classroom.status).toBe('archived');

      await request(app)
        .patch(`/v1/institutes/${instA.instituteId}/classrooms/${room2Id}`)
        .set('Authorization', `Bearer ${instA.accessToken}`)
        .send({ name: 'Blocked Archived Edit' })
        .expect(409);

      const listRoomsRes = await request(app)
        .get(
          `/v1/institutes/${instA.instituteId}/classrooms?branch_id=${instA.mainBranchId}&search=${uid}`,
        )
        .set('Authorization', `Bearer ${instA.accessToken}`)
        .expect(200);
      expect(listRoomsRes.body.data.classrooms.map((r: { id: string }) => r.id)).toEqual([room1.id]);
    },
    120_000,
  );

  it(
    'enforces branch-scoped authorization, cross-tenant isolation, and direct Supabase RLS',
    async () => {
      const [branchMgrToken, profToken] = await Promise.all([
        ensureReusableStaffMember({
          instituteId: instA.instituteId,
          ownerAccessToken: instA.accessToken,
          firstName: 'Branch',
          lastName: 'Manager',
          email: 'task13.fixture.branchmgr@example.com',
          branchAccessType: 'selected',
          branchIds: [instA.mainBranchId],
          roleIds: [adminRoleId],
        }),
        ensureReusableStaffMember({
          instituteId: instA.instituteId,
          ownerAccessToken: instA.accessToken,
          firstName: 'Prof',
          lastName: 'Reader',
          email: 'task13.fixture.prof@example.com',
          branchAccessType: 'all',
          roleIds: [profRoleId],
        }),
      ]);

      const [
        profReadRes,
        profWriteRes,
        mgrFilterB2,
        mgrCreateB2Batch,
        mgrCreateB2Room,
        mgrPatchB2Batch,
        rlsMgrBatches,
        crossTenantGet,
        crossTenantBatch,
        rlsCrossBatches,
        rlsCrossRooms,
      ] = await Promise.all([
        request(app)
          .get(`/v1/institutes/${instA.instituteId}/batches`)
          .set('Authorization', `Bearer ${profToken}`),
        request(app)
          .post(`/v1/institutes/${instA.instituteId}/batches`)
          .set('Authorization', `Bearer ${profToken}`)
          .send({ branch_id: instA.mainBranchId, course_id: courseAllId, name: 'Prof Blocked' }),
        request(app)
          .get(`/v1/institutes/${instA.instituteId}/batches?branch_id=${branch2Id}`)
          .set('Authorization', `Bearer ${branchMgrToken}`),
        request(app)
          .post(`/v1/institutes/${instA.instituteId}/batches`)
          .set('Authorization', `Bearer ${branchMgrToken}`)
          .send({ branch_id: branch2Id, course_id: courseAllId, name: 'Cross Branch Batch' }),
        request(app)
          .post(`/v1/institutes/${instA.instituteId}/classrooms`)
          .set('Authorization', `Bearer ${branchMgrToken}`)
          .send({ branch_id: branch2Id, name: 'Cross Branch Room' }),
        request(app)
          .patch(`/v1/institutes/${instA.instituteId}/batches/${sharedBranch2BatchId}`)
          .set('Authorization', `Bearer ${branchMgrToken}`)
          .send({ name: 'Cross Branch Update' }),
        userDb(branchMgrToken)
          .from('academic_batches')
          .select('id, branch_id')
          .eq('institute_id', instA.instituteId),
        request(app)
          .get(`/v1/institutes/${instA.instituteId}/batches/${sharedMainBatchId}`)
          .set('Authorization', `Bearer ${instB.accessToken}`),
        request(app)
          .post(`/v1/institutes/${instB.instituteId}/batches`)
          .set('Authorization', `Bearer ${instB.accessToken}`)
          .send({
            branch_id: instB.mainBranchId,
            course_id: courseAllId,
            name: 'Cross Tenant Course Batch',
          }),
        userDb(instB.accessToken)
          .from('academic_batches')
          .select('id')
          .eq('institute_id', instA.instituteId),
        userDb(instB.accessToken)
          .from('institute_classrooms')
          .select('id')
          .eq('institute_id', instA.instituteId),
      ]);

      expect(profReadRes.status).toBe(200);
      expect(profWriteRes.status).toBe(403);
      expect(profWriteRes.body.error.code).toBe('PERMISSION_DENIED');

      expect(mgrFilterB2.status).toBe(403);
      expect(mgrCreateB2Batch.status).toBe(403);
      expect(mgrCreateB2Room.status).toBe(403);
      expect(mgrPatchB2Batch.status).toBe(403);
      expect(
        (rlsMgrBatches.data ?? []).every((b) => b.branch_id === instA.mainBranchId),
      ).toBe(true);

      expect(crossTenantGet.status).toBe(403);
      expect(crossTenantBatch.status).toBe(404);
      expect(crossTenantBatch.body.error.code).toBe('COURSE_NOT_FOUND');
      expect(rlsCrossBatches.data).toEqual([]);
      expect(rlsCrossRooms.data).toEqual([]);

      // Selected-branch manager CAN create batch in their own assigned Main Branch
      const mgrBatch = await request(app)
        .post(`/v1/institutes/${instA.instituteId}/batches`)
        .set('Authorization', `Bearer ${branchMgrToken}`)
        .send({ branch_id: instA.mainBranchId, course_id: courseAllId, name: `Mgr Batch ${uid}` })
        .expect(201);
      createdBatchIds.push(mgrBatch.body.data.batch.id as string);
    },
    120_000,
  );
});
