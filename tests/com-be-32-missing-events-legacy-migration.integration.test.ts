import { randomInt, randomUUID } from 'node:crypto';
import argon2 from 'argon2';
import request from 'supertest';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { adminDb } from '../src/config/db.js';
import { type ActivationNotice, createAuthService } from '../src/modules/auth/institute/index.js';
import { resolveBusinessEventRecipients } from '../src/modules/communication/recipients/event-recipients.service.js';
import { createInstitutesRouter } from '../src/modules/institutes/index.js';
import { describeLive } from './helpers/live-supabase.js';
import { getRegistrationRefs } from './helpers/registration.js';

describeLive('COM-BE-32 missing business events & legacy notification migration', () => {
  const notices: ActivationNotice[] = [];
  const auth = createAuthService({ sendActivation: (n) => { notices.push(n); } });
  const app = createApp({ institutesRouter: createInstitutesRouter({ auth, rateLimitEnabled: false }) });
  const bearer = (token: string) => ({ Authorization: `Bearer ${token}` });
  const createdInstitutes: string[] = [];

  async function createOwnerInstitute() {
    const email = `combe32-${randomUUID()}@example.test`;
    await request(app).post('/v1/institutes/register').send({
      first_name: 'Legacy', last_name: 'Owner', email,
      phone: `+919${randomInt(100000000, 999999999)}`,
      institute_name: `Legacy Inst ${randomUUID().slice(0, 8)}`,
      city: 'Pune', state: 'MH',
    }).expect(201);
    const refs = await getRegistrationRefs(email);
    createdInstitutes.push(refs.instituteId);
    const activation = await request(app).post('/v1/institutes/activate')
      .send({ token: notices.find((n) => n.authId === refs.authId)!.token, password: 'OwnerPassword123!' }).expect(200);
    const token = activation.body.data.access_token as string;
    return { ...refs, email, token, headers: bearer(token), base: `/v1/institutes/${refs.instituteId}` };
  }

  async function createStudent(instituteId: string, branchId: string, courseId: string, ownerMemberId: string, batchId?: string, opts?: { withGuardian?: boolean }) {
    const db = adminDb();
    const code = `SC${randomUUID().replaceAll('-', '').slice(0, 12)}`;
    const account = (await db.from('student_auth').insert({
      login_code: code, status: 'active', password_hash: await argon2.hash('StudentPass123!'),
      email: `${code.toLowerCase()}@example.test`, email_verified_at: new Date().toISOString(),
    }).select('id').single().throwOnError()).data;
    const student = (await db.from('students').insert({
      auth_id: account.id, institute_id: instituteId, first_name: 'Kiran',
      student_code: code, status: 'active', email: `${code.toLowerCase()}@example.test`,
      guardian_details: (opts?.withGuardian ? [{ name: 'Guardian', relationship: 'father', phone: '+919888877772', is_primary: true }] : []) as never,
    }).select('id').single().throwOnError()).data;
    const enrollment = (await db.from('student_enrollments').insert({
      institute_id: instituteId, student_id: student.id, course_id: courseId, branch_id: branchId,
      enrollment_code: `E-${randomUUID().slice(0, 6)}`, status: 'active',
      admission_date: '2026-01-01', admitted_by: ownerMemberId, idempotency_key: randomUUID(),
    }).select('id').single().throwOnError()).data;
    let batchAssignmentId: string | null = null;
    if (batchId) {
      batchAssignmentId = (await db.from('student_batch_assignments').insert({
        institute_id: instituteId, enrollment_id: enrollment.id, batch_id: batchId,
        start_date: '2026-01-01', assigned_by: ownerMemberId,
      }).select('id').single().throwOnError()).data.id;
    }
    return { studentId: student.id, enrollmentId: enrollment.id, batchAssignmentId };
  }

  async function createProfessor(instituteId: string, branchId: string) {
    const db = adminDb();
    const authRow = (await db.from('institute_auth').insert({
      email: `combe32-prof-${randomUUID()}@example.test`, password_hash: await argon2.hash('ProfPass123!'),
      status: 'active', email_verified_at: new Date().toISOString(),
    }).select('id').single().throwOnError()).data;
    const member = (await db.from('institute_members').insert({
      institute_id: instituteId, auth_id: authRow.id, first_name: 'Prof', last_name: 'One',
      branch_access_type: 'selected', status: 'active',
    }).select('id').single().throwOnError()).data;
    await db.from('institute_member_branches').insert({
      institute_id: instituteId, member_id: member.id, branch_id: branchId,
    }).throwOnError();
    const prof = (await db.from('institute_professors').insert({
      institute_id: instituteId, member_id: member.id, professor_code: `PR-${randomUUID().slice(0, 6)}`, status: 'active',
    }).select('id').single().throwOnError()).data;
    return { memberId: member.id, professorId: prof.id };
  }

  async function runOutbox(
    eventType: string,
    instituteId: string,
    aggregateId: string,
    rpc: 'service_handle_fee_communication_event' | 'service_handle_academic_communication_event',
    opts?: { reasonCode?: string; forceReprocess?: boolean },
  ) {
    const db = adminDb();
    let query = db.from('shared_outbox_events')
      .select('id,status,fencing_token,payload')
      .eq('institute_id', instituteId)
      .eq('event_type', eventType)
      .eq('aggregate_id', aggregateId)
      .order('created_at', { ascending: false });
    if (opts?.reasonCode) {
      query = query.contains('payload', { reason_code: opts.reasonCode });
    }
    const { data: ev, error } = await query.limit(1).single();
    if (error || !ev) throw new Error(`Missing ${eventType} (${opts?.reasonCode ?? 'any'}) for ${aggregateId}`);
    if (!opts?.forceReprocess && ev.status === 'processed') return ev;

    const workerId = `combe32-w-${randomUUID()}`;
    const token = ev.fencing_token + 1;
    const { data: claimed, error: lockErr } = await db.from('shared_outbox_events').update({
      status: 'processing', processed_at: null, locked_by: workerId,
      locked_until: new Date(Date.now() + 60_000).toISOString(), fencing_token: token,
    }).eq('id', ev.id).select('id').maybeSingle();
    if (lockErr) throw lockErr;
    if (!claimed) {
      if (!opts?.forceReprocess) return ev;
      throw new Error(`Failed to claim ${ev.id}`);
    }
    const { data, error: rpcErr } = await db.rpc(rpc, {
      p_event_id: ev.id, p_worker_id: workerId, p_fencing_token: token,
    });
    if (rpcErr) throw rpcErr;
    expect(data).toBe(true);
    return ev;
  }

  let a: Awaited<ReturnType<typeof createOwnerInstitute>>;
  let b: Awaited<ReturnType<typeof createOwnerInstitute>>;
  let branchBId: string;
  let courseId: string;
  let sessionId: string;
  let batchMainId: string;
  let profMain: { memberId: string; professorId: string };
  let profB: { memberId: string; professorId: string };

  beforeAll(async () => {
    a = await createOwnerInstitute();
    b = await createOwnerInstitute();
    const db = adminDb();

    // Grant branch quota override so we can test branch-scope holiday changes.
    const { data: sub } = await db.from('platform_subscriptions').select('id').eq('owner_auth_id', a.authId).single().throwOnError();
    const { data: branchFeat } = await db.from('platform_features').select('id').eq('key', 'branches.limit').single().throwOnError();
    let platformActorId = (await db.from('platform_auth').select('id').limit(1).maybeSingle()).data?.id;
    if (!platformActorId) {
      platformActorId = (await db.from('platform_auth').insert({
        email: `combe32-admin-${randomUUID()}@example.test`,
        password_hash: await argon2.hash('Admin-password-123!'),
        first_name: 'COM-BE-32 Test Admin',
        email_verified_at: new Date().toISOString(),
        mfa_secret_encrypted: 'unused-mfa',
        mfa_enabled_at: new Date().toISOString(),
        status: 'active',
      }).select('id').single().throwOnError()).data.id;
    }
    await db.from('platform_subscription_overrides').insert({
      owner_auth_id: a.authId, subscription_id: sub.id, feature_id: branchFeat.id,
      is_enabled: true, limit_value: 5, reason: 'COM-BE-32 branch test', created_by: platformActorId,
    }).throwOnError();

    branchBId = (await db.from('institute_branches').insert({
      institute_id: a.instituteId, code: `BB-${randomUUID().slice(0, 5)}`, name: 'Branch B', status: 'active',
    }).select('id').single().throwOnError()).data.id;
    courseId = (await db.from('academic_courses').insert({
      institute_id: a.instituteId, code: `C${randomUUID().slice(0, 6)}`, name: 'Chemistry', base_fee: 4000,
    }).select('id').single().throwOnError()).data.id;
    sessionId = (await db.from('academic_sessions').insert({
      institute_id: a.instituteId, name: '2026-27', start_date: '2026-01-01', end_date: '2027-03-31', status: 'active',
    }).select('id').single().throwOnError()).data.id;
    batchMainId = (await db.from('academic_batches').insert({
      institute_id: a.instituteId, branch_id: a.mainBranchId, course_id: courseId, session_id: sessionId,
      code: `BM-${randomUUID().slice(0, 5)}`, name: 'Main Batch', status: 'active', start_date: '2026-01-01',
    }).select('id').single().throwOnError()).data.id;
    profMain = await createProfessor(a.instituteId, a.mainBranchId);
    profB = await createProfessor(a.instituteId, branchBId);
  }, 30000);

  afterAll(async () => {
    if (createdInstitutes.length) {
      await adminDb().from('institutes').update({ status: 'deactivated' }).in('id', createdInstitutes);
    }
  });

  it('migrates fee agreement availability and installment due-date changes through outbox with preference checks', async () => {
    const db = adminDb();
    // Institute A has NO communication_settings row -> default-enabled.
    expect((await db.from('communication_settings').select('institute_id').eq('institute_id', a.instituteId).maybeSingle()).data).toBeNull();

    const stu = await createStudent(a.instituteId, a.mainBranchId, courseId, a.ownerMemberId);
    const stuOptOut = await createStudent(a.instituteId, a.mainBranchId, courseId, a.ownerMemberId);
    await db.from('students').update({
      notification_preferences: { communication_v1: { version: 1, updated_at: new Date().toISOString(), channels: {}, categories: { fees: false } } },
    }).eq('id', stuOptOut.studentId).throwOnError();

    // 1. Fee agreement created -> NO synchronous direct notification; outbox event emitted instead!
    const agr = (await db.from('student_fee_agreements').insert({
      institute_id: a.instituteId, enrollment_id: stu.enrollmentId, base_amount: 4000,
      discount_amount: 0, scholarship_amount: 0, agreed_amount: 4000, currency: 'INR', agreed_by: a.ownerMemberId,
    }).select('id').single().throwOnError()).data.id;
    await runOutbox('fees.agreement_available', a.instituteId, agr, 'service_handle_fee_communication_event');
    await runOutbox('fees.agreement_available', a.instituteId, agr, 'service_handle_fee_communication_event', { forceReprocess: true });

    const agrNotices = await db.from('institute_notifications').select('notification_type,event_key,action_data')
      .eq('institute_id', a.instituteId).eq('student_id', stu.studentId).eq('notification_type', 'fee_agreement_available').throwOnError();
    expect(agrNotices.data).toHaveLength(1);
    expect(agrNotices.data[0]!.event_key).toBe(`fee_agreement:${agr}`);
    expect(agrNotices.data[0]!.action_data).toEqual({ resource_type: 'fee_agreement', resource_id: agr, action: 'view' });

    // Opted-out student receives NO fee_agreement_available notification (legacy trigger would have bypassed this!).
    const agrOptOut = (await db.from('student_fee_agreements').insert({
      institute_id: a.instituteId, enrollment_id: stuOptOut.enrollmentId, base_amount: 4000,
      discount_amount: 0, scholarship_amount: 0, agreed_amount: 4000, currency: 'INR', agreed_by: a.ownerMemberId,
    }).select('id').single().throwOnError()).data.id;
    await runOutbox('fees.agreement_available', a.instituteId, agrOptOut, 'service_handle_fee_communication_event');
    expect((await db.from('institute_notifications').select('id')
      .eq('institute_id', a.instituteId).eq('student_id', stuOptOut.studentId).eq('notification_type', 'fee_agreement_available').throwOnError()).data).toHaveLength(0);

    // 2. Installment due-date change emits outbox event; no-op update emits nothing.
    const inst = (await db.from('student_fee_installments').insert({
      institute_id: a.instituteId, fee_agreement_id: agr, installment_number: 1,
      name: 'Term 1', amount: 4000, due_date: '2026-12-30', created_by: a.ownerMemberId,
    }).select('id').single().throwOnError()).data.id;
    await db.from('student_fee_installments').update({ due_date: '2026-12-30' }).eq('id', inst).throwOnError();
    expect((await db.from('shared_outbox_events').select('id')
      .eq('institute_id', a.instituteId).eq('event_type', 'fees.installment_due_date_changed').eq('aggregate_id', inst).throwOnError()).data).toHaveLength(0);

    await db.from('student_fee_installments').update({ due_date: '2027-01-10' }).eq('id', inst).throwOnError();
    await runOutbox('fees.installment_due_date_changed', a.instituteId, inst, 'service_handle_fee_communication_event');
    await runOutbox('fees.installment_due_date_changed', a.instituteId, inst, 'service_handle_fee_communication_event', { forceReprocess: true });

    const dueNotices = await db.from('institute_notifications').select('message,event_key,action_data')
      .eq('institute_id', a.instituteId).eq('student_id', stu.studentId).eq('notification_type', 'installment_due_date_changed').throwOnError();
    expect(dueNotices.data).toHaveLength(1);
    expect(dueNotices.data[0]!.message).toContain('2027-01-10');
    expect(dueNotices.data[0]!.event_key).toBe(`installment_due:${inst}:2027-01-10`);
  });

  it('migrates ranking publication and reward status changes through outbox with preference checks', async () => {
    const db = adminDb();
    const stuRanked = await createStudent(a.instituteId, a.mainBranchId, courseId, a.ownerMemberId, batchMainId);
    const stuOptOut = await createStudent(a.instituteId, a.mainBranchId, courseId, a.ownerMemberId, batchMainId);
    await db.from('students').update({
      notification_preferences: { communication_v1: { version: 1, updated_at: new Date().toISOString(), channels: {}, categories: { exam: false } } },
    }).eq('id', stuOptOut.studentId).throwOnError();

    const exam = (await db.from('academic_exams').insert({
      institute_id: a.instituteId, exam_type: 'unit_test', name: 'Annual Chem',
      start_date: '2026-12-20', end_date: '2026-12-20', status: 'scheduled',
      scheduled_at: '2026-12-20T04:00:00Z', scheduled_by: a.ownerMemberId, created_by: a.ownerMemberId,
    }).select('id').single().throwOnError()).data.id;
    await db.from('academic_exams').update({
      status: 'completed', started_at: '2026-12-20T04:00:00Z', started_by: a.ownerMemberId,
      completed_at: '2026-12-20T06:00:00Z', completed_by: a.ownerMemberId,
      results_published_at: new Date().toISOString(), results_published_by: a.ownerMemberId,
    }).eq('id', exam).throwOnError();

    const ranking = (await db.from('academic_exam_rankings').insert({
      institute_id: a.instituteId, exam_id: exam, scope_type: 'batch', batch_id: batchMainId,
      version: 1, status: 'finalized', participant_count: 2, finalized_by: a.ownerMemberId, finalized_at: new Date().toISOString(),
    }).select('id').single().throwOnError()).data.id;

    const entries = (await db.from('academic_exam_ranking_entries').insert([
      {
        institute_id: a.instituteId, ranking_id: ranking, student_id: stuRanked.studentId,
        enrollment_id: stuRanked.enrollmentId, batch_assignment_id: stuRanked.batchAssignmentId!,
        batch_id: batchMainId, branch_id: a.mainBranchId, rank: 1, obtained_marks: 95, maximum_marks: 100, percentage: 95,
      },
      {
        institute_id: a.instituteId, ranking_id: ranking, student_id: stuOptOut.studentId,
        enrollment_id: stuOptOut.enrollmentId, batch_assignment_id: stuOptOut.batchAssignmentId!,
        batch_id: batchMainId, branch_id: a.mainBranchId, rank: 2, obtained_marks: 80, maximum_marks: 100, percentage: 80,
      },
    ]).select('id,student_id').throwOnError()).data;

    // One deduplicated ranking.published outbox event for the whole ranking!
    expect((await db.from('shared_outbox_events').select('id')
      .eq('institute_id', a.instituteId).eq('event_type', 'ranking.published').eq('aggregate_id', ranking).throwOnError()).data).toHaveLength(1);
    await runOutbox('ranking.published', a.instituteId, ranking, 'service_handle_academic_communication_event');
    await runOutbox('ranking.published', a.instituteId, ranking, 'service_handle_academic_communication_event', { forceReprocess: true });

    const rankNotices = await db.from('institute_notifications').select('student_id,event_key,action_data')
      .eq('institute_id', a.instituteId).eq('notification_type', 'ranking_published').throwOnError();
    expect(rankNotices.data).toHaveLength(1);
    expect(rankNotices.data[0]!.student_id).toBe(stuRanked.studentId);
    expect(rankNotices.data[0]!.event_key).toBe(`ranking_published:${ranking}:${stuRanked.studentId}`);
    expect(rankNotices.data[0]!.action_data).toEqual({ resource_type: 'academic_exam', resource_id: exam, action: 'view' });

    // Reward lifecycle: pending -> confirmed emits reward.status_changed; unpublished draft reward notifies nobody.
    const pubReward = (await db.from('academic_exam_rewards').insert({
      institute_id: a.instituteId, exam_id: exam, scope_type: 'batch', batch_id: batchMainId,
      rank_from: 1, rank_through: 1, name: 'Gold Medal', status: 'published',
      created_by: a.ownerMemberId, published_at: new Date().toISOString(),
    }).select('id').single().throwOnError()).data.id;
    const draftReward = (await db.from('academic_exam_rewards').insert({
      institute_id: a.instituteId, exam_id: exam, scope_type: 'batch', batch_id: batchMainId,
      rank_from: 2, rank_through: 2, name: 'Secret Draft', status: 'draft',
      created_by: a.ownerMemberId,
    }).select('id').single().throwOnError()).data.id;

    const entry1 = entries.find((e) => e.student_id === stuRanked.studentId)!.id;
    const entry2 = entries.find((e) => e.student_id === stuOptOut.studentId)!.id;

    const award1 = (await db.from('academic_exam_reward_awards').insert({
      institute_id: a.instituteId, reward_id: pubReward, ranking_id: ranking, ranking_entry_id: entry1, status: 'pending',
    }).select('id').single().throwOnError()).data.id;
    const awardDraft = (await db.from('academic_exam_reward_awards').insert({
      institute_id: a.instituteId, reward_id: draftReward, ranking_id: ranking, ranking_entry_id: entry2, status: 'pending',
    }).select('id').single().throwOnError()).data.id;

    await db.from('academic_exam_reward_awards').update({
      status: 'confirmed', confirmed_by: a.ownerMemberId, confirmed_at: new Date().toISOString(),
    }).eq('id', award1).throwOnError();
    await db.from('academic_exam_reward_awards').update({
      status: 'confirmed', confirmed_by: a.ownerMemberId, confirmed_at: new Date().toISOString(),
    }).eq('id', awardDraft).throwOnError();

    await runOutbox('reward.status_changed', a.instituteId, award1, 'service_handle_academic_communication_event');
    await runOutbox('reward.status_changed', a.instituteId, awardDraft, 'service_handle_academic_communication_event');

    const rewardNotices = await db.from('institute_notifications').select('student_id,title,event_key,action_data')
      .eq('institute_id', a.instituteId).eq('notification_type', 'reward_updated').throwOnError();
    expect(rewardNotices.data).toHaveLength(1);
    expect(rewardNotices.data[0]!.student_id).toBe(stuRanked.studentId);
    expect(rewardNotices.data[0]!.title).toBe('Gold Medal');
    expect(rewardNotices.data[0]!.event_key).toBe(`reward_status:${award1}:confirmed`);
    expect(rewardNotices.data[0]!.action_data).toEqual({ resource_type: 'academic_exam_reward', resource_id: pubReward, action: 'view' });
  });

  it('covers full holiday lifecycle including declaration, branch scope change, and deletion', async () => {
    const db = adminDb();
    const stuMain = await createStudent(a.instituteId, a.mainBranchId, courseId, a.ownerMemberId, undefined, { withGuardian: true });
    const stuB = await createStudent(a.instituteId, branchBId, courseId, a.ownerMemberId);

    // 1. Declare branch-specific holiday for Main Branch -> stuMain + profMain ONLY.
    const hol = (await db.from('academic_holidays').insert({
      institute_id: a.instituteId, branch_id: a.mainBranchId, name: 'Spring Break',
      start_date: '2027-03-01', end_date: '2027-03-02', created_by: a.ownerMemberId,
    }).select('id').single().throwOnError()).data.id;
    await runOutbox('academic.holiday_changed', a.instituteId, hol, 'service_handle_academic_communication_event', { reasonCode: 'HOLIDAY_DECLARED' });

    const declNotices = await db.from('institute_notifications').select('student_id,member_id,title')
      .eq('institute_id', a.instituteId).eq('notification_type', 'holiday_changed')
      .contains('action_data', { resource_id: hol }).throwOnError();
    expect(declNotices.data.some((n) => n.student_id === stuMain.studentId && n.title.includes('Holiday declared'))).toBe(true);
    expect(declNotices.data.some((n) => n.member_id === profMain.memberId)).toBe(true);
    expect(declNotices.data.some((n) => n.student_id === stuB.studentId)).toBe(false);
    expect(declNotices.data.some((n) => n.member_id === profB.memberId)).toBe(false);

    // 2. Move holiday scope from Main Branch -> Branch B: notifies Branch B (HOLIDAY_UPDATED) AND Main Branch (HOLIDAY_SCOPE_REMOVED)!
    await db.from('academic_holidays').update({ branch_id: branchBId }).eq('id', hol).throwOnError();
    await runOutbox('academic.holiday_changed', a.instituteId, hol, 'service_handle_academic_communication_event', { reasonCode: 'HOLIDAY_UPDATED' });
    await runOutbox('academic.holiday_changed', a.instituteId, hol, 'service_handle_academic_communication_event', { reasonCode: 'HOLIDAY_SCOPE_REMOVED' });

    const movedNotices = await db.from('institute_notifications').select('student_id,member_id,title')
      .eq('institute_id', a.instituteId).eq('notification_type', 'holiday_changed')
      .contains('action_data', { resource_id: hol }).throwOnError();
    expect(movedNotices.data.some((n) => n.student_id === stuB.studentId)).toBe(true);
    expect(movedNotices.data.some((n) => n.member_id === profB.memberId)).toBe(true);
    expect(movedNotices.data.some((n) => n.student_id === stuMain.studentId && n.title === 'Holiday schedule updated')).toBe(true);
    expect(movedNotices.data.some((n) => n.member_id === profMain.memberId && n.title === 'Holiday schedule updated')).toBe(true);

    // 3. Delete holiday -> notifies Branch B recipients even though holiday row is gone!
    await db.from('academic_holidays').delete().eq('id', hol).throwOnError();
    await runOutbox('academic.holiday_changed', a.instituteId, hol, 'service_handle_academic_communication_event', { reasonCode: 'HOLIDAY_DELETED' });
    const delNotices = await db.from('institute_notifications').select('student_id,member_id,title')
      .eq('institute_id', a.instituteId).eq('notification_type', 'holiday_changed')
      .eq('title', 'Holiday cancelled').contains('action_data', { resource_id: hol }).throwOnError();
    expect(delNotices.data.some((n) => n.student_id === stuB.studentId)).toBe(true);
    expect(delNotices.data.some((n) => n.member_id === profB.memberId)).toBe(true);
    expect(delNotices.data.some((n) => n.student_id === stuMain.studentId)).toBe(false);

    // Guardian intent remains resolved for holidays with external delivery disabled.
    const resolved = await resolveBusinessEventRecipients({
      instituteId: a.instituteId, eventType: 'academic.holiday_changed', studentIds: [stuMain.studentId],
    });
    expect(resolved.external_delivery_enabled).toBe(false);
    expect(resolved.guardians).toHaveLength(1);

    // Zero communication credit ledger rows; Institute B isolated.
    expect((await db.from('communication_credit_ledger').select('id').eq('institute_id', a.instituteId).throwOnError()).data).toHaveLength(0);
    expect((await db.from('institute_notifications').select('id').eq('institute_id', b.instituteId).throwOnError()).data).toHaveLength(0);
  });
});
