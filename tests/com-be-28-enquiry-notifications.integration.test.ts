import { randomInt, randomUUID } from 'node:crypto';
import argon2 from 'argon2';
import request from 'supertest';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { adminDb } from '../src/config/db.js';
import { type ActivationNotice, createAuthService } from '../src/modules/auth/institute/index.js';
import { createInstitutesRouter } from '../src/modules/institutes/index.js';
import { resolveManualAudience } from '../src/modules/communication/requests/targeting.js';
import { describeLive } from './helpers/live-supabase.js';
import { getRegistrationRefs } from './helpers/registration.js';

describeLive('COM-BE-28 enquiry notifications & staff recipient resolution', () => {
  const notices: ActivationNotice[] = [];
  const auth = createAuthService({ sendActivation: (n) => { notices.push(n); } });
  const app = createApp({ institutesRouter: createInstitutesRouter({ auth, rateLimitEnabled: false }) });
  const bearer = (token: string) => ({ Authorization: `Bearer ${token}` });
  const createdInstitutes: string[] = [];

  async function createOwnerInstitute() {
    const email = `combe28-${randomUUID()}@example.test`;
    await request(app).post('/v1/institutes/register').send({
      first_name: 'Owner', last_name: 'Enquiry', email,
      phone: `+919${randomInt(100000000, 999999999)}`,
      institute_name: `Enquiry Test ${randomUUID().slice(0, 8)}`,
      city: 'Pune', state: 'MH',
    }).expect(201);
    const refs = await getRegistrationRefs(email);
    createdInstitutes.push(refs.instituteId);
    const activation = await request(app).post('/v1/institutes/activate')
      .send({ token: notices.find((n) => n.authId === refs.authId)!.token, password: 'OwnerPassword123!' }).expect(200);
    const token = activation.body.data.access_token as string;
    return { ...refs, email, token, headers: bearer(token), base: `/v1/institutes/${refs.instituteId}` };
  }

  async function createStaffMember(input: {
    instituteId: string;
    branchAccessType: 'all' | 'selected';
    branchIds?: string[];
    roleId?: string;
    status?: 'active' | 'inactive';
  }) {
    const db = adminDb();
    const email = `staff-${randomUUID()}@example.test`;
    const authRow = await db.from('institute_auth').insert({
      email, password_hash: await argon2.hash('StaffPassword123!'),
      status: 'active', email_verified_at: new Date().toISOString(),
    }).select('id').single().throwOnError();
    const member = await db.from('institute_members').insert({
      institute_id: input.instituteId, auth_id: authRow.data.id,
      first_name: 'Staff', email, branch_access_type: input.branchAccessType,
      status: 'active',
    }).select('id').single().throwOnError();
    if (input.roleId) {
      await db.from('institute_member_roles').insert({
        institute_id: input.instituteId, member_id: member.data.id, role_id: input.roleId,
      }).throwOnError();
    }
    if (input.branchIds?.length) {
      await db.from('institute_member_branches').insert(
        input.branchIds.map((branch_id) => ({ institute_id: input.instituteId, member_id: member.data.id, branch_id })),
      ).throwOnError();
    }
    if (input.status === 'inactive') {
      await db.from('institute_members').update({ status: 'inactive' }).eq('id', member.data.id).throwOnError();
    }
    return member.data.id;
  }

  async function processOutbox(eventType: 'enquiry.created' | 'enquiry.assigned', instituteId: string, enquiryId: string, eventId?: string, forceReprocess = false) {
    const db = adminDb();
    let q = db.from('shared_outbox_events').select('id,fencing_token,event_type')
      .eq('institute_id', instituteId).eq('event_type', eventType).eq('aggregate_id', enquiryId);
    if (eventId) q = q.eq('id', eventId);
    const { data: ev, error } = await q.order('created_at', { ascending: false }).limit(1).single();
    if (error || !ev) throw new Error(`Missing ${eventType} event for enquiry ${enquiryId}`);
    const workerId = `combe28-worker-${randomUUID()}`;
    const nextToken = ev.fencing_token + 1;
    let upd = db.from('shared_outbox_events')
      .update({
        status: 'processing', processed_at: null,
        locked_by: workerId, locked_until: new Date(Date.now() + 60_000).toISOString(),
        fencing_token: nextToken,
      }).eq('id', ev.id);
    if (!forceReprocess) upd = upd.eq('status', 'pending');
    const { error: uErr } = await upd;
    if (uErr) throw uErr;
    const { data: ok, error: rpcErr } = await db.rpc('service_handle_student_lifecycle_notification', {
      p_event_id: ev.id, p_worker_id: workerId, p_fencing_token: nextToken,
    });
    if (rpcErr) throw rpcErr;
    expect(ok).toBe(true);
    return ev.id;
  }

  async function getEnquiryRecipients(instituteId: string, enquiryId: string, notificationType = 'enquiry_created') {
    const { data } = await adminDb().from('institute_notifications')
      .select('id,member_id,notification_type,title,message,action_data,event_key')
      .eq('institute_id', instituteId)
      .eq('notification_type', notificationType)
      .contains('action_data', { resource_type: 'enquiry', resource_id: enquiryId })
      .throwOnError();
    return data;
  }

  let a: Awaited<ReturnType<typeof createOwnerInstitute>>;
  let b: Awaited<ReturnType<typeof createOwnerInstitute>>;
  let branchBId: string;
  let enquiryReadRoleId: string;
  let noPermRoleId: string;
  let staffMainEnq: string;
  let staffOtherBranchEnq: string;
  let staffAllBranchEnq: string;
  let staffNoPerm: string;
  let staffInactiveEnq: string;

  beforeAll(async () => {
    a = await createOwnerInstitute();
    b = await createOwnerInstitute();
    const db = adminDb();

    const { data: sub } = await db.from('platform_subscriptions').select('id').eq('owner_auth_id', a.authId).single().throwOnError();
    const { data: branchFeat } = await db.from('platform_features').select('id').eq('key', 'branches.limit').single().throwOnError();
    let platformActorId = (await db.from('platform_auth').select('id').limit(1).maybeSingle()).data?.id;
    if (!platformActorId) {
      platformActorId = (await db.from('platform_auth').insert({
        email: `combe28-admin-${randomUUID()}@example.test`,
        password_hash: await argon2.hash('Admin-password-123!'),
        first_name: 'COM-BE-28 Test Admin',
        email_verified_at: new Date().toISOString(),
        mfa_secret_encrypted: 'unused-mfa',
        mfa_enabled_at: new Date().toISOString(),
        status: 'active',
      }).select('id').single().throwOnError()).data.id;
    }
    await db.from('platform_subscription_overrides').insert({
      owner_auth_id: a.authId, subscription_id: sub.id, feature_id: branchFeat.id,
      is_enabled: true, limit_value: 5, reason: 'COM-BE-28 multi-branch test', created_by: platformActorId,
    }).throwOnError();

    branchBId = (await db.from('institute_branches').insert({
      institute_id: a.instituteId, code: `BR-${randomUUID().slice(0, 6).toUpperCase()}`, name: 'West Branch', status: 'active',
    }).select('id').single().throwOnError()).data.id;

    const { data: enqReadPerm } = await db.from('institute_permissions').select('id').eq('key', 'student.enquiries.read').single().throwOnError();
    enquiryReadRoleId = (await db.from('institute_roles').insert({
      institute_id: a.instituteId, name: `EnqReader-${randomUUID().slice(0, 6)}`, status: 'active',
    }).select('id').single().throwOnError()).data.id;
    await db.from('institute_role_permissions').insert({
      institute_id: a.instituteId, role_id: enquiryReadRoleId, permission_id: enqReadPerm.id,
    }).throwOnError();
    // Grant owner the enquiry permission too to verify deduplication when owner qualifies twice.
    await db.from('institute_member_roles').insert({
      institute_id: a.instituteId, member_id: a.ownerMemberId, role_id: enquiryReadRoleId,
    }).throwOnError();

    noPermRoleId = (await db.from('institute_roles').insert({
      institute_id: a.instituteId, name: `NoEnq-${randomUUID().slice(0, 6)}`, status: 'active',
    }).select('id').single().throwOnError()).data.id;

    staffMainEnq = await createStaffMember({ instituteId: a.instituteId, branchAccessType: 'selected', branchIds: [a.mainBranchId], roleId: enquiryReadRoleId });
    staffOtherBranchEnq = await createStaffMember({ instituteId: a.instituteId, branchAccessType: 'selected', branchIds: [branchBId], roleId: enquiryReadRoleId });
    staffAllBranchEnq = await createStaffMember({ instituteId: a.instituteId, branchAccessType: 'all', roleId: enquiryReadRoleId });
    staffNoPerm = await createStaffMember({ instituteId: a.instituteId, branchAccessType: 'all', roleId: noPermRoleId });
    staffInactiveEnq = await createStaffMember({ instituteId: a.instituteId, branchAccessType: 'all', roleId: enquiryReadRoleId, status: 'inactive' });
  }, 30000);

  afterAll(async () => {
    if (createdInstitutes.length) {
      await adminDb().from('institutes').update({ status: 'deactivated' }).in('id', createdInstitutes);
    }
  });

  it('notifies owner and authorized branch-scoped staff for unassigned website and CRM enquiries with deduplication and valid action_data', async () => {
    const db = adminDb();
    // Zero communication_settings row exists for Institute A.
    expect((await db.from('communication_settings').select('institute_id').eq('institute_id', a.instituteId).maybeSingle()).data).toBeNull();

    // 1. Unassigned branch-specific website enquiry.
    const webEnq = await db.from('student_enquiries').insert({
      institute_id: a.instituteId, branch_id: a.mainBranchId, enquiry_code: `ENQ-${randomUUID().slice(0, 8)}`,
      student_name: 'Riya Website', phone: '+919876543201', source: 'website',
      source_details: { channel: 'public_website' }, assigned_member_id: null, status: 'new',
    }).select('id').single().throwOnError();

    const evId = await processOutbox('enquiry.created', a.instituteId, webEnq.data.id);
    // Reprocessing must not duplicate notifications.
    await processOutbox('enquiry.created', a.instituteId, webEnq.data.id, evId, true);

    const webNotices = await getEnquiryRecipients(a.instituteId, webEnq.data.id);
    const recipients = webNotices.map((n) => n.member_id).sort();
    expect(recipients).toEqual([a.ownerMemberId, staffMainEnq, staffAllBranchEnq].sort());
    expect(recipients).not.toContain(staffOtherBranchEnq);
    expect(recipients).not.toContain(staffNoPerm);
    expect(recipients).not.toContain(staffInactiveEnq);
    expect(recipients).not.toContain(b.ownerMemberId);
    expect(webNotices[0]).toMatchObject({
      title: 'New website enquiry',
      message: 'A new enquiry has been received from Riya Website through your institute website.',
      action_data: { resource_type: 'enquiry', resource_id: webEnq.data.id, action: 'view' },
    });

    // Owner notification API & unread count include the website enquiry notice.
    const inbox = await request(app).get(`${a.base}/notifications`).set(a.headers).expect(200);
    expect(inbox.body.data.notifications.some((n: { action_data: { resource_type: string; resource_id: string } }) =>
      n.action_data.resource_type === 'enquiry' && n.action_data.resource_id === webEnq.data.id)).toBe(true);
    const unread = await request(app).get(`${a.base}/notifications/unread-count`).set(a.headers).expect(200);
    expect(unread.body.data.unread_count).toBeGreaterThanOrEqual(1);

    // 2. Unassigned enquiry without a branch -> follows RLS (owner + all enquiry-authorized active staff).
    const noBranchEnq = await db.from('student_enquiries').insert({
      institute_id: a.instituteId, branch_id: null, enquiry_code: `ENQ-${randomUUID().slice(0, 8)}`,
      student_name: 'No Branch Lead', phone: '+919876543202', source: 'phone',
      assigned_member_id: null, status: 'new',
    }).select('id').single().throwOnError();
    await processOutbox('enquiry.created', a.instituteId, noBranchEnq.data.id);
    const noBranchRecipients = (await getEnquiryRecipients(a.instituteId, noBranchEnq.data.id)).map((n) => n.member_id).sort();
    expect(noBranchRecipients).toEqual([a.ownerMemberId, staffMainEnq, staffOtherBranchEnq, staffAllBranchEnq].sort());

    // Manual communication targeting allows branch_id = null for branch-scoped enquiry-authorized actor (matching RLS).
    const audience = await resolveManualAudience({
      actor: {
        instituteId: a.instituteId, memberId: staffMainEnq, isOwner: false,
        branchAccessType: 'selected', accessibleBranchIds: [a.mainBranchId], canReadEnquiries: true,
      },
      requestType: 'individual',
      targets: [{ audience_type: 'enquiry', enquiry_id: noBranchEnq.data.id }],
      recipientCategories: ['enquiry'],
      channels: ['email'],
      category: 'enquiry',
      personalizedForStudent: false,
    });
    expect(audience.summary.enquiry_count).toBe(1);
    // Still fails closed for external enquiry delivery (email channel disabled by default).
    expect(audience.recipients[0]?.eligibility_reason).toBe('CHANNEL_DISABLED');

    // No communication credits consumed.
    const ledger = await db.from('communication_credit_ledger').select('id').eq('institute_id', a.instituteId).throwOnError();
    expect(ledger.data).toHaveLength(0);
  });

  it('handles assigned enquiries, invalid assignee fallback, and enquiry.assigned transitions without duplicates', async () => {
    const db = adminDb();

    // 1. Creation with authorized assigned employee -> notifies assignee + owner ONLY, and emits NO enquiry.assigned event.
    const assignedEnq = await db.from('student_enquiries').insert({
      institute_id: a.instituteId, branch_id: a.mainBranchId, enquiry_code: `ENQ-${randomUUID().slice(0, 8)}`,
      student_name: 'Assigned Lead', phone: '+919876543203', source: 'walk_in',
      assigned_member_id: staffMainEnq, status: 'new',
    }).select('id').single().throwOnError();
    await processOutbox('enquiry.created', a.instituteId, assignedEnq.data.id);
    const createdRecipients = (await getEnquiryRecipients(a.instituteId, assignedEnq.data.id)).map((n) => n.member_id).sort();
    expect(createdRecipients).toEqual([a.ownerMemberId, staffMainEnq].sort());
    const initAssignEvents = await db.from('shared_outbox_events').select('id')
      .eq('institute_id', a.instituteId).eq('event_type', 'enquiry.assigned').eq('aggregate_id', assignedEnq.data.id).throwOnError();
    expect(initAssignEvents.data).toHaveLength(0);

    // 2. Reassignment to staffAllBranchEnq -> notifies ONLY staffAllBranchEnq.
    await db.from('student_enquiries').update({ assigned_member_id: staffAllBranchEnq }).eq('id', assignedEnq.data.id).throwOnError();
    const ev1 = await processOutbox('enquiry.assigned', a.instituteId, assignedEnq.data.id);
    await processOutbox('enquiry.assigned', a.instituteId, assignedEnq.data.id, ev1, true);
    const assignNotices1 = await getEnquiryRecipients(a.instituteId, assignedEnq.data.id, 'enquiry_assigned');
    expect(assignNotices1.map((n) => n.member_id)).toEqual([staffAllBranchEnq]);
    expect(assignNotices1[0]).toMatchObject({
      title: 'Enquiry assigned',
      message: 'An enquiry for Assigned Lead has been assigned to you.',
      action_data: { resource_type: 'enquiry', resource_id: assignedEnq.data.id, action: 'view' },
    });

    // 3. Reassignment to same employee -> no new event.
    await db.from('student_enquiries').update({ assigned_member_id: staffAllBranchEnq }).eq('id', assignedEnq.data.id).throwOnError();
    expect((await db.from('shared_outbox_events').select('id')
      .eq('institute_id', a.instituteId).eq('event_type', 'enquiry.assigned').eq('aggregate_id', assignedEnq.data.id).throwOnError()).data).toHaveLength(1);

    // 4. Removal (assigned_member_id -> null) -> no new event.
    await db.from('student_enquiries').update({ assigned_member_id: null }).eq('id', assignedEnq.data.id).throwOnError();
    expect((await db.from('shared_outbox_events').select('id')
      .eq('institute_id', a.instituteId).eq('event_type', 'enquiry.assigned').eq('aggregate_id', assignedEnq.data.id).throwOnError()).data).toHaveLength(1);

    // 5. Failed assignment update (invalid member FK) -> no event created.
    const failed = await db.from('student_enquiries').update({ assigned_member_id: randomUUID() }).eq('id', assignedEnq.data.id);
    expect(failed.error).toBeTruthy();
    expect((await db.from('shared_outbox_events').select('id')
      .eq('institute_id', a.instituteId).eq('event_type', 'enquiry.assigned').eq('aggregate_id', assignedEnq.data.id).throwOnError()).data).toHaveLength(1);

    // 6. Reassign back to staffMainEnq -> creates second distinct notification for staffMainEnq.
    await db.from('student_enquiries').update({ assigned_member_id: staffMainEnq }).eq('id', assignedEnq.data.id).throwOnError();
    await processOutbox('enquiry.assigned', a.instituteId, assignedEnq.data.id);
    const assignNotices2 = await getEnquiryRecipients(a.instituteId, assignedEnq.data.id, 'enquiry_assigned');
    expect(assignNotices2.map((n) => n.member_id).sort()).toEqual([staffAllBranchEnq, staffMainEnq].sort());

    // 7. Enquiry created with inactive assigned employee -> falls back to unassigned rules, assignment unchanged.
    const badAssigneeEnq = await db.from('student_enquiries').insert({
      institute_id: a.instituteId, branch_id: a.mainBranchId, enquiry_code: `ENQ-${randomUUID().slice(0, 8)}`,
      student_name: 'Fallback Lead', phone: '+919876543204', source: 'website',
      assigned_member_id: staffInactiveEnq, status: 'new',
    }).select('id,assigned_member_id').single().throwOnError();
    await processOutbox('enquiry.created', a.instituteId, badAssigneeEnq.data.id);
    const fallbackRecipients = (await getEnquiryRecipients(a.instituteId, badAssigneeEnq.data.id)).map((n) => n.member_id).sort();
    expect(fallbackRecipients).toEqual([a.ownerMemberId, staffMainEnq, staffAllBranchEnq].sort());
    expect((await db.from('student_enquiries').select('assigned_member_id').eq('id', badAssigneeEnq.data.id).single().throwOnError()).data.assigned_member_id).toBe(staffInactiveEnq);
  });

  it('respects owner personal opt-out, disabled enquiry category, and disabled enquiry.created event', async () => {
    const db = adminDb();

    // 1. Owner opts out of enquiry category personally -> staff still notified, owner is NOT.
    await db.from('institute_members').update({
      notification_preferences: { communication_v1: { version: 1, updated_at: new Date().toISOString(), channels: {}, categories: { enquiry: false } } },
    }).eq('id', a.ownerMemberId).throwOnError();
    const enq1 = await db.from('student_enquiries').insert({
      institute_id: a.instituteId, branch_id: a.mainBranchId, enquiry_code: `ENQ-${randomUUID().slice(0, 8)}`,
      student_name: 'Owner OptOut', phone: '+919876543205', source: 'website', assigned_member_id: null, status: 'new',
    }).select('id').single().throwOnError();
    await processOutbox('enquiry.created', a.instituteId, enq1.data.id);
    expect((await getEnquiryRecipients(a.instituteId, enq1.data.id)).map((n) => n.member_id).sort())
      .toEqual([staffMainEnq, staffAllBranchEnq].sort());

    // Restore owner preference, then institute disables enquiry.created event -> zero notices.
    await db.from('institute_members').update({ notification_preferences: {} }).eq('id', a.ownerMemberId).throwOnError();
    await request(app).patch(`${a.base}/communication/events`).set(a.headers)
      .send({ expected_version: 0, events: { 'enquiry.created': { enabled: false, recipients: ['member'], channels: ['in_app'] } } }).expect(200);
    const enq2 = await db.from('student_enquiries').insert({
      institute_id: a.instituteId, branch_id: a.mainBranchId, enquiry_code: `ENQ-${randomUUID().slice(0, 8)}`,
      student_name: 'Event Disabled', phone: '+919876543206', source: 'website', assigned_member_id: null, status: 'new',
    }).select('id').single().throwOnError();
    await processOutbox('enquiry.created', a.instituteId, enq2.data.id);
    expect(await getEnquiryRecipients(a.instituteId, enq2.data.id)).toHaveLength(0);

    // Re-enable event, disable enquiry category globally -> zero notices.
    await request(app).patch(`${a.base}/communication/settings`).set(a.headers)
      .send({
        expected_version: 1,
        categories: { enquiry: false },
        events: { 'enquiry.created': { enabled: true, recipients: ['member'], channels: ['in_app'] } },
      }).expect(200);
    const enq3 = await db.from('student_enquiries').insert({
      institute_id: a.instituteId, branch_id: a.mainBranchId, enquiry_code: `ENQ-${randomUUID().slice(0, 8)}`,
      student_name: 'Category Disabled', phone: '+919876543207', source: 'website', assigned_member_id: null, status: 'new',
    }).select('id').single().throwOnError();
    await processOutbox('enquiry.created', a.instituteId, enq3.data.id);
    expect(await getEnquiryRecipients(a.instituteId, enq3.data.id)).toHaveLength(0);
  });
});
