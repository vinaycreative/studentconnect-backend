import { randomInt, randomUUID } from 'node:crypto';
import argon2 from 'argon2';
import express from 'express';
import request from 'supertest';
import { afterAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { adminDb, userDb } from '../src/config/db.js';
import { env } from '../src/config/env.js';
import { errorHandler } from '../src/middleware/error.middleware.js';
import { requireInstituteAuthorization } from '../src/middleware/institute-authorization.middleware.js';
import { type ActivationNotice, createAuthService } from '../src/modules/auth/institute/index.js';
import { createInstitutesRouter } from '../src/modules/institutes/index.js';

const hasLiveSupabase = Boolean(
  env.SUPABASE_URL &&
    env.SUPABASE_PUBLISHABLE_KEY &&
    (env.SUPABASE_SECRET_KEY || env.SUPABASE_SERVICE_ROLE_KEY) &&
    env.SUPABASE_JWT_SECRET,
);

const describeLive = hasLiveSupabase ? describe : describe.skip;

describeLive('Task 08 — Institute RBAC & Branch Authorization (live Supabase)', () => {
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

  // Protected business operation app exercising the full middleware stack
  const protectedOpsApp = express();
  protectedOpsApp.use(express.json());
  protectedOpsApp.post(
    '/v1/institutes/:instituteId/branches/:branchId/ops/academic',
    ...requireInstituteAuthorization({
      feature: 'academic.enabled',
      permissions: ['employees.manage', 'branches.manage'],
      branch: { paramName: 'branchId' },
    }),
    (req, res) => {
      res.status(200).json({
        data: {
          instituteId: req.instituteContext?.instituteId,
          branchId: req.branchContext?.branchId,
          isOwner: req.instituteContext?.isOwner,
        },
      });
    },
  );
  protectedOpsApp.use(errorHandler);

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

  const createPlanAndActivateOwnerSub = async (
    ownerAuthId: string,
    codePrefix: string,
    academicEnabled: boolean,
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
      is_enabled: f.key === 'academic.enabled' ? academicEnabled : true,
      limit_value: f.feature_type === 'limit' ? 20 : null,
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

  it('verifies owner access, subscription/entitlement gates, multi-role RBAC, branch restrictions, anti-escalation, and cross-tenant isolation', async () => {
    const uid = randomUUID().slice(0, 8);
    const randPhone = (prefix: string) => `+91${prefix}${randomInt(10_000_000, 99_999_999)}`;
    const [instA, instB] = await Promise.all([
      registerActivateAndSetup(
        `rbac.owner.a.${uid}@example.com`,
        randPhone('71'),
        `RBAC Academy A ${uid}`,
      ),
      registerActivateAndSetup(
        `rbac.owner.b.${uid}@example.com`,
        randPhone('72'),
        `RBAC Academy B ${uid}`,
      ),
    ]);

    // 1. Unsubscribed Owner A: dashboard reads work, RBAC mutations & protected ops are blocked (403 SUBSCRIPTION_REQUIRED)
    const unsubPerms = await request(app)
      .get(`/v1/institutes/${instA.instituteId}/permissions`)
      .set('Authorization', `Bearer ${instA.accessToken}`)
      .expect(200);
    expect(unsubPerms.body.data.modules.length).toBeGreaterThanOrEqual(5);
    expect(unsubPerms.body.data.permissions.map((p: { key: string }) => p.key)).toEqual(
      expect.arrayContaining(['roles.manage', 'members.manage', 'branches.manage']),
    );

    const unsubCreateRole = await request(app)
      .post(`/v1/institutes/${instA.instituteId}/roles`)
      .set('Authorization', `Bearer ${instA.accessToken}`)
      .send({ name: 'Blocked Role' })
      .expect(403);
    expect(unsubCreateRole.body.error.code).toBe('SUBSCRIPTION_REQUIRED');

    const unsubProtectedOp = await request(protectedOpsApp)
      .post(`/v1/institutes/${instA.instituteId}/branches/${instA.mainBranchId}/ops/academic`)
      .set('Authorization', `Bearer ${instA.accessToken}`)
      .expect(403);
    expect(unsubProtectedOp.body.error.code).toBe('SUBSCRIPTION_REQUIRED');

    // Activate subscription for Owner A with academic.enabled = false first to verify entitlement check
    const subAId = await createPlanAndActivateOwnerSub(instA.authId, `rbac-${uid}`, false);

    // Feature disabled even for Owner A
    const disabledFeatureOp = await request(protectedOpsApp)
      .post(`/v1/institutes/${instA.instituteId}/branches/${instA.mainBranchId}/ops/academic`)
      .set('Authorization', `Bearer ${instA.accessToken}`)
      .expect(403);
    expect(disabledFeatureOp.body.error.code).toBe('ENTITLEMENT_DISABLED');

    // Enable academic.enabled via override
    const { data: acadFeat } = await adminDb()
      .from('platform_features')
      .select('id')
      .eq('key', 'academic.enabled')
      .single();
    const { data: platformActor } = await adminDb()
      .from('platform_auth')
      .select('id')
      .limit(1)
      .single();
    const { error: ovErr } = await adminDb().from('platform_subscription_overrides').insert({
      subscription_id: subAId,
      owner_auth_id: instA.authId,
      feature_id: acadFeat!.id,
      is_enabled: true,
      reason: 'Enable academic feature for RBAC test',
      created_by: platformActor!.id,
    });
    if (ovErr) throw ovErr;

    // 2. Owner A access works independently of role assignments
    const ownerAuthz = await request(app)
      .get(`/v1/institutes/${instA.instituteId}/me/authorization`)
      .set('Authorization', `Bearer ${instA.accessToken}`)
      .expect(200);
    expect(ownerAuthz.body.data.is_owner).toBe(true);
    expect(ownerAuthz.body.data.roles).toEqual([]);
    expect(ownerAuthz.body.data.effective_permissions).toEqual(
      expect.arrayContaining(['roles.manage', 'members.manage', 'branches.manage', 'employees.manage']),
    );
    expect(ownerAuthz.body.data.branch_access.is_all_branches).toBe(true);

    // Owner A passes full middleware chain (auth + context + sub + feature + permissions + branch)
    const ownerOp = await request(protectedOpsApp)
      .post(`/v1/institutes/${instA.instituteId}/branches/${instA.mainBranchId}/ops/academic`)
      .set('Authorization', `Bearer ${instA.accessToken}`)
      .expect(200);
    expect(ownerOp.body.data.isOwner).toBe(true);

    // 3. Predefined roles & custom role CRUD + eligible archival
    const rolesRes = await request(app)
      .get(`/v1/institutes/${instA.instituteId}/roles`)
      .set('Authorization', `Bearer ${instA.accessToken}`)
      .expect(200);
    const predefinedRoles = rolesRes.body.data.roles as Array<{
      id: string;
      name: string;
      system_key: string | null;
      permissions: Array<{ id: string; key: string }>;
    }>;
    expect(predefinedRoles.map((r) => r.system_key).sort()).toEqual([
      'accountant',
      'administrator',
      'counselor',
      'professor',
      'receptionist',
    ]);
    const adminRole = predefinedRoles.find((r) => r.system_key === 'administrator')!;
    expect(adminRole.permissions.map((p) => p.key)).toEqual(
      expect.arrayContaining(['roles.manage', 'members.manage', 'branches.manage']),
    );

    // Predefined system roles cannot be archived
    const archiveAdminRes = await request(app)
      .post(`/v1/institutes/${instA.instituteId}/roles/${adminRole.id}/archive`)
      .set('Authorization', `Bearer ${instA.accessToken}`)
      .expect(403);
    expect(archiveAdminRes.body.error.code).toBe('SYSTEM_ROLE_PROTECTED');

    // Resolve permission IDs
    const permByKey = new Map<string, string>();
    for (const p of unsubPerms.body.data.permissions as Array<{ id: string; key: string }>) {
      permByKey.set(p.key, p.id);
    }

    // Create custom roles
    const roleAlphaRes = await request(app)
      .post(`/v1/institutes/${instA.instituteId}/roles`)
      .set('Authorization', `Bearer ${instA.accessToken}`)
      .send({
        name: 'Role Alpha',
        description: 'Member ops',
        permission_ids: [permByKey.get('members.manage')!],
      })
      .expect(201);
    const roleAlphaId = roleAlphaRes.body.data.role.id as string;

    // Duplicate normalized name rejected
    await request(app)
      .post(`/v1/institutes/${instA.instituteId}/roles`)
      .set('Authorization', `Bearer ${instA.accessToken}`)
      .send({ name: '  role alpha ' })
      .expect(409);

    const roleBetaRes = await request(app)
      .post(`/v1/institutes/${instA.instituteId}/roles`)
      .set('Authorization', `Bearer ${instA.accessToken}`)
      .send({
        name: 'Role Beta',
        permission_ids: [permByKey.get('branches.manage')!, permByKey.get('employees.manage')!],
      })
      .expect(201);
    const roleBetaId = roleBetaRes.body.data.role.id as string;

    // Seed extra branches in Institute A (Branch 2 active, Branch 3 inactive)
    const { data: branch2Row, error: b2Err } = await adminDb()
      .from('institute_branches')
      .insert({
        institute_id: instA.instituteId,
        code: 'BR2',
        name: 'Branch Two',
        status: 'active',
      })
      .select('id')
      .single();
    if (b2Err || !branch2Row) throw b2Err ?? new Error('Branch 2 insert failed');
    const branch2Id = branch2Row.id;

    const { data: branch3Row, error: b3Err } = await adminDb()
      .from('institute_branches')
      .insert({
        institute_id: instA.instituteId,
        code: 'BR3',
        name: 'Branch Three Inactive',
        status: 'inactive',
      })
      .select('id')
      .single();
    if (b3Err || !branch3Row) throw b3Err ?? new Error('Branch 3 insert failed');
    const branch3Id = branch3Row.id;

    // Seed Members 1, 2, 3 in Institute A in parallel
    const [member1, member2, member3] = await Promise.all([
      createActiveMemberWithLogin({
        instituteId: instA.instituteId,
        email: `rbac.m1.${uid}@example.com`,
        phone: randPhone('73'),
        firstName: 'M1',
        branchAccessType: 'selected',
      }),
      createActiveMemberWithLogin({
        instituteId: instA.instituteId,
        email: `rbac.m2.${uid}@example.com`,
        phone: randPhone('74'),
        firstName: 'M2',
        branchAccessType: 'selected',
      }),
      createActiveMemberWithLogin({
        instituteId: instA.instituteId,
        email: `rbac.m3.${uid}@example.com`,
        phone: randPhone('75'),
        firstName: 'M3',
        branchAccessType: 'selected',
      }),
    ]);

    // 4. Multiple roles & additive permissions + archival block while in use
    await request(app)
      .put(`/v1/institutes/${instA.instituteId}/members/${member2.memberId}/roles`)
      .set('Authorization', `Bearer ${instA.accessToken}`)
      .send({ role_ids: [roleAlphaId, roleBetaId] })
      .expect(200);

    const m2Perms = await request(app)
      .get(`/v1/institutes/${instA.instituteId}/members/${member2.memberId}/permissions`)
      .set('Authorization', `Bearer ${member2.accessToken}`)
      .expect(200);
    expect(m2Perms.body.data.effective_permissions).toEqual([
      'branches.manage',
      'employees.manage',
      'members.manage',
    ]);

    // Role Alpha cannot be archived while assigned to active Member 2
    const inUseRes = await request(app)
      .post(`/v1/institutes/${instA.instituteId}/roles/${roleAlphaId}/archive`)
      .set('Authorization', `Bearer ${instA.accessToken}`)
      .expect(409);
    expect(inUseRes.body.error.code).toBe('ROLE_IN_USE');

    // Assign selected branch (Main Branch only) to Member 2
    await request(app)
      .put(`/v1/institutes/${instA.instituteId}/members/${member2.memberId}/branches`)
      .set('Authorization', `Bearer ${instA.accessToken}`)
      .send({ branch_access_type: 'selected', branch_ids: [instA.mainBranchId] })
      .expect(200);

    // Member 2 allowed on Main Branch, denied on Branch 2
    await request(protectedOpsApp)
      .post(`/v1/institutes/${instA.instituteId}/branches/${instA.mainBranchId}/ops/academic`)
      .set('Authorization', `Bearer ${member2.accessToken}`)
      .expect(200);

    const deniedBranch2 = await request(protectedOpsApp)
      .post(`/v1/institutes/${instA.instituteId}/branches/${branch2Id}/ops/academic`)
      .set('Authorization', `Bearer ${member2.accessToken}`)
      .expect(403);
    expect(deniedBranch2.body.error.code).toBe('BRANCH_ACCESS_DENIED');

    // Owner denied on inactive Branch 3 for write operation
    const inactiveBranchOp = await request(protectedOpsApp)
      .post(`/v1/institutes/${instA.instituteId}/branches/${branch3Id}/ops/academic`)
      .set('Authorization', `Bearer ${instA.accessToken}`)
      .expect(403);
    expect(inactiveBranchOp.body.error.code).toBe('BRANCH_INACTIVE');

    // Deactivating Role Beta revokes branches.manage/employees.manage from Member 2
    await request(app)
      .patch(`/v1/institutes/${instA.instituteId}/roles/${roleBetaId}`)
      .set('Authorization', `Bearer ${instA.accessToken}`)
      .send({ status: 'inactive' })
      .expect(200);

    const m2AfterInactive = await request(app)
      .get(`/v1/institutes/${instA.instituteId}/me/authorization`)
      .set('Authorization', `Bearer ${member2.accessToken}`)
      .expect(200);
    expect(m2AfterInactive.body.data.effective_permissions).toEqual(['members.manage']);

    const deniedPermOp = await request(protectedOpsApp)
      .post(`/v1/institutes/${instA.instituteId}/branches/${instA.mainBranchId}/ops/academic`)
      .set('Authorization', `Bearer ${member2.accessToken}`)
      .expect(403);
    expect(deniedPermOp.body.error.code).toBe('PERMISSION_DENIED');

    // Revoke Role Alpha from Member 2, then archive Role Alpha
    await request(app)
      .delete(`/v1/institutes/${instA.instituteId}/members/${member2.memberId}/roles/${roleAlphaId}`)
      .set('Authorization', `Bearer ${instA.accessToken}`)
      .expect(200);

    const archivedAlpha = await request(app)
      .post(`/v1/institutes/${instA.instituteId}/roles/${roleAlphaId}/archive`)
      .set('Authorization', `Bearer ${instA.accessToken}`)
      .expect(200);
    expect(archivedAlpha.body.data.role.status).toBe('archived');

    // Archived role cannot be updated or assigned
    await request(app)
      .patch(`/v1/institutes/${instA.instituteId}/roles/${roleAlphaId}`)
      .set('Authorization', `Bearer ${instA.accessToken}`)
      .send({ name: 'Should Fail' })
      .expect(409);
    await request(app)
      .post(`/v1/institutes/${instA.instituteId}/members/${member1.memberId}/roles`)
      .set('Authorization', `Bearer ${instA.accessToken}`)
      .send({ role_id: roleAlphaId })
      .expect(400);

    // 5. Administrators receive all-branch access by default + owner branch protection
    const assignAdminToM1 = await request(app)
      .post(`/v1/institutes/${instA.instituteId}/members/${member1.memberId}/roles`)
      .set('Authorization', `Bearer ${instA.accessToken}`)
      .send({ role_id: adminRole.id })
      .expect(200);
    expect(assignAdminToM1.body.data.branch_access_type).toBe('all');

    // Newly created Branch 4 is automatically accessible to Member 1 (all-branch admin) and Owner A
    const { data: branch4Row, error: b4Err } = await adminDb()
      .from('institute_branches')
      .insert({
        institute_id: instA.instituteId,
        code: 'BR4',
        name: 'Branch Four Dynamic',
        status: 'active',
      })
      .select('id')
      .single();
    if (b4Err || !branch4Row) throw b4Err ?? new Error('Branch 4 insert failed');
    await request(protectedOpsApp)
      .post(`/v1/institutes/${instA.instituteId}/branches/${branch4Row!.id}/ops/academic`)
      .set('Authorization', `Bearer ${member1.accessToken}`)
      .expect(200);

    // Owner cannot be downgraded to selected branch access
    const ownerBranchLock = await request(app)
      .put(`/v1/institutes/${instA.instituteId}/members/${instA.ownerMemberId}/branches`)
      .set('Authorization', `Bearer ${instA.accessToken}`)
      .send({ branch_access_type: 'selected', branch_ids: [instA.mainBranchId] })
      .expect(403);
    expect(ownerBranchLock.body.error.code).toBe('OWNER_BRANCH_ACCESS_PROTECTED');

    // Cross-institute branch assignment rejected
    const crossBranchAssign = await request(app)
      .put(`/v1/institutes/${instA.instituteId}/members/${member2.memberId}/branches`)
      .set('Authorization', `Bearer ${instA.accessToken}`)
      .send({ branch_access_type: 'selected', branch_ids: [instB.mainBranchId] })
      .expect(400);
    expect(crossBranchAssign.body.error.code).toBe('INVALID_BRANCH');

    // 6. Privilege escalation prevention (API + direct Supabase RLS)
    const delegatedRoleRes = await request(app)
      .post(`/v1/institutes/${instA.instituteId}/roles`)
      .set('Authorization', `Bearer ${instA.accessToken}`)
      .send({
        name: 'Delegated Role Manager',
        permission_ids: [permByKey.get('roles.manage')!, permByKey.get('members.manage')!],
      })
      .expect(201);
    const delegatedRoleId = delegatedRoleRes.body.data.role.id as string;

    await request(app)
      .put(`/v1/institutes/${instA.instituteId}/members/${member3.memberId}/roles`)
      .set('Authorization', `Bearer ${instA.accessToken}`)
      .send({ role_ids: [delegatedRoleId] })
      .expect(200);
    await request(app)
      .put(`/v1/institutes/${instA.instituteId}/members/${member3.memberId}/branches`)
      .set('Authorization', `Bearer ${instA.accessToken}`)
      .send({ branch_access_type: 'selected', branch_ids: [instA.mainBranchId] })
      .expect(200);

    // Member 3 CAN create a role within their own permissions
    await request(app)
      .post(`/v1/institutes/${instA.instituteId}/roles`)
      .set('Authorization', `Bearer ${member3.accessToken}`)
      .send({
        name: 'Sub Member Helper',
        permission_ids: [permByKey.get('members.manage')!],
      })
      .expect(201);

    // Member 3 CANNOT create a role with employees.manage
    const escCreate = await request(app)
      .post(`/v1/institutes/${instA.instituteId}/roles`)
      .set('Authorization', `Bearer ${member3.accessToken}`)
      .send({
        name: 'Escalated Role',
        permission_ids: [permByKey.get('employees.manage')!],
      })
      .expect(403);
    expect(escCreate.body.error.code).toBe('PRIVILEGE_ESCALATION');

    // Member 3 CANNOT assign Administrator role
    const escAssign = await request(app)
      .post(`/v1/institutes/${instA.instituteId}/members/${member2.memberId}/roles`)
      .set('Authorization', `Bearer ${member3.accessToken}`)
      .send({ role_id: adminRole.id })
      .expect(403);
    expect(escAssign.body.error.code).toBe('PRIVILEGE_ESCALATION');

    // Member 3 CANNOT modify Administrator role
    const escUpdate = await request(app)
      .patch(`/v1/institutes/${instA.instituteId}/roles/${adminRole.id}`)
      .set('Authorization', `Bearer ${member3.accessToken}`)
      .send({ description: 'Tampered' })
      .expect(403);
    expect(escUpdate.body.error.code).toBe('PRIVILEGE_ESCALATION');

    // Member 3 CANNOT modify Owner's roles
    const escOwner = await request(app)
      .post(`/v1/institutes/${instA.instituteId}/members/${instA.ownerMemberId}/roles`)
      .set('Authorization', `Bearer ${member3.accessToken}`)
      .send({ role_id: delegatedRoleId })
      .expect(403);
    expect(escOwner.body.error.code).toBe('OWNER_PROTECTED');

    // Member 3 CANNOT grant all-branch access or unassigned Branch 2
    const escBranchAll = await request(app)
      .put(`/v1/institutes/${instA.instituteId}/members/${member2.memberId}/branches`)
      .set('Authorization', `Bearer ${member3.accessToken}`)
      .send({ branch_access_type: 'all' })
      .expect(403);
    expect(escBranchAll.body.error.code).toBe('BRANCH_ACCESS_DENIED');

    const escBranch2 = await request(app)
      .put(`/v1/institutes/${instA.instituteId}/members/${member2.memberId}/branches`)
      .set('Authorization', `Bearer ${member3.accessToken}`)
      .send({ branch_access_type: 'selected', branch_ids: [branch2Id] })
      .expect(403);
    expect(escBranch2.body.error.code).toBe('BRANCH_ACCESS_DENIED');

    // Direct Supabase RLS checks as Member 3 (bypassing Express)
    const m3Db = userDb(member3.accessToken);
    const { error: rlsRolePermErr } = await m3Db.from('institute_role_permissions').insert({
      institute_id: instA.instituteId,
      role_id: delegatedRoleId,
      permission_id: permByKey.get('employees.manage')!,
    });
    expect(rlsRolePermErr).not.toBeNull();

    const { error: rlsAssignAdminErr } = await m3Db.from('institute_member_roles').insert({
      institute_id: instA.instituteId,
      member_id: member2.memberId,
      role_id: adminRole.id,
    });
    expect(rlsAssignAdminErr).not.toBeNull();

    const { error: rlsBranchErr } = await m3Db.from('institute_member_branches').insert({
      institute_id: instA.instituteId,
      member_id: member2.memberId,
      branch_id: branch2Id,
    });
    expect(rlsBranchErr).not.toBeNull();

    // 7. Cross-tenant isolation
    const crossTenant = await request(app)
      .get(`/v1/institutes/${instB.instituteId}/roles`)
      .set('Authorization', `Bearer ${instA.accessToken}`)
      .expect(403);
    expect(crossTenant.body.error.code).toBe('INSTITUTE_ACCESS_DENIED');

    // Owner A passing Institute B's roleId under Institute A URL
    await request(app)
      .get(`/v1/institutes/${instA.instituteId}/roles/${adminRole.id}`)
      .set('Authorization', `Bearer ${instA.accessToken}`)
      .expect(200);
    const instBRoles = await request(app)
      .get(`/v1/institutes/${instB.instituteId}/roles`)
      .set('Authorization', `Bearer ${instB.accessToken}`)
      .expect(200);
    const instBRoleId = instBRoles.body.data.roles[0].id as string;
    await request(app)
      .get(`/v1/institutes/${instA.instituteId}/roles/${instBRoleId}`)
      .set('Authorization', `Bearer ${instA.accessToken}`)
      .expect(404);
  }, 180_000);
});
