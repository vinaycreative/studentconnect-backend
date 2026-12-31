import { randomInt, randomUUID } from 'node:crypto';
import request from 'supertest';
import { afterAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { adminDb, userDb } from '../src/config/db.js';
import { env } from '../src/config/env.js';
import { type ActivationNotice, createAuthService } from '../src/modules/auth/institute/index.js';
import {
  createPlatformAuthRouter,
  createPlatformAuthService,
  type PlatformOnboardingNotice,
} from '../src/modules/auth/platform/index.js';
import {
  createInstitutesRouter,
  type MemberInvitationNotice,
} from '../src/modules/institutes/index.js';
import { computeTotpCode } from '../src/utils/totp.js';
import { getRegistrationRefs, retireTrialForFixture } from './helpers/registration.js';

const hasLiveSupabase = Boolean(
  env.SUPABASE_URL &&
    env.SUPABASE_PUBLISHABLE_KEY &&
    (env.SUPABASE_SECRET_KEY || env.SUPABASE_SERVICE_ROLE_KEY) &&
    env.SUPABASE_JWT_SECRET,
);

const describeLive = hasLiveSupabase ? describe : describe.skip;

describeLive('Milestone 01 — End-to-End Customer Journey (live Supabase)', () => {
  const platformNotices: PlatformOnboardingNotice[] = [];
  const instituteNotices: ActivationNotice[] = [];
  const invitationNotices: MemberInvitationNotice[] = [];

  const createdPlatformAuthIds: string[] = [];
  const createdPlatformRoleIds: string[] = [];
  const createdPlanIds: string[] = [];
  const createdSubscriptionIds: string[] = [];
  const createdInstituteAuthIds: string[] = [];
  const createdInstituteIds: string[] = [];
  const createdRoleIds: string[] = [];
  const createdSubjectIds: string[] = [];
  const createdCourseIds: string[] = [];
  const createdSessionIds: string[] = [];
  const createdBatchIds: string[] = [];
  const createdClassroomIds: string[] = [];
  const createdProfessorIds: string[] = [];
  const createdEmployeeIds: string[] = [];
  const createdMemberIds: string[] = [];
  const createdAssignmentIds: string[] = [];
  const createdProfSubjectKeys: Array<{ professorId: string; subjectId: string }> = [];

  const platformAuthService = createPlatformAuthService({
    sendOnboarding: (notice) => {
      platformNotices.push(notice);
    },
  });

  const instituteAuthService = createAuthService({
    sendActivation: (notice) => {
      instituteNotices.push(notice);
    },
  });

  const app = createApp({
    platformAuthRouter: createPlatformAuthRouter({
      sendOnboarding: (notice) => {
        platformNotices.push(notice);
      },
      rateLimitEnabled: false,
    }),
    institutesRouter: createInstitutesRouter({
      auth: instituteAuthService,
      sendMemberInvitation: (notice) => {
        invitationNotices.push(notice);
      },
      rateLimitEnabled: false,
    }),
  });

  const randPhone = (prefix: string): string =>
    `+91${prefix}${randomInt(10_000_000, 99_999_999)}`;

  afterAll(async () => {
    if (createdAssignmentIds.length > 0) {
      await adminDb()
        .from('academic_professor_batch_assignments')
        .delete()
        .in('id', createdAssignmentIds);
    }
    for (const pair of createdProfSubjectKeys) {
      await adminDb()
        .from('academic_professor_subjects')
        .delete()
        .eq('professor_id', pair.professorId)
        .eq('subject_id', pair.subjectId);
    }
    if (createdClassroomIds.length > 0) {
      await adminDb().from('institute_classrooms').delete().in('id', createdClassroomIds);
    }
    if (createdBatchIds.length > 0) {
      await adminDb().from('academic_batches').delete().in('id', createdBatchIds);
    }
    if (createdCourseIds.length > 0) {
      await adminDb().from('academic_course_subjects').delete().in('course_id', createdCourseIds);
      await adminDb().from('academic_course_branches').delete().in('course_id', createdCourseIds);
      await adminDb().from('academic_courses').delete().in('id', createdCourseIds);
    }
    if (createdSubjectIds.length > 0) {
      await adminDb().from('academic_subjects').delete().in('id', createdSubjectIds);
    }
    if (createdSessionIds.length > 0) {
      await adminDb().from('academic_sessions').delete().in('id', createdSessionIds);
    }
    if (createdProfessorIds.length > 0) {
      await adminDb().from('institute_professors').delete().in('id', createdProfessorIds);
    }
    if (createdEmployeeIds.length > 0) {
      await adminDb().from('institute_employees').delete().in('id', createdEmployeeIds);
    }
    if (createdMemberIds.length > 0) {
      await adminDb().from('institute_member_invitations').delete().in('member_id', createdMemberIds);
      await adminDb().from('institute_member_roles').delete().in('member_id', createdMemberIds);
      await adminDb().from('institute_member_branches').delete().in('member_id', createdMemberIds);
    }
    if (createdSubscriptionIds.length > 0) {
      await adminDb()
        .from('platform_subscriptions')
        .update({
          status: 'cancelled',
          cancelled_at: new Date().toISOString(),
          cancellation_reason: 'Milestone 01 E2E cleanup',
        })
        .in('id', createdSubscriptionIds)
        .in('status', ['active', 'scheduled']);
    }
    if (createdRoleIds.length > 0) {
      await adminDb().from('institute_role_permissions').delete().in('role_id', createdRoleIds);
      await adminDb().from('institute_roles').delete().in('id', createdRoleIds);
    }
    if (createdInstituteIds.length > 0) {
      await adminDb()
        .from('institutes')
        .update({ status: 'deactivated' })
        .in('id', createdInstituteIds);
    }
    if (createdInstituteAuthIds.length > 0) {
      await adminDb()
        .from('institute_auth')
        .update({ status: 'disabled' })
        .in('id', createdInstituteAuthIds);
    }
    if (createdPlanIds.length > 0) {
      await adminDb()
        .from('platform_plans')
        .update({ status: 'archived' })
        .in('id', createdPlanIds);
    }
    if (createdPlatformAuthIds.length > 0) {
      await adminDb().from('platform_auth_roles').delete().in('auth_id', createdPlatformAuthIds);
      await adminDb()
        .from('platform_auth')
        .update({ status: 'disabled' })
        .in('id', createdPlatformAuthIds);
    }
    if (createdPlatformRoleIds.length > 0) {
      await adminDb()
        .from('platform_role_permissions')
        .delete()
        .in('role_id', createdPlatformRoleIds);
      await adminDb().from('platform_roles').delete().in('id', createdPlatformRoleIds);
    }
  }, 45_000);

  it(
    'executes full 16-step onboarding, subscription, RBAC, staff, and academic structure workflow across modules',
    async () => {
      const uid = randomUUID().slice(0, 8);
      const ownerEmail = `m1.owner.${uid}@example.com`;
      const ownerPhone = randPhone('91');
      const ownerPassword = 'OwnerPassword123!';

      // -------------------------------------------------------------------
      // 1. Institute registration
      // -------------------------------------------------------------------
      const regRes = await request(app)
        .post('/v1/institutes/register')
        .send({
          first_name: 'Vikram',
          last_name: 'Mehta',
          email: ownerEmail,
          phone: ownerPhone,
          institute_name: `Apex Scholars ${uid}`,
          city: 'Bengaluru',
          state: 'Karnataka',
        })
        .expect(201);

      const {
        authId: ownerAuthId,
        instituteId: inst1Id,
        mainBranchId: inst1MainBranchId,
        ownerMemberId,
      } = await getRegistrationRefs(ownerEmail);
      createdInstituteAuthIds.push(ownerAuthId);
      createdInstituteIds.push(inst1Id);
      expect(regRes.body.data.message).toBe(
        'Registration successful. Please check your email to activate your account.',
      );

      // -------------------------------------------------------------------
      // 2. Email verification and account activation
      // -------------------------------------------------------------------
      const activationNotice = [...instituteNotices].reverse().find((n) => n.authId === ownerAuthId);
      expect(activationNotice).toBeTruthy();

      const actRes = await request(app)
        .post('/v1/institutes/activate')
        .send({ token: activationNotice!.token, password: ownerPassword })
        .expect(200);

      expect(actRes.body.data.account.status).toBe('active');
      expect(actRes.body.data.account.email_verified_at).toBeTruthy();
      expect(actRes.body.data.setup_required).toBe(false);
      await retireTrialForFixture(ownerAuthId);

      // Unverified phone login remains denied
      const unverifiedPhoneLogin = await request(app)
        .post('/v1/auth/institute/login')
        .send({ identifier: ownerPhone, password: ownerPassword })
        .expect(403);
      expect(unverifiedPhoneLogin.body.error.code).toBe('IDENTIFIER_NOT_VERIFIED');

      // -------------------------------------------------------------------
      // 3. Owner login after activation has already completed initial institute setup
      // -------------------------------------------------------------------
      const loginRes = await request(app)
        .post('/v1/auth/institute/login')
        .send({ identifier: ownerEmail, password: ownerPassword })
        .expect(200);
      let ownerToken = loginRes.body.data.access_token as string;
      const ownerRefresh = loginRes.body.data.refresh_token as string;

      const onboardingBefore = await request(app)
        .get('/v1/institutes/onboarding/status')
        .set('Authorization', `Bearer ${ownerToken}`)
        .expect(200);
      expect(onboardingBefore.body.data.setup_required).toBe(false);
      expect(onboardingBefore.body.data.onboarding_completed).toBe(true);
      expect(onboardingBefore.body.data.pending_institute).toBeNull();

      const { data: activatedInstitute } = await adminDb()
        .from('institutes')
        .select('status, settings')
        .eq('id', inst1Id)
        .single();
      expect(activatedInstitute?.status).toBe('active');
      expect(activatedInstitute?.settings).toMatchObject({ onboarding: { completed: true } });

      // -------------------------------------------------------------------
      // 4. Unsubscribed access restrictions
      // -------------------------------------------------------------------
      const [unsubCurrent, unsubBranchesRead, unsubBranchCreate, unsubSessionCreate, unsubAddInst] =
        await Promise.all([
          request(app)
            .get('/v1/subscriptions/current')
            .set('Authorization', `Bearer ${ownerToken}`),
          request(app)
            .get(`/v1/institutes/${inst1Id}/branches`)
            .set('Authorization', `Bearer ${ownerToken}`),
          request(app)
            .post(`/v1/institutes/${inst1Id}/branches`)
            .set('Authorization', `Bearer ${ownerToken}`)
            .send({ name: 'Blocked Branch' }),
          request(app)
            .post(`/v1/institutes/${inst1Id}/academic-sessions`)
            .set('Authorization', `Bearer ${ownerToken}`)
            .send({ name: '2026-27', start_date: '2026-06-01', end_date: '2027-03-31' }),
          request(app)
            .post('/v1/institutes')
            .set('Authorization', `Bearer ${ownerToken}`)
            .send({ name: 'Blocked Institute' }),
        ]);
      expect(unsubCurrent.status).toBe(200);
      expect(unsubCurrent.body.data.subscription_status).toBe('expired');
      expect(unsubBranchesRead.status).toBe(200);
      expect(unsubBranchCreate.status).toBe(403);
      expect(unsubBranchCreate.body.error.code).toBe('SUBSCRIPTION_REQUIRED');
      expect(unsubSessionCreate.status).toBe(403);
      expect(unsubSessionCreate.body.error.code).toBe('SUBSCRIPTION_REQUIRED');
      expect(unsubAddInst.status).toBe(403);
      expect(unsubAddInst.body.error.code).toBe('SUBSCRIPTION_ENTITLEMENT_REQUIRED');

      // Client self-activation route must not exist
      await request(app)
        .post('/v1/subscriptions')
        .set('Authorization', `Bearer ${ownerToken}`)
        .send({ plan_version_id: randomUUID() })
        .expect(404);

      // -------------------------------------------------------------------
      // 5. Subscription activation through trusted Platform Admin mechanism
      // -------------------------------------------------------------------
      const { data: platPerms } = await adminDb()
        .from('platform_permissions')
        .select('id, key')
        .in('key', ['plans.manage', 'subscriptions.read', 'subscriptions.manage']);
      const platPermMap = new Map((platPerms ?? []).map((p) => [p.key, p.id]));

      const { data: platRole } = await adminDb()
        .from('platform_roles')
        .insert({ name: `E2E Platform Admin ${uid}`, status: 'active' })
        .select('id')
        .single();
      createdPlatformRoleIds.push(platRole!.id);

      await adminDb().from('platform_role_permissions').insert([
        { role_id: platRole!.id, permission_id: platPermMap.get('plans.manage')! },
        { role_id: platRole!.id, permission_id: platPermMap.get('subscriptions.read')! },
        { role_id: platRole!.id, permission_id: platPermMap.get('subscriptions.manage')! },
      ]);

      const provisionedAdmin = await platformAuthService.provisionAccount({
        first_name: 'Platform',
        last_name: 'Operator',
        email: `m1.plat.${uid}@studentconnect.test`,
        phone: null,
        role_ids: [platRole!.id],
      });
      createdPlatformAuthIds.push(provisionedAdmin.account.id);

      const platNotice = [...platformNotices]
        .reverse()
        .find((n) => n.authId === provisionedAdmin.account.id);
      const platOnboard = await request(app)
        .post('/v1/auth/platform/onboarding/complete')
        .send({ token: platNotice!.token, password: 'PlatPassword123!' })
        .expect(200);

      const totpCode = computeTotpCode(
        platOnboard.body.data.secret as string,
        Math.floor(Date.now() / 30000),
      );
      const platMfa = await request(app)
        .post('/v1/auth/platform/mfa/enroll/confirm')
        .send({ mfa_enroll_token: platOnboard.body.data.mfa_enroll_token, code: totpCode })
        .expect(200);
      const platformToken = platMfa.body.data.access_token as string;

      const { data: featRows } = await adminDb()
        .from('platform_features')
        .select('id, key')
        .in('key', [
          'institutes.limit',
          'branches.limit',
          'employees.limit',
          'professors.limit',
          'custom_roles.limit',
          'students.limit',
          'academic_sessions.limit',
          'courses.limit',
          'subjects.limit',
          'batches.limit',
          'classrooms.limit',
          'academic.enabled',
          'fees.enabled',
        ]);
      const featMap = new Map((featRows ?? []).map((f) => [f.key, f.id]));

      const planRes = await request(app)
        .post('/v1/platform/plans')
        .set('Authorization', `Bearer ${platformToken}`)
        .send({ code: `e2e-growth-${uid}`, name: 'E2E Growth Plan', sort_order: 1, status: 'active' })
        .expect(201);
      const planId = planRes.body.data.plan.id as string;
      createdPlanIds.push(planId);

      const verRes = await request(app)
        .post(`/v1/platform/plans/${planId}/versions`)
        .set('Authorization', `Bearer ${platformToken}`)
        .send({
          billing_interval: 'monthly',
          price: 4999,
          currency: 'INR',
          trial_days: 0,
          entitlements: [
            { feature_id: featMap.get('institutes.limit')!, is_enabled: true, limit_value: 2 },
            { feature_id: featMap.get('branches.limit')!, is_enabled: true, limit_value: 2 },
            { feature_id: featMap.get('employees.limit')!, is_enabled: true, limit_value: 2 },
            { feature_id: featMap.get('professors.limit')!, is_enabled: true, limit_value: 5 },
            { feature_id: featMap.get('custom_roles.limit')!, is_enabled: true, limit_value: 5 },
            { feature_id: featMap.get('students.limit')!, is_enabled: true, limit_value: 200 },
            { feature_id: featMap.get('academic_sessions.limit')!, is_enabled: true, limit_value: 5 },
            { feature_id: featMap.get('courses.limit')!, is_enabled: true, limit_value: 10 },
            { feature_id: featMap.get('subjects.limit')!, is_enabled: true, limit_value: 10 },
            { feature_id: featMap.get('batches.limit')!, is_enabled: true, limit_value: 10 },
            { feature_id: featMap.get('classrooms.limit')!, is_enabled: true, limit_value: 10 },
            { feature_id: featMap.get('academic.enabled')!, is_enabled: true, limit_value: null },
            { feature_id: featMap.get('fees.enabled')!, is_enabled: false, limit_value: null },
          ],
        })
        .expect(201);
      const versionId = verRes.body.data.version.id as string;

      await request(app)
        .post(`/v1/platform/plans/${planId}/versions/${versionId}/publish`)
        .set('Authorization', `Bearer ${platformToken}`)
        .send({ retire_previous: true })
        .expect(200);

      const activateSubRes = await request(app)
        .post('/v1/platform/subscriptions')
        .set('Authorization', `Bearer ${platformToken}`)
        .send({
          owner_auth_id: ownerAuthId,
          plan_version_id: versionId,
          payment_confirmed: true,
          payment_reference: `PAY-E2E-${uid}`,
        })
        .expect(201);
      const subId = activateSubRes.body.data.subscription.id as string;
      createdSubscriptionIds.push(subId);

      const entRes = await request(app)
        .get(`/v1/institutes/${inst1Id}/entitlements`)
        .set('Authorization', `Bearer ${ownerToken}`)
        .expect(200);
      expect(entRes.body.data.subscription_status).toBe('active');
      const branchesEnt = (
        entRes.body.data.entitlements as Array<{
          feature_key: string;
          is_enabled: boolean;
          limit_value: number | null;
        }>
      ).find((e) => e.feature_key === 'branches.limit');
      expect(branchesEnt?.limit_value).toBe(2);

      // -------------------------------------------------------------------
      // 6. Additional institute creation within plan limits (institutes.limit = 2)
      // -------------------------------------------------------------------
      const inst2Res = await request(app)
        .post('/v1/institutes')
        .set('Authorization', `Bearer ${ownerToken}`)
        .send({ name: `Apex Scholars North ${uid}`, city: 'Delhi', state: 'Delhi' })
        .expect(201);
      const inst2Id = inst2Res.body.data.institute.id as string;
      createdInstituteIds.push(inst2Id);

      // 3rd institute hits institutes.limit = 2
      const inst3Blocked = await request(app)
        .post('/v1/institutes')
        .set('Authorization', `Bearer ${ownerToken}`)
        .send({ name: `Apex Scholars Overflow ${uid}` })
        .expect(403);
      expect(inst3Blocked.body.error.code).toBe('SUBSCRIPTION_ENTITLEMENT_REQUIRED');

      // -------------------------------------------------------------------
      // 7. Institute switching and tenant isolation
      // -------------------------------------------------------------------
      const switchToInst2 = await request(app)
        .post('/v1/auth/institute/switch')
        .set('Authorization', `Bearer ${ownerToken}`)
        .send({ institute_id: inst2Id })
        .expect(200);
      const inst2Token = switchToInst2.body.data.access_token as string;
      expect(switchToInst2.body.data.institute_id).toBe(inst2Id);

      // Scoped to inst2 -> accessing inst1 routes fails with 403 CROSS_TENANT_ACCESS_DENIED
      const crossTenantDenied = await request(app)
        .get(`/v1/institutes/${inst1Id}/branches`)
        .set('Authorization', `Bearer ${inst2Token}`)
        .expect(403);
      expect(crossTenantDenied.body.error.code).toBe('CROSS_TENANT_ACCESS_DENIED');

      // Verify Supabase RLS enforces inst2 scope at database level
      const { data: rlsBranches } = await userDb(inst2Token)
        .from('institute_branches')
        .select('id, institute_id');
      expect((rlsBranches ?? []).length).toBeGreaterThanOrEqual(1);
      expect((rlsBranches ?? []).every((b) => b.institute_id === inst2Id)).toBe(true);

      // Switch back to inst1 via refresh cookie/token scoping
      const refreshInst1 = await request(app)
        .post('/v1/auth/institute/refresh')
        .send({ refresh_token: ownerRefresh, institute_id: inst1Id })
        .expect(200);
      ownerToken = refreshInst1.body.data.access_token as string;

      const listScopedInst1 = await request(app)
        .get('/v1/institutes')
        .set('Authorization', `Bearer ${ownerToken}`)
        .expect(200);
      expect(listScopedInst1.body.data.institutes).toHaveLength(1);
      expect(listScopedInst1.body.data.institutes[0].id).toBe(inst1Id);

      // -------------------------------------------------------------------
      // 8. Branch management (branches.limit = 2)
      // -------------------------------------------------------------------
      const br2Res = await request(app)
        .post(`/v1/institutes/${inst1Id}/branches`)
        .set('Authorization', `Bearer ${ownerToken}`)
        .send({ name: 'Indiranagar Campus', city: 'Bengaluru', state: 'Karnataka' })
        .expect(201);
      const branch2Id = br2Res.body.data.branch.id as string;

      // 3rd active branch blocked by branches.limit = 2
      const br3Blocked = await request(app)
        .post(`/v1/institutes/${inst1Id}/branches`)
        .set('Authorization', `Bearer ${ownerToken}`)
        .send({ name: 'Koramangala Campus' })
        .expect(403);
      expect(br3Blocked.body.error.code).toBe('ENTITLEMENT_LIMIT_EXCEEDED');

      const br2Updated = await request(app)
        .patch(`/v1/institutes/${inst1Id}/branches/${branch2Id}`)
        .set('Authorization', `Bearer ${ownerToken}`)
        .send({ phone: '+918040001234' })
        .expect(200);
      expect(br2Updated.body.data.branch.phone).toBe('+918040001234');

      // -------------------------------------------------------------------
      // 9. Member creation, invitations and account linking
      // -------------------------------------------------------------------
      const managerEmail = `m1.mgr.${uid}@example.com`;
      const mgrCreateRes = await request(app)
        .post(`/v1/institutes/${inst1Id}/members`)
        .set('Authorization', `Bearer ${ownerToken}`)
        .send({
          first_name: 'Neha',
          last_name: 'Kapoor',
          email: managerEmail,
          branch_access_type: 'selected',
          branch_ids: [branch2Id],
        })
        .expect(201);
      const managerMemberId = mgrCreateRes.body.data.member.id as string;
      createdMemberIds.push(managerMemberId);

      const inviteRes = await request(app)
        .post(`/v1/institutes/${inst1Id}/members/${managerMemberId}/invite`)
        .set('Authorization', `Bearer ${ownerToken}`)
        .send({})
        .expect(201);
      const invId = inviteRes.body.data.invitation.id as string;
      const invToken = [...invitationNotices].reverse().find((n) => n.invitationId === invId)!.token;

      const acceptRes = await request(app)
        .post('/v1/institutes/invitations/accept')
        .send({ token: invToken, password: 'ManagerPassword123!' })
        .expect(200);
      const managerAuthId = acceptRes.body.data.account.id as string;
      const managerToken = acceptRes.body.data.access_token as string;
      createdInstituteAuthIds.push(managerAuthId);
      expect(acceptRes.body.data.flow).toBe('create_account');
      expect(acceptRes.body.data.member.auth_id).toBe(managerAuthId);

      // Link a second unlinked member in inst2 to the already verified managerAuthId (existing_account flow)
      const inst2BrList = await request(app)
        .get(`/v1/institutes/${inst2Id}/branches`)
        .set('Authorization', `Bearer ${inst2Token}`)
        .expect(200);
      const inst2BranchId = inst2BrList.body.data.branches[0].id as string;

      const mgr2CreateRes = await request(app)
        .post(`/v1/institutes/${inst2Id}/members`)
        .set('Authorization', `Bearer ${inst2Token}`)
        .send({
          first_name: 'Neha',
          last_name: 'Kapoor',
          email: managerEmail,
          branch_access_type: 'selected',
          branch_ids: [inst2BranchId],
        })
        .expect(201);
      const mgr2MemberId = mgr2CreateRes.body.data.member.id as string;
      createdMemberIds.push(mgr2MemberId);

      const inv2Res = await request(app)
        .post(`/v1/institutes/${inst2Id}/members/${mgr2MemberId}/invite`)
        .set('Authorization', `Bearer ${inst2Token}`)
        .send({})
        .expect(201);
      const inv2Token = [...invitationNotices]
        .reverse()
        .find((n) => n.invitationId === inv2Res.body.data.invitation.id)!.token;

      // Authenticated manager links to inst2 without creating a duplicate account
      const acceptExistingRes = await request(app)
        .post('/v1/institutes/invitations/accept')
        .set('Authorization', `Bearer ${managerToken}`)
        .send({ token: inv2Token })
        .expect(200);
      expect(acceptExistingRes.body.data.flow).toBe('link_existing_account');
      expect(acceptExistingRes.body.data.member.auth_id).toBe(managerAuthId);

      // -------------------------------------------------------------------
      // 10. Role, permission and branch access enforcement
      // -------------------------------------------------------------------
      const permsRes = await request(app)
        .get(`/v1/institutes/${inst1Id}/permissions`)
        .set('Authorization', `Bearer ${ownerToken}`)
        .expect(200);
      const instPermMap = new Map(
        (permsRes.body.data.permissions as Array<{ id: string; key: string }>).map((p) => [
          p.key,
          p.id,
        ]),
      );

      const mgrRoleRes = await request(app)
        .post(`/v1/institutes/${inst1Id}/roles`)
        .set('Authorization', `Bearer ${ownerToken}`)
        .send({
          name: `Branch Operations ${uid}`,
          permission_ids: [
            instPermMap.get('institute.read')!,
            instPermMap.get('branches.read')!,
            instPermMap.get('academic.sessions.read')!,
            instPermMap.get('academic.courses.read')!,
            instPermMap.get('academic.subjects.read')!,
            instPermMap.get('academic.batches.read')!,
            instPermMap.get('academic.batches.manage')!,
            instPermMap.get('academic.classrooms.read')!,
            instPermMap.get('academic.classrooms.manage')!,
            instPermMap.get('academic.professor_assignments.read')!,
            instPermMap.get('academic.professor_assignments.manage')!,
          ],
        })
        .expect(201);
      const branchMgrRoleId = mgrRoleRes.body.data.role.id as string;
      createdRoleIds.push(branchMgrRoleId);

      await request(app)
        .put(`/v1/institutes/${inst1Id}/members/${managerMemberId}/roles`)
        .set('Authorization', `Bearer ${ownerToken}`)
        .send({ role_ids: [branchMgrRoleId] })
        .expect(200);

      // Verify effective authorization and that missing permission is blocked
      const mgrAuthz = await request(app)
        .get(`/v1/institutes/${inst1Id}/me/authorization`)
        .set('Authorization', `Bearer ${managerToken}`)
        .expect(200);
      expect(mgrAuthz.body.data.branch_access.branch_access_type).toBe('selected');
      expect(mgrAuthz.body.data.branch_access.is_all_branches).toBe(false);
      expect(mgrAuthz.body.data.branch_access.branch_ids).toEqual([branch2Id]);
      expect(mgrAuthz.body.data.effective_permissions).toContain('academic.classrooms.manage');

      // Manager lacks academic.courses.manage -> 403 PERMISSION_DENIED
      const mgrCourseDenied = await request(app)
        .post(`/v1/institutes/${inst1Id}/courses`)
        .set('Authorization', `Bearer ${managerToken}`)
        .send({ name: 'Unauthorized Course', base_fee: 1000 })
        .expect(403);
      expect(mgrCourseDenied.body.error.code).toBe('PERMISSION_DENIED');

      // Owner cannot have self-role escalated/removed issues; primary owner protected
      const mgrProtectOwner = await request(app)
        .post(`/v1/institutes/${inst1Id}/members/${ownerMemberId}/deactivate`)
        .set('Authorization', `Bearer ${managerToken}`)
        .expect(403);
      expect(mgrProtectOwner.body.error.code).toBe('PERMISSION_DENIED');

      // -------------------------------------------------------------------
      // 11. Employee and professor management
      // -------------------------------------------------------------------
      const empRes = await request(app)
        .post(`/v1/institutes/${inst1Id}/employees`)
        .set('Authorization', `Bearer ${ownerToken}`)
        .send({
          member: {
            first_name: 'Suresh',
            last_name: 'Iyer',
            email: `m1.emp.${uid}@example.com`,
            branch_access_type: 'selected',
            branch_ids: [inst1MainBranchId],
          },
          designation: 'Academic Coordinator',
          employment_type: 'full_time',
          joining_date: '2026-01-15',
        })
        .expect(201);
      const employeeId = empRes.body.data.employee.id as string;
      createdEmployeeIds.push(employeeId);
      createdMemberIds.push(empRes.body.data.employee.member.id as string);

      // Attach an internal professor profile to the employee (still counts as 1 employee)
      const intProfRes = await request(app)
        .post(`/v1/institutes/${inst1Id}/professors`)
        .set('Authorization', `Bearer ${ownerToken}`)
        .send({
          member_id: empRes.body.data.employee.member.id,
          qualifications: 'M.Tech',
          teaching_experience_months: 48,
        })
        .expect(201);
      const internalProfId = intProfRes.body.data.professor.id as string;
      createdProfessorIds.push(internalProfId);

      // Create an external/visiting professor (exempt from employees.limit)
      const extProfRes = await request(app)
        .post(`/v1/institutes/${inst1Id}/professors`)
        .set('Authorization', `Bearer ${ownerToken}`)
        .send({
          member: {
            first_name: 'Dr. Kavita',
            last_name: 'Rao',
            email: `m1.prof.${uid}@example.com`,
            branch_access_type: 'selected',
            branch_ids: [branch2Id],
          },
          qualifications: 'Ph.D. Physics',
          teaching_experience_months: 120,
        })
        .expect(201);
      const externalProfId = extProfRes.body.data.professor.id as string;
      createdProfessorIds.push(externalProfId);
      createdMemberIds.push(extProfRes.body.data.professor.member.id as string);

      const usageRes = await request(app)
        .get(`/v1/institutes/${inst1Id}/usage`)
        .set('Authorization', `Bearer ${ownerToken}`)
        .expect(200);
      const usageLimits = usageRes.body.data.limits as Array<{
        feature_key: string;
        used: number;
      }>;
      expect(usageLimits.find((m) => m.feature_key === 'employees.limit')?.used).toBe(1);
      expect(usageLimits.find((m) => m.feature_key === 'branches.limit')?.used).toBe(2);

      // -------------------------------------------------------------------
      // 12. Academic session creation
      // -------------------------------------------------------------------
      const sessionRes = await request(app)
        .post(`/v1/institutes/${inst1Id}/academic-sessions`)
        .set('Authorization', `Bearer ${ownerToken}`)
        .send({
          name: `AY 2026-27 ${uid}`,
          start_date: '2026-06-01',
          end_date: '2027-03-31',
        })
        .expect(201);
      const sessionId = sessionRes.body.data.session.id as string;
      createdSessionIds.push(sessionId);

      await request(app)
        .post(`/v1/institutes/${inst1Id}/academic-sessions/${sessionId}/activate`)
        .set('Authorization', `Bearer ${ownerToken}`)
        .expect(200);

      // -------------------------------------------------------------------
      // 13. Course and subject configuration
      // -------------------------------------------------------------------
      const [subjPhys, subjChem] = await Promise.all([
        request(app)
          .post(`/v1/institutes/${inst1Id}/subjects`)
          .set('Authorization', `Bearer ${ownerToken}`)
          .send({ name: `Physics ${uid}` })
          .expect(201),
        request(app)
          .post(`/v1/institutes/${inst1Id}/subjects`)
          .set('Authorization', `Bearer ${ownerToken}`)
          .send({ name: `Chemistry ${uid}` })
          .expect(201),
      ]);
      const physId = subjPhys.body.data.subject.id as string;
      const chemId = subjChem.body.data.subject.id as string;
      createdSubjectIds.push(physId, chemId);

      const courseRes = await request(app)
        .post(`/v1/institutes/${inst1Id}/courses`)
        .set('Authorization', `Bearer ${ownerToken}`)
        .send({
          name: `JEE Advanced Target ${uid}`,
          duration_value: 10,
          duration_unit: 'months',
          base_fee: 60000,
          branch_availability_type: 'all',
          subjects: [
            { subject_id: physId, sort_order: 1 },
            { subject_id: chemId, sort_order: 2 },
          ],
        })
        .expect(201);
      const courseId = courseRes.body.data.course.id as string;
      createdCourseIds.push(courseId);
      expect(courseRes.body.data.course.subjects).toHaveLength(2);

      // -------------------------------------------------------------------
      // 14. Branch-specific course availability and pricing
      // -------------------------------------------------------------------
      const setBranchesRes = await request(app)
        .put(`/v1/institutes/${inst1Id}/courses/${courseId}/branches`)
        .set('Authorization', `Bearer ${ownerToken}`)
        .send({
          branch_availability_type: 'selected',
          branches: [
            { branch_id: branch2Id, fee_override: 72000 },
          ],
        })
        .expect(200);
      expect(setBranchesRes.body.data.branches).toHaveLength(1);
      expect(setBranchesRes.body.data.branches[0].effective_fee).toBe('72000.00');

      // Course unavailable at Main Branch -> batch creation at Main Branch rejected
      const unavailableBatchDenied = await request(app)
        .post(`/v1/institutes/${inst1Id}/batches`)
        .set('Authorization', `Bearer ${ownerToken}`)
        .send({
          branch_id: inst1MainBranchId,
          course_id: courseId,
          session_id: sessionId,
          name: 'Unavailable Main Batch',
        })
        .expect(409);
      expect(unavailableBatchDenied.body.error.code).toBe('COURSE_NOT_AVAILABLE_AT_BRANCH');

      // -------------------------------------------------------------------
      // 15. Batch and classroom creation (including branch-scoped manager)
      // -------------------------------------------------------------------
      // Branch Manager can create classroom & batch in authorized Branch 2
      const classroomRes = await request(app)
        .post(`/v1/institutes/${inst1Id}/classrooms`)
        .set('Authorization', `Bearer ${managerToken}`)
        .send({
          branch_id: branch2Id,
          name: 'Lecture Hall 201',
          capacity: 60,
          amenities: { has_projector: true, has_ac: true },
        })
        .expect(201);
      createdClassroomIds.push(classroomRes.body.data.classroom.id as string);

      // Branch Manager blocked from creating classroom in Main Branch
      const mainClassroomDenied = await request(app)
        .post(`/v1/institutes/${inst1Id}/classrooms`)
        .set('Authorization', `Bearer ${managerToken}`)
        .send({
          branch_id: inst1MainBranchId,
          name: 'Main Unauthorized Hall',
          capacity: 40,
        })
        .expect(403);
      expect(mainClassroomDenied.body.error.code).toBe('BRANCH_ACCESS_DENIED');

      const batchRes = await request(app)
        .post(`/v1/institutes/${inst1Id}/batches`)
        .set('Authorization', `Bearer ${managerToken}`)
        .send({
          branch_id: branch2Id,
          course_id: courseId,
          session_id: sessionId,
          name: `Evening JEE Batch ${uid}`,
          capacity: 50,
          start_date: '2026-06-10',
          end_date: '2027-03-15',
          status: 'active',
        })
        .expect(201);
      const batchId = batchRes.body.data.batch.id as string;
      createdBatchIds.push(batchId);

      // -------------------------------------------------------------------
      // 16. Professor subject and batch assignments
      // -------------------------------------------------------------------
      await request(app)
        .post(`/v1/institutes/${inst1Id}/professors/${externalProfId}/subjects`)
        .set('Authorization', `Bearer ${managerToken}`)
        .send({ subject_id: physId })
        .expect(201);
      createdProfSubjectKeys.push({ professorId: externalProfId, subjectId: physId });

      const assignRes = await request(app)
        .post(`/v1/institutes/${inst1Id}/professor-assignments`)
        .set('Authorization', `Bearer ${managerToken}`)
        .send({
          professor_id: externalProfId,
          batch_id: batchId,
          subject_id: physId,
          start_date: '2026-06-10',
          end_date: '2026-12-20',
          status: 'active',
        })
        .expect(201);
      const assignmentId = assignRes.body.data.assignment.id as string;
      createdAssignmentIds.push(assignmentId);

      // Overlapping active assignment with same professor/batch/subject rejected
      const overlapRes = await request(app)
        .post(`/v1/institutes/${inst1Id}/professor-assignments`)
        .set('Authorization', `Bearer ${managerToken}`)
        .send({
          professor_id: externalProfId,
          batch_id: batchId,
          subject_id: physId,
          start_date: '2026-08-01',
          end_date: '2026-10-01',
          status: 'active',
        })
        .expect(409);
      expect(overlapRes.body.error.code).toBe('ASSIGNMENT_OVERLAP');

      // Non-overlapping follow-up term allowed
      const batchProfsRes = await request(app)
        .get(`/v1/institutes/${inst1Id}/batches/${batchId}/professors`)
        .set('Authorization', `Bearer ${managerToken}`)
        .expect(200);
      expect(batchProfsRes.body.data.assignments).toHaveLength(1);
      expect(batchProfsRes.body.data.assignments[0].professor.id).toBe(externalProfId);
    },
    240_000,
  );
});
