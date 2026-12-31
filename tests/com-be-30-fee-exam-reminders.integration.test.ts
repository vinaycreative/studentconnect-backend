import { randomInt, randomUUID } from 'node:crypto';
import argon2 from 'argon2';
import request from 'supertest';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { adminDb } from '../src/config/db.js';
import { type ActivationNotice, createAuthService } from '../src/modules/auth/institute/index.js';
import { resolveBusinessEventRecipients } from '../src/modules/communication/recipients/event-recipients.service.js';
import { registerExamScheduleReminderHandler } from '../src/modules/communication/reminders/exam-schedule-reminders.js';
import { registerFeeInstallmentReminderHandlers } from '../src/modules/communication/reminders/fee-installment-reminders.js';
import {
  ReminderHandlerRegistry,
  type DomainReminderHandler,
} from '../src/modules/communication/scheduler/reminder-registry.js';
import { CommunicationScheduler } from '../src/modules/communication/scheduler/scheduler.js';
import { evaluateCommunicationEligibility } from '../src/modules/communication/settings/eligibility.service.js';
import { createInstitutesRouter } from '../src/modules/institutes/index.js';
import { describeLive } from './helpers/live-supabase.js';
import { getRegistrationRefs } from './helpers/registration.js';

function localIsoDate(offsetDays: number, timeZone = 'Asia/Kolkata', now = new Date()): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone, year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(now);
  const val = (k: string) => Number(parts.find((p) => p.type === k)?.value);
  const d = new Date(Date.UTC(val('year'), val('month') - 1, val('day') + offsetDays));
  return d.toISOString().slice(0, 10);
}

