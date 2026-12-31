import { randomInt, randomUUID } from 'node:crypto';
import argon2 from 'argon2';
import request from 'supertest';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { adminDb } from '../src/config/db.js';
import { type ActivationNotice, createAuthService } from '../src/modules/auth/institute/index.js';
import { createInstitutesRouter } from '../src/modules/institutes/index.js';
import { resolveBusinessEventRecipients } from '../src/modules/communication/recipients/event-recipients.service.js';
import { describeLive } from './helpers/live-supabase.js';
import { getRegistrationRefs } from './helpers/registration.js';

describeLive('COM-BE-29 student, guardian & faculty recipient integration', () => {
  const notices: ActivationNotice[] = [];
  const auth = createAuthService({ sendActivation: (n) => { notices.push(n); } });
  const app = createApp({ institutesRouter: createInstitutesRouter({ auth, rateLimitEnabled: false }) });
  const bearer = (token: string) => ({ Authorization: `Bearer ${token}` });
  const createdInstitutes: string[] = [];

  async function createOwnerInstitute() {
    const email = `combe29-${randomUUID()}@example.test`;
    await request(app).post('/v1/institutes/register').send({
      first_name: 'Owner', last_name: 'Recip', email,
      phone: `+919${randomInt(100000000, 999999999)}`,
      institute_name: `Recip Test ${randomUUID().slice(0, 8)}`,
      city: 'Pune', state: 'MH',
    }).expect(201);
    const refs = await getRegistrationRefs(email);
    createdInstitutes.push(refs.instituteId);
    const activation = await request(app).post('/v1/institutes/activate')
      .send({ token: notices.find((n) => n.authId === refs.authId)!.token, password: 'OwnerPassword123!' }).expect(200);
    const token = activation.body.data.access_token as string;
    return { ...refs, email, token, headers: bearer(token), base: `/v1/institutes/${refs.instituteId}` };
  }

  async function createProfessor(input: {
    instituteId: string;
    branchAccessType: 'all' | 'selected';
    branchIds?: string[];
    profStatus?: 'active' | 'inactive';
  }) {
    const db = adminDb();
    const email = `prof-${randomUUID()}@example.test`;
    const authRow = await db.from('institute_auth').insert({
      email, password_hash: await argon2.hash('ProfPassword123!'),
      status: 'active', email_verified_at: new Date().toISOString(),
    }).select('id').single().throwOnError();
    const member = await db.from('institute_members').insert({
      institute_id: input.instituteId, auth_id: authRow.data.id,
      first_name: 'Prof', email, branch_access_type: input.branchAccessType, status: 'active',
    }).select('id').single().throwOnError();
    if (input.branchIds?.length) {
      await db.from('institute_member_branches').insert(
        input.branchIds.map((branch_id) => ({ institute_id: input.instituteId, member_id: member.data.id, branch_id })),
      ).throwOnError();
    }
    const prof = await db.from('institute_professors').insert({
      institute_id: input.instituteId, member_id: member.data.id,
      professor_code: `PR-${randomUUID().slice(0, 6).toUpperCase()}`,
      status: input.profStatus ?? 'active',
    }).select('id').single().throwOnError();
    return { memberId: member.data.id, professorId: prof.data.id };
  }

  async function createStudent(input: {
    instituteId: string;
    withAccount?: boolean;
    status?: 'active' | 'inactive';
    guardians?: unknown[];
    email?: string | null;
    phone?: string | null;
  }) {
    const db = adminDb();
    const code = `SC${randomUUID().replaceAll('-', '').slice(0, 12)}`;
    let authId: string | null = null;
    if (input.withAccount !== false) {
      authId = (await db.from('student_auth').insert({
        login_code: code, status: 'active', password_hash: await argon2.hash('StudentPass123!'),
        email: `${code.toLowerCase()}@example.test`, email_verified_at: new Date().toISOString(),
      }).select('id').single().throwOnError()).data.id;
    }
    return (await db.from('students').insert({
      institute_id: input.instituteId, auth_id: authId, student_code: code,
      first_name: 'Student', status: input.status ?? 'active',
      email: input.email ?? `${code.toLowerCase()}@example.test`,
      phone: input.phone ?? `+919${randomInt(100000000, 999999999)}`,
      guardian_details: (input.guardians ?? []) as never,
    }).select('id').single().throwOnError()).data.id;
  }

  async function runEvent(
    eventType: string,
    instituteId: string,
    aggregateId: string,
    rpcName: 'service_handle_student_lifecycle_notification' | 'service_handle_academic_communication_event',
    forceReprocess = false,
  ) {
    const db = adminDb();
    const { data: ev, error } = await db.from('shared_outbox_events')
      .select('id,fencing_token')
      .eq('institute_id', instituteId).eq('event_type', eventType).eq('aggregate_id', aggregateId)
      .order('created_at', { ascending: false }).limit(1).single();
    if (error || !ev) throw new Error(`Missing ${eventType} for ${aggregateId}`);
    const workerId = `combe29-w-${randomUUID()}`;
    const token = ev.fencing_token + 1;
    let upd = db.from('shared_outbox_events').update({
      status: 'processing', processed_at: null,
      locked_by: workerId, locked_until: new Date(Date.now() + 60_000).toISOString(), fencing_token: token,
    }).eq('id', ev.id);
    if (!forceReprocess) upd = upd.eq('status', 'pending');
    const { error: uErr } = await upd;
    if (uErr) throw uErr;
    const { data, error: rpcErr } = await db.rpc(rpcName, {
      p_event_id: ev.id, p_worker_id: workerId, p_fencing_token: token,
    });
    if (rpcErr) throw rpcErr;
    expect(data).toBe(true);
    return ev.id;
  }

  let a: Awaited<ReturnType<typeof createOwnerInstitute>>;
  let b: Awaited<ReturnType<typeof createOwnerInstitute>>;
  let branchBId: string;
  let courseId: string;
  let sessionId: string;
  let batchMainId: string;
  let batchOtherId: string;
  let profMain: { memberId: string; professorId: string };
  let profOther: { memberId: string; professorId: string };
  let profInactive: { memberId: string; professorId: string };

  beforeAll(async () => {
    a = await createOwnerInstitute();
    b = await createOwnerInstitute();
    const db = adminDb();

    const { data: sub } = await db.from('platform_subscriptions').select('id').eq('owner_auth_id', a.authId).single().throwOnError();
    const { data: branchFeat } = await db.from('platform_features').select('id').eq('key', 'branches.limit').single().throwOnError();
    let platformActorId = (await db.from('platform_auth').select('id').limit(1).maybeSingle()).data?.id;
    if (!platformActorId) {
      platformActorId = (await db.from('platform_auth').insert({
        email: `combe29-admin-${randomUUID()}@example.test`,
        password_hash: await argon2.hash('Admin-password-123!'),
        first_name: 'COM-BE-29 Admin',
        email_verified_at: new Date().toISOString(),
        mfa_secret_encrypted: 'unused-mfa',
        mfa_enabled_at: new Date().toISOString(),
        status: 'active',
      }).select('id').single().throwOnError()).data.id;
    }
    const { data: batchFeat } = await db.from('platform_features').select('id').eq('key', 'batches.limit').single().throwOnError();
    await db.from('platform_subscription_overrides').insert([
      {
        owner_auth_id: a.authId, subscription_id: sub.id, feature_id: branchFeat.id,
        is_enabled: true, limit_value: 5, reason: 'COM-BE-29 test', created_by: platformActorId,
      },
      {
        owner_auth_id: a.authId, subscription_id: sub.id, feature_id: batchFeat.id,
        is_enabled: true, limit_value: 5, reason: 'COM-BE-29 multi-batch test', created_by: platformActorId,
      },
    ]).throwOnError();

    branchBId = (await db.from('institute_branches').insert({
      institute_id: a.instituteId, code: `BR-${randomUUID().slice(0, 6).toUpperCase()}`, name: 'Branch B', status: 'active',
    }).select('id').single().throwOnError()).data.id;

    sessionId = (await db.from('academic_sessions').insert({
      institute_id: a.instituteId, name: '2026-27', start_date: '2026-01-01', end_date: '2026-12-31', status: 'active',
    }).select('id').single().throwOnError()).data.id;

    courseId = (await db.from('academic_courses').insert({
      institute_id: a.instituteId, code: `C${randomUUID().slice(0, 6)}`, name: 'Physics', base_fee: 1000, status: 'active',
    }).select('id').single().throwOnError()).data.id;

    batchMainId = (await db.from('academic_batches').insert({
      institute_id: a.instituteId, branch_id: a.mainBranchId, course_id: courseId, session_id: sessionId,
      code: `BM-${randomUUID().slice(0, 5)}`, name: 'Morning Batch', status: 'active', start_date: '2026-01-01',
    }).select('id').single().throwOnError()).data.id;

    batchOtherId = (await db.from('academic_batches').insert({
      institute_id: a.instituteId, branch_id: branchBId, course_id: courseId, session_id: sessionId,
      code: `BO-${randomUUID().slice(0, 5)}`, name: 'Branch B Batch', status: 'active', start_date: '2026-01-01',
    }).select('id').single().throwOnError()).data.id;

    profMain = await createProfessor({ instituteId: a.instituteId, branchAccessType: 'selected', branchIds: [a.mainBranchId] });
    profOther = await createProfessor({ instituteId: a.instituteId, branchAccessType: 'selected', branchIds: [branchBId] });
    profInactive = await createProfessor({ instituteId: a.instituteId, branchAccessType: 'all', profStatus: 'inactive' });

    // Qualify profMain via BOTH branch link AND active batch assignment (tests deduplication!).
    await db.from('academic_professor_batch_assignments').insert({
      institute_id: a.instituteId, professor_id: profMain.professorId, batch_id: batchMainId,
      start_date: '2026-01-01', status: 'active',
    }).throwOnError();
  }, 30000);

  afterAll(async () => {
    if (createdInstitutes.length) {
      await adminDb().from('institutes').update({ status: 'deactivated' }).in('id', createdInstitutes);
    }
  });

  it('consolidates initial admission with batch while preserving independent batch assignment events', async () => {
    const db = adminDb();
    const stuNoBatch = await createStudent({ instituteId: a.instituteId });
    const stuWithBatch = await createStudent({ instituteId: a.instituteId });

    // 1. Admission WITHOUT initial batch.
    const enr1 = (await db.from('student_enrollments').insert({
      institute_id: a.instituteId, student_id: stuNoBatch, course_id: courseId, branch_id: a.mainBranchId,
      enrollment_code: `E-${randomUUID().slice(0, 6)}`, status: 'active', admitted_by: a.ownerMemberId, idempotency_key: randomUUID(),
    }).select('id').single().throwOnError()).data.id;
    await runEvent('student.admission_confirmed', a.instituteId, enr1, 'service_handle_student_lifecycle_notification');
    const notice1 = await db.from('institute_notifications').select('message')
      .eq('institute_id', a.instituteId).eq('student_id', stuNoBatch).eq('notification_type', 'admission_confirmed').single().throwOnError();
    expect(notice1.data.message).toBe('Your admission has been confirmed.');

    // Later independent batch assignment emits student.batch_assignment_changed.
    const ba1 = (await db.from('student_batch_assignments').insert({
      institute_id: a.instituteId, enrollment_id: enr1, batch_id: batchMainId, start_date: '2026-12-28',
      change_reason: 'Assigned after admission', assigned_by: a.ownerMemberId,
    }).select('id').single().throwOnError()).data.id;
    await runEvent('student.batch_assignment_changed', a.instituteId, ba1, 'service_handle_student_lifecycle_notification');
    const batchNotice = await db.from('institute_notifications').select('id')
      .eq('institute_id', a.instituteId).eq('student_id', stuNoBatch).eq('notification_type', 'batch_assignment_changed').throwOnError();
    expect(batchNotice.data).toHaveLength(1);

    // 2. Admission WITH initial batch via real HTTP /admissions -> single consolidated admission notice, NO batch_assignment_changed event!
    const admRes = await request(app).post(`${a.base}/admissions`).set(a.headers).send({
      student_id: stuWithBatch, course_id: courseId, branch_id: a.mainBranchId, batch_id: batchMainId,
      session_id: sessionId, start_date: '2026-12-28', idempotency_key: randomUUID(),
    });
    expect(admRes.status).toBe(201);
    const enr2 = admRes.body.data.enrollment.id as string;
    const ba2Events = await db.from('shared_outbox_events').select('id')
      .eq('institute_id', a.instituteId).eq('event_type', 'student.batch_assignment_changed').throwOnError();
    expect(ba2Events.data).toHaveLength(1); // Only ba1 from stuNoBatch!
    await runEvent('student.admission_confirmed', a.instituteId, enr2, 'service_handle_student_lifecycle_notification');
    const consolidated = await db.from('institute_notifications').select('message')
      .eq('institute_id', a.instituteId).eq('student_id', stuWithBatch).eq('notification_type', 'admission_confirmed').single().throwOnError();
    expect(consolidated.data.message).toBe('Your admission has been confirmed. Initial batch: Morning Batch.');
  });

  it('delivers lecture changes and holiday notices to affected faculty and students with deduplication and preference enforcement', async () => {
    const db = adminDb();
    const stuMain = await createStudent({ instituteId: a.instituteId });
    const stuOther = await createStudent({ instituteId: a.instituteId });
    const stuNoAuth = await createStudent({ instituteId: a.instituteId, withAccount: false });

    const enrMain = (await db.from('student_enrollments').insert({
      institute_id: a.instituteId, student_id: stuMain, course_id: courseId, branch_id: a.mainBranchId,
      enrollment_code: `E-${randomUUID().slice(0, 6)}`, status: 'active', admitted_by: a.ownerMemberId, idempotency_key: randomUUID(),
    }).select('id').single().throwOnError()).data.id;
    await db.from('student_batch_assignments').insert({
      institute_id: a.instituteId, enrollment_id: enrMain, batch_id: batchMainId, start_date: '2026-01-01', assigned_by: a.ownerMemberId,
    }).throwOnError();

    const enrOther = (await db.from('student_enrollments').insert({
      institute_id: a.instituteId, student_id: stuOther, course_id: courseId, branch_id: branchBId,
      enrollment_code: `E-${randomUUID().slice(0, 6)}`, status: 'active', admitted_by: a.ownerMemberId, idempotency_key: randomUUID(),
    }).select('id').single().throwOnError()).data.id;
    await db.from('student_batch_assignments').insert({
      institute_id: a.instituteId, enrollment_id: enrOther, batch_id: batchOtherId, start_date: '2026-01-01', assigned_by: a.ownerMemberId,
    }).throwOnError();

    // 1. Lecture rescheduled -> stuMain + profMain ONLY (not stuOther, profOther, or profInactive).
    const lecture = (await db.from('academic_lectures').insert({
      institute_id: a.instituteId, batch_id: batchMainId, professor_id: profMain.professorId,
      title: 'Optics', starts_at: '2026-12-29T04:00:00Z', ends_at: '2026-12-29T05:00:00Z', status: 'scheduled',
    }).select('id').single().throwOnError()).data.id;
    await db.from('academic_lectures').update({
      starts_at: '2026-12-29T05:00:00Z', ends_at: '2026-12-29T06:00:00Z',
    }).eq('id', lecture).throwOnError();
    const lecEv = await runEvent('academic.lecture_rescheduled', a.instituteId, lecture, 'service_handle_academic_communication_event');
    await runEvent('academic.lecture_rescheduled', a.instituteId, lecture, 'service_handle_academic_communication_event', true);

    const lecStuNotices = await db.from('institute_notifications').select('student_id')
      .eq('institute_id', a.instituteId).eq('notification_type', 'lecture_rescheduled')
      .contains('action_data', { resource_id: lecture }).not('student_id', 'is', null).throwOnError();
    const lecStuIds = lecStuNotices.data.map((n) => n.student_id);
    expect(lecStuIds).toContain(stuMain);
    expect(lecStuIds).not.toContain(stuOther);
    expect(lecStuIds).not.toContain(stuNoAuth);
    const lecFacNotices = await db.from('institute_notifications').select('member_id')
      .eq('institute_id', a.instituteId).eq('notification_type', 'lecture_rescheduled').not('member_id', 'is', null).throwOnError();
    expect(lecFacNotices.data.map((n) => n.member_id)).toEqual([profMain.memberId]);
    void lecEv;

    // 2. Branch-specific holiday -> profMain (deduplicated once!) + stuMain; excludes profOther, stuOther, profInactive.
    const branchHol = (await db.from('academic_holidays').insert({
      institute_id: a.instituteId, branch_id: a.mainBranchId, name: 'Main Day',
      start_date: '2026-12-30', end_date: '2026-12-30', created_by: a.ownerMemberId,
    }).select('id').single().throwOnError()).data.id;
    await runEvent('academic.holiday_changed', a.instituteId, branchHol, 'service_handle_academic_communication_event');
    const holFac = await db.from('institute_notifications').select('member_id')
      .eq('institute_id', a.instituteId).eq('notification_type', 'holiday_changed')
      .contains('action_data', { resource_id: branchHol }).not('member_id', 'is', null).throwOnError();
    expect(holFac.data.map((n) => n.member_id)).toEqual([profMain.memberId]);

    // 3. Institute-wide holiday -> profMain + profOther (excludes profInactive and cross-tenant b).
    const instHol = (await db.from('academic_holidays').insert({
      institute_id: a.instituteId, branch_id: null, name: 'Annual Day',
      start_date: '2026-12-31', end_date: '2026-12-31', created_by: a.ownerMemberId,
    }).select('id').single().throwOnError()).data.id;
    await runEvent('academic.holiday_changed', a.instituteId, instHol, 'service_handle_academic_communication_event');
    const allFac = await db.from('institute_notifications').select('member_id')
      .eq('institute_id', a.instituteId).eq('notification_type', 'holiday_changed')
      .contains('action_data', { resource_id: instHol }).not('member_id', 'is', null).throwOnError();
    expect(allFac.data.map((n) => n.member_id).sort()).toEqual([profMain.memberId, profOther.memberId].sort());
    expect(allFac.data.map((n) => n.member_id)).not.toContain(profInactive.memberId);

    // 4. Faculty opt-out suppresses ONLY that faculty member.
    await db.from('institute_members').update({
      notification_preferences: { communication_v1: { version: 1, updated_at: new Date().toISOString(), channels: {}, categories: { academic: false } } },
    }).eq('id', profMain.memberId).throwOnError();
    await db.from('academic_lectures').update({ status: 'cancelled', cancellation_reason: 'Faculty unavailable' }).eq('id', lecture).throwOnError();
    await runEvent('academic.lecture_cancelled', a.instituteId, lecture, 'service_handle_academic_communication_event');
    expect((await db.from('institute_notifications').select('id')
      .eq('institute_id', a.instituteId).eq('member_id', profMain.memberId).eq('notification_type', 'lecture_cancelled').throwOnError()).data).toHaveLength(0);
    expect((await db.from('institute_notifications').select('id')
      .eq('institute_id', a.instituteId).eq('student_id', stuMain).eq('notification_type', 'lecture_cancelled').throwOnError()).data).toHaveLength(1);
    await db.from('institute_members').update({ notification_preferences: {} }).eq('id', profMain.memberId).throwOnError();

    // 5. External channel listed alongside in_app does NOT block in_app delivery.
    await request(app).patch(`${a.base}/communication/events`).set(a.headers)
      .send({ expected_version: 0, events: { 'academic.holiday_changed': { enabled: true, recipients: ['student', 'member'], channels: ['in_app', 'sms'] } } }).expect(200);
    const mixedHol = (await db.from('academic_holidays').insert({
      institute_id: a.instituteId, branch_id: a.mainBranchId, name: 'Mixed Channel Day',
      start_date: '2026-12-27', end_date: '2026-12-27', created_by: a.ownerMemberId,
    }).select('id').single().throwOnError()).data.id;
    await runEvent('academic.holiday_changed', a.instituteId, mixedHol, 'service_handle_academic_communication_event');
    expect((await db.from('institute_notifications').select('id')
      .eq('institute_id', a.instituteId).eq('member_id', profMain.memberId).contains('action_data', { resource_id: mixedHol }).throwOnError()).data).toHaveLength(1);

    // 6. Guardian resolution: shared parent phone across two siblings stays separate; missing auth_id still resolves external eligibility.
    const sharedPhone = '+919888877776';
    const sib1 = await createStudent({
      instituteId: a.instituteId, withAccount: false,
      guardians: [
        { name: 'Parent One', relationship: 'father', phone: sharedPhone, is_primary: true },
        { name: 'Parent Dup', relationship: 'mother', phone: sharedPhone },
      ],
    });
    const sib2 = await createStudent({
      instituteId: a.instituteId, withAccount: true,
      guardians: [{ name: 'Parent One', relationship: 'father', phone: sharedPhone, is_primary: true }],
    });
    const resolved = await resolveBusinessEventRecipients({
      instituteId: a.instituteId, eventType: 'exam.results_published', studentIds: [sib1, sib2, stuNoAuth],
    });
    expect(resolved.external_delivery_enabled).toBe(false);
    // sib1 has no auth_id -> ineligible for in_app, still resolved in students & guardians.
    expect(resolved.students.find((s) => s.student_id === sib1)).toMatchObject({ in_app_eligible: false, in_app_reason: 'RECIPIENT_UNAVAILABLE' });
    // Duplicate phone on sib1 collapsed once; sib2 NOT merged with sib1!
    expect(resolved.guardians.filter((g) => g.student_id === sib1)).toHaveLength(1);
    expect(resolved.guardians.filter((g) => g.student_id === sib2)).toHaveLength(1);
    expect(resolved.guardians.every((g) => g.external_channels.sms.status === 'suppressed')).toBe(true);

    // Lecture event does NOT resolve guardians by default.
    const lectureResolved = await resolveBusinessEventRecipients({
      instituteId: a.instituteId, eventType: 'academic.lecture_rescheduled', lectureId: lecture,
    });
    expect(lectureResolved.guardians).toHaveLength(0);
    expect(lectureResolved.faculty.map((f) => f.member_id)).toEqual([profMain.memberId]);

    // Zero communication credit ledger rows written.
    expect((await db.from('communication_credit_ledger').select('id').eq('institute_id', a.instituteId).throwOnError()).data).toHaveLength(0);
    expect(b.instituteId).not.toBe(a.instituteId);
  });

  it('excludes cancelled enrollments from exam notices and keeps completed enrollments for published results only', async () => {
    const db = adminDb();
    const stuActive = await createStudent({ instituteId: a.instituteId });
    const stuCancelled = await createStudent({ instituteId: a.instituteId });
    const stuCompleted = await createStudent({ instituteId: a.instituteId });

    const makeEnr = async (studentId: string, status: 'active' | 'cancelled' | 'completed') => {
      const enr = (await db.from('student_enrollments').insert({
        institute_id: a.instituteId, student_id: studentId, course_id: courseId, branch_id: a.mainBranchId,
        enrollment_code: `E-${randomUUID().slice(0, 6)}`, status, admitted_by: a.ownerMemberId,
        idempotency_key: randomUUID(),
        ...(status === 'cancelled' ? { cancelled_at: new Date().toISOString(), cancellation_reason: 'Withdrawn' } : {}),
        ...(status === 'completed' ? { completed_at: new Date().toISOString() } : {}),
      }).select('id').single().throwOnError()).data.id;
      const ba = (await db.from('student_batch_assignments').insert({
        institute_id: a.instituteId, enrollment_id: enr, batch_id: batchMainId, start_date: '2026-01-01', assigned_by: a.ownerMemberId,
      }).select('id').single().throwOnError()).data.id;
      return { enr, ba };
    };
    const active = await makeEnr(stuActive, 'active');
    const cancelled = await makeEnr(stuCancelled, 'cancelled');
    const completed = await makeEnr(stuCompleted, 'completed');

    const exam = (await db.from('academic_exams').insert({
      institute_id: a.instituteId, exam_type: 'unit_test',
      name: 'Midterm', start_date: '2026-12-29', end_date: '2026-12-30', status: 'draft', created_by: a.ownerMemberId,
    }).select('id').single().throwOnError()).data.id;
    const examSub = (await db.from('academic_exam_subjects').insert({
      institute_id: a.instituteId, exam_id: exam, title: 'Physics Paper', max_marks: 100, passing_marks: 35,
      starts_at: '2026-12-29T04:00:00Z', ends_at: '2026-12-29T06:00:00Z',
    }).select('id').single().throwOnError()).data.id;
    await db.from('academic_student_exam_results').insert([
      { institute_id: a.instituteId, exam_subject_id: examSub, enrollment_id: active.enr, batch_assignment_id: active.ba },
      { institute_id: a.instituteId, exam_subject_id: examSub, enrollment_id: cancelled.enr, batch_assignment_id: cancelled.ba },
      { institute_id: a.instituteId, exam_subject_id: examSub, enrollment_id: completed.enr, batch_assignment_id: completed.ba },
    ]).throwOnError();

    // Schedule exam -> only active enrollment notified!
    await db.from('academic_exams').update({
      status: 'scheduled', scheduled_at: '2026-12-29T04:00:00Z', scheduled_by: a.ownerMemberId,
    }).eq('id', exam).throwOnError();
    await runEvent('exam.scheduled', a.instituteId, exam, 'service_handle_academic_communication_event');
    const schedRecipients = (await db.from('institute_notifications').select('student_id')
      .eq('institute_id', a.instituteId).eq('notification_type', 'exam_scheduled')
      .contains('action_data', { resource_id: exam }).throwOnError()).data.map((r) => r.student_id);
    expect(schedRecipients).toEqual([stuActive]);

    // Publish results -> active AND completed notified; cancelled excluded!
    await db.from('academic_exams').update({
      status: 'completed', started_at: new Date().toISOString(), started_by: a.ownerMemberId,
      completed_at: new Date().toISOString(), completed_by: a.ownerMemberId,
      results_published_at: new Date().toISOString(), results_published_by: a.ownerMemberId,
    }).eq('id', exam).throwOnError();
    await runEvent('exam.results_published', a.instituteId, exam, 'service_handle_academic_communication_event');
    const resultRecipients = (await db.from('institute_notifications').select('student_id')
      .eq('institute_id', a.instituteId).eq('notification_type', 'results_published')
      .contains('action_data', { resource_id: exam }).throwOnError()).data.map((r) => r.student_id).sort();
    expect(resultRecipients).toEqual([stuActive, stuCompleted].sort());
  });
});
