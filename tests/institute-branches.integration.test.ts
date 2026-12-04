import { randomInt, randomUUID } from 'node:crypto';
import argon2 from 'argon2';
import request from 'supertest';
import { afterAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { adminDb, userDb } from '../src/config/db.js';
import { env } from '../src/config/env.js';
import { type ActivationNotice, createAuthService } from '../src/modules/auth/institute/index.js';
import { createInstitutesRouter } from '../src/modules/institutes/index.js';

const hasLiveSupabase = Boolean(
  env.SUPABASE_URL &&
    env.SUPABASE_PUBLISHABLE_KEY &&
    (env.SUPABASE_SECRET_KEY || env.SUPABASE_SERVICE_ROLE_KEY) &&
    env.SUPABASE_JWT_SECRET,
);

const describeLive = hasLiveSupabase ? describe : describe.skip;

describeLive('Task 09 — Institute & Branch Management (live Supabase)', () => {
  const notices: ActivationNotice[] = [];
  const createdAuthIds: string[] = [];
  const createdInstituteIds: string[] = [];
  const createdPlanIds: string[] = [];
  const createdSubscriptionIds: string[] = [];

  const authService = createAuthService({
    sendActivation: (notice) => {
      notices.push(notice);
    },
  });

  const app = createApp({
    institutesRouter: createInstitutesRouter({
      auth: authService,
      rateLimitEnabled: false,
    }),
  });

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
        last_name: 'User',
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

    const token = [...notices].reverse().find((n) => n.authId === authId)!.token;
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

  const createActiveMemberWithLogin = async (input: {
    instituteId: string;
    email: string;
    phone: string;
    firstName: string;
    branchAccessType?: 'all' | 'selected';
  }): Promise<{ authId: string; memberId: string; accessToken: string }> => {
    const password = 'MemberPassword123!';
    const passwordHash = await argon2.hash(password, { type: argon2.argon2id });

    const { data: authRow, error: authErr } = await adminDb()
      .from('institute_auth')
      .insert({
        email: input.email.toLowerCase(),
        phone: input.phone,
        password_hash: passwordHash,
        email_verified_at: new Date().toISOString(),
        status: 'active',
      })
      .select('id')
      .single();

    if (authErr || !authRow) throw authErr ?? new Error('Failed to seed member auth');
    createdAuthIds.push(authRow.id);

    const { data: memberRow, error: memberErr } = await adminDb()
      .from('institute_members')
      .insert({
        institute_id: input.instituteId,
        auth_id: authRow.id,
        first_name: input.firstName,
        last_name: 'Member',
        email: input.email.toLowerCase(),
        phone: input.phone,
        branch_access_type: input.branchAccessType ?? 'selected',
        status: 'active',
      })
      .select('id')
      .single();

    if (memberErr || !memberRow) throw memberErr ?? new Error('Failed to seed member');

    const loginRes = await request(app)
      .post('/v1/auth/institute/login')
      .send({ identifier: input.email, password })
      .expect(200);

    return {
      authId: authRow.id,
      memberId: memberRow.id,
      accessToken: loginRes.body.data.access_token as string,
    };
  };

  const activateOwnerPlan = async (
    ownerAuthId: string,
    codePrefix: string,
    limits: { institutesLimit: number; branchesLimit: number },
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
        price: 2999,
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

    const entitlementsPayload = (features ?? []).map((f) => {
      let limitValue: number | null = null;
      if (f.feature_type === 'limit') {
        if (f.key === 'institutes.limit') limitValue = limits.institutesLimit;
        else if (f.key === 'branches.limit') limitValue = limits.branchesLimit;
        else limitValue = 20;
      }
      return {
        plan_version_id: version.id,
        feature_id: f.id,
        is_enabled: true,
        limit_value: limitValue,
      };
    });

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
        p_payment_reference: `TEST-BRANCH-PAY-${codePrefix}`,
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

  it('verifies institute profile updates, branch lifecycle, default branch integrity, per-institute quotas, concurrency, RBAC, and RLS isolation', async () => {
    const uid = randomUUID().slice(0, 8);
    const randPhone = (prefix: string) => `+91${prefix}${randomInt(10_000_000, 99_999_999)}`;

    const [instA, instB] = await Promise.all([
      registerActivateAndSetup(
        `branch.owner.a.${uid}@example.com`,
        randPhone('81'),
        `Branch Academy A ${uid}`,
      ),
      registerActivateAndSetup(
        `branch.owner.b.${uid}@example.com`,
        randPhone('82'),
        `Branch Academy B ${uid}`,
      ),
    ]);

    // 1. Registered catalog permissions & predefined role mappings
    const permsRes = await request(app)
      .get(`/v1/institutes/${instA.instituteId}/permissions`)
      .set('Authorization', `Bearer ${instA.accessToken}`)
      .expect(200);

    const permKeys = (permsRes.body.data.permissions as Array<{ id: string; key: string }>).map(
      (p) => p.key,
    );
    expect(permKeys).toEqual(
      expect.arrayContaining([
        'institute.read',
        'institute.update',
        'branches.read',
        'branches.manage',
      ]),
    );
    const permByKey = new Map<string, string>(
      (permsRes.body.data.permissions as Array<{ id: string; key: string }>).map((p) => [p.key, p.id]),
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
    const receptionistRole = roles.find((r) => r.system_key === 'receptionist')!;
    const accountantRole = roles.find((r) => r.system_key === 'accountant')!;
    const counselorRole = roles.find((r) => r.system_key === 'counselor')!;
    const professorRole = roles.find((r) => r.system_key === 'professor')!;

    expect(adminRole.permissions.map((p) => p.key)).toEqual(
      expect.arrayContaining(['institute.read', 'institute.update', 'branches.read', 'branches.manage']),
    );
    for (const nonAdmin of [receptionistRole, accountantRole, counselorRole, professorRole]) {
      const keys = nonAdmin.permissions.map((p) => p.key);
      expect(keys).toEqual(expect.arrayContaining(['branches.read', 'institute.read']));
      expect(keys).not.toContain('branches.manage');
      expect(keys).not.toContain('institute.update');
    }

    // 2. Unsubscribed access restrictions: dashboard reads allowed, mutations blocked
    await request(app)
      .get(`/v1/institutes/${instA.instituteId}`)
      .set('Authorization', `Bearer ${instA.accessToken}`)
      .expect(200);

    const unsubListBranches = await request(app)
      .get(`/v1/institutes/${instA.instituteId}/branches`)
      .set('Authorization', `Bearer ${instA.accessToken}`)
      .expect(200);
    expect(unsubListBranches.body.data.branches).toHaveLength(1);
    expect(unsubListBranches.body.data.branches[0].id).toBe(instA.mainBranchId);

    const unsubPatchInst = await request(app)
      .patch(`/v1/institutes/${instA.instituteId}`)
      .set('Authorization', `Bearer ${instA.accessToken}`)
      .send({ name: 'Should Fail Unsubscribed' })
      .expect(403);
    expect(unsubPatchInst.body.error.code).toBe('SUBSCRIPTION_REQUIRED');

    const unsubCreateBranch = await request(app)
      .post(`/v1/institutes/${instA.instituteId}/branches`)
      .set('Authorization', `Bearer ${instA.accessToken}`)
      .send({ name: 'Blocked Branch' })
      .expect(403);
    expect(unsubCreateBranch.body.error.code).toBe('SUBSCRIPTION_REQUIRED');

    // 3. Activate Owner A subscription (institutes.limit = 2, branches.limit = 2)
    await activateOwnerPlan(instA.authId, `br-${uid}`, {
      institutesLimit: 2,
      branchesLimit: 2,
    });

    // 4. Institute profile updates, branding & settings validation, protected fields
    const patchInstRes = await request(app)
      .patch(`/v1/institutes/${instA.instituteId}`)
      .set('Authorization', `Bearer ${instA.accessToken}`)
      .send({
        name: `Apex Updated ${uid}`,
        legal_name: 'Apex Coaching Pvt Ltd',
        description: 'JEE and NEET Coaching',
        email: `contact.${uid}@apex.test`,
        phone: '+919876500001',
        gstin: '27aabcu9603r1zm',
        address: 'FC Road',
        city: 'Pune',
        state: 'Maharashtra',
        postal_code: '411004',
        country_code: 'IN',
        timezone: 'Asia/Kolkata',
        currency: 'INR',
        branding: {
          primary_color: '#1a73e8',
          logo_url: 'https://cdn.example.com/apex-logo.png',
          tagline: 'Excellence First',
          theme_mode: 'light',
        },
        settings: {
          academic: {
            academic_year_start_month: 6,
            working_days: ['mon', 'tue', 'wed', 'thu', 'fri', 'sat'],
          },
          communication: {
            email_enabled: true,
            sms_enabled: false,
            sender_name: 'Apex Team',
          },
          reminders: {
            fee_due_reminder_days_before: [7, 2],
            attendance_absence_alert: true,
          },
          operations: {
            date_format: 'DD/MM/YYYY',
            time_format: '12h',
            student_code_prefix: 'APX',
          },
        },
      })
      .expect(200);

    const updatedInst = patchInstRes.body.data.institute;
    expect(updatedInst.name).toBe(`Apex Updated ${uid}`);
    expect(updatedInst.gstin).toBe('27AABCU9603R1ZM');
    expect(updatedInst.branding.primary_color).toBe('#1A73E8');
    expect(updatedInst.settings.onboarding.completed).toBe(true);
    expect(updatedInst.settings.academic.academic_year_start_month).toBe(6);

    // Partial settings update merges without losing onboarding or prior sections
    const patchInstMerge = await request(app)
      .patch(`/v1/institutes/${instA.instituteId}`)
      .set('Authorization', `Bearer ${instA.accessToken}`)
      .send({
        branding: { secondary_color: '#ff5722', tagline: null },
        settings: { reminders: { exam_schedule_reminder_hours_before: 24 } },
      })
      .expect(200);

    expect(patchInstMerge.body.data.institute.branding.primary_color).toBe('#1A73E8');
    expect(patchInstMerge.body.data.institute.branding.secondary_color).toBe('#FF5722');
    expect(patchInstMerge.body.data.institute.branding.tagline).toBeUndefined();
    expect(patchInstMerge.body.data.institute.settings.onboarding.completed).toBe(true);
    expect(patchInstMerge.body.data.institute.settings.academic.academic_year_start_month).toBe(6);
    expect(
      patchInstMerge.body.data.institute.settings.reminders.exam_schedule_reminder_hours_before,
    ).toBe(24);

    // Reject system-managed fields & invalid branding/settings
    await request(app)
      .patch(`/v1/institutes/${instA.instituteId}`)
      .set('Authorization', `Bearer ${instA.accessToken}`)
      .send({ code: 'INST-HACKED' })
      .expect(400);
    await request(app)
      .patch(`/v1/institutes/${instA.instituteId}`)
      .set('Authorization', `Bearer ${instA.accessToken}`)
      .send({ status: 'suspended' })
      .expect(400);
    await request(app)
      .patch(`/v1/institutes/${instA.instituteId}`)
      .set('Authorization', `Bearer ${instA.accessToken}`)
      .send({ settings: { onboarding: { completed: false } } })
      .expect(400);

    // Direct DB column grant rejects tampering with protected columns
    const { error: directCodeTamperErr } = await userDb(instA.accessToken)
      .from('institutes')
      .update({ code: 'INST-FORGE' } as never)
      .eq('id', instA.instituteId);
    expect(directCodeTamperErr).not.toBeNull();

    // 5. Branch creation, unique code, update, and per-institute quota enforcement
    const br2Res = await request(app)
      .post(`/v1/institutes/${instA.instituteId}/branches`)
      .set('Authorization', `Bearer ${instA.accessToken}`)
      .send({
        name: 'Kothrud Center',
        email: `kothrud.${uid}@apex.test`,
        phone: '+919876500002',
        address: 'Paud Road',
        city: 'Pune',
        state: 'MH',
        postal_code: '411038',
      })
      .expect(201);
    const branch2 = br2Res.body.data.branch as {
      id: string;
      code: string;
      is_default: boolean;
      status: string;
    };
    expect(branch2.code).toMatch(/^BR-[A-Z0-9]{8}$/);
    expect(branch2.code).not.toBe('MAIN');
    expect(branch2.is_default).toBe(false);
    expect(branch2.status).toBe('active');

    // Reject system-managed fields on branch create & update
    await request(app)
      .post(`/v1/institutes/${instA.instituteId}/branches`)
      .set('Authorization', `Bearer ${instA.accessToken}`)
      .send({ name: 'Bad', code: 'CUSTOM' })
      .expect(400);
    await request(app)
      .patch(`/v1/institutes/${instA.instituteId}/branches/${branch2.id}`)
      .set('Authorization', `Bearer ${instA.accessToken}`)
      .send({ is_default: true })
      .expect(400);

    // Update branch 2 mutable fields + clear optional field
    const br2Patch = await request(app)
      .patch(`/v1/institutes/${instA.instituteId}/branches/${branch2.id}`)
      .set('Authorization', `Bearer ${instA.accessToken}`)
      .send({ name: 'Kothrud Main Center', postal_code: null })
      .expect(200);
    expect(br2Patch.body.data.branch.name).toBe('Kothrud Main Center');
    expect(br2Patch.body.data.branch.postal_code).toBeNull();

    // Institute A1 is now at 2/2 active branches -> 3rd branch blocked
    const br3Blocked = await request(app)
      .post(`/v1/institutes/${instA.instituteId}/branches`)
      .set('Authorization', `Bearer ${instA.accessToken}`)
      .send({ name: 'Viman Nagar' })
      .expect(403);
    expect(br3Blocked.body.error.code).toBe('ENTITLEMENT_LIMIT_EXCEEDED');

    // Owner A creates 2nd institute A2 (institutes.limit = 2) -> A2 has independent branches.limit = 2!
    const instA2Res = await request(app)
      .post('/v1/institutes')
      .set('Authorization', `Bearer ${instA.accessToken}`)
      .send({ name: `Second Academy ${uid}` })
      .expect(201);
    const instA2Id = instA2Res.body.data.institute.id as string;
    createdInstituteIds.push(instA2Id);

    // Concurrency test on Institute A2 (1/2 branches used -> 5 parallel creates -> only 1 succeeds!)
    const concurrentResults = await Promise.all(
      Array.from({ length: 5 }, (_, idx) =>
        request(app)
          .post(`/v1/institutes/${instA2Id}/branches`)
          .set('Authorization', `Bearer ${instA.accessToken}`)
          .send({ name: `Race Branch ${idx + 1}` }),
      ),
    );
    const succeeded = concurrentResults.filter((r) => r.status === 201);
    const rejected = concurrentResults.filter((r) => r.status === 403);
    expect(succeeded).toHaveLength(1);
    expect(rejected).toHaveLength(4);
    for (const r of rejected) {
      expect(r.body.error.code).toBe('ENTITLEMENT_LIMIT_EXCEEDED');
    }

    // Deactivate Branch 2 -> create Branch 3 -> reactivation of Branch 2 blocked by quota
    await request(app)
      .post(`/v1/institutes/${instA.instituteId}/branches/${branch2.id}/deactivate`)
      .set('Authorization', `Bearer ${instA.accessToken}`)
      .expect(200);

    // Cannot set an inactive branch as default
    const inactiveDefaultErr = await request(app)
      .post(`/v1/institutes/${instA.instituteId}/branches/${branch2.id}/set-default`)
      .set('Authorization', `Bearer ${instA.accessToken}`)
      .expect(409);
    expect(inactiveDefaultErr.body.error.code).toBe('INACTIVE_DEFAULT_BRANCH');

    const br3Res = await request(app)
      .post(`/v1/institutes/${instA.instituteId}/branches`)
      .set('Authorization', `Bearer ${instA.accessToken}`)
      .send({ name: 'Baner Center' })
      .expect(201);
    const branch3Id = br3Res.body.data.branch.id as string;

    const reactivateOverQuota = await request(app)
      .post(`/v1/institutes/${instA.instituteId}/branches/${branch2.id}/activate`)
      .set('Authorization', `Bearer ${instA.accessToken}`)
      .expect(403);
    expect(reactivateOverQuota.body.error.code).toBe('ENTITLEMENT_LIMIT_EXCEEDED');

    // 6. Default branch integrity, atomic change, and historical preservation
    const denyDeactivateDefault = await request(app)
      .post(`/v1/institutes/${instA.instituteId}/branches/${instA.mainBranchId}/deactivate`)
      .set('Authorization', `Bearer ${instA.accessToken}`)
      .expect(409);
    expect(denyDeactivateDefault.body.error.code).toBe('DEFAULT_BRANCH_REPLACEMENT_REQUIRED');

    const denyArchiveDefault = await request(app)
      .post(`/v1/institutes/${instA.instituteId}/branches/${instA.mainBranchId}/archive`)
      .set('Authorization', `Bearer ${instA.accessToken}`)
      .expect(409);
    expect(denyArchiveDefault.body.error.code).toBe('DEFAULT_BRANCH_REPLACEMENT_REQUIRED');

    // Reject inactive replacement on archive
    const badReplace = await request(app)
      .post(`/v1/institutes/${instA.instituteId}/branches/${instA.mainBranchId}/archive`)
      .set('Authorization', `Bearer ${instA.accessToken}`)
      .send({ replacement_branch_id: branch2.id })
      .expect(409);
    expect(badReplace.body.error.code).toBe('INVALID_REPLACEMENT_BRANCH');

    // Atomic default branch switch to Branch 3
    const setDefaultRes = await request(app)
      .post(`/v1/institutes/${instA.instituteId}/branches/${branch3Id}/set-default`)
      .set('Authorization', `Bearer ${instA.accessToken}`)
      .expect(200);
    expect(setDefaultRes.body.data.branch.is_default).toBe(true);

    const oldDefaultAfter = await request(app)
      .get(`/v1/institutes/${instA.instituteId}/branches/${instA.mainBranchId}`)
      .set('Authorization', `Bearer ${instA.accessToken}`)
      .expect(200);
    expect(oldDefaultAfter.body.data.branch.is_default).toBe(false);

    // Create members for RBAC & branch access verification
    const [receptionist, branchMgr, adminMember, noRoleMember] = await Promise.all([
      createActiveMemberWithLogin({
        instituteId: instA.instituteId,
        email: `branch.rec.${uid}@example.com`,
        phone: randPhone('83'),
        firstName: 'Rec',
        branchAccessType: 'selected',
      }),
      createActiveMemberWithLogin({
        instituteId: instA.instituteId,
        email: `branch.mgr.${uid}@example.com`,
        phone: randPhone('84'),
        firstName: 'Mgr',
        branchAccessType: 'selected',
      }),
      createActiveMemberWithLogin({
        instituteId: instA.instituteId,
        email: `branch.adm.${uid}@example.com`,
        phone: randPhone('85'),
        firstName: 'Adm',
        branchAccessType: 'selected',
      }),
      createActiveMemberWithLogin({
        instituteId: instA.instituteId,
        email: `branch.none.${uid}@example.com`,
        phone: randPhone('86'),
        firstName: 'None',
        branchAccessType: 'selected',
      }),
    ]);

    const branchManageRoleRes = await request(app)
      .post(`/v1/institutes/${instA.instituteId}/roles`)
      .set('Authorization', `Bearer ${instA.accessToken}`)
      .send({
        name: 'Branch Manager',
        permission_ids: [permByKey.get('branches.manage')!, permByKey.get('branches.read')!],
      })
      .expect(201);
    const branchManageRoleId = branchManageRoleRes.body.data.role.id as string;

    await Promise.all([
      request(app)
        .put(`/v1/institutes/${instA.instituteId}/members/${receptionist.memberId}/roles`)
        .set('Authorization', `Bearer ${instA.accessToken}`)
        .send({ role_ids: [receptionistRole.id] })
        .expect(200),
      request(app)
        .put(`/v1/institutes/${instA.instituteId}/members/${receptionist.memberId}/branches`)
        .set('Authorization', `Bearer ${instA.accessToken}`)
        .send({ branch_access_type: 'selected', branch_ids: [instA.mainBranchId, branch3Id] })
        .expect(200),
      request(app)
        .put(`/v1/institutes/${instA.instituteId}/members/${branchMgr.memberId}/roles`)
        .set('Authorization', `Bearer ${instA.accessToken}`)
        .send({ role_ids: [branchManageRoleId] })
        .expect(200),
      request(app)
        .put(`/v1/institutes/${instA.instituteId}/members/${branchMgr.memberId}/branches`)
        .set('Authorization', `Bearer ${instA.accessToken}`)
        .send({ branch_access_type: 'selected', branch_ids: [branch3Id] })
        .expect(200),
      request(app)
        .put(`/v1/institutes/${instA.instituteId}/members/${adminMember.memberId}/roles`)
        .set('Authorization', `Bearer ${instA.accessToken}`)
        .send({ role_ids: [adminRole.id] })
        .expect(200),
    ]);

    // 7. Receptionist permissions & selected-branch isolation (API + direct RLS)
    await request(app)
      .get(`/v1/institutes/${instA.instituteId}`)
      .set('Authorization', `Bearer ${receptionist.accessToken}`)
      .expect(200);

    await request(app)
      .patch(`/v1/institutes/${instA.instituteId}`)
      .set('Authorization', `Bearer ${receptionist.accessToken}`)
      .send({ name: 'Unauthorized Rename' })
      .expect(403);

    const recBranches = await request(app)
      .get(`/v1/institutes/${instA.instituteId}/branches`)
      .set('Authorization', `Bearer ${receptionist.accessToken}`)
      .expect(200);
    const recBranchIds = (recBranches.body.data.branches as Array<{ id: string }>).map((b) => b.id);
    expect(recBranchIds.sort()).toEqual([instA.mainBranchId, branch3Id].sort());

    await request(app)
      .get(`/v1/institutes/${instA.instituteId}/branches/${branch2.id}`)
      .set('Authorization', `Bearer ${receptionist.accessToken}`)
      .expect(403);

    await request(app)
      .post(`/v1/institutes/${instA.instituteId}/branches`)
      .set('Authorization', `Bearer ${receptionist.accessToken}`)
      .send({ name: 'Unauthorized Branch' })
      .expect(403);

    // Direct Supabase RLS query as receptionist only returns assigned branches
    const { data: recRlsBranches, error: recRlsErr } = await userDb(receptionist.accessToken)
      .from('institute_branches')
      .select('id')
      .eq('institute_id', instA.instituteId);
    expect(recRlsErr).toBeNull();
    expect((recRlsBranches ?? []).map((b) => b.id).sort()).toEqual(
      [instA.mainBranchId, branch3Id].sort(),
    );

    // Member with NO roles cannot read institute or branches
    await request(app)
      .get(`/v1/institutes/${instA.instituteId}`)
      .set('Authorization', `Bearer ${noRoleMember.accessToken}`)
      .expect(403);
    await request(app)
      .get(`/v1/institutes/${instA.instituteId}/branches`)
      .set('Authorization', `Bearer ${noRoleMember.accessToken}`)
      .expect(403);

    // Selected-branch manager can edit assigned branch3, cannot edit unassigned branch, cannot create or set-default
    await request(app)
      .patch(`/v1/institutes/${instA.instituteId}/branches/${branch3Id}`)
      .set('Authorization', `Bearer ${branchMgr.accessToken}`)
      .send({ city: 'Pune West' })
      .expect(200);

    await request(app)
      .patch(`/v1/institutes/${instA.instituteId}/branches/${instA.mainBranchId}`)
      .set('Authorization', `Bearer ${branchMgr.accessToken}`)
      .send({ city: 'Blocked' })
      .expect(403);

    await request(app)
      .post(`/v1/institutes/${instA.instituteId}/branches`)
      .set('Authorization', `Bearer ${branchMgr.accessToken}`)
      .send({ name: 'Blocked Selected Create' })
      .expect(403);

    await request(app)
      .post(`/v1/institutes/${instA.instituteId}/branches/${branch3Id}/set-default`)
      .set('Authorization', `Bearer ${branchMgr.accessToken}`)
      .expect(403);

    // Administrator (all-branch) can update institute and manage branches
    await request(app)
      .patch(`/v1/institutes/${instA.instituteId}`)
      .set('Authorization', `Bearer ${adminMember.accessToken}`)
      .send({ tagline: undefined, description: 'Updated by Admin' })
      .expect(200);

    // 8. Archive non-default branch (Main Branch) & verify historical preservation
    const archivedMainRes = await request(app)
      .post(`/v1/institutes/${instA.instituteId}/branches/${instA.mainBranchId}/archive`)
      .set('Authorization', `Bearer ${adminMember.accessToken}`)
      .expect(200);
    expect(archivedMainRes.body.data.branch.status).toBe('archived');

    // Historical institute_member_branches relationship is preserved!
    const { data: histAssign } = await adminDb()
      .from('institute_member_branches')
      .select('branch_id')
      .eq('institute_id', instA.instituteId)
      .eq('member_id', receptionist.memberId)
      .eq('branch_id', instA.mainBranchId);
    expect(histAssign).toHaveLength(1);

    const explicitlyExcluded = await request(app)
      .get(`/v1/institutes/${instA.instituteId}/branches?include_archived=false`)
      .set('Authorization', `Bearer ${instA.accessToken}`).expect(200);
    expect(explicitlyExcluded.body.data.branches.map((b: { id: string }) => b.id)).not.toContain(instA.mainBranchId);

    // Archived branch excluded from default list, included when status=archived or include_archived=true
    const defaultList = await request(app)
      .get(`/v1/institutes/${instA.instituteId}/branches`)
      .set('Authorization', `Bearer ${instA.accessToken}`)
      .expect(200);
    expect((defaultList.body.data.branches as Array<{ id: string }>).map((b) => b.id)).not.toContain(
      instA.mainBranchId,
    );

    const archivedList = await request(app)
      .get(`/v1/institutes/${instA.instituteId}/branches?status=archived`)
      .set('Authorization', `Bearer ${instA.accessToken}`)
      .expect(200);
    expect((archivedList.body.data.branches as Array<{ id: string }>).map((b) => b.id)).toContain(
      instA.mainBranchId,
    );

    // Archived branch cannot be updated, reactivated, or archived again
    await request(app)
      .patch(`/v1/institutes/${instA.instituteId}/branches/${instA.mainBranchId}`)
      .set('Authorization', `Bearer ${instA.accessToken}`)
      .send({ name: 'Should Fail' })
      .expect(409);
    await request(app)
      .post(`/v1/institutes/${instA.instituteId}/branches/${instA.mainBranchId}/activate`)
      .set('Authorization', `Bearer ${instA.accessToken}`)
      .expect(409);
    await request(app)
      .post(`/v1/institutes/${instA.instituteId}/branches/${instA.mainBranchId}/archive`)
      .set('Authorization', `Bearer ${instA.accessToken}`)
      .expect(409);

    // Reactivate Branch 2 (now 2/2 active: Branch 2 + Branch 3), then atomically archive default Branch 3 with replacement Branch 2
    await request(app)
      .post(`/v1/institutes/${instA.instituteId}/branches/${branch2.id}/activate`)
      .set('Authorization', `Bearer ${instA.accessToken}`)
      .expect(200);

    const atomicReplaceArchive = await request(app)
      .post(`/v1/institutes/${instA.instituteId}/branches/${branch3Id}/archive`)
      .set('Authorization', `Bearer ${instA.accessToken}`)
      .send({ replacement_branch_id: branch2.id })
      .expect(200);
    expect(atomicReplaceArchive.body.data.branch.status).toBe('archived');
    expect(atomicReplaceArchive.body.data.branch.is_default).toBe(false);

    const newDefaultCheck = await request(app)
      .get(`/v1/institutes/${instA.instituteId}/branches/${branch2.id}`)
      .set('Authorization', `Bearer ${instA.accessToken}`)
      .expect(200);
    expect(newDefaultCheck.body.data.branch.is_default).toBe(true);
    expect(newDefaultCheck.body.data.branch.status).toBe('active');

    // 9. Cross-tenant isolation
    await request(app)
      .patch(`/v1/institutes/${instA.instituteId}`)
      .set('Authorization', `Bearer ${instB.accessToken}`)
      .send({ name: 'Cross Tenant Attack' })
      .expect(403);

    await request(app)
      .get(`/v1/institutes/${instA.instituteId}/branches`)
      .set('Authorization', `Bearer ${instB.accessToken}`)
      .expect(403);

    await request(app)
      .get(`/v1/institutes/${instA.instituteId}/branches/${instB.mainBranchId}`)
      .set('Authorization', `Bearer ${instA.accessToken}`)
      .expect(404);
  }, 180_000);
});
