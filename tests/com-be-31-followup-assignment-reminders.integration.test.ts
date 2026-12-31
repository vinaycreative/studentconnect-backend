import { randomInt, randomUUID } from 'node:crypto';
import argon2 from 'argon2';
import request from 'supertest';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { adminDb } from '../src/config/db.js';
import { type ActivationNotice, createAuthService } from '../src/modules/auth/institute/index.js';
import { registerAssignmentDeadlineReminderHandler } from '../src/modules/communication/reminders/assignment-deadline-reminders.js';
import { registerEnquiryFollowupReminderHandler } from '../src/modules/communication/reminders/enquiry-followup-reminders.js';
import {
  ReminderHandlerRegistry,
  type DomainReminderHandler,
} from '../src/modules/communication/scheduler/reminder-registry.js';
import { CommunicationScheduler } from '../src/modules/communication/scheduler/scheduler.js';
import { evaluateCommunicationEligibility } from '../src/modules/communication/settings/eligibility.service.js';
import { createInstitutesRouter } from '../src/modules/institutes/index.js';
import { describeLive } from './helpers/live-supabase.js';
import { getRegistrationRefs } from './helpers/registration.js';

describeLive('COM-BE-31 enquiry follow-up & assignment deadline reminders', () => {
  const notices: ActivationNotice[] = [];
  const auth = createAuthService({ sendActivation: (n) => { notices.push(n); } });
  const app = createApp({ institutesRouter: createInstitutesRouter({ auth, rateLimitEnabled: false }) });
  const bearer = (token: string) => ({ Authorization: `Bearer ${token}` });
  const createdInstitutes: string[] = [];

  async function createOwnerInstitute(timezone = 'Asia/Kolkata') {
    const email = `combe31-${randomUUID()}@example.test`;
    await request(app).post('/v1/institutes/register').send({
      first_name: 'Followup', last_name: 'Owner', email,
      phone: `+919${randomInt(100000000, 999999999)}`,
      institute_name: `Followup Inst ${randomUUID().slice(0, 8)}`,
      city: 'Pune', state: 'MH',
    }).expect(201);
    const refs = await getRegistrationRefs(email);
    createdInstitutes.push(refs.instituteId);
    await adminDb().from('institutes').update({ timezone }).eq('id', refs.instituteId).throwOnError();
    const activation = await request(app).post('/v1/institutes/activate')
      .send({ token: notices.find((n) => n.authId === refs.authId)!.token, password: 'OwnerPassword123!' }).expect(200);
    const token = activation.body.data.access_token as string;
    return { ...refs, email, token, headers: bearer(token), base: `/v1/institutes/${refs.instituteId}` };
  }

  async function createStaffMember(instituteId: string, branchId: string, opts?: { roleKey?: string; status?: 'active' | 'inactive' }) {
    const db = adminDb();
    const email = `combe31-staff-${randomUUID()}@example.test`;
    const authRow = (await db.from('institute_auth').insert({
      email, password_hash: await argon2.hash('StaffPass123!'),
      status: 'active', email_verified_at: new Date().toISOString(),
    }).select('id').single().throwOnError()).data;
    const member = (await db.from('institute_members').insert({
      institute_id: instituteId, auth_id: authRow.id,
      first_name: 'Staff', last_name: 'Member',
      branch_access_type: 'selected', status: 'active',
    }).select('id').single().throwOnError()).data;
    await db.from('institute_member_branches').insert({
      institute_id: instituteId, member_id: member.id, branch_id: branchId,
    }).throwOnError();
    const { data: role } = await db.from('institute_roles').select('id')
      .eq('institute_id', instituteId).eq('system_key', opts?.roleKey ?? 'counselor').single().throwOnError();
    await db.from('institute_member_roles').insert({
      institute_id: instituteId, member_id: member.id, role_id: role.id,
    }).throwOnError();
    if (opts?.status === 'inactive') {
      await db.from('institute_members').update({ status: 'inactive' }).eq('id', member.id).throwOnError();
    }
    return { memberId: member.id, authId: authRow.id };
  }

  async function createStudentWithEnrollment(instituteId: string, branchId: string, courseId: string, ownerMemberId: string, batchId?: string) {
    const db = adminDb();
    const code = `SC${randomUUID().replaceAll('-', '').slice(0, 12)}`;
    const account = (await db.from('student_auth').insert({
      login_code: code, status: 'active', password_hash: await argon2.hash('StudentPass123!'),
      email: `${code.toLowerCase()}@example.test`, email_verified_at: new Date().toISOString(),
    }).select('id').single().throwOnError()).data;
    const student = (await db.from('students').insert({
      auth_id: account.id, institute_id: instituteId, first_name: 'Meera',
      student_code: code, status: 'active', email: `${code.toLowerCase()}@example.test`,
      guardian_details: [{ name: 'Parent', relationship: 'mother', phone: '+919888877771', is_primary: true }] as never,
    }).select('id').single().throwOnError()).data;
    const enrollment = (await db.from('student_enrollments').insert({
      institute_id: instituteId, student_id: student.id, course_id: courseId, branch_id: branchId,
      enrollment_code: `E-${randomUUID().slice(0, 6)}`, status: 'active', admitted_by: ownerMemberId, idempotency_key: randomUUID(),
    }).select('id').single().throwOnError()).data;
    if (batchId) {
      await db.from('student_batch_assignments').insert({
        institute_id: instituteId, enrollment_id: enrollment.id, batch_id: batchId,
        start_date: '2026-01-01', assigned_by: ownerMemberId,
      }).throwOnError();
    }
    return { studentId: student.id, enrollmentId: enrollment.id };
  }

  async function createScopedScheduler(instituteIds: string[], opts?: { holdForMutation?: boolean }) {
    const inner = new ReminderHandlerRegistry();
    registerEnquiryFollowupReminderHandler(inner);
    registerAssignmentDeadlineReminderHandler(inner);
    const scoped = new ReminderHandlerRegistry();
    const allow = new Set(instituteIds);
    for (const cat of inner.listCategories()) {
      const h = inner.get(cat)!;
      const wrapped: DomainReminderHandler = {
        category: h.category,
        listDueResources: async (input) => (await h.listDueResources({ ...input, limit: 200 }))
          .filter((r) => allow.has(r.instituteId)),
        revalidate: (input) => h.revalidate(input),
        ...(h.recordOccurrence ? {
          recordOccurrence: async (input) => {
            const recorded = await h.recordOccurrence!(input);
            if (recorded && opts?.holdForMutation) {
              await adminDb().from('shared_outbox_events')
                .update({ available_at: new Date(Date.now() + 600_000).toISOString() })
                .eq('institute_id', input.occurrence.instituteId)
                .eq('aggregate_id', input.occurrence.resourceId)
                .eq('status', 'pending');
            }
            return recorded;
          },
        } : {}),
      };
      scoped.register(wrapped);
    }
    return new CommunicationScheduler(
      { enabled: true, intervalMs: 60_000, batchSize: 200, leaseSeconds: 60 },
      scoped,
      () => new Date(),
    );
  }

  async function runReminderEvent(
    eventType: 'enquiry.follow_up_due' | 'academic.assignment_approaching',
    instituteId: string,
    aggregateId: string,
    forceReprocess = false,
  ) {
    const db = adminDb();
    const { data: ev, error } = await db.from('shared_outbox_events')
      .select('id,status,fencing_token')
      .eq('institute_id', instituteId)
      .eq('event_type', eventType)
      .eq('aggregate_id', aggregateId)
      .order('created_at', { ascending: false })
      .limit(1)
      .single();
    if (error || !ev) throw new Error(`Missing ${eventType} for ${aggregateId}`);
    if (!forceReprocess && ev.status === 'processed') return ev;

    const workerId = `combe31-w-${randomUUID()}`;
    const token = ev.fencing_token + 1;
    const { data: claimed, error: lockErr } = await db.from('shared_outbox_events').update({
      status: 'processing', processed_at: null, locked_by: workerId,
      locked_until: new Date(Date.now() + 60_000).toISOString(), fencing_token: token,
    }).eq('id', ev.id).select('id').maybeSingle();
    if (lockErr) throw lockErr;
    if (!claimed) {
      if (!forceReprocess) return ev;
      throw new Error(`Failed to claim ${ev.id}`);
    }
    const rpc = eventType === 'enquiry.follow_up_due'
      ? 'service_handle_student_lifecycle_notification'
      : 'service_handle_academic_communication_event';
    const { data, error: rpcErr } = await db.rpc(rpc, {
      p_event_id: ev.id, p_worker_id: workerId, p_fencing_token: token,
    });
    if (rpcErr) throw rpcErr;
    expect(data).toBe(true);
    return ev;
  }

  let a: Awaited<ReturnType<typeof createOwnerInstitute>>;
  let b: Awaited<ReturnType<typeof createOwnerInstitute>>;
  let counselor: { memberId: string; authId: string };
  let inactiveStaff: { memberId: string; authId: string };
  let courseId: string;
  let subjectId: string;
  let sessionId: string;
  let batchId: string;

  beforeAll(async () => {
    a = await createOwnerInstitute('Asia/Kolkata');
    b = await createOwnerInstitute('Asia/Kolkata');
    const db = adminDb();
    counselor = await createStaffMember(a.instituteId, a.mainBranchId, { roleKey: 'counselor' });
    inactiveStaff = await createStaffMember(a.instituteId, a.mainBranchId, { roleKey: 'counselor', status: 'inactive' });
    courseId = (await db.from('academic_courses').insert({
      institute_id: a.instituteId, code: `C${randomUUID().slice(0, 6)}`, name: 'Physics Course', base_fee: 5000,
    }).select('id').single().throwOnError()).data.id;
    subjectId = (await db.from('academic_subjects').insert({
      institute_id: a.instituteId, code: `S${randomUUID().slice(0, 6)}`, name: 'Physics',
    }).select('id').single().throwOnError()).data.id;
    await db.from('academic_course_subjects').insert({
      institute_id: a.instituteId, course_id: courseId, subject_id: subjectId,
    }).throwOnError();
    sessionId = (await db.from('academic_sessions').insert({
      institute_id: a.instituteId, name: '2026-27', start_date: '2026-01-01', end_date: '2027-03-31', status: 'active',
    }).select('id').single().throwOnError()).data.id;
    batchId = (await db.from('academic_batches').insert({
      institute_id: a.instituteId, branch_id: a.mainBranchId, course_id: courseId, session_id: sessionId,
      code: `BA-${randomUUID().slice(0, 5)}`, name: 'Batch A', status: 'active', start_date: '2026-01-01',
    }).select('id').single().throwOnError()).data.id;
    const [{ data: sub }, { data: asgnFeat }, { data: platformActor }] = await Promise.all([
      db.from('platform_subscriptions').select('id').eq('owner_auth_id', a.authId).in('status', ['trial', 'active']).single().throwOnError(),
      db.from('platform_features').select('id').eq('key', 'assignments.limit').single().throwOnError(),
      db.from('platform_auth').insert({
        email: `combe31-admin-${randomUUID()}@example.test`,
        password_hash: 'unused-hash',
        first_name: 'COM-BE-31 Fixture',
        email_verified_at: new Date().toISOString(),
        mfa_secret_encrypted: 'unused-mfa',
        mfa_enabled_at: new Date().toISOString(),
        status: 'active',
      }).select('id').single().throwOnError(),
    ]);
    await db.from('platform_subscription_overrides').insert({
      owner_auth_id: a.authId, subscription_id: sub.id, feature_id: asgnFeat.id,
      is_enabled: true, limit_value: 20, reason: 'COM-BE-31 multi-assignment reminder fixture', created_by: platformActor.id,
    }).throwOnError();
  }, 30000);

  afterAll(async () => {
    if (createdInstitutes.length) {
      await adminDb().from('institutes').update({ status: 'deactivated' }).in('id', createdInstitutes);
    }
  });

  it('discovers and dispatches enquiry follow-up reminders with fallback, deduplication, and no historical floods', async () => {
    const db = adminDb();
    expect((await db.from('communication_settings').select('institute_id').eq('institute_id', a.instituteId).maybeSingle()).data).toBeNull();

    const makeEnq = async (name: string, status = 'follow_up', assignedMemberId: string | null = counselor.memberId) => (
      await db.from('student_enquiries').insert({
        institute_id: a.instituteId, branch_id: a.mainBranchId, enquiry_code: `ENQ-${randomUUID().slice(0, 8)}`,
        student_name: name, phone: `+919${randomInt(100000000, 999999999)}`, source: 'walk_in',
        assigned_member_id: assignedMemberId, status,
        ...(status === 'lost' ? { lost_reason: 'Not interested' } : {}),
      }).select('id').single().throwOnError()
    ).data.id;

    const enqDue = await makeEnq('Riya Sharma');
    const enqFallback = await makeEnq('Vikram Fallback', 'follow_up', a.ownerMemberId);
    const enqLost = await makeEnq('Lost Lead', 'lost');
    const now = Date.now();

    const addFu = async (enquiryId: string, memberId: string, at: Date, status = 'pending') => (
      await db.from('student_enquiry_followups').insert({
        institute_id: a.instituteId, enquiry_id: enquiryId, member_id: memberId,
        interaction_type: 'call', followup_at: at.toISOString(), status,
        ...(status === 'completed' ? { completed_at: new Date().toISOString() } : {}),
      }).select('id').single().throwOnError()
    ).data.id;

    const fuDue = await addFu(enqDue, counselor.memberId, new Date(now - 5 * 60_000));
    const fuFallback = await addFu(enqFallback, inactiveStaff.memberId, new Date(now - 5 * 60_000));
    const fuFuture = await addFu(enqDue, counselor.memberId, new Date(now + 2 * 3_600_000));
    const fuHistorical = await addFu(enqDue, counselor.memberId, new Date(now - 72 * 3_600_000));
    const fuCompleted = await addFu(enqDue, counselor.memberId, new Date(now - 5 * 60_000), 'completed');
    const fuCancelled = await addFu(enqDue, counselor.memberId, new Date(now - 5 * 60_000), 'cancelled');
    const fuLost = await addFu(enqLost, counselor.memberId, new Date(now - 5 * 60_000));

    const sched = await createScopedScheduler([a.instituteId]);
    await sched.runTick();

    // Non-eligible follow-ups must have zero occurrences.
    const skipped = await db.from('communication_reminder_occurrences').select('resource_id')
      .eq('institute_id', a.instituteId)
      .in('resource_id', [fuFuture, fuHistorical, fuCompleted, fuCancelled, fuLost]).throwOnError();
    expect(skipped.data).toHaveLength(0);

    await runReminderEvent('enquiry.follow_up_due', a.instituteId, fuDue);
    await runReminderEvent('enquiry.follow_up_due', a.instituteId, fuDue, true); // idempotency
    await runReminderEvent('enquiry.follow_up_due', a.instituteId, fuFallback);

    // fuDue -> ONLY counselor notified, canonical action_data { resource_type: 'enquiry', resource_id: enqDue }
    const dueNotices = await db.from('institute_notifications').select('member_id,notification_type,title,message,action_data')
      .eq('institute_id', a.instituteId).eq('notification_type', 'enquiry_follow_up_due')
      .contains('action_data', { resource_id: enqDue }).throwOnError();
    expect(dueNotices.data).toHaveLength(1);
    expect(dueNotices.data[0]!.member_id).toBe(counselor.memberId);
    expect(dueNotices.data[0]!.title).toBe('Follow-up due: Riya Sharma');
    expect(dueNotices.data[0]!.message).toContain('Riya Sharma');
    expect(dueNotices.data[0]!.action_data).toEqual({ resource_type: 'enquiry', resource_id: enqDue, action: 'view' });

    // fuFallback (inactive member_id) -> falls back to active assigned owner!
    const fallbackNotices = await db.from('institute_notifications').select('member_id')
      .eq('institute_id', a.instituteId).eq('notification_type', 'enquiry_follow_up_due')
      .contains('action_data', { resource_id: enqFallback }).throwOnError();
    expect(fallbackNotices.data.map((n) => n.member_id)).toEqual([a.ownerMemberId]);

    // Verify member inbox API returns valid canonical action data.
    const inbox = await request(app).get(`${a.base}/notifications`).set(a.headers).expect(200);
    expect(inbox.body.data.notifications.some((n: { notification_type: string; action_data: { resource_type: string; resource_id: string } }) =>
      n.notification_type === 'enquiry_follow_up_due'
      && n.action_data?.resource_type === 'enquiry'
      && n.action_data?.resource_id === enqFallback)).toBe(true);

    // Both occurrences reached terminal 'dispatched' status.
    const occs = await db.from('communication_reminder_occurrences').select('status,reason_code')
      .eq('institute_id', a.instituteId).in('resource_id', [fuDue, fuFallback]).throwOnError();
    expect(occs.data).toEqual([
      { status: 'dispatched', reason_code: 'DISPATCHED_IN_APP' },
      { status: 'dispatched', reason_code: 'DISPATCHED_IN_APP' },
    ]);

    // Quiet hours do not defer in-app follow-up reminders.
    const quiet = await evaluateCommunicationEligibility({
      institute_id: a.instituteId, recipient_id: counselor.memberId, recipient_type: 'member',
      channel: 'in_app', purpose: { reminder: 'enquiry_follow_up' },
    }, new Date('2026-01-01T17:00:00Z')); // 22:30 IST
    expect(quiet).toEqual({ status: 'eligible', reason: 'ELIGIBLE' });

    // Re-run scheduler -> zero duplicate occurrences.
    const tick2 = await sched.runTick();
    expect(tick2.remindersRecorded).toBe(0);
  });

  it('revalidates and suppresses completed, cancelled, rescheduled, converted, and opted-out follow-ups', async () => {
    const db = adminDb();
    const stuConv = await createStudentWithEnrollment(a.instituteId, a.mainBranchId, courseId, a.ownerMemberId);
    const makeEnq = async () => (
      await db.from('student_enquiries').insert({
        institute_id: a.instituteId, branch_id: a.mainBranchId, enquiry_code: `ENQ-${randomUUID().slice(0, 8)}`,
        student_name: 'Reval Lead', phone: `+919${randomInt(100000000, 999999999)}`, source: 'walk_in',
        assigned_member_id: counselor.memberId, status: 'follow_up',
      }).select('id').single().throwOnError()
    ).data.id;
    const enqMain = await makeEnq();
    const enqConvert = await makeEnq();
    const enqOptOut = await makeEnq();

    const optOutStaff = await createStaffMember(a.instituteId, a.mainBranchId, { roleKey: 'counselor' });
    await db.from('institute_members').update({
      notification_preferences: { communication_v1: { version: 1, updated_at: new Date().toISOString(), channels: {}, categories: { enquiry: false } } },
    }).eq('id', optOutStaff.memberId).throwOnError();

    const at = new Date(Date.now() - 2 * 60_000).toISOString();
    const addFu = async (enqId: string, memberId: string) => (
      await db.from('student_enquiry_followups').insert({
        institute_id: a.instituteId, enquiry_id: enqId, member_id: memberId,
        interaction_type: 'call', followup_at: at, status: 'pending',
      }).select('id').single().throwOnError()
    ).data.id;

    const fuComp = await addFu(enqMain, counselor.memberId);
    const fuCanc = await addFu(enqMain, counselor.memberId);
    const fuResched = await addFu(enqMain, counselor.memberId);
    const fuConv = await addFu(enqConvert, counselor.memberId);
    const fuOpt = await addFu(enqOptOut, optOutStaff.memberId);

    const sched = await createScopedScheduler([a.instituteId], { holdForMutation: true });
    await sched.runTick();

    await db.from('student_enquiry_followups').update({ status: 'completed', completed_at: new Date().toISOString() }).eq('id', fuComp).throwOnError();
    await db.from('student_enquiry_followups').update({ status: 'cancelled' }).eq('id', fuCanc).throwOnError();
    await db.from('student_enquiry_followups').update({ followup_at: new Date(Date.now() + 86_400_000).toISOString() }).eq('id', fuResched).throwOnError();
    await db.from('student_enquiries').update({
      status: 'converted', converted_at: new Date().toISOString(), student_id: stuConv.studentId,
    }).eq('id', enqConvert).throwOnError();

    const cases: Array<[string, string]> = [
      [fuComp, 'FOLLOWUP_COMPLETED'],
      [fuCanc, 'FOLLOWUP_CANCELLED'],
      [fuResched, 'FOLLOWUP_RESCHEDULED'],
      [fuConv, 'ENQUIRY_CONVERTED'],
      [fuOpt, 'PREFERENCE_DISABLED'],
    ];
    for (const [id, reason] of cases) {
      await runReminderEvent('enquiry.follow_up_due', a.instituteId, id);
      expect((await db.from('communication_reminder_occurrences').select('status,reason_code')
        .eq('institute_id', a.instituteId).eq('resource_id', id).single().throwOnError()).data)
        .toEqual({ status: 'suppressed', reason_code: reason });
    }
  });

  it('discovers, dispatches, and revalidates assignment deadline reminders respecting submissions and custom offsets', async () => {
    const db = adminDb();
    const stuPending = await createStudentWithEnrollment(a.instituteId, a.mainBranchId, courseId, a.ownerMemberId, batchId);
    const stuReturned = await createStudentWithEnrollment(a.instituteId, a.mainBranchId, courseId, a.ownerMemberId, batchId);
    const stuSubmitted = await createStudentWithEnrollment(a.instituteId, a.mainBranchId, courseId, a.ownerMemberId, batchId);
    const stuOptOut = await createStudentWithEnrollment(a.instituteId, a.mainBranchId, courseId, a.ownerMemberId, batchId);
    const stuUnrelated = await createStudentWithEnrollment(a.instituteId, a.mainBranchId, courseId, a.ownerMemberId);

    await db.from('students').update({
      notification_preferences: { communication_v1: { version: 1, updated_at: new Date().toISOString(), channels: {}, categories: { academic: false } } },
    }).eq('id', stuOptOut.studentId).throwOnError();

    const makeAsgn = async (title: string, status: string, dueAt: Date | null, targetBatch = true) => {
      const id = (await db.from('academic_assignments').insert({
        institute_id: a.instituteId, subject_id: subjectId, title, submission_mode: 'online',
        status, due_at: dueAt ? dueAt.toISOString() : null, created_by: a.ownerMemberId,
        ...(status !== 'draft' && status !== 'cancelled' ? { published_at: new Date().toISOString() } : {}),
      }).select('id').single().throwOnError()).data.id;
      if (targetBatch) {
        await db.from('academic_assignment_targets').insert({
          institute_id: a.instituteId, assignment_id: id, batch_id: batchId,
        }).throwOnError();
      }
      return id;
    };

    const now = Date.now();
    const asgnDue = await makeAsgn('Optics Worksheet', 'published', new Date(now + 20 * 3_600_000));
    const asgnDraft = await makeAsgn('Draft Work', 'draft', new Date(now + 20 * 3_600_000));
    const asgnClosed = await makeAsgn('Closed Work', 'closed', new Date(now + 20 * 3_600_000));
    const asgnCancelled = await makeAsgn('Cancelled Work', 'cancelled', new Date(now + 20 * 3_600_000));
    const asgnNoDue = await makeAsgn('No Deadline', 'published', null);
    const asgnPast = await makeAsgn('Past Deadline', 'published', new Date(now - 3_600_000));
    const asgnFar = await makeAsgn('Far Deadline', 'published', new Date(now + 48 * 3_600_000));

    // Seed submission states on asgnDue: submitted (excluded), returned (resubmission allowed -> included).
    await db.from('academic_student_assignment_submissions').insert([
      {
        institute_id: a.instituteId, assignment_id: asgnDue, enrollment_id: stuSubmitted.enrollmentId,
        submission_text: 'Done', submission_type: 'online', status: 'submitted',
      },
      {
        institute_id: a.instituteId, assignment_id: asgnDue, enrollment_id: stuReturned.enrollmentId,
        submission_text: 'Revise Q2', submission_type: 'online', status: 'returned',
        evaluated_by: a.ownerMemberId, evaluated_at: new Date().toISOString(),
      },
    ]).throwOnError();

    const sched = await createScopedScheduler([a.instituteId]);
    await sched.runTick();

    const skipped = await db.from('communication_reminder_occurrences').select('resource_id')
      .eq('institute_id', a.instituteId)
      .in('resource_id', [asgnDraft, asgnClosed, asgnCancelled, asgnNoDue, asgnPast, asgnFar]).throwOnError();
    expect(skipped.data).toHaveLength(0);

    await runReminderEvent('academic.assignment_approaching', a.instituteId, asgnDue);
    await runReminderEvent('academic.assignment_approaching', a.instituteId, asgnDue, true);

    const notices = await db.from('institute_notifications').select('student_id,member_id,title,message,action_data')
      .eq('institute_id', a.instituteId).eq('notification_type', 'assignment_deadline_reminder')
      .contains('action_data', { resource_id: asgnDue }).throwOnError();
    const recipients = notices.data.map((n) => n.student_id).sort();
    expect(recipients).toEqual([stuPending.studentId, stuReturned.studentId].sort());
    expect(recipients).not.toContain(stuSubmitted.studentId);
    expect(recipients).not.toContain(stuUnrelated.studentId);
    expect(recipients).not.toContain(stuOptOut.studentId);
    expect(notices.data.every((n) => n.member_id === null)).toBe(true);
    expect(notices.data[0]!.title).toBe('Assignment due tomorrow');
    expect(notices.data[0]!.message).toContain('Optics Worksheet');
    expect(notices.data[0]!.message).toContain('Physics');
    expect(notices.data[0]!.message).toContain('Asia/Kolkata');

    expect((await db.from('communication_reminder_occurrences').select('status,reason_code')
      .eq('institute_id', a.instituteId).eq('resource_id', asgnDue).single().throwOnError()).data)
      .toEqual({ status: 'dispatched', reason_code: 'DISPATCHED_IN_APP' });

    // Revalidation after queueing: ALL_SUBMITTED, deadline changed, cancelled, closed.
    const stuSolo = await createStudentWithEnrollment(a.instituteId, a.mainBranchId, courseId, a.ownerMemberId);
    const makeSolo = async (title: string) => {
      const id = await makeAsgn(title, 'published', new Date(now + 18 * 3_600_000), false);
      await db.from('academic_assignment_targets').insert({
        institute_id: a.instituteId, assignment_id: id, enrollment_id: stuSolo.enrollmentId,
      }).throwOnError();
      return id;
    };
    const asgnAllSub = await makeSolo('Solo Submit');
    const asgnMoved = await makeSolo('Solo Moved');
    const asgnCancelAfter = await makeSolo('Solo Cancel');
    const asgnCloseAfter = await makeSolo('Solo Close');

    const held = await createScopedScheduler([a.instituteId], { holdForMutation: true });
    await held.runTick();

    await db.from('academic_student_assignment_submissions').insert({
      institute_id: a.instituteId, assignment_id: asgnAllSub, enrollment_id: stuSolo.enrollmentId,
      submission_text: 'Submitted after queueing', submission_type: 'online', status: 'submitted',
    }).throwOnError();
    await db.from('academic_assignments').update({ due_at: new Date(now + 36 * 3_600_000).toISOString() }).eq('id', asgnMoved).throwOnError();
    await db.from('academic_assignments').update({ status: 'cancelled' }).eq('id', asgnCancelAfter).throwOnError();
    await db.from('academic_assignments').update({ status: 'closed' }).eq('id', asgnCloseAfter).throwOnError();

    const expected: Array<[string, string]> = [
      [asgnAllSub, 'ALL_SUBMITTED'],
      [asgnMoved, 'ASSIGNMENT_DEADLINE_CHANGED'],
      [asgnCancelAfter, 'ASSIGNMENT_NOT_PUBLISHED'],
      [asgnCloseAfter, 'ASSIGNMENT_NOT_PUBLISHED'],
    ];
    for (const [id, reason] of expected) {
      await runReminderEvent('academic.assignment_approaching', a.instituteId, id);
      expect((await db.from('communication_reminder_occurrences').select('status,reason_code')
        .eq('institute_id', a.instituteId).eq('resource_id', id).single().throwOnError()).data)
        .toEqual({ status: 'suppressed', reason_code: reason });
    }

    // Custom offset 48h must NOT hardcode "tomorrow" in notification title; disable enquiry_follow_up.
    await request(app).put(`${a.base}/communication/reminders`).set(a.headers).send({
      expected_version: 0,
      reminders: {
        assignment_deadline: { enabled: true, recipients: ['student'], channels: ['in_app'], hours_before: [48] },
        enquiry_follow_up: { enabled: false, recipients: ['member'], channels: ['in_app'], at_due: true },
      },
    }).expect(200);
    const asgn48 = await makeAsgn('48h Essay', 'published', new Date(now + 40 * 3_600_000), false);
    await db.from('academic_assignment_targets').insert({
      institute_id: a.instituteId, assignment_id: asgn48, enrollment_id: stuSolo.enrollmentId,
    }).throwOnError();
    await sched.runTick();
    await runReminderEvent('academic.assignment_approaching', a.instituteId, asgn48);
    const customNotice = await db.from('institute_notifications').select('title')
      .eq('institute_id', a.instituteId).eq('notification_type', 'assignment_deadline_reminder')
      .contains('action_data', { resource_id: asgn48 }).single().throwOnError();
    expect(customNotice.data.title).toBe('Assignment deadline reminder');

    // Quiet hours exemption, zero credits, tenant isolation.
    expect(await evaluateCommunicationEligibility({
      institute_id: a.instituteId, recipient_id: stuPending.studentId, recipient_type: 'student',
      channel: 'in_app', purpose: { reminder: 'assignment_deadline' },
    }, new Date('2026-01-01T17:00:00Z'))).toEqual({ status: 'eligible', reason: 'ELIGIBLE' });
    expect((await db.from('communication_credit_ledger').select('id').eq('institute_id', a.instituteId).throwOnError()).data).toHaveLength(0);
    expect((await db.from('institute_notifications').select('id').eq('institute_id', b.instituteId).throwOnError()).data).toHaveLength(0);
  });
});
