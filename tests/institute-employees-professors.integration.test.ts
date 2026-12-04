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

describeLive('Task 11 — Employee and Professor Management (live Supabase)', () => {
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
        last_name: 'Admin',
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
    limits: { branchesLimit: number; employeesLimit: number },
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
      is_enabled: true,
      limit_value:
        f.feature_type !== 'limit'
          ? null
          : f.key === 'branches.limit'
            ? limits.branchesLimit
            : f.key === 'employees.limit'
              ? limits.employeesLimit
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
      await adminDb().from('platform_subscriptions').delete().in('id', createdSubscriptionIds);
    }
    if (createdPlanIds.length > 0) {
      await adminDb().from('platform_plans').delete().in('id', createdPlanIds);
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
    'verifies employee & professor permissions, atomic & attach creation, uniqueness, dual profiles, quota concurrency, lifecycle independence, authorization, and RLS',
    async () => {
      const uid = randomUUID().slice(0, 8);
      const [instA, instB] = await Promise.all([
        registerActivateAndSetup(
          `emp.owner.a.${uid}@example.com`,
          randPhone('71'),
          `Staff Academy A ${uid}`,
        ),
        registerActivateAndSetup(
          `emp.owner.b.${uid}@example.com`,
          randPhone('72'),
          `Staff Academy B ${uid}`,
        ),
      ]);

      // 1. Unsubscribed Institute A allows dashboard GETs but blocks employee & professor mutations
      await request(app)
        .get(`/v1/institutes/${instA.instituteId}/employees`)
        .set('Authorization', `Bearer ${instA.accessToken}`)
        .expect(200);
      await request(app)
        .get(`/v1/institutes/${instA.instituteId}/professors`)
        .set('Authorization', `Bearer ${instA.accessToken}`)
        .expect(200);

      const unsubEmp = await request(app)
        .post(`/v1/institutes/${instA.instituteId}/employees`)
        .set('Authorization', `Bearer ${instA.accessToken}`)
        .send({
          member_id: instA.ownerMemberId,
          designation: 'Founder',
          employment_type: 'full_time',
        })
        .expect(403);
      expect(unsubEmp.body.error.code).toBe('SUBSCRIPTION_REQUIRED');

      const unsubProf = await request(app)
        .post(`/v1/institutes/${instA.instituteId}/professors`)
        .set('Authorization', `Bearer ${instA.accessToken}`)
        .send({ member_id: instA.ownerMemberId, qualifications: 'PhD' })
        .expect(403);
      expect(unsubProf.body.error.code).toBe('SUBSCRIPTION_REQUIRED');

      // Activate subscriptions: Institute A has employees.limit = 2, Institute B has employees.limit = 5
      await Promise.all([
        activateOwnerSubscription(instA.authId, `staffa-${uid}`, {
          branchesLimit: 5,
          employeesLimit: 2,
        }),
        activateOwnerSubscription(instB.authId, `staffb-${uid}`, {
          branchesLimit: 5,
          employeesLimit: 5,
        }),
      ]);

      // 2. Verify registered permissions & predefined role mappings
      const rolesRes = await request(app)
        .get(`/v1/institutes/${instA.instituteId}/roles`)
        .set('Authorization', `Bearer ${instA.accessToken}`)
        .expect(200);
      const roles = rolesRes.body.data.roles as Array<{
        id: string;
        system_key: string | null;
        permissions: Array<{ id: string; key: string }>;
      }>;
      const adminRole = roles.find((r) => r.system_key === 'administrator')!;
      const professorRole = roles.find((r) => r.system_key === 'professor')!;
      const receptionistRole = roles.find((r) => r.system_key === 'receptionist')!;

      expect(adminRole.permissions.map((p) => p.key)).toEqual(
        expect.arrayContaining([
          'employees.read',
          'employees.manage',
          'professors.read',
          'professors.manage',
        ]),
      );
      expect(professorRole.permissions.map((p) => p.key)).toEqual(
        expect.arrayContaining(['branches.read', 'institute.read']),
      );
      expect(professorRole.permissions.map((p) => p.key)).not.toEqual(
        expect.arrayContaining(['employees.read', 'employees.manage', 'professors.read', 'professors.manage']),
      );
      expect(receptionistRole.permissions.map((p) => p.key)).toEqual(
        expect.arrayContaining(['branches.read', 'institute.read']),
      );
      expect(receptionistRole.permissions.map((p) => p.key)).not.toEqual(
        expect.arrayContaining(['employees.read', 'employees.manage', 'professors.read', 'professors.manage']),
      );

      // Create a second branch in Institute A
      const branch2Res = await request(app)
        .post(`/v1/institutes/${instA.instituteId}/branches`)
        .set('Authorization', `Bearer ${instA.accessToken}`)
        .send({ name: 'Branch Two' })
        .expect(201);
      const branch2Id = branch2Res.body.data.branch.id as string;

      // 3. Create Employee 1 atomically (member + employee) and verify generated EMP- code & combined payload
      const emp1Res = await request(app)
        .post(`/v1/institutes/${instA.instituteId}/employees`)
        .set('Authorization', `Bearer ${instA.accessToken}`)
        .send({
          member: {
            first_name: 'Aarav',
            last_name: 'Sharma',
            email: `aarav.staff.${uid}@example.com`,
            phone: randPhone('73'),
            branch_access_type: 'selected',
            branch_ids: [instA.mainBranchId],
          },
          designation: 'Academic Operations Lead',
          employment_type: 'full_time',
          joining_date: '2026-01-10',
        })
        .expect(201);

      const emp1 = emp1Res.body.data.employee as {
        id: string;
        member_id: string;
        employee_code: string;
        designation: string;
        employment_type: string;
        joining_date: string | null;
        leaving_date: string | null;
        status: string;
        member: { id: string; first_name: string; email: string; assigned_branch_ids: string[] };
        professor_profile: unknown;
      };
      expect(emp1.employee_code).toMatch(/^EMP-[A-Z0-9]{8}$/);
      expect(emp1.status).toBe('active');
      expect(emp1.member.first_name).toBe('Aarav');
      expect(emp1.member.assigned_branch_ids).toEqual([instA.mainBranchId]);
      expect(emp1.professor_profile).toBeNull();

      // Prevent duplicate employee profile for the same member
      const dupEmp = await request(app)
        .post(`/v1/institutes/${instA.instituteId}/employees`)
        .set('Authorization', `Bearer ${instA.accessToken}`)
        .send({
          member_id: emp1.member_id,
          designation: 'Duplicate',
          employment_type: 'part_time',
        })
        .expect(409);
      expect(dupEmp.body.error.code).toBe('EMPLOYEE_PROFILE_EXISTS');

      // 4. Concurrency test for employees.limit (= 2, currently 1/2):
      // Launch 2 concurrent atomic creations; exactly 1 must succeed and 1 must fail with ENTITLEMENT_LIMIT_EXCEEDED
      // AND the failed atomic creation must NOT leave an orphaned member row.
      const concurrentAEmail = `conc.a.${uid}@example.com`;
      const concurrentBEmail = `conc.b.${uid}@example.com`;
      const [concRes1, concRes2] = await Promise.all([
        request(app)
          .post(`/v1/institutes/${instA.instituteId}/employees`)
          .set('Authorization', `Bearer ${instA.accessToken}`)
          .send({
            member: {
              first_name: 'ConcurrentOne',
              email: concurrentAEmail,
              branch_access_type: 'selected',
              branch_ids: [branch2Id],
            },
            designation: 'Front Desk',
            employment_type: 'contract',
          }),
        request(app)
          .post(`/v1/institutes/${instA.instituteId}/employees`)
          .set('Authorization', `Bearer ${instA.accessToken}`)
          .send({
            member: {
              first_name: 'ConcurrentTwo',
              email: concurrentBEmail,
              branch_access_type: 'selected',
              branch_ids: [branch2Id],
            },
            designation: 'Accountant',
            employment_type: 'temporary',
          }),
      ]);

      const concStatuses = [concRes1.status, concRes2.status].sort((a, b) => a - b);
      expect(concStatuses).toEqual([201, 403]);
      const concSuccess = concRes1.status === 201 ? concRes1 : concRes2;
      const concFailure = concRes1.status === 403 ? concRes1 : concRes2;
      expect(concFailure.body.error.code).toBe('ENTITLEMENT_LIMIT_EXCEEDED');
      const emp2Id = concSuccess.body.data.employee.id as string;
      const emp2MemberId = concSuccess.body.data.employee.member_id as string;

      // Verify failed atomic creation rolled back member insert completely
      const failedEmail = concRes1.status === 403 ? concurrentAEmail : concurrentBEmail;
      const { data: orphanedMembers } = await adminDb()
        .from('institute_members')
        .select('id')
        .eq('institute_id', instA.instituteId)
        .eq('email', failedEmail);
      expect(orphanedMembers ?? []).toEqual([]);

      // 5. External Professors do NOT require employee profiles and do NOT count against employees.limit (currently 2/2 full!)
      const extProf1Res = await request(app)
        .post(`/v1/institutes/${instA.instituteId}/professors`)
        .set('Authorization', `Bearer ${instA.accessToken}`)
        .send({
          member: {
            first_name: 'DrVikram',
            last_name: 'Rao',
            email: `vikram.prof.${uid}@example.com`,
            branch_access_type: 'selected',
            branch_ids: [instA.mainBranchId],
          },
          qualifications: 'Ph.D. Mathematics',
          teaching_experience_months: 120,
          bio: 'Visiting Olympiad Mathematics faculty',
        })
        .expect(201);
      const extProf1 = extProf1Res.body.data.professor as {
        id: string;
        member_id: string;
        professor_code: string;
        employee_profile: unknown;
      };
      expect(extProf1.professor_code).toMatch(/^PROF-[A-Z0-9]{8}$/);
      expect(extProf1.employee_profile).toBeNull();

      // Owner can also hold a professor profile without consuming employees.limit
      const ownerProfRes = await request(app)
        .post(`/v1/institutes/${instA.instituteId}/professors`)
        .set('Authorization', `Bearer ${instA.accessToken}`)
        .send({
          member_id: instA.ownerMemberId,
          qualifications: 'M.Tech',
          teaching_experience_months: 60,
        })
        .expect(201);
      expect(ownerProfRes.body.data.professor.employee_profile).toBeNull();

      // Prevent duplicate professor profile for the same member
      const dupProf = await request(app)
        .post(`/v1/institutes/${instA.instituteId}/professors`)
        .set('Authorization', `Bearer ${instA.accessToken}`)
        .send({ member_id: extProf1.member_id, qualifications: 'Dup' })
        .expect(409);
      expect(dupProf.body.error.code).toBe('PROFESSOR_PROFILE_EXISTS');

      // Dual profile: attach professor profile to Employee 1 (Aarav) -> succeeds even with employees.limit full!
      const dualProfRes = await request(app)
        .post(`/v1/institutes/${instA.instituteId}/professors`)
        .set('Authorization', `Bearer ${instA.accessToken}`)
        .send({
          member_id: emp1.member_id,
          qualifications: 'M.Sc. Chemistry',
          teaching_experience_months: 36,
        })
        .expect(201);
      const dualProfId = dualProfRes.body.data.professor.id as string;
      expect(dualProfRes.body.data.professor.employee_profile.id).toBe(emp1.id);

      // Verify GET /employees/:id reflects linked professor_profile too
      const emp1Get = await request(app)
        .get(`/v1/institutes/${instA.instituteId}/employees/${emp1.id}`)
        .set('Authorization', `Bearer ${instA.accessToken}`)
        .expect(200);
      expect(emp1Get.body.data.employee.professor_profile.id).toBe(dualProfId);

      // Verify /usage shows employees.limit = 2/2 (external professors excluded)
      const usageRes = await request(app)
        .get(`/v1/institutes/${instA.instituteId}/usage`)
        .set('Authorization', `Bearer ${instA.accessToken}`)
        .expect(200);
      const empMetric = (
        usageRes.body.data.limits as Array<{ feature_key: string; used: number; limit_value: number }>
      ).find((m) => m.feature_key === 'employees.limit')!;
      expect(empMetric.used).toBe(2);
      expect(empMetric.limit_value).toBe(2);

      // 6. Invite & activate CRM account for Aarav (dual employee + professor), verify lifecycle independence
      const aaravInvite = await request(app)
        .post(`/v1/institutes/${instA.instituteId}/members/${emp1.member_id}/invite`)
        .set('Authorization', `Bearer ${instA.accessToken}`)
        .send({})
        .expect(201);
      expect(aaravInvite.body.data.invitation.status).toBe('pending');
      const aaravInvToken = [...invitationNotices]
        .reverse()
        .find((n) => n.memberId === emp1.member_id)!.token;

      const aaravAccept = await request(app)
        .post('/v1/institutes/invitations/accept')
        .send({ token: aaravInvToken, password: 'AaravPassword123!' })
        .expect(200);
      const aaravAuthId = aaravAccept.body.data.account.id as string;
      const aaravAccessToken = aaravAccept.body.data.access_token as string;
      createdAuthIds.push(aaravAuthId);

      // 7. Employee update, date validation, deactivation, reactivation quota enforcement, termination, archival
      await request(app)
        .patch(`/v1/institutes/${instA.instituteId}/employees/${emp1.id}`)
        .set('Authorization', `Bearer ${instA.accessToken}`)
        .send({ leaving_date: '2025-12-31' }) // precedes joining_date 2026-01-10
        .expect(400);

      const emp1Updated = await request(app)
        .patch(`/v1/institutes/${instA.instituteId}/employees/${emp1.id}`)
        .set('Authorization', `Bearer ${instA.accessToken}`)
        .send({
          designation: 'Senior Academic Operations Lead',
          employment_type: 'part_time',
          leaving_date: '2026-12-31',
        })
        .expect(200);
      expect(emp1Updated.body.data.employee.designation).toBe('Senior Academic Operations Lead');
      expect(emp1Updated.body.data.employee.employment_type).toBe('part_time');
      expect(emp1Updated.body.data.employee.employee_code).toBe(emp1.employee_code);

      // Deactivate emp1 -> frees 1 slot (1/2)
      const emp1Deact = await request(app)
        .post(`/v1/institutes/${instA.instituteId}/employees/${emp1.id}/deactivate`)
        .set('Authorization', `Bearer ${instA.accessToken}`)
        .expect(200);
      expect(emp1Deact.body.data.employee.status).toBe('inactive');

      // Verify Aarav's professor profile & CRM access remain active!
      const aaravMeWhileEmpInactive = await request(app)
        .get(`/v1/institutes/${instA.instituteId}/me/authorization`)
        .set('Authorization', `Bearer ${aaravAccessToken}`)
        .expect(200);
      expect(aaravMeWhileEmpInactive.body.data.member_id).toBe(emp1.member_id);

      const dualProfCheck = await request(app)
        .get(`/v1/institutes/${instA.instituteId}/professors/${dualProfId}`)
        .set('Authorization', `Bearer ${instA.accessToken}`)
        .expect(200);
      expect(dualProfCheck.body.data.professor.status).toBe('active');

      // While emp1 is inactive, attach an employee profile to extProf1 -> fills 2/2
      const promotedEmpRes = await request(app)
        .post(`/v1/institutes/${instA.instituteId}/employees`)
        .set('Authorization', `Bearer ${instA.accessToken}`)
        .send({
          member_id: extProf1.member_id,
          designation: 'Faculty Lead',
          employment_type: 'full_time',
          joining_date: '2026-02-01',
        })
        .expect(201);
      const promotedEmpId = promotedEmpRes.body.data.employee.id as string;

      // Reactivating emp1 now MUST fail due to employees.limit (2/2)!
      const reactivateOverLimit = await request(app)
        .post(`/v1/institutes/${instA.instituteId}/employees/${emp1.id}/reactivate`)
        .set('Authorization', `Bearer ${instA.accessToken}`)
        .expect(403);
      expect(reactivateOverLimit.body.error.code).toBe('ENTITLEMENT_LIMIT_EXCEEDED');

      // Deactivate promotedEmp -> frees 1 slot -> now emp1 reactivation succeeds!
      await request(app)
        .post(`/v1/institutes/${instA.instituteId}/employees/${promotedEmpId}/deactivate`)
        .set('Authorization', `Bearer ${instA.accessToken}`)
        .expect(200);

      const emp1React = await request(app)
        .post(`/v1/institutes/${instA.instituteId}/employees/${emp1.id}/reactivate`)
        .set('Authorization', `Bearer ${instA.accessToken}`)
        .expect(200);
      expect(emp1React.body.data.employee.status).toBe('active');

      // Terminate emp1 with invalid leaving_date (< joining_date) -> 400
      await request(app)
        .post(`/v1/institutes/${instA.instituteId}/employees/${emp1.id}/terminate`)
        .set('Authorization', `Bearer ${instA.accessToken}`)
        .send({ leaving_date: '2026-01-01' })
        .expect(400);

      // Valid termination of emp1
      const emp1Term = await request(app)
        .post(`/v1/institutes/${instA.instituteId}/employees/${emp1.id}/terminate`)
        .set('Authorization', `Bearer ${instA.accessToken}`)
        .send({ leaving_date: '2026-06-30' })
        .expect(200);
      expect(emp1Term.body.data.employee.status).toBe('terminated');
      expect(emp1Term.body.data.employee.leaving_date).toBe('2026-06-30');

      // Terminated employee cannot be updated, deactivated, or reactivated
      const termPatch = await request(app)
        .patch(`/v1/institutes/${instA.instituteId}/employees/${emp1.id}`)
        .set('Authorization', `Bearer ${instA.accessToken}`)
        .send({ designation: 'Edited' })
        .expect(409);
      expect(termPatch.body.error.code).toBe('EMPLOYEE_TERMINATED');

      const termReact = await request(app)
        .post(`/v1/institutes/${instA.instituteId}/employees/${emp1.id}/reactivate`)
        .set('Authorization', `Bearer ${instA.accessToken}`)
        .expect(409);
      expect(termReact.body.error.code).toBe('EMPLOYEE_TERMINATED');

      // Terminated employee CAN be archived, and archived is terminal
      const emp1Arch = await request(app)
        .post(`/v1/institutes/${instA.instituteId}/employees/${emp1.id}/archive`)
        .set('Authorization', `Bearer ${instA.accessToken}`)
        .expect(200);
      expect(emp1Arch.body.data.employee.status).toBe('archived');

      // Aarav's CRM login & professor profile STILL work even after employee termination & archival!
      await request(app)
        .post('/v1/auth/institute/login')
        .send({ identifier: `aarav.staff.${uid}@example.com`, password: 'AaravPassword123!' })
        .expect(200);

      const dualProfAfterEmpArchive = await request(app)
        .get(`/v1/institutes/${instA.instituteId}/professors/${dualProfId}`)
        .set('Authorization', `Bearer ${instA.accessToken}`)
        .expect(200);
      expect(dualProfAfterEmpArchive.body.data.professor.status).toBe('active');

      // 8. Professor update, lifecycle, and independence from member/employee
      const profUpd = await request(app)
        .patch(`/v1/institutes/${instA.instituteId}/professors/${dualProfId}`)
        .set('Authorization', `Bearer ${instA.accessToken}`)
        .send({ qualifications: 'Ph.D. Chemistry', teaching_experience_months: 42 })
        .expect(200);
      expect(profUpd.body.data.professor.qualifications).toBe('Ph.D. Chemistry');
      expect(profUpd.body.data.professor.teaching_experience_months).toBe(42);

      await request(app)
        .post(`/v1/institutes/${instA.instituteId}/professors/${dualProfId}/deactivate`)
        .set('Authorization', `Bearer ${instA.accessToken}`)
        .expect(200);
      await request(app)
        .post(`/v1/institutes/${instA.instituteId}/professors/${dualProfId}/reactivate`)
        .set('Authorization', `Bearer ${instA.accessToken}`)
        .expect(200);
      await request(app)
        .post(`/v1/institutes/${instA.instituteId}/professors/${dualProfId}/archive`)
        .set('Authorization', `Bearer ${instA.accessToken}`)
        .expect(200);

      const archProfPatch = await request(app)
        .patch(`/v1/institutes/${instA.instituteId}/professors/${dualProfId}`)
        .set('Authorization', `Bearer ${instA.accessToken}`)
        .send({ bio: 'Should fail' })
        .expect(409);
      expect(archProfPatch.body.error.code).toBe('PROFESSOR_ARCHIVED');

      // Aarav's CRM login STILL works even after BOTH employee and professor profiles are archived!
      await request(app)
        .post('/v1/auth/institute/login')
        .send({ identifier: `aarav.staff.${uid}@example.com`, password: 'AaravPassword123!' })
        .expect(200);

      // 9. Pagination, search, and filters
      const empSearchRes = await request(app)
        .get(`/v1/institutes/${instA.instituteId}/employees`)
        .query({ search: 'Aarav', include_archived: 'true' })
        .set('Authorization', `Bearer ${instA.accessToken}`)
        .expect(200);
      expect(empSearchRes.body.data.employees.map((e: { id: string }) => e.id)).toEqual([emp1.id]);

      const empDefaultList = await request(app)
        .get(`/v1/institutes/${instA.instituteId}/employees`)
        .set('Authorization', `Bearer ${instA.accessToken}`)
        .expect(200);
      // emp1 is archived so excluded by default; emp2 and promotedEmp are returned
      expect(
        empDefaultList.body.data.employees.some((e: { id: string }) => e.id === emp1.id),
      ).toBe(false);
      expect(empDefaultList.body.pagination.total).toBe(2);

      const profSearchRes = await request(app)
        .get(`/v1/institutes/${instA.instituteId}/professors`)
        .query({ search: 'Olympiad', is_employee: 'true', min_experience_months: 100 })
        .set('Authorization', `Bearer ${instA.accessToken}`)
        .expect(200);
      expect(profSearchRes.body.data.professors.map((p: { id: string }) => p.id)).toEqual([
        extProf1.id,
      ]);

      const profExternalFilter = await request(app)
        .get(`/v1/institutes/${instA.instituteId}/professors`)
        .query({ is_employee: 'false', limit: 1, offset: 0 })
        .set('Authorization', `Bearer ${instA.accessToken}`)
        .expect(200);
      expect(profExternalFilter.body.data.professors.length).toBe(1);
      expect(profExternalFilter.body.pagination.total).toBe(1);

      // 10. Authorization boundaries, branch scope, owner protection, cross-institute isolation, and direct RLS
      const { data: permRows } = await adminDb()
        .from('institute_permissions')
        .select('id, key')
        .in('key', ['employees.read', 'employees.manage', 'professors.read', 'professors.manage']);
      const permByKey = new Map((permRows ?? []).map((p) => [p.key, p.id]));

      // Create a custom role with employees.read + employees.manage (NO members.manage, NO professors.*)
      const empMgrRoleRes = await request(app)
        .post(`/v1/institutes/${instA.instituteId}/roles`)
        .set('Authorization', `Bearer ${instA.accessToken}`)
        .send({
          name: `Branch1 Emp Manager ${uid}`,
          permission_ids: [permByKey.get('employees.read')!, permByKey.get('employees.manage')!],
        })
        .expect(201);
      const empMgrRoleId = empMgrRoleRes.body.data.role.id as string;

      // Create & link Branch 1 scoped employee manager
      const b1MgrMemberRes = await request(app)
        .post(`/v1/institutes/${instA.instituteId}/members`)
        .set('Authorization', `Bearer ${instA.accessToken}`)
        .send({
          first_name: 'BranchOneMgr',
          email: `b1.mgr.${uid}@example.com`,
          branch_access_type: 'selected',
          branch_ids: [instA.mainBranchId],
          role_ids: [empMgrRoleId],
        })
        .expect(201);
      const b1MgrMemberId = b1MgrMemberRes.body.data.member.id as string;

      await request(app)
        .post(`/v1/institutes/${instA.instituteId}/members/${b1MgrMemberId}/invite`)
        .set('Authorization', `Bearer ${instA.accessToken}`)
        .send({})
        .expect(201);
      const b1MgrInvToken = [...invitationNotices]
        .reverse()
        .find((n) => n.memberId === b1MgrMemberId)!.token;
      const b1MgrAccept = await request(app)
        .post('/v1/institutes/invitations/accept')
        .send({ token: b1MgrInvToken, password: 'BranchMgrPassword123!' })
        .expect(200);
      createdAuthIds.push(b1MgrAccept.body.data.account.id as string);
      const b1MgrToken = b1MgrAccept.body.data.access_token as string;

      // b1Mgr lacks professors.read -> 403 on GET /professors
      await request(app)
        .get(`/v1/institutes/${instA.instituteId}/professors`)
        .set('Authorization', `Bearer ${b1MgrToken}`)
        .expect(403);

      // b1Mgr lacks members.manage -> 403 when trying atomic member+employee creation
      await request(app)
        .post(`/v1/institutes/${instA.instituteId}/employees`)
        .set('Authorization', `Bearer ${b1MgrToken}`)
        .send({
          member: { first_name: 'NoMembersManage' },
          designation: 'Staff',
          employment_type: 'full_time',
        })
        .expect(403);

      // b1Mgr CAN read Branch 1 employees, CANNOT read Branch 2 employee (emp2Id)
      const b1List = await request(app)
        .get(`/v1/institutes/${instA.instituteId}/employees`)
        .set('Authorization', `Bearer ${b1MgrToken}`)
        .expect(200);
      expect(b1List.body.data.employees.some((e: { id: string }) => e.id === emp2Id)).toBe(false);
      expect(
        b1List.body.data.employees.some((e: { id: string }) => e.id === promotedEmpId),
      ).toBe(true);

      await request(app)
        .get(`/v1/institutes/${instA.instituteId}/employees/${emp2Id}`)
        .set('Authorization', `Bearer ${b1MgrToken}`)
        .expect(404);

      const b1OutOfScopeUpdate = await request(app)
        .patch(`/v1/institutes/${instA.instituteId}/employees/${emp2Id}`)
        .set('Authorization', `Bearer ${b1MgrToken}`)
        .send({ designation: 'Hijack' })
        .expect(403);
      expect(b1OutOfScopeUpdate.body.error.code).toBe('BRANCH_ACCESS_DENIED');

      // b1Mgr cannot attach an employee profile to the primary owner (OWNER_PROTECTED)
      const ownerAttachByNonOwner = await request(app)
        .post(`/v1/institutes/${instA.instituteId}/employees`)
        .set('Authorization', `Bearer ${b1MgrToken}`)
        .send({
          member_id: instA.ownerMemberId,
          designation: 'ShouldFail',
          employment_type: 'full_time',
        })
        .expect(403);
      expect(ownerAttachByNonOwner.body.error.code).toBe('OWNER_PROTECTED');

      // Cross-institute member attachment & cross-tenant access are rejected
      const instBMemberRes = await request(app)
        .post(`/v1/institutes/${instB.instituteId}/members`)
        .set('Authorization', `Bearer ${instB.accessToken}`)
        .send({ first_name: 'InstBMember' })
        .expect(201);
      const instBMemberId = instBMemberRes.body.data.member.id as string;

      const crossAttach = await request(app)
        .post(`/v1/institutes/${instA.instituteId}/employees`)
        .set('Authorization', `Bearer ${instA.accessToken}`)
        .send({
          member_id: instBMemberId,
          designation: 'CrossTenant',
          employment_type: 'full_time',
        })
        .expect(404);
      expect(crossAttach.body.error.code).toBe('MEMBER_NOT_FOUND');

      const crossProfAttach = await request(app)
        .post(`/v1/institutes/${instA.instituteId}/professors`)
        .set('Authorization', `Bearer ${instA.accessToken}`)
        .send({ member_id: instBMemberId })
        .expect(404);
      expect(crossProfAttach.body.error.code).toBe('MEMBER_NOT_FOUND');

      // Direct Supabase RLS verification for Branch 1 Manager & Cross-Tenant Owner
      const { data: rlsB1Emps } = await userDb(b1MgrToken)
        .from('institute_employees')
        .select('id')
        .eq('institute_id', instA.instituteId);
      expect((rlsB1Emps ?? []).some((e) => e.id === emp2Id)).toBe(false);

      const { data: rlsB1Profs } = await userDb(b1MgrToken)
        .from('institute_professors')
        .select('id')
        .eq('institute_id', instA.instituteId);
      expect(rlsB1Profs ?? []).toEqual([]);

      const { error: rlsCrossInsertErr } = await userDb(instB.accessToken)
        .from('institute_employees')
        .insert({
          institute_id: instA.instituteId,
          member_id: emp2MemberId,
          employee_code: 'EMP-BYPASS',
          designation: 'Bypass',
          employment_type: 'full_time',
        });
      expect(rlsCrossInsertErr).not.toBeNull();

      const { data: rlsArchRows, error: rlsArchErr } = await userDb(instA.accessToken)
        .from('institute_employees')
        .update({ designation: 'Unarchive' })
        .eq('id', emp1.id)
        .select('id');
      expect(rlsArchErr?.code).toBe('42501');
      expect(rlsArchRows ?? []).toEqual([]);

      const { error: triggerArchErr } = await adminDb()
        .from('institute_employees')
        .update({ designation: 'Unarchive' })
        .eq('id', emp1.id);
      expect(triggerArchErr).not.toBeNull();
    },
    180_000,
  );
});
