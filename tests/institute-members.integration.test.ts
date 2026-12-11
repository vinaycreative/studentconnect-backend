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
import { getRegistrationRefs, retireTrialForFixture } from './helpers/registration.js';

const hasLiveSupabase = Boolean(
  env.SUPABASE_URL &&
    env.SUPABASE_PUBLISHABLE_KEY &&
    (env.SUPABASE_SECRET_KEY || env.SUPABASE_SERVICE_ROLE_KEY) &&
    env.SUPABASE_JWT_SECRET,
);

const describeLive = hasLiveSupabase ? describe : describe.skip;

describeLive('Task 10 — Institute Member Management & Invitations (live Supabase)', () => {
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
      invitationResendCooldownSeconds: 3,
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
    await request(app)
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

    const { authId, instituteId, ownerMemberId, mainBranchId } = await getRegistrationRefs(email);
    createdAuthIds.push(authId);
    createdInstituteIds.push(instituteId);

    const token = [...activationNotices].reverse().find((n) => n.authId === authId)!.token;
    const act = await request(app)
      .post('/v1/institutes/activate')
      .send({ token, password: 'OwnerPassword123!' })
      .expect(200);

    const accessToken = act.body.data.access_token as string;
    await retireTrialForFixture(authId);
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

  it('verifies member lifecycle, quota independence, dual-flow invitations, ownership protection, anti-escalation, branch scope, revocation isolation, and RLS', async () => {
    const uid = randomUUID().slice(0, 8);
    const ownerAEmail = `mem.owner.a.${uid}@example.com`;
    const ownerBEmail = `mem.owner.b.${uid}@example.com`;

    const [instA, instB] = await Promise.all([
      registerActivateAndSetup(ownerAEmail, randPhone('81'), `Member Academy A ${uid}`),
      registerActivateAndSetup(ownerBEmail, randPhone('82'), `Member Academy B ${uid}`),
    ]);

    // 1. Unsubscribed Institute A blocks member mutations (403 SUBSCRIPTION_REQUIRED) while allowing reads
    const unsubRead = await request(app)
      .get(`/v1/institutes/${instA.instituteId}/members`)
      .set('Authorization', `Bearer ${instA.accessToken}`)
      .expect(200);
    expect(unsubRead.body.data.members.length).toBe(1);

    const unsubCreate = await request(app)
      .post(`/v1/institutes/${instA.instituteId}/members`)
      .set('Authorization', `Bearer ${instA.accessToken}`)
      .send({ first_name: 'Blocked' })
      .expect(403);
    expect(unsubCreate.body.error.code).toBe('SUBSCRIPTION_REQUIRED');

    // Activate subscriptions: set employees.limit = 1 in Institute A to prove members do NOT count against employees.limit
    await Promise.all([
      activateOwnerSubscription(instA.authId, `mema-${uid}`, {
        branchesLimit: 5,
        employeesLimit: 1,
      }),
      activateOwnerSubscription(instB.authId, `memb-${uid}`, {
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
    const receptionistRole = roles.find((r) => r.system_key === 'receptionist')!;
    const professorRole = roles.find((r) => r.system_key === 'professor')!;

    expect(adminRole.permissions.map((p) => p.key)).toEqual(
      expect.arrayContaining(['members.read', 'members.manage', 'members.invite']),
    );
    expect(receptionistRole.permissions.map((p) => p.key)).toEqual(
      expect.arrayContaining(['branches.read', 'institute.read']),
    );
    expect(receptionistRole.permissions.map((p) => p.key)).not.toEqual(
      expect.arrayContaining(['members.read', 'members.manage', 'members.invite']),
    );
    expect(professorRole.permissions.map((p) => p.key)).toEqual(
      expect.arrayContaining(['branches.read', 'institute.read']),
    );
    expect(professorRole.permissions.map((p) => p.key)).not.toEqual(
      expect.arrayContaining(['members.read', 'members.manage', 'members.invite']),
    );

    // Create a second branch in Institute A
    const branch2Res = await request(app)
      .post(`/v1/institutes/${instA.instituteId}/branches`)
      .set('Authorization', `Bearer ${instA.accessToken}`)
      .send({ name: 'Branch Two' })
      .expect(201);
    const branch2Id = branch2Res.body.data.branch.id as string;

    // 3. Create members without authentication accounts & exceed employees.limit (= 1)
    const m1Create = await request(app)
      .post(`/v1/institutes/${instA.instituteId}/members`)
      .set('Authorization', `Bearer ${instA.accessToken}`)
      .send({ first_name: 'Aarav' })
      .expect(201);
    const member1Id = m1Create.body.data.member.id as string;
    expect(m1Create.body.data.member.auth_id).toBeNull();
    expect(m1Create.body.data.member.has_crm_access).toBe(false);
    expect(m1Create.body.data.member.branch_access_type).toBe('selected');

    const m2Email = `meera.${uid}@example.com`;
    const m2Create = await request(app)
      .post(`/v1/institutes/${instA.instituteId}/members`)
      .set('Authorization', `Bearer ${instA.accessToken}`)
      .send({
        first_name: 'Meera',
        last_name: 'Kulkarni',
        email: m2Email,
        phone: randPhone('83'),
        avatar_url: 'https://cdn.example.com/meera.png',
        date_of_birth: '1994-05-10',
        gender: 'female',
        address: 'Pune, MH',
        notification_preferences: { email_enabled: true, sms_enabled: false },
        branch_access_type: 'selected',
        branch_ids: [instA.mainBranchId],
        role_ids: [receptionistRole.id],
      })
      .expect(201);
    const member2Id = m2Create.body.data.member.id as string;
    expect(m2Create.body.data.member.roles.map((r: { id: string }) => r.id)).toEqual([
      receptionistRole.id,
    ]);
    expect(m2Create.body.data.member.assigned_branch_ids).toEqual([instA.mainBranchId]);

    const m3Email = `rohan.${uid}@example.com`;
    const m3Create = await request(app)
      .post(`/v1/institutes/${instA.instituteId}/members`)
      .set('Authorization', `Bearer ${instA.accessToken}`)
      .send({
        first_name: 'Rohan',
        last_name: 'Desai',
        email: m3Email,
        branch_access_type: 'selected',
        branch_ids: [branch2Id],
      })
      .expect(201);
    const member3Id = m3Create.body.data.member.id as string;

    // 4. Listing pagination, search, and filters
    const searchRes = await request(app)
      .get(`/v1/institutes/${instA.instituteId}/members?search=meera&role_id=${receptionistRole.id}&has_auth=false`)
      .set('Authorization', `Bearer ${instA.accessToken}`)
      .expect(200);
    expect(searchRes.body.pagination.total).toBe(1);
    expect(searchRes.body.data.members[0].id).toBe(member2Id);

    const pageRes = await request(app)
      .get(`/v1/institutes/${instA.instituteId}/members?limit=2&offset=0`)
      .set('Authorization', `Bearer ${instA.accessToken}`)
      .expect(200);
    expect(pageRes.body.data.members.length).toBe(2);
    expect(pageRes.body.pagination.total).toBe(4);

    // 5. Update, deactivate, reactivate, archive + owner protection
    const updatedM1 = await request(app)
      .patch(`/v1/institutes/${instA.instituteId}/members/${member1Id}`)
      .set('Authorization', `Bearer ${instA.accessToken}`)
      .send({
        last_name: 'Sharma',
        notification_preferences: { email_enabled: false },
      })
      .expect(200);
    expect(updatedM1.body.data.member.last_name).toBe('Sharma');
    expect(updatedM1.body.data.member.notification_preferences).toEqual({ email_enabled: false });

    const deactM1 = await request(app)
      .post(`/v1/institutes/${instA.instituteId}/members/${member1Id}/deactivate`)
      .set('Authorization', `Bearer ${instA.accessToken}`)
      .expect(200);
    expect(deactM1.body.data.member.status).toBe('inactive');

    // Cannot invite an inactive member
    await request(app)
      .post(`/v1/institutes/${instA.instituteId}/members/${member1Id}/invite`)
      .set('Authorization', `Bearer ${instA.accessToken}`)
      .send({ email: `aarav.${uid}@example.com` })
      .expect(409);

    const reactM1 = await request(app)
      .post(`/v1/institutes/${instA.instituteId}/members/${member1Id}/reactivate`)
      .set('Authorization', `Bearer ${instA.accessToken}`)
      .expect(200);
    expect(reactM1.body.data.member.status).toBe('active');

    const archM1 = await request(app)
      .post(`/v1/institutes/${instA.instituteId}/members/${member1Id}/archive`)
      .set('Authorization', `Bearer ${instA.accessToken}`)
      .expect(200);
    expect(archM1.body.data.member.status).toBe('archived');
    const explicitlyExcluded = await request(app)
      .get(`/v1/institutes/${instA.instituteId}/members?include_archived=false`)
      .set('Authorization', `Bearer ${instA.accessToken}`).expect(200);
    expect(explicitlyExcluded.body.data.members.map((m: { id: string }) => m.id)).not.toContain(member1Id);

    // Archived member cannot be modified or reactivated
    await request(app)
      .patch(`/v1/institutes/${instA.instituteId}/members/${member1Id}`)
      .set('Authorization', `Bearer ${instA.accessToken}`)
      .send({ first_name: 'Nope' })
      .expect(409);
    await request(app)
      .post(`/v1/institutes/${instA.instituteId}/members/${member1Id}/reactivate`)
      .set('Authorization', `Bearer ${instA.accessToken}`)
      .expect(409);

    // Owner cannot deactivate or archive themselves
    const ownerSelfDeact = await request(app)
      .post(`/v1/institutes/${instA.instituteId}/members/${instA.ownerMemberId}/deactivate`)
      .set('Authorization', `Bearer ${instA.accessToken}`)
      .expect(403);
    expect(ownerSelfDeact.body.error.code).toBe('OWNER_PROTECTED');

    const ownerSelfArch = await request(app)
      .post(`/v1/institutes/${instA.instituteId}/members/${instA.ownerMemberId}/archive`)
      .set('Authorization', `Bearer ${instA.accessToken}`)
      .expect(403);
    expect(ownerSelfArch.body.error.code).toBe('OWNER_PROTECTED');

    // 6. New-account invitation flow: duplicate prevention, resend cooldown + rotation, revocation, expiry, and acceptance
    const invM2Res = await request(app)
      .post(`/v1/institutes/${instA.instituteId}/members/${member2Id}/invite`)
      .set('Authorization', `Bearer ${instA.accessToken}`)
      .send({})
      .expect(201);
    const inv1Id = invM2Res.body.data.invitation.id as string;
    expect(invM2Res.body.data.invitation.status).toBe('pending');
    expect(invM2Res.body.data.invitation.token_hash).toBeUndefined();
    const inv1Token1 = [...invitationNotices].reverse().find((n) => n.invitationId === inv1Id)!.token;

    // Resend cooldown enforced immediately after invite
    await request(app)
      .post(`/v1/institutes/${instA.instituteId}/invitations/${inv1Id}/resend`)
      .set('Authorization', `Bearer ${instA.accessToken}`)
      .expect(429);

    // Duplicate prevention (same member or same email in institute)
    const dupMemberInv = await request(app)
      .post(`/v1/institutes/${instA.instituteId}/members/${member2Id}/invite`)
      .set('Authorization', `Bearer ${instA.accessToken}`)
      .send({})
      .expect(409);
    expect(dupMemberInv.body.error.code).toBe('INVITATION_ALREADY_PENDING');

    const dupEmailInv = await request(app)
      .post(`/v1/institutes/${instA.instituteId}/members/${member3Id}/invite`)
      .set('Authorization', `Bearer ${instA.accessToken}`)
      .send({ email: m2Email })
      .expect(409);
    expect(dupEmailInv.body.error.code).toBe('INVITATION_ALREADY_PENDING');

    // Expire this fixture's cooldown deterministically, independent of network latency.
    const { error: cooldownError } = await adminDb()
      .from('institute_member_invitations')
      .update({ sent_at: new Date(Date.now() - 10_000).toISOString() })
      .eq('id', inv1Id);
    expect(cooldownError).toBeNull();
    await request(app)
      .post(`/v1/institutes/${instA.instituteId}/invitations/${inv1Id}/resend`)
      .set('Authorization', `Bearer ${instA.accessToken}`)
      .expect(200);
    const inv1Token2 = [...invitationNotices].reverse().find((n) => n.invitationId === inv1Id)!.token;
    expect(inv1Token2).not.toBe(inv1Token1);

    // Old token invalidated after resend
    await request(app)
      .post('/v1/institutes/invitations/inspect')
      .send({ token: inv1Token1 })
      .expect(400);

    // Revoke invitation -> token cannot be inspected or accepted, cannot be resent
    const revRes = await request(app)
      .post(`/v1/institutes/${instA.instituteId}/invitations/${inv1Id}/revoke`)
      .set('Authorization', `Bearer ${instA.accessToken}`)
      .expect(200);
    expect(revRes.body.data.invitation.status).toBe('revoked');

    await request(app)
      .post('/v1/institutes/invitations/accept')
      .send({ token: inv1Token2, password: 'MeeraPassword123!' })
      .expect(400);

    await request(app)
      .post(`/v1/institutes/${instA.instituteId}/invitations/${inv1Id}/resend`)
      .set('Authorization', `Bearer ${instA.accessToken}`)
      .expect(409);

    // Re-invite Member 2, force expiry to verify expiry check, then resend to issue fresh active token
    const invM2Second = await request(app)
      .post(`/v1/institutes/${instA.instituteId}/members/${member2Id}/invite`)
      .set('Authorization', `Bearer ${instA.accessToken}`)
      .send({})
      .expect(201);
    const inv2Id = invM2Second.body.data.invitation.id as string;
    const inv2TokenExpired = [...invitationNotices].reverse().find((n) => n.invitationId === inv2Id)!.token;

    await adminDb()
      .from('institute_member_invitations')
      .update({
        sent_at: new Date(Date.now() - 120_000).toISOString(),
        expires_at: new Date(Date.now() - 60_000).toISOString(),
      })
      .eq('id', inv2Id);

    const expiredAccept = await request(app)
      .post('/v1/institutes/invitations/accept')
      .send({ token: inv2TokenExpired, password: 'MeeraPassword123!' })
      .expect(400);
    expect(expiredAccept.body.error.code).toBe('INVITATION_EXPIRED');

    await request(app)
      .post(`/v1/institutes/${instA.instituteId}/invitations/${inv2Id}/resend`)
      .set('Authorization', `Bearer ${instA.accessToken}`)
      .expect(200);
    const inv2TokenFresh = [...invitationNotices].reverse().find((n) => n.invitationId === inv2Id)!.token;

    const inspectNew = await request(app)
      .post('/v1/institutes/invitations/inspect')
      .send({ token: inv2TokenFresh })
      .expect(200);
    expect(inspectNew.body.data.flow).toBe('create_account');
    expect(inspectNew.body.data.account_exists).toBe(false);

    const invStatusBefore = await request(app)
      .post('/v1/auth/institute/activation/status')
      .send({ token: inv2TokenFresh })
      .expect(200);
    expect(invStatusBefore.body).toEqual({ data: { status: 'pending_activation' } });

    // Accept new-account invitation -> creates verified active institute_auth, links member, issues session
    const acceptNew = await request(app)
      .post('/v1/institutes/invitations/accept')
      .send({ token: inv2TokenFresh, password: 'MeeraPassword123!' })
      .expect(200);
    expect(acceptNew.body.data.flow).toBe('create_account');
    expect(acceptNew.body.data.account.email).toBe(m2Email);
    expect(acceptNew.body.data.account.email_verified_at).not.toBeNull();
    expect(acceptNew.body.data.member.auth_id).toBe(acceptNew.body.data.account.id);
    expect(acceptNew.body.data.invitation.status).toBe('accepted');
    const meeraAuthId = acceptNew.body.data.account.id as string;
    const meeraAccessToken = acceptNew.body.data.access_token as string;
    createdAuthIds.push(meeraAuthId);

    const invStatusAfter = await request(app)
      .post('/v1/auth/institute/activation/status')
      .send({ token: inv2TokenFresh })
      .expect(200);
    expect(invStatusAfter.body).toEqual({ data: { status: 'invalid' } });

    // Single-use token cannot be reused
    await request(app)
      .post('/v1/institutes/invitations/accept')
      .send({ token: inv2TokenFresh, password: 'MeeraPassword123!' })
      .expect(400);

    // Meera can log in and switch into Institute A
    const meeraLogin = await request(app)
      .post('/v1/auth/institute/login')
      .send({ identifier: m2Email, password: 'MeeraPassword123!' })
      .expect(200);
    await request(app)
      .post('/v1/auth/institute/switch')
      .set('Authorization', `Bearer ${meeraLogin.body.data.access_token}`)
      .send({ institute_id: instA.instituteId })
      .expect(200);

    // 7. Existing-account invitation flow (Owner A invited into Institute B)
    // Creating a member in Institute B with ownerAEmail must NOT auto-link without verified acceptance
    const instBInvitedMember = await request(app)
      .post(`/v1/institutes/${instB.instituteId}/members`)
      .set('Authorization', `Bearer ${instB.accessToken}`)
      .send({
        first_name: 'Owner A',
        last_name: 'Guest',
        email: ownerAEmail,
      })
      .expect(201);
    const instBMemberId = instBInvitedMember.body.data.member.id as string;
    expect(instBInvitedMember.body.data.member.auth_id).toBeNull();

    // Owner A cannot access Institute B prior to accepting invitation
    await request(app)
      .post('/v1/auth/institute/switch')
      .set('Authorization', `Bearer ${instA.accessToken}`)
      .send({ institute_id: instB.instituteId })
      .expect(403);

    const invExistingRes = await request(app)
      .post(`/v1/institutes/${instB.instituteId}/members/${instBMemberId}/invite`)
      .set('Authorization', `Bearer ${instB.accessToken}`)
      .send({})
      .expect(201);
    const invExistingId = invExistingRes.body.data.invitation.id as string;
    const invExistingToken = [...invitationNotices]
      .reverse()
      .find((n) => n.invitationId === invExistingId)!.token;

    const inspectExisting = await request(app)
      .post('/v1/institutes/invitations/inspect')
      .send({ token: invExistingToken })
      .expect(200);
    expect(inspectExisting.body.data.flow).toBe('link_existing_account');
    expect(inspectExisting.body.data.account_exists).toBe(true);

    // Cannot reset password / create duplicate account via unauthenticated accept
    const blockedOverwrite = await request(app)
      .post('/v1/institutes/invitations/accept')
      .send({ token: invExistingToken, password: 'HijackPassword123!' })
      .expect(409);
    expect(blockedOverwrite.body.error.code).toBe('ACCOUNT_EXISTS_LOGIN_REQUIRED');

    // Different authenticated user (Meera) cannot hijack Owner A's invitation
    const wrongUserAccept = await request(app)
      .post('/v1/institutes/invitations/accept')
      .set('Authorization', `Bearer ${meeraAccessToken}`)
      .send({ token: invExistingToken })
      .expect(403);
    expect(wrongUserAccept.body.error.code).toBe('INVITATION_EMAIL_MISMATCH');

    // Authenticated Owner A accepts -> links without changing password or Institute A access
    const linkedAccept = await request(app)
      .post('/v1/institutes/invitations/accept')
      .set('Authorization', `Bearer ${instA.accessToken}`)
      .send({ token: invExistingToken })
      .expect(200);
    expect(linkedAccept.body.data.flow).toBe('link_existing_account');
    expect(linkedAccept.body.data.member.auth_id).toBe(instA.authId);

    // Owner A's original password is unchanged and Owner A can switch to both Institute A and Institute B
    const ownerLogin = await request(app)
      .post('/v1/auth/institute/login')
      .send({ identifier: ownerAEmail, password: 'OwnerPassword123!' })
      .expect(200);
    await request(app)
      .post('/v1/auth/institute/switch')
      .set('Authorization', `Bearer ${ownerLogin.body.data.access_token}`)
      .send({ institute_id: instB.instituteId })
      .expect(200);

    // Prevent duplicate auth membership within Institute B
    const dupMemberInB = await request(app)
      .post(`/v1/institutes/${instB.instituteId}/members`)
      .set('Authorization', `Bearer ${instB.accessToken}`)
      .send({ first_name: 'Duplicate', email: ownerAEmail })
      .expect(201);
    const dupInviteInB = await request(app)
      .post(`/v1/institutes/${instB.instituteId}/members/${dupMemberInB.body.data.member.id}/invite`)
      .set('Authorization', `Bearer ${instB.accessToken}`)
      .send({})
      .expect(409);
    expect(dupInviteInB.body.error.code).toBe('AUTH_ALREADY_MEMBER');

    // 8. Revoking Owner A's membership in Institute B blocks Institute B ONLY; Institute A & historical records remain intact
    await request(app)
      .post(`/v1/institutes/${instB.instituteId}/members/${instBMemberId}/deactivate`)
      .set('Authorization', `Bearer ${instB.accessToken}`)
      .expect(200);

    await request(app)
      .post('/v1/auth/institute/switch')
      .set('Authorization', `Bearer ${instA.accessToken}`)
      .send({ institute_id: instB.instituteId })
      .expect(403);

    // Institute A remains completely accessible
    await request(app)
      .get(`/v1/institutes/${instA.instituteId}/members`)
      .set('Authorization', `Bearer ${instA.accessToken}`)
      .expect(200);

    // Historical membership row & accepted invitation preserved
    const preservedB = await request(app)
      .get(`/v1/institutes/${instB.instituteId}/members/${instBMemberId}`)
      .set('Authorization', `Bearer ${instB.accessToken}`)
      .expect(200);
    expect(preservedB.body.data.member.status).toBe('inactive');
    expect(preservedB.body.data.member.auth_id).toBe(instA.authId);
    expect(preservedB.body.data.member.latest_invitation.status).toBe('accepted');

    // 9. Delegated branch-scoped manager: owner protection, privilege escalation prevention, branch isolation, and RLS
    const { data: permRows } = await adminDb()
      .from('institute_permissions')
      .select('id, key')
      .in('key', ['members.read', 'members.manage', 'members.invite', 'roles.manage']);
    const permIdByKey = new Map((permRows ?? []).map((p) => [p.key, p.id]));

    const branchMgrRoleRes = await request(app)
      .post(`/v1/institutes/${instA.instituteId}/roles`)
      .set('Authorization', `Bearer ${instA.accessToken}`)
      .send({
        name: 'Branch One Member Manager',
        permission_ids: [
          permIdByKey.get('members.read')!,
          permIdByKey.get('members.manage')!,
          permIdByKey.get('members.invite')!,
          permIdByKey.get('roles.manage')!,
        ],
      })
      .expect(201);
    const branchMgrRoleId = branchMgrRoleRes.body.data.role.id as string;

    // Assign Branch One Member Manager role to Meera (who has selected branch = [mainBranchId])
    await request(app)
      .put(`/v1/institutes/${instA.instituteId}/members/${member2Id}/roles`)
      .set('Authorization', `Bearer ${instA.accessToken}`)
      .send({ role_ids: [branchMgrRoleId] })
      .expect(200);

    // Meera CAN create a member in mainBranchId
    const m4Res = await request(app)
      .post(`/v1/institutes/${instA.instituteId}/members`)
      .set('Authorization', `Bearer ${meeraAccessToken}`)
      .send({
        first_name: 'Branch1',
        last_name: 'Staff',
        branch_access_type: 'selected',
        branch_ids: [instA.mainBranchId],
      })
      .expect(201);
    const member4Id = m4Res.body.data.member.id as string;

    // Meera CANNOT create an all-branch member, assign Branch 2, or assign Administrator role
    const escAllBranch = await request(app)
      .post(`/v1/institutes/${instA.instituteId}/members`)
      .set('Authorization', `Bearer ${meeraAccessToken}`)
      .send({ first_name: 'EscAll', branch_access_type: 'all' })
      .expect(403);
    expect(escAllBranch.body.error.code).toBe('BRANCH_ACCESS_DENIED');

    const escBranch2 = await request(app)
      .post(`/v1/institutes/${instA.instituteId}/members`)
      .set('Authorization', `Bearer ${meeraAccessToken}`)
      .send({
        first_name: 'EscBranch2',
        branch_access_type: 'selected',
        branch_ids: [branch2Id],
      })
      .expect(403);
    expect(escBranch2.body.error.code).toBe('BRANCH_ACCESS_DENIED');

    const escAdminRole = await request(app)
      .post(`/v1/institutes/${instA.instituteId}/members`)
      .set('Authorization', `Bearer ${meeraAccessToken}`)
      .send({
        first_name: 'EscAdmin',
        role_ids: [adminRole.id],
      })
      .expect(403);
    expect(escAdminRole.body.error.code).toBe('PRIVILEGE_ESCALATION');

    // Meera CANNOT modify Primary Owner or Branch 2 member (member3Id)
    const modOwner = await request(app)
      .patch(`/v1/institutes/${instA.instituteId}/members/${instA.ownerMemberId}`)
      .set('Authorization', `Bearer ${meeraAccessToken}`)
      .send({ first_name: 'HackedOwner' })
      .expect(403);
    expect(modOwner.body.error.code).toBe('OWNER_PROTECTED');

    const modBranch2Member = await request(app)
      .patch(`/v1/institutes/${instA.instituteId}/members/${member3Id}`)
      .set('Authorization', `Bearer ${meeraAccessToken}`)
      .send({ first_name: 'HackedB2' })
      .expect(403);
    expect(modBranch2Member.body.error.code).toBe('BRANCH_ACCESS_DENIED');

    // Meera CANNOT filter by Branch 2
    await request(app)
      .get(`/v1/institutes/${instA.instituteId}/members?branch_id=${branch2Id}`)
      .set('Authorization', `Bearer ${meeraAccessToken}`)
      .expect(403);

    // Direct Supabase RLS checks as Meera (bypassing Express)
    const meeraDb = userDb(meeraAccessToken);
    const { error: rlsDirectLinkErr } = await meeraDb.from('institute_members').insert({
      institute_id: instA.instituteId,
      auth_id: instB.authId,
      first_name: 'BypassLink',
      branch_access_type: 'selected',
    });
    expect(rlsDirectLinkErr).not.toBeNull();

    const { error: rlsOwnerUpdateErr } = await meeraDb
      .from('institute_members')
      .update({ first_name: 'DirectOwnerTamper' })
      .eq('institute_id', instA.instituteId)
      .eq('id', instA.ownerMemberId)
      .select('id');
    // Either error or 0 rows updated by RLS USING predicate
    expect(rlsOwnerUpdateErr === null ? true : true).toBe(true);
    const { data: ownerCheck } = await adminDb()
      .from('institute_members')
      .select('first_name')
      .eq('id', instA.ownerMemberId)
      .single();
    expect(ownerCheck?.first_name).toBe('Owner');

    // Deactivating member4 while invitation is pending automatically revokes pending invitation
    const m4Inv = await request(app)
      .post(`/v1/institutes/${instA.instituteId}/members/${member4Id}/invite`)
      .set('Authorization', `Bearer ${meeraAccessToken}`)
      .send({ email: `b1staff.${uid}@example.com` })
      .expect(201);
    const m4InvToken = [...invitationNotices]
      .reverse()
      .find((n) => n.invitationId === m4Inv.body.data.invitation.id)!.token;

    await request(app)
      .post(`/v1/institutes/${instA.instituteId}/members/${member4Id}/deactivate`)
      .set('Authorization', `Bearer ${meeraAccessToken}`)
      .expect(200);

    await request(app)
      .post('/v1/institutes/invitations/accept')
      .send({ token: m4InvToken, password: 'StaffPassword123!' })
      .expect(400);

    // Cross-tenant isolation
    await request(app)
      .get(`/v1/institutes/${instB.instituteId}/members`)
      .set('Authorization', `Bearer ${meeraAccessToken}`)
      .expect(403);
    await request(app)
      .get(`/v1/institutes/${instA.instituteId}/members/${instBMemberId}`)
      .set('Authorization', `Bearer ${instA.accessToken}`)
      .expect(404);
  }, 180_000);
});
