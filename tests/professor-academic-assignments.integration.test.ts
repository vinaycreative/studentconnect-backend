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

describeLive('Task 14 — Professor Academic Assignments (live Supabase)', () => {
  const activationNotices: ActivationNotice[] = [];
  const invitationNotices: MemberInvitationNotice[] = [];
  const createdSubjectIds: string[] = [];
  const createdCourseIds: string[] = [];
  const createdBatchIds: string[] = [];
  const createdProfessorIds: string[] = [];
  const createdMemberIds: string[] = [];
  const createdAssignmentIds: string[] = [];
  const createdTimetableIds: string[] = [];
  const createdLectureIds: string[] = [];
  const closureSessionIds: string[] = [];
  const createdProfessorSubjectKeys: Array<{ professorId: string; subjectId: string }> = [];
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

  let subjPhysId!: string;
  let subjChemId!: string;
  let subjBioId!: string;
  let subjInactiveId!: string;

  let courseWithSubjId!: string;
  let courseNoSubjId!: string;

  let batchMainWithSubjId!: string;
  let batchMainNoSubjId!: string;
  let batchBranch2WithSubjId!: string;
  let batchCompletedId!: string;

  let profMainId!: string;
  let profExternalId!: string;
  let profBranch2Id!: string;
  let profInactiveId!: string;
  let profExternalMemberId!: string;

  let adminRoleId!: string;
  let profRoleId!: string;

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
      .eq('code', 'task14-fixture-plan')
      .maybeSingle();

    let planId = planExisting?.id;
    if (!planId) {
      const { data: plan, error: planErr } = await adminDb()
        .from('platform_plans')
        .upsert(
          {
            code: 'task14-fixture-plan',
            name: 'Task 14 Fixture Plan',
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
  }): Promise<{ accessToken: string; memberId: string }> => {
    const loginRes = await request(app)
      .post('/v1/auth/institute/login')
      .send({ identifier: options.email, password: FIXTURE_PASSWORD });

    if (loginRes.status === 200) {
      const accessToken = loginRes.body.data.access_token as string;
      const authId = loginRes.body.data.account.id as string;
      const { data: mRow } = await adminDb()
        .from('institute_members')
        .select('id')
        .eq('institute_id', options.instituteId)
        .eq('auth_id', authId)
        .single();
      return { accessToken, memberId: mRow!.id };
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

    return {
      accessToken: acceptRes.body.data.access_token as string,
      memberId,
    };
  };

  beforeAll(async () => {
    const [ownerA, ownerB, ownerUnsub, planVersionId] = await Promise.all([
      ensureReusableOwnerInstitute(
        'task14.fixture.owner.a@example.com',
        '+919870001401',
        'Task 14 Fixture Institute A',
      ),
      ensureReusableOwnerInstitute(
        'task14.fixture.owner.b@example.com',
        '+919870001402',
        'Task 14 Fixture Institute B',
      ),
      ensureReusableOwnerInstitute(
        'task14.fixture.owner.unsub@example.com',
        '+919870001403',
        'Task 14 Fixture Unsubscribed',
      ),
      ensureReusablePlanVersionId(),
    ]);

    instA = ownerA;
    instB = ownerB;
    instUnsub = ownerUnsub;

    const [subA] = await Promise.all([
      ensureReusableActiveSubscription(instA.authId, planVersionId),
      ensureReusableActiveSubscription(instB.authId, planVersionId),
    ]);
    subAId = subA;

    branch2Id = await ensureReusableBranch(instA.instituteId, instA.accessToken, 'Branch Two', 'active');

    const rolesRes = await request(app)
      .get(`/v1/institutes/${instA.instituteId}/roles`)
      .set('Authorization', `Bearer ${instA.accessToken}`)
      .expect(200);
    const rolesList = rolesRes.body.data.roles as Array<{ id: string; system_key: string | null }>;
    adminRoleId = rolesList.find((r) => r.system_key === 'administrator')!.id;
    profRoleId = rolesList.find((r) => r.system_key === 'professor')!.id;

    // Create subjects for this test run
    const [sPhys, sChem, sBio, sInact] = await Promise.all([
      request(app)
        .post(`/v1/institutes/${instA.instituteId}/subjects`)
        .set('Authorization', `Bearer ${instA.accessToken}`)
        .send({ name: `Physics ${uid}` })
        .expect(201),
      request(app)
        .post(`/v1/institutes/${instA.instituteId}/subjects`)
        .set('Authorization', `Bearer ${instA.accessToken}`)
        .send({ name: `Chemistry ${uid}` })
        .expect(201),
      request(app)
        .post(`/v1/institutes/${instA.instituteId}/subjects`)
        .set('Authorization', `Bearer ${instA.accessToken}`)
        .send({ name: `Biology ${uid}` })
        .expect(201),
      request(app)
        .post(`/v1/institutes/${instA.instituteId}/subjects`)
        .set('Authorization', `Bearer ${instA.accessToken}`)
        .send({ name: `Inactive Subj ${uid}` })
        .expect(201),
    ]);

    subjPhysId = sPhys.body.data.subject.id as string;
    subjChemId = sChem.body.data.subject.id as string;
    subjBioId = sBio.body.data.subject.id as string;
    subjInactiveId = sInact.body.data.subject.id as string;
    createdSubjectIds.push(subjPhysId, subjChemId, subjBioId, subjInactiveId);

    await request(app)
      .post(`/v1/institutes/${instA.instituteId}/subjects/${subjInactiveId}/deactivate`)
      .set('Authorization', `Bearer ${instA.accessToken}`)
      .expect(200);

    // Create courses (one with Physics+Chemistry, one with no subjects)
    const [cWithSubj, cNoSubj] = await Promise.all([
      request(app)
        .post(`/v1/institutes/${instA.instituteId}/courses`)
        .set('Authorization', `Bearer ${instA.accessToken}`)
        .send({
          name: `JEE Course ${uid}`,
          base_fee: 45000,
          branch_availability_type: 'all',
          subjects: [
            { subject_id: subjPhysId, sort_order: 1 },
            { subject_id: subjChemId, sort_order: 2 },
          ],
        })
        .expect(201),
      request(app)
        .post(`/v1/institutes/${instA.instituteId}/courses`)
        .set('Authorization', `Bearer ${instA.accessToken}`)
        .send({
          name: `Spoken English ${uid}`,
          base_fee: 8000,
          branch_availability_type: 'all',
        })
        .expect(201),
    ]);

    courseWithSubjId = cWithSubj.body.data.course.id as string;
    courseNoSubjId = cNoSubj.body.data.course.id as string;
    createdCourseIds.push(courseWithSubjId, courseNoSubjId);

    // Create batches across branches & lifecycle states
    const [bMainSubj, bMainNoSubj, bBr2Subj, bComp] = await Promise.all([
      request(app)
        .post(`/v1/institutes/${instA.instituteId}/batches`)
        .set('Authorization', `Bearer ${instA.accessToken}`)
        .send({
          branch_id: instA.mainBranchId,
          course_id: courseWithSubjId,
          name: `Main JEE Batch ${uid}`,
        })
        .expect(201),
      request(app)
        .post(`/v1/institutes/${instA.instituteId}/batches`)
        .set('Authorization', `Bearer ${instA.accessToken}`)
        .send({
          branch_id: instA.mainBranchId,
          course_id: courseNoSubjId,
          name: `Main English Batch ${uid}`,
        })
        .expect(201),
      request(app)
        .post(`/v1/institutes/${instA.instituteId}/batches`)
        .set('Authorization', `Bearer ${instA.accessToken}`)
        .send({
          branch_id: branch2Id,
          course_id: courseWithSubjId,
          name: `Branch2 JEE Batch ${uid}`,
        })
        .expect(201),
      request(app)
        .post(`/v1/institutes/${instA.instituteId}/batches`)
        .set('Authorization', `Bearer ${instA.accessToken}`)
        .send({
          branch_id: instA.mainBranchId,
          course_id: courseWithSubjId,
          name: `Completed JEE Batch ${uid}`,
        })
        .expect(201),
    ]);

    batchMainWithSubjId = bMainSubj.body.data.batch.id as string;
    batchMainNoSubjId = bMainNoSubj.body.data.batch.id as string;
    batchBranch2WithSubjId = bBr2Subj.body.data.batch.id as string;
    batchCompletedId = bComp.body.data.batch.id as string;
    createdBatchIds.push(
      batchMainWithSubjId,
      batchMainNoSubjId,
      batchBranch2WithSubjId,
      batchCompletedId,
    );

    await request(app)
      .post(`/v1/institutes/${instA.instituteId}/batches/${batchCompletedId}/complete`)
      .set('Authorization', `Bearer ${instA.accessToken}`)
      .expect(200);

    // Create professors (Main branch, External no-branch/no-auth, Branch 2 only, Inactive)
    const [pMain, pExt, pBr2, pInact] = await Promise.all([
      request(app)
        .post(`/v1/institutes/${instA.instituteId}/professors`)
        .set('Authorization', `Bearer ${instA.accessToken}`)
        .send({
          member: {
            first_name: 'ProfMain',
            last_name: uid,
            branch_access_type: 'selected',
            branch_ids: [instA.mainBranchId],
          },
          qualifications: 'M.Sc. Physics',
          teaching_experience_months: 60,
        })
        .expect(201),
      request(app)
        .post(`/v1/institutes/${instA.instituteId}/professors`)
        .set('Authorization', `Bearer ${instA.accessToken}`)
        .send({
          member: {
            first_name: 'ProfExternal',
            last_name: uid,
          },
          qualifications: 'Ph.D. Chemistry',
          teaching_experience_months: 96,
        })
        .expect(201),
      request(app)
        .post(`/v1/institutes/${instA.instituteId}/professors`)
        .set('Authorization', `Bearer ${instA.accessToken}`)
        .send({
          member: {
            first_name: 'ProfBranchTwo',
            last_name: uid,
            branch_access_type: 'selected',
            branch_ids: [branch2Id],
          },
        })
        .expect(201),
      request(app)
        .post(`/v1/institutes/${instA.instituteId}/professors`)
        .set('Authorization', `Bearer ${instA.accessToken}`)
        .send({
          member: {
            first_name: 'ProfInactive',
            last_name: uid,
            branch_access_type: 'selected',
            branch_ids: [instA.mainBranchId],
          },
        })
        .expect(201),
    ]);

    profMainId = pMain.body.data.professor.id as string;
    profExternalId = pExt.body.data.professor.id as string;
    profExternalMemberId = pExt.body.data.professor.member_id as string;
    profBranch2Id = pBr2.body.data.professor.id as string;
    profInactiveId = pInact.body.data.professor.id as string;

    createdProfessorIds.push(profMainId, profExternalId, profBranch2Id, profInactiveId);
    createdMemberIds.push(
      pMain.body.data.professor.member_id as string,
      profExternalMemberId,
      pBr2.body.data.professor.member_id as string,
      pInact.body.data.professor.member_id as string,
    );

    await request(app)
      .post(`/v1/institutes/${instA.instituteId}/professors/${profInactiveId}/deactivate`)
      .set('Authorization', `Bearer ${instA.accessToken}`)
      .expect(200);
  }, 120_000);

  afterAll(async () => {
    for (const ov of createdOverrideKeys) {
      await adminDb()
        .from('platform_subscription_overrides')
        .delete()
        .eq('subscription_id', ov.subscriptionId)
        .eq('feature_id', ov.featureId);
    }
    if (createdAssignmentIds.length > 0) {
      await adminDb()
        .from('academic_professor_batch_assignments')
        .delete()
        .in('id', createdAssignmentIds);
    }
    if (createdLectureIds.length > 0) {
      await adminDb().from('academic_lectures').delete().in('id', createdLectureIds);
    }
    if (createdTimetableIds.length > 0) {
      await adminDb().from('academic_timetables').delete().in('id', createdTimetableIds);
    }
    for (const ps of createdProfessorSubjectKeys) {
      await adminDb()
        .from('academic_professor_subjects')
        .delete()
        .eq('professor_id', ps.professorId)
        .eq('subject_id', ps.subjectId);
    }
    if (createdBatchIds.length > 0) {
      await adminDb().from('academic_batches').delete().in('id', createdBatchIds);
    }
    if (closureSessionIds.length > 0) {
      await adminDb().from('academic_sessions').delete().in('id', closureSessionIds);
    }
    if (createdCourseIds.length > 0) {
      await adminDb().from('academic_course_subjects').delete().in('course_id', createdCourseIds);
      await adminDb().from('academic_course_branches').delete().in('course_id', createdCourseIds);
      await adminDb().from('academic_courses').delete().in('id', createdCourseIds);
    }
    if (createdSubjectIds.length > 0) {
      await adminDb().from('academic_subjects').delete().in('id', createdSubjectIds);
    }
    if (createdProfessorIds.length > 0) {
      await adminDb().from('institute_professors').delete().in('id', createdProfessorIds);
    }
    if (createdMemberIds.length > 0) {
      await adminDb().from('institute_member_branches').delete().in('member_id', createdMemberIds);
      await adminDb().from('institute_member_roles').delete().in('member_id', createdMemberIds);
      await adminDb().from('institute_members').delete().in('id', createdMemberIds);
    }
  });

  it('H1: hydrates course and batch mutation responses with only their own manage permission', async () => {
    const base = `/v1/institutes/${instA.instituteId}`;
    const ownerAuth = `Bearer ${instA.accessToken}`;
    const { data: permissions, error } = await adminDb().from('institute_permissions').select('id,key')
      .in('key', ['academic.courses.manage', 'academic.batches.manage']);
    expect(error).toBeNull();
    const role = await request(app).post(`${base}/roles`).set('Authorization', ownerAuth)
      .send({ name: `Hydration ${uid}`, permission_ids: [permissions!.find((p) => p.key === 'academic.courses.manage')!.id] }).expect(201);
    const actor = await ensureReusableStaffMember({ instituteId: instA.instituteId,
      ownerAccessToken: instA.accessToken, firstName: 'Hydration', lastName: uid,
      email: `hydration.${uid}@example.com`, branchAccessType: 'all', roleIds: [role.body.data.role.id] });
    const auth = `Bearer ${actor.accessToken}`;
    const course = await request(app).post(`${base}/courses`).set('Authorization', auth)
      .send({ name: `Hydration ${uid}`, base_fee: 100, branch_availability_type: 'selected',
        branches: [{ branch_id: instA.mainBranchId }], subjects: [{ subject_id: subjBioId, sort_order: 1 }] }).expect(201);
    const courseId = course.body.data.course.id;
    createdCourseIds.push(courseId);
    expect(course.body.data.course.branches[0].branch_id).toBe(instA.mainBranchId);
    expect(course.body.data.course.subjects[0].subject_id).toBe(subjBioId);
    for (const endpoint of ['branches', 'subjects']) await request(app).get(`${base}/${endpoint}`).set('Authorization', auth).expect(403);
    await request(app).patch(`${base}/courses/${courseId}`).set('Authorization', auth)
      .send({ description: 'Committed with hydrated response' }).expect(200);
    const session = await request(app).post(`${base}/academic-sessions`).set('Authorization', ownerAuth)
      .send({ name: `Hydration ${uid}`, start_date: '2027-01-01', end_date: '2027-12-31' }).expect(201);
    closureSessionIds.push(session.body.data.session.id);
    await request(app).patch(`${base}/roles/${role.body.data.role.id}`).set('Authorization', ownerAuth)
      .send({ permission_ids: [permissions!.find((p) => p.key === 'academic.batches.manage')!.id] }).expect(200);
    const batch = await request(app).post(`${base}/batches`).set('Authorization', auth)
      .send({ name: `Hydration ${uid}`, course_id: courseId, branch_id: instA.mainBranchId,
        session_id: session.body.data.session.id }).expect(201);
    createdBatchIds.push(batch.body.data.batch.id);
    expect(batch.body.data.batch.course.id).toBe(courseId);
    expect(batch.body.data.batch.branch.id).toBe(instA.mainBranchId);
    expect(batch.body.data.batch.session.id).toBe(session.body.data.session.id);
    await request(app).patch(`${base}/batches/${batch.body.data.batch.id}`).set('Authorization', auth)
      .send({ description: 'Committed with hydrated response' }).expect(200);
    for (const endpoint of ['courses', 'academic-sessions']) await request(app).get(`${base}/${endpoint}`).set('Authorization', auth).expect(403);
  });

  it(
    'manages professor subject expertise, prevents duplicates/ineligible/cross-institute links, and preserves assignments on removal',
    async () => {
      // Assign multiple subjects to profMainId and same subject to profExternalId
      const [assignPhys, assignChem, assignExtPhys] = await Promise.all([
        request(app)
          .post(`/v1/institutes/${instA.instituteId}/professors/${profMainId}/subjects`)
          .set('Authorization', `Bearer ${instA.accessToken}`)
          .send({ subject_id: subjPhysId })
          .expect(201),
        request(app)
          .post(`/v1/institutes/${instA.instituteId}/professors/${profMainId}/subjects`)
          .set('Authorization', `Bearer ${instA.accessToken}`)
          .send({ subject_id: subjChemId })
          .expect(201),
        request(app)
          .post(`/v1/institutes/${instA.instituteId}/professors/${profExternalId}/subjects`)
          .set('Authorization', `Bearer ${instA.accessToken}`)
          .send({ subject_id: subjPhysId })
          .expect(201),
      ]);

      createdProfessorSubjectKeys.push(
        { professorId: profMainId, subjectId: subjPhysId },
        { professorId: profMainId, subjectId: subjChemId },
        { professorId: profExternalId, subjectId: subjPhysId },
      );

      expect(assignPhys.body.data.subject.subject_id).toBe(subjPhysId);
      expect(assignChem.body.data.subjects.map((s: { subject_id: string }) => s.subject_id)).toEqual(
        expect.arrayContaining([subjPhysId, subjChemId]),
      );
      expect(assignExtPhys.body.data.subject.subject_id).toBe(subjPhysId);

      // Duplicate assignment rejected (409)
      const dupRes = await request(app)
        .post(`/v1/institutes/${instA.instituteId}/professors/${profMainId}/subjects`)
        .set('Authorization', `Bearer ${instA.accessToken}`)
        .send({ subject_id: subjPhysId })
        .expect(409);
      expect(dupRes.body.error.code).toBe('PROFESSOR_SUBJECT_ALREADY_ASSIGNED');

      // Ineligible professor (inactive) and ineligible subject (inactive) rejected
      const [inactProfRes, inactSubjRes] = await Promise.all([
        request(app)
          .post(`/v1/institutes/${instA.instituteId}/professors/${profInactiveId}/subjects`)
          .set('Authorization', `Bearer ${instA.accessToken}`)
          .send({ subject_id: subjPhysId })
          .expect(409),
        request(app)
          .post(`/v1/institutes/${instA.instituteId}/professors/${profMainId}/subjects`)
          .set('Authorization', `Bearer ${instA.accessToken}`)
          .send({ subject_id: subjInactiveId })
          .expect(409),
      ]);
      expect(inactProfRes.body.error.code).toBe('PROFESSOR_NOT_ACTIVE');
      expect(inactSubjRes.body.error.code).toBe('SUBJECT_NOT_ACTIVE');

      // Cross-institute subject rejected
      const subjBRes = await request(app)
        .post(`/v1/institutes/${instB.instituteId}/subjects`)
        .set('Authorization', `Bearer ${instB.accessToken}`)
        .send({ name: `Tenant B Subject ${uid}` })
        .expect(201);
      const subjBId = subjBRes.body.data.subject.id as string;
      createdSubjectIds.push(subjBId);

      const crossRes = await request(app)
        .post(`/v1/institutes/${instA.instituteId}/professors/${profMainId}/subjects`)
        .set('Authorization', `Bearer ${instA.accessToken}`)
        .send({ subject_id: subjBId })
        .expect(404);
      expect(crossRes.body.error.code).toBe('SUBJECT_NOT_FOUND');

      // Retrieve expertise by professor & paginated mapping endpoint
      const [getExpRes, listMappingsRes] = await Promise.all([
        request(app)
          .get(`/v1/institutes/${instA.instituteId}/professors/${profMainId}/subjects`)
          .set('Authorization', `Bearer ${instA.accessToken}`)
          .expect(200),
        request(app)
          .get(
            `/v1/institutes/${instA.instituteId}/professor-subjects?subject_id=${subjPhysId}`,
          )
          .set('Authorization', `Bearer ${instA.accessToken}`)
          .expect(200),
      ]);

      expect(getExpRes.body.data.subjects).toHaveLength(2);
      expect(
        listMappingsRes.body.data.professor_subjects.map(
          (m: { professor_id: string }) => m.professor_id,
        ),
      ).toEqual(expect.arrayContaining([profMainId, profExternalId]));

      // Subject expertise does NOT automatically create batch assignments
      const batchAssignCheck = await request(app)
        .get(`/v1/institutes/${instA.instituteId}/professors/${profMainId}/assignments`)
        .set('Authorization', `Bearer ${instA.accessToken}`)
        .expect(200);
      expect(batchAssignCheck.body.data.assignments).toEqual([]);

      // Remove subject expertise
      const delRes = await request(app)
        .delete(
          `/v1/institutes/${instA.instituteId}/professors/${profMainId}/subjects/${subjChemId}`,
        )
        .set('Authorization', `Bearer ${instA.accessToken}`)
        .expect(200);
      expect(delRes.body.data.removed_subject_id).toBe(subjChemId);
      expect(delRes.body.data.subjects.map((s: { subject_id: string }) => s.subject_id)).toEqual([
        subjPhysId,
      ]);

      // Deleting missing expertise returns 404
      await request(app)
        .delete(
          `/v1/institutes/${instA.instituteId}/professors/${profMainId}/subjects/${subjChemId}`,
        )
        .set('Authorization', `Bearer ${instA.accessToken}`)
        .expect(404);
    },
    120_000,
  );

  it(
    'enforces batch assignment creation, course-subject matching, nullable subjects, overlap prevention, concurrency, and lifecycle preservation',
    async () => {
      // 1. Reject subject_id not belonging to batch's course (Biology is not in JEE Course)
      const wrongSubjRes = await request(app)
        .post(`/v1/institutes/${instA.instituteId}/professor-assignments`)
        .set('Authorization', `Bearer ${instA.accessToken}`)
        .send({
          professor_id: profMainId,
          batch_id: batchMainWithSubjId,
          subject_id: subjBioId,
          start_date: '2026-06-01',
        })
        .expect(409);
      expect(wrongSubjRes.body.error.code).toBe('SUBJECT_NOT_IN_BATCH_COURSE');

      // 2. Reject ineligible professor and ineligible batch
      const [inactProfAssign, compBatchAssign, invalidDateAssign] = await Promise.all([
        request(app)
          .post(`/v1/institutes/${instA.instituteId}/professor-assignments`)
          .set('Authorization', `Bearer ${instA.accessToken}`)
          .send({
            professor_id: profInactiveId,
            batch_id: batchMainWithSubjId,
            subject_id: subjPhysId,
            start_date: '2026-06-01',
          })
          .expect(409),
        request(app)
          .post(`/v1/institutes/${instA.instituteId}/professor-assignments`)
          .set('Authorization', `Bearer ${instA.accessToken}`)
          .send({
            professor_id: profMainId,
            batch_id: batchCompletedId,
            subject_id: subjPhysId,
            start_date: '2026-06-01',
          })
          .expect(409),
        request(app)
          .post(`/v1/institutes/${instA.instituteId}/professor-assignments`)
          .set('Authorization', `Bearer ${instA.accessToken}`)
          .send({
            professor_id: profMainId,
            batch_id: batchMainWithSubjId,
            subject_id: subjPhysId,
            start_date: '2026-06-15',
            end_date: '2026-06-01',
          })
          .expect(400),
      ]);
      expect(inactProfAssign.body.error.code).toBe('PROFESSOR_NOT_ACTIVE');
      expect(compBatchAssign.body.error.code).toBe('BATCH_NOT_ASSIGNABLE');
      expect(invalidDateAssign.body.error.code).toBe('VALIDATION_ERROR');

      // Deactivate branch2 temporarily -> assigning to batch in inactive branch fails (409 BRANCH_NOT_ACTIVE)
      await request(app)
        .post(`/v1/institutes/${instA.instituteId}/branches/${branch2Id}/deactivate`)
        .set('Authorization', `Bearer ${instA.accessToken}`)
        .send({})
        .expect(200);
      const inactBranchAssign = await request(app)
        .post(`/v1/institutes/${instA.instituteId}/professor-assignments`)
        .set('Authorization', `Bearer ${instA.accessToken}`)
        .send({
          professor_id: profMainId,
          batch_id: batchBranch2WithSubjId,
          subject_id: subjPhysId,
          start_date: '2026-06-01',
        })
        .expect(409);
      expect(inactBranchAssign.body.error.code).toBe('BRANCH_NOT_ACTIVE');
      await request(app)
        .post(`/v1/institutes/${instA.instituteId}/branches/${branch2Id}/activate`)
        .set('Authorization', `Bearer ${instA.accessToken}`)
        .send({})
        .expect(200);

      // 3. Concurrent overlapping creation with same (professor, batch, subject): exactly 1 succeeds, 1 fails with 409 ASSIGNMENT_OVERLAP
      const [concA, concB] = await Promise.all([
        request(app)
          .post(`/v1/institutes/${instA.instituteId}/professor-assignments`)
          .set('Authorization', `Bearer ${instA.accessToken}`)
          .send({
            professor_id: profMainId,
            batch_id: batchMainWithSubjId,
            subject_id: subjPhysId,
            start_date: '2026-06-01',
            end_date: '2026-06-30',
          }),
        request(app)
          .post(`/v1/institutes/${instA.instituteId}/professor-assignments`)
          .set('Authorization', `Bearer ${instA.accessToken}`)
          .send({
            professor_id: profMainId,
            batch_id: batchMainWithSubjId,
            subject_id: subjPhysId,
            start_date: '2026-06-15',
            end_date: '2026-07-15',
          }),
      ]);
      const concStatuses = [concA.status, concB.status].sort((a, b) => a - b);
      expect(concStatuses).toEqual([201, 409]);
      const winner = concA.status === 201 ? concA : concB;
      const loser = concA.status === 409 ? concA : concB;
      expect(loser.body.error.code).toBe('ASSIGNMENT_OVERLAP');
      const assign1Id = winner.body.data.assignment.id as string;
      createdAssignmentIds.push(assign1Id);
      expect(winner.body.data.assignment.status).toBe('active');
      expect(winner.body.data.assignment.professor.first_name).toBe('ProfMain');
      expect(winner.body.data.assignment.subject.id).toBe(subjPhysId);

      // Update assign1 to bounded 2026-06-01..2026-06-30 so we can test boundary & back-to-back
      await request(app)
        .patch(`/v1/institutes/${instA.instituteId}/professor-assignments/${assign1Id}`)
        .set('Authorization', `Bearer ${instA.accessToken}`)
        .send({ start_date: '2026-06-01', end_date: '2026-06-30' })
        .expect(200);

      // Inclusive boundary overlap on 2026-06-30 -> 409 ASSIGNMENT_OVERLAP
      const boundaryOverlap = await request(app)
        .post(`/v1/institutes/${instA.instituteId}/professor-assignments`)
        .set('Authorization', `Bearer ${instA.accessToken}`)
        .send({
          professor_id: profMainId,
          batch_id: batchMainWithSubjId,
          subject_id: subjPhysId,
          start_date: '2026-06-30',
        })
        .expect(409);
      expect(boundaryOverlap.body.error.code).toBe('ASSIGNMENT_OVERLAP');

      // Non-overlapping back-to-back (2026-07-01..null), different subject (Chemistry), different professor (External), and different batch (Branch 2) all succeed!
      const [backToBack, diffSubj, diffProf, diffBatch] = await Promise.all([
        request(app)
          .post(`/v1/institutes/${instA.instituteId}/professor-assignments`)
          .set('Authorization', `Bearer ${instA.accessToken}`)
          .send({
            professor_id: profMainId,
            batch_id: batchMainWithSubjId,
            subject_id: subjPhysId,
            start_date: '2026-07-01',
          })
          .expect(201),
        request(app)
          .post(`/v1/institutes/${instA.instituteId}/professor-assignments`)
          .set('Authorization', `Bearer ${instA.accessToken}`)
          .send({
            professor_id: profMainId,
            batch_id: batchMainWithSubjId,
            subject_id: subjChemId,
            start_date: '2026-06-01',
          })
          .expect(201),
        request(app)
          .post(`/v1/institutes/${instA.instituteId}/professor-assignments`)
          .set('Authorization', `Bearer ${instA.accessToken}`)
          .send({
            professor_id: profExternalId,
            batch_id: batchMainWithSubjId,
            subject_id: subjPhysId,
            start_date: '2026-06-01',
          })
          .expect(201),
        request(app)
          .post(`/v1/institutes/${instA.instituteId}/professor-assignments`)
          .set('Authorization', `Bearer ${instA.accessToken}`)
          .send({
            professor_id: profMainId,
            batch_id: batchBranch2WithSubjId,
            subject_id: subjPhysId,
            start_date: '2026-06-01',
          })
          .expect(201),
      ]);

      const backToBackId = backToBack.body.data.assignment.id as string;
      const diffSubjId = diffSubj.body.data.assignment.id as string;
      const diffProfId = diffProf.body.data.assignment.id as string;
      const diffBatchId = diffBatch.body.data.assignment.id as string;
      createdAssignmentIds.push(backToBackId, diffSubjId, diffProfId, diffBatchId);

      // Verify external professor teaching assignment did NOT grant CRM access or branch access rows
      const [{ data: extMemberAfter }, { data: extBranchesAfter }, { data: extRolesAfter }] =
        await Promise.all([
          adminDb()
            .from('institute_members')
            .select('auth_id, branch_access_type')
            .eq('id', profExternalMemberId)
            .single(),
          adminDb()
            .from('institute_member_branches')
            .select('branch_id')
            .eq('member_id', profExternalMemberId),
          adminDb()
            .from('institute_member_roles')
            .select('role_id')
            .eq('member_id', profExternalMemberId),
        ]);
      expect(extMemberAfter?.auth_id).toBeNull();
      expect(extMemberAfter?.branch_access_type).toBe('selected');
      expect(extBranchesAfter ?? []).toEqual([]);
      expect(extRolesAfter ?? []).toEqual([]);

      // 4. Nullable subject_id: course without subjects + duplicate null-subject overlap prevention!
      const nullSubjRes = await request(app)
        .post(`/v1/institutes/${instA.instituteId}/professor-assignments`)
        .set('Authorization', `Bearer ${instA.accessToken}`)
        .send({
          professor_id: profMainId,
          batch_id: batchMainNoSubjId,
          start_date: '2026-06-01',
          end_date: '2026-08-31',
        })
        .expect(201);
      const nullSubjId = nullSubjRes.body.data.assignment.id as string;
      createdAssignmentIds.push(nullSubjId);
      expect(nullSubjRes.body.data.assignment.subject_id).toBeNull();
      expect(nullSubjRes.body.data.assignment.subject).toBeNull();

      // Overlapping null-subject assignment for same (professor, batch) rejected (409 ASSIGNMENT_OVERLAP)
      const nullOverlap = await request(app)
        .post(`/v1/institutes/${instA.instituteId}/professor-assignments`)
        .set('Authorization', `Bearer ${instA.accessToken}`)
        .send({
          professor_id: profMainId,
          batch_id: batchMainNoSubjId,
          subject_id: null,
          start_date: '2026-07-01',
        })
        .expect(409);
      expect(nullOverlap.body.error.code).toBe('ASSIGNMENT_OVERLAP');

      // 5. Lifecycle transitions & historical preservation:
      // Deactivate nullSubjId -> inactive
      const deactRes = await request(app)
        .post(`/v1/institutes/${instA.instituteId}/professor-assignments/${nullSubjId}/deactivate`)
        .set('Authorization', `Bearer ${instA.accessToken}`)
        .expect(200);
      expect(deactRes.body.data.assignment.status).toBe('inactive');

      // While nullSubjId is inactive, a new active replacement overlapping those dates succeeds
      const replacementRes = await request(app)
        .post(`/v1/institutes/${instA.instituteId}/professor-assignments`)
        .set('Authorization', `Bearer ${instA.accessToken}`)
        .send({
          professor_id: profMainId,
          batch_id: batchMainNoSubjId,
          start_date: '2026-07-01',
        })
        .expect(201);
      const replacementId = replacementRes.body.data.assignment.id as string;
      createdAssignmentIds.push(replacementId);

      // Reactivating nullSubjId now conflicts with active replacement -> 409 ASSIGNMENT_OVERLAP
      const reactConflict = await request(app)
        .post(`/v1/institutes/${instA.instituteId}/professor-assignments/${nullSubjId}/reactivate`)
        .set('Authorization', `Bearer ${instA.accessToken}`)
        .expect(409);
      expect(reactConflict.body.error.code).toBe('ASSIGNMENT_OVERLAP');

      // Complete replacement with explicit end_date -> completed (terminal & preserved)
      const compRes = await request(app)
        .post(
          `/v1/institutes/${instA.instituteId}/professor-assignments/${replacementId}/complete`,
        )
        .set('Authorization', `Bearer ${instA.accessToken}`)
        .send({ end_date: '2026-07-31' })
        .expect(200);
      expect(compRes.body.data.assignment.status).toBe('completed');
      expect(compRes.body.data.assignment.end_date).toBe('2026-07-31');

      // Completed assignment cannot be updated, deactivated, or cancelled
      const patchComp = await request(app)
        .patch(`/v1/institutes/${instA.instituteId}/professor-assignments/${replacementId}`)
        .set('Authorization', `Bearer ${instA.accessToken}`)
        .send({ end_date: '2026-08-15' })
        .expect(409);
      expect(patchComp.body.error.code).toBe('ASSIGNMENT_COMPLETED');

      await request(app)
        .post(`/v1/institutes/${instA.instituteId}/professor-assignments/${replacementId}/cancel`)
        .set('Authorization', `Bearer ${instA.accessToken}`)
        .expect(409);

      // Now nullSubjId can reactivate because replacement is completed!
      const reactOk = await request(app)
        .post(`/v1/institutes/${instA.instituteId}/professor-assignments/${nullSubjId}/reactivate`)
        .set('Authorization', `Bearer ${instA.accessToken}`)
        .expect(200);
      expect(reactOk.body.data.assignment.status).toBe('active');

      // Cancel diffSubjId -> cancelled (terminal)
      const cancelRes = await request(app)
        .post(`/v1/institutes/${instA.instituteId}/professor-assignments/${diffSubjId}/cancel`)
        .set('Authorization', `Bearer ${instA.accessToken}`)
        .expect(200);
      expect(cancelRes.body.data.assignment.status).toBe('cancelled');

      await request(app)
        .patch(`/v1/institutes/${instA.instituteId}/professor-assignments/${diffSubjId}`)
        .set('Authorization', `Bearer ${instA.accessToken}`)
        .send({ end_date: '2026-09-01' })
        .expect(409);

      // 6. Query filters: effective_on, batch_id, branch_id, status, and convenience routes
      const [effJune, effJuly, batchProfs, profAssigns] = await Promise.all([
        request(app)
          .get(
            `/v1/institutes/${instA.instituteId}/professor-assignments?professor_id=${profMainId}&batch_id=${batchMainWithSubjId}&subject_id=${subjPhysId}&effective_on=2026-06-15`,
          )
          .set('Authorization', `Bearer ${instA.accessToken}`)
          .expect(200),
        request(app)
          .get(
            `/v1/institutes/${instA.instituteId}/professor-assignments?professor_id=${profMainId}&batch_id=${batchMainWithSubjId}&subject_id=${subjPhysId}&effective_on=2026-07-15`,
          )
          .set('Authorization', `Bearer ${instA.accessToken}`)
          .expect(200),
        request(app)
          .get(`/v1/institutes/${instA.instituteId}/batches/${batchMainWithSubjId}/professors`)
          .set('Authorization', `Bearer ${instA.accessToken}`)
          .expect(200),
        request(app)
          .get(`/v1/institutes/${instA.instituteId}/professors/${profMainId}/assignments`)
          .set('Authorization', `Bearer ${instA.accessToken}`)
          .expect(200),
      ]);

      expect(effJune.body.data.assignments.map((a: { id: string }) => a.id)).toEqual([assign1Id]);
      expect(effJuly.body.data.assignments.map((a: { id: string }) => a.id)).toEqual([backToBackId]);
      expect(batchProfs.body.data.assignments.length).toBeGreaterThanOrEqual(4);
      expect(profAssigns.body.data.assignments.length).toBeGreaterThanOrEqual(4);
    },
    120_000,
  );

  it(
    'enforces entitlements, predefined role permissions, branch authorization, cross-tenant isolation, and direct Supabase RLS',
    async () => {
      // Unsubscribed institute blocked on mutation
      await request(app)
        .post(`/v1/institutes/${instUnsub.instituteId}/professor-assignments`)
        .set('Authorization', `Bearer ${instUnsub.accessToken}`)
        .send({
          professor_id: profMainId,
          batch_id: batchMainWithSubjId,
          start_date: '2026-06-01',
        })
        .expect(403);

      // Disable academic.enabled on Inst A temporarily -> mutations 403, reads 200
      const [{ data: acadFeat }, { data: platformActor }] = await Promise.all([
        adminDb().from('platform_features').select('id').eq('key', 'academic.enabled').single(),
        adminDb().from('platform_auth').select('id').limit(1).single(),
      ]);
      const acadFeatId = acadFeat!.id;

      await adminDb()
        .from('platform_subscription_overrides')
        .upsert(
          {
            owner_auth_id: instA.authId,
            subscription_id: subAId,
            feature_id: acadFeatId,
            is_enabled: false,
            reason: 'Task 14 entitlement test',
            created_by: platformActor!.id,
          },
          { onConflict: 'subscription_id,feature_id' },
        );
      createdOverrideKeys.push({ subscriptionId: subAId, featureId: acadFeatId });

      const disabledMut = await request(app)
        .post(`/v1/institutes/${instA.instituteId}/professor-assignments`)
        .set('Authorization', `Bearer ${instA.accessToken}`)
        .send({
          professor_id: profMainId,
          batch_id: batchMainWithSubjId,
          start_date: '2026-09-01',
        })
        .expect(403);
      expect(disabledMut.body.error.code).toBe('ENTITLEMENT_DISABLED');

      await request(app)
        .get(`/v1/institutes/${instA.instituteId}/professor-assignments`)
        .set('Authorization', `Bearer ${instA.accessToken}`)
        .expect(200);

      // Re-enable academic.enabled
      await adminDb()
        .from('platform_subscription_overrides')
        .delete()
        .eq('subscription_id', subAId)
        .eq('feature_id', acadFeatId);

      // Setup Branch 1 Manager (selected mainBranchId, adminRoleId) & Professor Reader (all branches, profRoleId)
      const [branchMgr, profReader] = await Promise.all([
        ensureReusableStaffMember({
          instituteId: instA.instituteId,
          ownerAccessToken: instA.accessToken,
          firstName: 'BranchMgr14',
          lastName: uid,
          email: 'task14.fixture.branchmgr@example.com',
          branchAccessType: 'selected',
          branchIds: [instA.mainBranchId],
          roleIds: [adminRoleId],
        }),
        ensureReusableStaffMember({
          instituteId: instA.instituteId,
          ownerAccessToken: instA.accessToken,
          firstName: 'ProfReader14',
          lastName: uid,
          email: 'task14.fixture.prof@example.com',
          branchAccessType: 'all',
          roleIds: [profRoleId],
        }),
      ]);

      // M6: teaching assignments never confer administrative branch authority.
      const noBranchExpertise = await request(app)
        .post(`/v1/institutes/${instA.instituteId}/professors/${profExternalId}/subjects`)
        .set('Authorization', `Bearer ${branchMgr.accessToken}`)
        .send({ subject_id: subjBioId }).expect(403);
      expect(noBranchExpertise.body.error.code).toBe('BRANCH_ACCESS_DENIED');
      const deniedDirect = await userDb(branchMgr.accessToken).rpc('assign_professor_subject', {
        p_institute_id: instA.instituteId, p_professor_id: profExternalId, p_subject_id: subjBioId,
      });
      expect(deniedDirect.error?.message).toContain('BRANCH_ACCESS_DENIED');

      // H1: assignment-only custom permissions hydrate summaries without cross-module reads.
      const { data: assignmentPermissions, error: permissionsError } = await adminDb().from('institute_permissions')
        .select('id').in('key', ['academic.professor_assignments.read', 'academic.professor_assignments.manage']);
      expect(permissionsError).toBeNull();
      const limitedRole = await request(app).post(`/v1/institutes/${instA.instituteId}/roles`)
        .set('Authorization', `Bearer ${instA.accessToken}`)
        .send({ name: `Assignment only ${uid}`, permission_ids: assignmentPermissions!.map((p) => p.id) }).expect(201);
      const limited = await ensureReusableStaffMember({
        instituteId: instA.instituteId, ownerAccessToken: instA.accessToken,
        firstName: 'Limited', lastName: uid, email: `limited.${uid}@example.com`,
        branchAccessType: 'all', roleIds: [limitedRole.body.data.role.id],
      });
      const base = `/v1/institutes/${instA.instituteId}`;
      for (const collection of ['professors', 'subjects', 'courses', 'batches', 'branches']) {
        await request(app).get(`${base}/${collection}`).set('Authorization', `Bearer ${limited.accessToken}`).expect(403);
      }
      const expertise = await request(app).post(`${base}/professors/${profExternalId}/subjects`)
        .set('Authorization', `Bearer ${limited.accessToken}`).send({ subject_id: subjBioId }).expect(201);
      expect(expertise.body.data.subject.subject_id).toBe(subjBioId);
      createdProfessorSubjectKeys.push({ professorId: profExternalId, subjectId: subjBioId });
      const assignment = await request(app).post(`${base}/professor-assignments`)
        .set('Authorization', `Bearer ${limited.accessToken}`)
        .send({ professor_id: profExternalId, batch_id: batchMainWithSubjId, subject_id: subjChemId, start_date: '2027-01-01' }).expect(201);
      createdAssignmentIds.push(assignment.body.data.assignment.id);
      expect(assignment.body.data.assignment.professor.id).toBe(profExternalId);
      expect(assignment.body.data.assignment.batch.id).toBe(batchMainWithSubjId);
      expect(assignment.body.data.assignment.subject.id).toBe(subjChemId);
      const filtered = await request(app).get(`${base}/professor-assignments?branch_id=${instA.mainBranchId}&professor_id=${profExternalId}`)
        .set('Authorization', `Bearer ${limited.accessToken}`).expect(200);
      expect(filtered.body.data.assignments.map((a: { id: string }) => a.id)).toContain(assignment.body.data.assignment.id);

      // Predefined Professor role has academic.professor_assignments.read (reads succeed) and lacks .manage (writes 403)
      const [profReadAssigns, profReadExp, profWriteAssign, profWriteExp] = await Promise.all([
        request(app)
          .get(`/v1/institutes/${instA.instituteId}/professor-assignments`)
          .set('Authorization', `Bearer ${profReader.accessToken}`)
          .expect(200),
        request(app)
          .get(`/v1/institutes/${instA.instituteId}/professors/${profMainId}/subjects`)
          .set('Authorization', `Bearer ${profReader.accessToken}`)
          .expect(200),
        request(app)
          .post(`/v1/institutes/${instA.instituteId}/professor-assignments`)
          .set('Authorization', `Bearer ${profReader.accessToken}`)
          .send({
            professor_id: profMainId,
            batch_id: batchMainWithSubjId,
            start_date: '2026-10-01',
          })
          .expect(403),
        request(app)
          .post(`/v1/institutes/${instA.instituteId}/professors/${profMainId}/subjects`)
          .set('Authorization', `Bearer ${profReader.accessToken}`)
          .send({ subject_id: subjBioId })
          .expect(403),
      ]);
      expect(profReadAssigns.body.data.assignments.length).toBeGreaterThan(0);
      expect(profReadExp.body.data.subjects.length).toBeGreaterThan(0);
      expect(profWriteAssign.body.error.code).toBe('PERMISSION_DENIED');
      expect(profWriteExp.body.error.code).toBe('PERMISSION_DENIED');

      // Branch-1 manager:
      // - CAN create & read Branch 1 batch assignments
      // - CANNOT create or filter Branch 2 batch assignments
      // - CANNOT assign expertise to Branch-2-only professor (profBranch2Id)
      const [bmCreateBr1, bmCreateBr2, bmFilterBr2, bmExpBr2] = await Promise.all([
        request(app)
          .post(`/v1/institutes/${instA.instituteId}/professor-assignments`)
          .set('Authorization', `Bearer ${branchMgr.accessToken}`)
          .send({
            professor_id: profExternalId,
            batch_id: batchMainNoSubjId,
            start_date: '2026-09-01',
          })
          .expect(201),
        request(app)
          .post(`/v1/institutes/${instA.instituteId}/professor-assignments`)
          .set('Authorization', `Bearer ${branchMgr.accessToken}`)
          .send({
            professor_id: profExternalId,
            batch_id: batchBranch2WithSubjId,
            subject_id: subjPhysId,
            start_date: '2026-09-01',
          })
          .expect(403),
        request(app)
          .get(
            `/v1/institutes/${instA.instituteId}/professor-assignments?branch_id=${branch2Id}`,
          )
          .set('Authorization', `Bearer ${branchMgr.accessToken}`)
          .expect(403),
        request(app)
          .post(`/v1/institutes/${instA.instituteId}/professors/${profBranch2Id}/subjects`)
          .set('Authorization', `Bearer ${branchMgr.accessToken}`)
          .send({ subject_id: subjPhysId })
          .expect(403),
      ]);

      createdAssignmentIds.push(bmCreateBr1.body.data.assignment.id as string);
      expect(bmCreateBr2.body.error.code).toBe('BRANCH_ACCESS_DENIED');
      expect(bmFilterBr2.body.error.code).toBe('BRANCH_ACCESS_DENIED');
      expect(bmExpBr2.body.error.code).toBe('BRANCH_ACCESS_DENIED');

      // Direct Supabase RLS verification:
      // 1. Cross-tenant isolation (Inst B sees 0 Inst A assignments & 0 Inst A expertise)
      // 2. Branch 1 manager via direct userDb sees 0 Branch 2 assignments
      // 3. No DELETE allowed on academic_professor_batch_assignments via userDb
      const [rlsCrossAssigns, rlsCrossExp, rlsBmBr2, rlsDeleteAttempt] = await Promise.all([
        userDb(instB.accessToken)
          .from('academic_professor_batch_assignments')
          .select('id')
          .eq('institute_id', instA.instituteId),
        userDb(instB.accessToken)
          .from('academic_professor_subjects')
          .select('professor_id')
          .eq('institute_id', instA.instituteId),
        userDb(branchMgr.accessToken)
          .from('academic_professor_batch_assignments')
          .select('id')
          .eq('institute_id', instA.instituteId)
          .eq('batch_id', batchBranch2WithSubjId),
        userDb(instA.accessToken)
          .from('academic_professor_batch_assignments')
          .delete()
          .eq('id', bmCreateBr1.body.data.assignment.id as string),
      ]);

      expect(rlsCrossAssigns.data ?? []).toEqual([]);
      expect(rlsCrossExp.data ?? []).toEqual([]);
      expect(rlsBmBr2.data ?? []).toEqual([]);
      expect(rlsDeleteAttempt.error).not.toBeNull();
    },
    120_000,
  );

  it('BE-01: generates idempotent lectures, detects conflicts, reconciles future rows, and supports cancellation/substitution', async () => {
    const base = `/v1/institutes/${instA.instituteId}`;
    const auth = `Bearer ${instA.accessToken}`;
    const futureLocalDate = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit',
    }).format(new Date(Date.now() + 4 * 24 * 60 * 60 * 1000));
    const weekday = new Date(`${futureLocalDate}T00:00:00Z`).getUTCDay() || 7;

    const timetableRes = await request(app).post(`${base}/timetables`).set('Authorization', auth)
      .send({
        batch_id: batchMainWithSubjId, professor_id: profMainId, subject_id: subjPhysId,
        day_of_week: weekday, start_time: '09:30', end_time: '10:30', effective_from: futureLocalDate,
      }).expect(201);
    const timetableId = timetableRes.body.data.timetable.id as string;
    createdTimetableIds.push(timetableId);
    await request(app).get(`${base}/timetables/${timetableId}`).set('Authorization', `Bearer ${instB.accessToken}`).expect(403);
    await request(app).get(`${base}/timetables`).expect(401);
    const crossTenantRows = await userDb(instB.accessToken).from('academic_timetables')
      .select('id').eq('institute_id', instA.instituteId).eq('id', timetableId);
    expect(crossTenantRows.data ?? []).toEqual([]);

    const [firstGeneration, retryGeneration] = await Promise.all([
      request(app).post(`${base}/timetables/${timetableId}/generate`).set('Authorization', auth),
      request(app).post(`${base}/timetables/${timetableId}/generate`).set('Authorization', auth),
    ]);
    expect([firstGeneration.status, retryGeneration.status]).toEqual([200, 200]);
    expect(firstGeneration.body.data.skipped_occurrences).toEqual([]);
    expect(retryGeneration.body.data.skipped_occurrences).toEqual([]);
    const generated = [...firstGeneration.body.data.lectures, ...retryGeneration.body.data.lectures] as Array<{ id: string; starts_at: string; original_local_date: string; status: string }>;
    expect(generated.length).toBeGreaterThan(0);
    expect(new Set(generated.map((lecture) => lecture.id)).size).toBe(generated.length);
    createdLectureIds.push(...generated.map((lecture) => lecture.id));
    const occurrence = generated[0]!;

    const { data: instituteTimeZone, error: timezoneReadError } = await adminDb()
      .from('institutes').select('timezone').eq('id', instA.instituteId).single();
    expect(timezoneReadError).toBeNull();
    try {
      const { error: timezoneUpdateError } = await adminDb().from('institutes')
        .update({ timezone: 'Asia/Kathmandu' }).eq('id', instA.instituteId);
      expect(timezoneUpdateError).toBeNull();
      const timezoneGeneration = await request(app).post(`${base}/timetables/${timetableId}/generate`)
        .set('Authorization', auth).expect(200);
      expect(timezoneGeneration.body.data.skipped_occurrences).toEqual([]);
      const timezoneCreated = timezoneGeneration.body.data.lectures as Array<{ id: string }>;
      createdLectureIds.push(...timezoneCreated.map((lecture) => lecture.id));
      const sameLocalDate = await adminDb().from('academic_lectures').select('id,starts_at')
        .eq('institute_id', instA.instituteId).eq('timetable_id', timetableId)
        .eq('original_local_date', occurrence.original_local_date);
      expect(sameLocalDate.error).toBeNull();
      expect(sameLocalDate.data).toHaveLength(1);
      expect(sameLocalDate.data?.[0]?.starts_at).toBe(occurrence.starts_at);
    } finally {
      const { error: restoreTimezoneError } = await adminDb().from('institutes')
        .update({ timezone: instituteTimeZone!.timezone }).eq('id', instA.instituteId);
      expect(restoreTimezoneError).toBeNull();
    }

    const collision = await request(app).post(`${base}/lectures`).set('Authorization', auth)
      .send({ batch_id: batchMainWithSubjId, professor_id: profMainId, subject_id: subjPhysId,
        starts_at: occurrence.starts_at, ends_at: new Date(Date.parse(occurrence.starts_at) + 60 * 60 * 1000).toISOString() })
      .expect(409);
    expect(collision.body.error.code).toBe('SCHEDULE_CONFLICT');

    await request(app).patch(`${base}/timetables/${timetableId}`).set('Authorization', auth)
      .send({ start_time: '14:00', end_time: '15:00' }).expect(200);
    const reconciled = await request(app).get(`${base}/lectures/${occurrence.id}`).set('Authorization', auth).expect(200);
    expect(Date.parse(reconciled.body.data.lecture.starts_at)).toBe(
      Date.parse(`${futureLocalDate}T14:00:00+05:30`),
    );

    await request(app).post(`${base}/lectures/${occurrence.id}/substitute`).set('Authorization', auth)
      .send({ professor_id: profExternalId, reason: 'Primary professor unavailable' }).expect(200);
    await request(app).post(`${base}/lectures/${occurrence.id}/cancel`).set('Authorization', auth)
      .send({ reason: 'Institute closure' }).expect(200);
    const finalLecture = await request(app).get(`${base}/lectures/${occurrence.id}`).set('Authorization', auth).expect(200);
    expect(finalLecture.body.data.lecture.status).toBe('cancelled');
    expect(finalLecture.body.data.lecture.cancellation_reason).toBe('Institute closure');
    const repeatedGeneration = await request(app).post(`${base}/timetables/${timetableId}/generate`).set('Authorization', auth).expect(200);
    expect(repeatedGeneration.body.data.generated_count).toBe(0);

    const concurrencyDay = (weekday % 7) + 1;
    const concurrentBodies = [0, 1].map(() => ({
      batch_id: batchMainWithSubjId, professor_id: profExternalId, subject_id: subjPhysId,
      day_of_week: concurrencyDay, start_time: '06:00', end_time: '07:00', effective_from: futureLocalDate,
    }));
    const concurrentResults = await Promise.all(concurrentBodies.map((body) =>
      request(app).post(`${base}/timetables`).set('Authorization', auth).send(body)));
    const concurrentA = concurrentResults[0]!;
    const concurrentB = concurrentResults[1]!;
    expect([concurrentA.status, concurrentB.status].sort((a, b) => a - b)).toEqual([201, 409]);
    const concurrentWinner = concurrentA.status === 201 ? concurrentA : concurrentB;
    const concurrentLoser = concurrentA.status === 409 ? concurrentA : concurrentB;
    expect(concurrentLoser.body.error.code).toBe('SCHEDULE_CONFLICT');
    createdTimetableIds.push(concurrentWinner.body.data.timetable.id as string);
  }, 120_000);
});