describeLive('COM-BE-30 automatic fee & examination reminders', () => {
  const notices: ActivationNotice[] = [];
  const auth = createAuthService({ sendActivation: (n) => { notices.push(n); } });
  const app = createApp({ institutesRouter: createInstitutesRouter({ auth, rateLimitEnabled: false }) });
  const bearer = (token: string) => ({ Authorization: `Bearer ${token}` });
  const createdInstitutes: string[] = [];

  async function createOwnerInstitute(timezone = 'Asia/Kolkata') {
    const email = `combe30-${randomUUID()}@example.test`;
    await request(app).post('/v1/institutes/register').send({
      first_name: 'Reminder', last_name: 'Owner', email,
      phone: `+919${randomInt(100000000, 999999999)}`,
      institute_name: `Reminder Inst ${randomUUID().slice(0, 8)}`,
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

  async function createStudentWithEnrollment(instituteId: string, branchId: string, courseId: string, ownerMemberId: string, opts?: {
    withGuardian?: boolean;
    enrollmentStatus?: 'active' | 'cancelled';
  }) {
    const db = adminDb();
    const identifier = `SC${randomUUID().replaceAll('-', '').slice(0, 14)}`;
    const account = (await db.from('student_auth').insert({
      login_code: identifier, status: 'active', password_hash: await argon2.hash('Student-password-123!'),
      email: `${identifier.toLowerCase()}@example.test`, email_verified_at: new Date().toISOString(),
    }).select('id').single().throwOnError()).data;
    const student = (await db.from('students').insert({
      auth_id: account.id, institute_id: instituteId, first_name: 'Rohan',
      student_code: identifier, status: 'active', email: `${identifier.toLowerCase()}@example.test`,
      guardian_details: (opts?.withGuardian ? [{ name: 'Guardian One', relationship: 'father', phone: '+919888877770', is_primary: true }] : []) as never,
    }).select('id').single().throwOnError()).data;
    const enrollment = (await db.from('student_enrollments').insert({
      institute_id: instituteId, student_id: student.id, course_id: courseId, branch_id: branchId,
      enrollment_code: `E-${randomUUID().slice(0, 6)}`, status: opts?.enrollmentStatus ?? 'active',
      admission_date: localIsoDate(-30),
      admitted_by: ownerMemberId, idempotency_key: randomUUID(),
      ...(opts?.enrollmentStatus === 'cancelled' ? { cancelled_at: new Date().toISOString(), cancellation_reason: 'Withdrawn' } : {}),
    }).select('id').single().throwOnError()).data;
    return { studentId: student.id, authId: account.id, enrollmentId: enrollment.id };
  }

  async function createScopedScheduler(instituteIds: string[], opts?: { now?: Date; holdForMutation?: boolean }) {
    const now = opts?.now ?? new Date();
    const inner = new ReminderHandlerRegistry();
    registerFeeInstallmentReminderHandlers(inner);
    registerExamScheduleReminderHandler(inner);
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
              // Defer outbox visibility from any concurrent local dev worker so we can mutate before processing.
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
      () => now,
    );
  }

  async function runReminderOutboxEvent(
    eventType: 'fees.installment_reminder_due' | 'exam.approaching',
    instituteId: string,
    aggregateId: string,
    forceReprocess = false,
  ) {
    const db = adminDb();
    const workerId = `combe30-worker-${randomUUID()}`;
    const { data: ev, error } = await db.from('shared_outbox_events')
      .select('id,status,fencing_token,idempotency_key')
      .eq('institute_id', instituteId)
      .eq('event_type', eventType)
      .eq('aggregate_id', aggregateId)
      .order('created_at', { ascending: false })
      .limit(1)
      .single();
    if (error || !ev) throw new Error(`Outbox event ${eventType} for ${aggregateId} not found`);
    if (!forceReprocess && ev.status === 'processed') {
      // Already processed by the live local communication worker; skip double-claim.
      return ev;
    }

    const nextToken = ev.fencing_token + 1;
    const { data: claimed, error: lockErr } = await db.from('shared_outbox_events').update({
      status: 'processing',
      processed_at: null,
      locked_by: workerId,
      locked_until: new Date(Date.now() + 60_000).toISOString(),
      fencing_token: nextToken,
    }).eq('id', ev.id).select('id').maybeSingle();
    if (lockErr) throw lockErr;
    if (!claimed) {
      if (!forceReprocess) return ev;
      throw new Error(`Failed to claim outbox event ${ev.id}`);
    }

    const rpc = eventType === 'fees.installment_reminder_due'
      ? 'service_handle_fee_communication_event'
      : 'service_handle_academic_communication_event';
    const { data, error: rpcErr } = await db.rpc(rpc, {
      p_event_id: ev.id,
      p_worker_id: workerId,
      p_fencing_token: nextToken,
    });
    if (rpcErr) throw rpcErr;
    expect(data).toBe(true);
    return ev;
  }

  let a: Awaited<ReturnType<typeof createOwnerInstitute>>;
  let b: Awaited<ReturnType<typeof createOwnerInstitute>>;
  let courseId: string;
  let sessionId: string;
  let batchId: string;

  beforeAll(async () => {
    a = await createOwnerInstitute('Asia/Kolkata');
    b = await createOwnerInstitute('Asia/Kolkata');
    const db = adminDb();
    courseId = (await db.from('academic_courses').insert({
      institute_id: a.instituteId, code: `C${randomUUID().slice(0, 6)}`, name: 'Reminder Course', base_fee: 10000,
    }).select('id').single().throwOnError()).data.id;
    sessionId = (await db.from('academic_sessions').insert({
      institute_id: a.instituteId, name: '2026-27', start_date: '2026-01-01', end_date: '2027-03-31', status: 'active',
    }).select('id').single().throwOnError()).data.id;
    batchId = (await db.from('academic_batches').insert({
      institute_id: a.instituteId, branch_id: a.mainBranchId, course_id: courseId, session_id: sessionId,
      code: `BR-${randomUUID().slice(0, 5)}`, name: 'Reminder Batch', status: 'active', start_date: '2026-01-01',
    }).select('id').single().throwOnError()).data.id;
    const [{ data: sub }, { data: examFeat }, { data: platformActor }] = await Promise.all([
      db.from('platform_subscriptions').select('id').eq('owner_auth_id', a.authId).in('status', ['trial', 'active']).single().throwOnError(),
      db.from('platform_features').select('id').eq('key', 'examinations.limit').single().throwOnError(),
      db.from('platform_auth').insert({
        email: `combe30-admin-${randomUUID()}@example.test`,
        password_hash: 'unused-hash',
        first_name: 'COM-BE-30 Fixture',
        email_verified_at: new Date().toISOString(),
        mfa_secret_encrypted: 'unused-mfa',
        mfa_enabled_at: new Date().toISOString(),
        status: 'active',
      }).select('id').single().throwOnError(),
    ]);
    await db.from('platform_subscription_overrides').insert({
      owner_auth_id: a.authId, subscription_id: sub.id, feature_id: examFeat.id,
      is_enabled: true, limit_value: 20, reason: 'COM-BE-30 multi-exam reminder fixture', created_by: platformActor.id,
    }).throwOnError();
  }, 30000);

  afterAll(async () => {
    if (createdInstitutes.length) {
      await adminDb().from('institutes').update({ status: 'deactivated' }).in('id', createdInstitutes);
    }
  });

  it('discovers and dispatches default fee reminders for an unconfigured institute with no duplicate floods', async () => {
    const db = adminDb();
    // Confirm Institute A has NO communication_settings row.
    expect((await db.from('communication_settings').select('institute_id').eq('institute_id', a.instituteId).maybeSingle()).data).toBeNull();

    const stu = await createStudentWithEnrollment(a.instituteId, a.mainBranchId, courseId, a.ownerMemberId, { withGuardian: true });
    const agreement = (await db.from('student_fee_agreements').insert({
      institute_id: a.instituteId, enrollment_id: stu.enrollmentId, base_amount: 10000,
      discount_amount: 0, scholarship_amount: 0, agreed_amount: 10000, currency: 'INR', agreed_by: a.ownerMemberId,
    }).select('id').single().throwOnError()).data;

    const addInst = async (num: number, dueDate: string, amount = 1000) => (
      await db.from('student_fee_installments').insert({
        institute_id: a.instituteId, fee_agreement_id: agreement.id, installment_number: num,
        name: `Inst ${num}`, amount, due_date: dueDate, created_by: a.ownerMemberId,
      }).select('id').single().throwOnError()
    ).data.id;

    // Eligible default offsets: +3, 0, -3, -6, -9, -12, -15
    const instUpcoming3 = await addInst(1, localIsoDate(3));
    const instDueToday = await addInst(2, localIsoDate(0));
    const instOverdue3 = await addInst(3, localIsoDate(-3));
    const instOverdue15 = await addInst(4, localIsoDate(-15));
    // Non-matching offsets: +1, -1, -18
    const instUnconfPlus1 = await addInst(5, localIsoDate(1));
    const instUnconfMinus1 = await addInst(6, localIsoDate(-1));
    const instOverLimit = await addInst(7, localIsoDate(-18));

    // Partial payment on instDueToday (1000 - 400 = 600 remaining).
    const partialPay = (await db.from('student_fee_payments').insert({
      institute_id: a.instituteId, branch_id: a.mainBranchId, fee_agreement_id: agreement.id,
      payment_code: `PAY-${randomUUID().slice(0, 8)}`, amount: 400, payment_method: 'cash',
      status: 'recorded', payment_date: localIsoDate(0), recorded_by: a.ownerMemberId, idempotency_key: randomUUID(),
    }).select('id').single().throwOnError()).data;
    await db.from('student_fee_payment_allocations').insert({
      institute_id: a.instituteId, fee_agreement_id: agreement.id, payment_id: partialPay.id,
      installment_id: instDueToday, amount: 400, entry_type: 'allocation', allocated_by: a.ownerMemberId,
    }).throwOnError();

    // Run scheduler at 22:30 IST (inside default quiet hours 21:00-08:00!) — in-app must NOT be deferred!
    // The live local scheduler may record a subset concurrently, so assert final occurrence states below.
    const scheduler = await createScopedScheduler([a.instituteId]);
    const tick1 = await scheduler.runTick();
    expect(tick1.remindersRecorded).toBeGreaterThanOrEqual(0);
    expect(tick1.remindersRecorded).toBeLessThanOrEqual(4);

    // Non-matching offsets must have zero reminder occurrences.
    const ignored = await db.from('communication_reminder_occurrences').select('resource_id')
      .eq('institute_id', a.instituteId).in('resource_id', [instUnconfPlus1, instUnconfMinus1, instOverLimit]).throwOnError();
    expect(ignored.data).toHaveLength(0);

    // Process each queued outbox event -> occurrence becomes 'dispatched'.
    for (const id of [instUpcoming3, instDueToday, instOverdue3, instOverdue15]) {
      await runReminderOutboxEvent('fees.installment_reminder_due', a.instituteId, id);
    }

    // Reprocess instUpcoming3 and re-run scheduler -> zero duplicates!
    await runReminderOutboxEvent('fees.installment_reminder_due', a.instituteId, instUpcoming3, true);
    const tick2 = await scheduler.runTick();
    expect(tick2.remindersRecorded).toBe(0);

    const occs = await db.from('communication_reminder_occurrences').select('resource_id,status,reason_code,interval_key')
      .eq('institute_id', a.instituteId)
      .in('resource_id', [instUpcoming3, instDueToday, instOverdue3, instOverdue15])
      .eq('status', 'dispatched')
      .throwOnError();
    expect(occs.data).toHaveLength(4);
    expect(occs.data.every((o) => o.reason_code === 'DISPATCHED_IN_APP')).toBe(true);

    const notices = await db.from('institute_notifications').select('title,message')
      .eq('institute_id', a.instituteId).eq('student_id', stu.studentId)
      .eq('notification_type', 'fee_installment_reminder').throwOnError();
    expect(notices.data).toHaveLength(4);
    expect(notices.data.some((n) => n.title === 'Fee installment reminder' && n.message.includes('1000.00'))).toBe(true);
    expect(notices.data.some((n) => n.title === 'Fee installment due today' && n.message.includes('600.00'))).toBe(true);
    expect(notices.data.filter((n) => n.title === 'Overdue fee installment')).toHaveLength(2);

    // Automatic email has an explicit event opt-in and must stay absent by default.
    const automaticRequests = await db.from('communication_requests').select('id')
      .eq('institute_id', a.instituteId).eq('request_type', 'automated').throwOnError();
    expect(automaticRequests.data).toHaveLength(0);

    // Guardian recipient intent resolves without activating external delivery.
    const resolved = await resolveBusinessEventRecipients({
      instituteId: a.instituteId, eventType: 'fees.installment_reminder_due', studentIds: [stu.studentId],
    });
    expect(resolved.external_delivery_enabled).toBe(false);
    expect(resolved.guardians.filter((g) => g.student_id === stu.studentId)).toHaveLength(1);
    expect(resolved.guardians.every((g) => g.external_channels.sms.status === 'suppressed')).toBe(true);

    // Quiet hours do not defer in-app reminders.
    const quietCheck = await evaluateCommunicationEligibility({
      institute_id: a.instituteId, recipient_id: stu.studentId, recipient_type: 'student',
      channel: 'in_app', purpose: { reminder: 'fee_upcoming' },
    }, new Date('2026-01-01T17:00:00Z')); // 22:30 IST
    expect(quietCheck).toEqual({ status: 'eligible', reason: 'ELIGIBLE' });

    // Zero communication credit ledger rows written; Institute B isolated.
    expect((await db.from('communication_credit_ledger').select('id').eq('institute_id', a.instituteId).throwOnError()).data).toHaveLength(0);
    // Institute activation may create unrelated onboarding notifications. The isolation
    // assertion is specifically that A's fee reminder workflow produced none for B.
    expect((await db.from('institute_notifications').select('id').eq('institute_id', b.instituteId)
      .eq('notification_type', 'fee_installment_reminder').throwOnError()).data).toHaveLength(0);
  });

  it('revalidates and suppresses settled, adjusted, rescheduled, superseded, and cancelled fee reminders', async () => {
    const db = adminDb();
    // Each agreement requires its own enrollment (uq_student_fee_agreements_enrollment).
    const makeObligation = async (amount = 1000, dueDate = localIsoDate(3)) => {
      const stu = await createStudentWithEnrollment(a.instituteId, a.mainBranchId, courseId, a.ownerMemberId);
      const agrId = (await db.from('student_fee_agreements').insert({
        institute_id: a.instituteId, enrollment_id: stu.enrollmentId, base_amount: amount,
        discount_amount: 0, scholarship_amount: 0, agreed_amount: amount, currency: 'INR', agreed_by: a.ownerMemberId,
      }).select('id').single().throwOnError()).data.id;
      const instId = (await db.from('student_fee_installments').insert({
        institute_id: a.instituteId, fee_agreement_id: agrId, installment_number: 1,
        name: 'Reval Inst', amount, due_date: dueDate, created_by: a.ownerMemberId,
      }).select('id').single().throwOnError()).data.id;
      return { ...stu, agrId, instId };
    };

    // 1. Settled after queueing
    const { agrId: agrPaid, instId: instPaid } = await makeObligation();
    // 2. Agreement settled by decrease adjustment after queueing
    const { agrId: agrAdj, instId: instAdj } = await makeObligation();
    // 3. Rescheduled after queueing
    const { instId: instResched } = await makeObligation();
    // 4. Superseded after queueing
    const { instId: instSup } = await makeObligation();
    // 5. Enrollment cancelled after queueing
    const { enrollmentId: cancelEnrId, instId: instCancel } = await makeObligation();

    const scheduler = await createScopedScheduler([a.instituteId], { holdForMutation: true });
    await scheduler.runTick();

    // Now mutate all 5 obligations BEFORE worker runs!
    const pay = (await db.from('student_fee_payments').insert({
      institute_id: a.instituteId, branch_id: a.mainBranchId, fee_agreement_id: agrPaid,
      payment_code: `PAY-${randomUUID().slice(0, 8)}`, amount: 1000, payment_method: 'cash',
      status: 'recorded', payment_date: localIsoDate(0), recorded_by: a.ownerMemberId, idempotency_key: randomUUID(),
    }).select('id').single().throwOnError()).data;
    await db.from('student_fee_payment_allocations').insert({
      institute_id: a.instituteId, fee_agreement_id: agrPaid, payment_id: pay.id,
      installment_id: instPaid, amount: 1000, entry_type: 'allocation', allocated_by: a.ownerMemberId,
    }).throwOnError();

    await db.from('student_fee_adjustments').insert({
      institute_id: a.instituteId, fee_agreement_id: agrAdj, adjustment_type: 'concession',
      direction: 'decrease', amount: 1000, reason: 'Full waiver', effective_date: localIsoDate(0),
      idempotency_key: randomUUID(), created_by: a.ownerMemberId,
    }).throwOnError();

    await db.from('student_fee_installments').update({
      due_date: localIsoDate(10), updated_at: new Date(Date.now() + 5000).toISOString(),
    }).eq('id', instResched).throwOnError();

    await db.from('student_fee_installments').update({
      superseded_at: new Date().toISOString(), superseded_by: a.ownerMemberId,
    }).eq('id', instSup).throwOnError();

    await db.from('student_enrollments').update({
      status: 'cancelled', cancelled_at: new Date().toISOString(), cancellation_reason: 'Dropped out',
    }).eq('id', cancelEnrId).throwOnError();

    const expected: Array<[string, string]> = [
      [instPaid, 'INSTALLMENT_SETTLED'],
      [instAdj, 'AGREEMENT_SETTLED'],
      [instResched, 'INSTALLMENT_RESCHEDULED'],
      [instSup, 'INSTALLMENT_SUPERSEDED'],
      [instCancel, 'ENROLLMENT_INACTIVE'],
    ];

    for (const [instId, reason] of expected) {
      await runReminderOutboxEvent('fees.installment_reminder_due', a.instituteId, instId);
      const occ = await db.from('communication_reminder_occurrences').select('status,reason_code')
        .eq('institute_id', a.instituteId).eq('resource_id', instId).single().throwOnError();
      expect(occ.data).toEqual({ status: 'suppressed', reason_code: reason });
    }
  });

  it('discovers, dispatches, and suppresses approaching examination reminders including reschedule and cancel', async () => {
    const db = adminDb();
    const stuActive = await createStudentWithEnrollment(a.instituteId, a.mainBranchId, courseId, a.ownerMemberId, { withGuardian: true });
    const stuCancelled = await createStudentWithEnrollment(a.instituteId, a.mainBranchId, courseId, a.ownerMemberId, { enrollmentStatus: 'cancelled' });
    const stuUnrelated = await createStudentWithEnrollment(a.instituteId, a.mainBranchId, courseId, a.ownerMemberId);

    const makeBa = async (enrId: string) => (
      await db.from('student_batch_assignments').insert({
        institute_id: a.instituteId, enrollment_id: enrId, batch_id: batchId,
        start_date: '2026-01-01', assigned_by: a.ownerMemberId,
      }).select('id').single().throwOnError()
    ).data.id;
    const baActive = await makeBa(stuActive.enrollmentId);
    const baCancelled = await makeBa(stuCancelled.enrollmentId);

    const makeExam = async (name: string, startsAt: Date, endsAt: Date) => {
      const exam = (await db.from('academic_exams').insert({
        institute_id: a.instituteId, exam_type: 'unit_test', name,
        start_date: startsAt.toISOString().slice(0, 10), end_date: endsAt.toISOString().slice(0, 10),
        status: 'draft', created_by: a.ownerMemberId,
      }).select('id').single().throwOnError()).data.id;
      const sub = (await db.from('academic_exam_subjects').insert({
        institute_id: a.instituteId, exam_id: exam, title: 'Paper 1', max_marks: 100, passing_marks: 35,
        starts_at: startsAt.toISOString(), ends_at: endsAt.toISOString(),
      }).select('id').single().throwOnError()).data.id;
      await db.from('academic_student_exam_results').insert([
        { institute_id: a.instituteId, exam_subject_id: sub, enrollment_id: stuActive.enrollmentId, batch_assignment_id: baActive },
        { institute_id: a.instituteId, exam_subject_id: sub, enrollment_id: stuCancelled.enrollmentId, batch_assignment_id: baCancelled },
      ]).throwOnError();
      await db.from('academic_exams').update({
        status: 'scheduled', scheduled_at: startsAt.toISOString(), scheduled_by: a.ownerMemberId,
      }).eq('id', exam).throwOnError();
      return { examId: exam, subId: sub };
    };

    const now = Date.now();
    const examDue = await makeExam('Physics Final', new Date(now + 20 * 3_600_000), new Date(now + 22 * 3_600_000));
    const examFar = await makeExam('Future Exam', new Date(now + 48 * 3_600_000), new Date(now + 50 * 3_600_000));
    const examCancel = await makeExam('Cancelled Quiz', new Date(now + 18 * 3_600_000), new Date(now + 19 * 3_600_000));
    const examResched = await makeExam('Rescheduled Quiz', new Date(now + 18 * 3_600_000), new Date(now + 19 * 3_600_000));
    const examStarted = await makeExam('Started Quiz', new Date(now - 3_600_000), new Date(now + 3_600_000));

    const scheduler = await createScopedScheduler([a.instituteId], { holdForMutation: true });
    await scheduler.runTick();

    // Outside 24h window and already-started exam are not recorded.
    const skipped = await db.from('communication_reminder_occurrences').select('resource_id')
      .eq('institute_id', a.instituteId).in('resource_id', [examFar.examId, examStarted.examId]).throwOnError();
    expect(skipped.data).toHaveLength(0);

    // 1. Dispatch examDue -> only stuActive notified (not cancelled or unrelated).
    await runReminderOutboxEvent('exam.approaching', a.instituteId, examDue.examId);
    await runReminderOutboxEvent('exam.approaching', a.instituteId, examDue.examId, true);
    const occDue = await db.from('communication_reminder_occurrences').select('status,reason_code')
      .eq('institute_id', a.instituteId).eq('resource_id', examDue.examId).single().throwOnError();
    expect(occDue.data).toEqual({ status: 'dispatched', reason_code: 'DISPATCHED_IN_APP' });

    const examNotices = await db.from('institute_notifications').select('student_id,title,message')
      .eq('institute_id', a.instituteId).eq('notification_type', 'exam_reminder')
      .contains('action_data', { resource_id: examDue.examId }).throwOnError();
    expect(examNotices.data).toHaveLength(1);
    expect(examNotices.data[0]!.student_id).toBe(stuActive.studentId);
    expect(examNotices.data[0]!.student_id).not.toBe(stuUnrelated.studentId);
    expect(examNotices.data[0]!.title).toBe('Physics Final');
    expect(examNotices.data[0]!.message).toContain('Asia/Kolkata');

    // Guardian intent resolves for exam.approaching while external delivery stays disabled.
    const examResolved = await resolveBusinessEventRecipients({
      instituteId: a.instituteId, eventType: 'exam.approaching', studentIds: [stuActive.studentId],
    });
    expect(examResolved.external_delivery_enabled).toBe(false);
    expect(examResolved.guardians).toHaveLength(1);

    // 2. Cancel examCancel after queueing -> suppressed on processing.
    await db.from('academic_exams').update({
      status: 'cancelled', cancelled_at: new Date().toISOString(),
      cancelled_by: a.ownerMemberId, cancellation_reason: 'Cancelled for test',
    }).eq('id', examCancel.examId).throwOnError();
    await runReminderOutboxEvent('exam.approaching', a.instituteId, examCancel.examId);
    expect((await db.from('communication_reminder_occurrences').select('status,reason_code')
      .eq('institute_id', a.instituteId).eq('resource_id', examCancel.examId).single().throwOnError()).data)
      .toEqual({ status: 'suppressed', reason_code: 'EXAM_NOT_SCHEDULED' });

    // 3. Reschedule examResched after queueing -> suppressed on processing.
    const movedStart = new Date(now + 30 * 3_600_000).toISOString();
    await db.from('academic_exam_subjects').update({
      starts_at: movedStart, ends_at: new Date(now + 32 * 3_600_000).toISOString(),
    }).eq('id', examResched.subId).throwOnError();
    await db.from('academic_exams').update({ scheduled_at: movedStart }).eq('id', examResched.examId).throwOnError();
    await runReminderOutboxEvent('exam.approaching', a.instituteId, examResched.examId);
    expect((await db.from('communication_reminder_occurrences').select('status,reason_code')
      .eq('institute_id', a.instituteId).eq('resource_id', examResched.examId).single().throwOnError()).data)
      .toEqual({ status: 'suppressed', reason_code: 'EXAM_SCHEDULE_CHANGED' });
  });

  it('respects explicit institute reminder disable, custom schedule, and student category opt-out', async () => {
    const db = adminDb();
    const stuOptOut = await createStudentWithEnrollment(b.instituteId, b.mainBranchId,
      (await db.from('academic_courses').insert({
        institute_id: b.instituteId, code: `CB${randomUUID().slice(0, 5)}`, name: 'Opt Out Course', base_fee: 5000,
      }).select('id').single().throwOnError()).data.id,
      b.ownerMemberId,
    );
    await db.from('students').update({
      notification_preferences: { communication_v1: { version: 1, updated_at: new Date().toISOString(), channels: {}, categories: { fees: false } } },
    }).eq('id', stuOptOut.studentId).throwOnError();
    const agr = (await db.from('student_fee_agreements').insert({
      institute_id: b.instituteId, enrollment_id: stuOptOut.enrollmentId, base_amount: 5000,
      discount_amount: 0, scholarship_amount: 0, agreed_amount: 5000, currency: 'INR', agreed_by: b.ownerMemberId,
    }).select('id').single().throwOnError()).data.id;
    const instOptOut = (await db.from('student_fee_installments').insert({
      institute_id: b.instituteId, fee_agreement_id: agr, installment_number: 1,
      name: 'Opt Out Inst', amount: 500, due_date: localIsoDate(3), created_by: b.ownerMemberId,
    }).select('id').single().throwOnError()).data.id;

    // 1. Student opted out of fees -> queued occurrence becomes suppressed with PREFERENCE_DISABLED.
    const sched = await createScopedScheduler([b.instituteId]);
    await sched.runTick();
    await runReminderOutboxEvent('fees.installment_reminder_due', b.instituteId, instOptOut);
    expect((await db.from('communication_reminder_occurrences').select('status,reason_code')
      .eq('institute_id', b.instituteId).eq('resource_id', instOptOut).single().throwOnError()).data)
      .toEqual({ status: 'suppressed', reason_code: 'PREFERENCE_DISABLED' });

    // 2. Institute customizes fee_upcoming to [5] and disables fee_overdue via PUT /communication/reminders.
    await request(app).put(`${b.base}/communication/reminders`).set(b.headers).send({
      expected_version: 0,
      reminders: {
        fee_upcoming: { enabled: true, recipients: ['student'], channels: ['in_app'], days_before: [5] },
        fee_overdue: { enabled: false, recipients: ['student'], channels: ['in_app'], days_after: [3] },
      },
    }).expect(200);
    await db.from('students').update({ notification_preferences: {} }).eq('id', stuOptOut.studentId).throwOnError();

    const inst5d = (await db.from('student_fee_installments').insert({
      institute_id: b.instituteId, fee_agreement_id: agr, installment_number: 2,
      name: 'Custom 5d', amount: 500, due_date: localIsoDate(5), created_by: b.ownerMemberId,
    }).select('id').single().throwOnError()).data.id;
    const instOverdueDisabled = (await db.from('student_fee_installments').insert({
      institute_id: b.instituteId, fee_agreement_id: agr, installment_number: 3,
      name: 'Disabled Overdue', amount: 500, due_date: localIsoDate(-3), created_by: b.ownerMemberId,
    }).select('id').single().throwOnError()).data.id;

    await sched.runTick();
    await runReminderOutboxEvent('fees.installment_reminder_due', b.instituteId, inst5d);
    expect((await db.from('communication_reminder_occurrences').select('status,reason_code')
      .eq('institute_id', b.instituteId).eq('resource_id', inst5d).single().throwOnError()).data)
      .toEqual({ status: 'dispatched', reason_code: 'DISPATCHED_IN_APP' });
    expect((await db.from('communication_reminder_occurrences').select('id')
      .eq('institute_id', b.instituteId).eq('resource_id', instOverdueDisabled).throwOnError()).data).toHaveLength(0);
  });
});
