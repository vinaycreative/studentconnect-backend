import { randomInt, randomUUID } from 'node:crypto';
import argon2 from 'argon2';
import request from 'supertest';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { adminDb } from '../src/config/db.js';
import { type ActivationNotice, createAuthService } from '../src/modules/auth/institute/index.js';
import { resolveTemplate } from '../src/modules/communication/templates/resolver.service.js';
import { createInstitutesRouter } from '../src/modules/institutes/index.js';
import { describeLive } from './helpers/live-supabase.js';
import { getRegistrationRefs } from './helpers/registration.js';

describeLive('COM-BE-33 system templates & automatic message rendering', () => {
  const notices: ActivationNotice[] = [];
  const auth = createAuthService({ sendActivation: (n) => { notices.push(n); } });
  const app = createApp({ institutesRouter: createInstitutesRouter({ auth, rateLimitEnabled: false }) });
  const bearer = (token: string) => ({ Authorization: `Bearer ${token}` });
  const createdInstitutes: string[] = [];

  async function createOwnerInstitute() {
    const email = `combe33-${randomUUID()}@example.test`;
    await request(app).post('/v1/institutes/register').send({
      first_name: 'Template', last_name: 'Owner', email,
      phone: `+919${randomInt(100000000, 999999999)}`,
      institute_name: `Apex COM33 ${randomUUID().slice(0, 6)}`,
      city: 'Pune', state: 'MH',
    }).expect(201);
    const refs = await getRegistrationRefs(email);
    createdInstitutes.push(refs.instituteId);
    const activation = await request(app).post('/v1/institutes/activate')
      .send({ token: notices.find((n) => n.authId === refs.authId)!.token, password: 'OwnerPassword123!' }).expect(200);
    const token = activation.body.data.access_token as string;
    return { ...refs, email, token, headers: bearer(token), base: `/v1/institutes/${refs.instituteId}` };
  }

  async function runOutbox(
    eventType: string,
    instituteId: string,
    aggregateId: string,
    rpc: 'service_handle_student_lifecycle_notification' | 'service_handle_fee_communication_event' | 'service_handle_com_be22_owner_notification',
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
    if (ev.status === 'processed') return ev;

    const workerId = `combe33-w-${randomUUID()}`;
    const token = ev.fencing_token + 1;
    await db.from('shared_outbox_events').update({
      status: 'processing', processed_at: null, locked_by: workerId,
      locked_until: new Date(Date.now() + 60_000).toISOString(), fencing_token: token,
    }).eq('id', ev.id).throwOnError();
    const { data, error: rpcErr } = await db.rpc(rpc, {
      p_event_id: ev.id, p_worker_id: workerId, p_fencing_token: token,
    });
    if (rpcErr) throw rpcErr;
    expect(data).toBe(true);
    return ev;
  }

  let a: Awaited<ReturnType<typeof createOwnerInstitute>>;
  let b: Awaited<ReturnType<typeof createOwnerInstitute>>;
  let studentId: string;
  let enrollmentId: string;
  let agreementId: string;
  let courseId: string;

  beforeAll(async () => {
    a = await createOwnerInstitute();
    b = await createOwnerInstitute();
    const db = adminDb();
    const code = `SC${randomUUID().replaceAll('-', '').slice(0, 12)}`;
    const account = (await db.from('student_auth').insert({
      login_code: code, status: 'active', password_hash: await argon2.hash('StudentPass123!'),
      email: `${code.toLowerCase()}@example.test`, email_verified_at: new Date().toISOString(),
    }).select('id').single().throwOnError()).data;
    studentId = (await db.from('students').insert({
      auth_id: account.id, institute_id: a.instituteId, first_name: 'Dev',
      student_code: code, status: 'active', email: `${code.toLowerCase()}@example.test`,
    }).select('id').single().throwOnError()).data.id;
    courseId = (await db.from('academic_courses').insert({
      institute_id: a.instituteId, code: `C${randomUUID().slice(0, 6)}`, name: 'Maths', base_fee: 3000,
    }).select('id').single().throwOnError()).data.id;
    enrollmentId = (await db.from('student_enrollments').insert({
      institute_id: a.instituteId, student_id: studentId, course_id: courseId, branch_id: a.mainBranchId,
      enrollment_code: `E-${randomUUID().slice(0, 6)}`, status: 'active',
      admission_date: '2026-01-01', admitted_by: a.ownerMemberId, idempotency_key: randomUUID(),
    }).select('id').single().throwOnError()).data.id;
    agreementId = (await db.from('student_fee_agreements').insert({
      institute_id: a.instituteId, enrollment_id: enrollmentId, base_amount: 3000,
      discount_amount: 0, scholarship_amount: 0, agreed_amount: 3000, currency: 'INR', agreed_by: a.ownerMemberId,
    }).select('id').single().throwOnError()).data.id;
  }, 30000);

  afterAll(async () => {
    if (createdInstitutes.length) {
      await adminDb().from('institutes').update({ status: 'deactivated' }).in('id', createdInstitutes);
    }
  });

  it('provides complete baseline system templates across channels without auto-approving SMS or WhatsApp', async () => {
    const db = adminDb();
    const { data: sysRows } = await db.from('communication_templates')
      .select('channel,template_key,status')
      .eq('ownership_model', 'system').eq('status', 'active').throwOnError();

    const byChannel = (ch: string) => new Set(sysRows.filter((r) => r.channel === ch).map((r) => r.template_key));
    const inApp = byChannel('in_app');
    for (const key of [
      'enquiry.created', 'enquiry.assigned', 'enquiry.follow_up_due',
      'student.admission_confirmed', 'student.batch_assignment_changed',
      'fees.agreement_available', 'fees.installment_reminder_due', 'fees.installment_due_date_changed',
      'fees.payment_confirmed', 'fees.receipt_available', 'fees.adjustment_applied', 'fees.refund_processed',
      'attendance.absence_finalized', 'attendance.corrected',
      'academic.lecture_rescheduled', 'academic.lecture_cancelled', 'academic.holiday_changed',
      'academic.material_published', 'academic.assignment_published', 'academic.assignment_approaching',
      'academic.assignment_deadline_changed', 'academic.assignment_evaluated',
      'exam.scheduled', 'exam.approaching', 'exam.schedule_changed', 'exam.cancelled',
      'exam.results_published', 'exam.results_corrected',
      'ranking.published', 'reward.status_changed',
      'website.publication_changed', 'communication.purchase_confirmed',
    ]) {
      expect(inApp.has(key), `missing in_app template ${key}`).toBe(true);
    }

    for (const ch of ['email', 'sms', 'whatsapp']) {
      const set = byChannel(ch);
      for (const key of [
        'student.admission_confirmed', 'fees.installment_reminder_due', 'fees.payment_confirmed',
        'attendance.absence_finalized', 'academic.holiday_changed',
        'exam.scheduled', 'exam.approaching', 'exam.results_published',
      ]) {
        expect(set.has(key), `missing ${ch} template ${key}`).toBe(true);
      }
    }

    // External SMS / WhatsApp system templates must NOT be treated as provider-approved.
    const smsResolved = await resolveTemplate({
      instituteId: a.instituteId, templateKey: 'fees.payment_confirmed', channel: 'sms',
    });
    expect(smsResolved.available).toBe(false);
    expect(smsResolved.reason).toBe('APPROVAL_NOT_FOUND');

    const waResolved = await resolveTemplate({
      instituteId: a.instituteId, templateKey: 'exam.results_published', channel: 'whatsapp',
    });
    expect(waResolved.available).toBe(false);
    expect(waResolved.reason).toBe('APPROVAL_NOT_FOUND');

    // In-app resolves immediately without provider config or approval.
    const inAppResolved = await resolveTemplate({
      instituteId: a.instituteId, templateKey: 'website.publication_changed', channel: 'in_app',
    });
    expect(inAppResolved.available).toBe(true);
    expect(inAppResolved.ownership_model).toBe('system');
  });

  it('prefers active institute templates, ignores draft/disabled overrides, guards unresolved placeholders, and isolates tenants', async () => {
    const db = adminDb();

    // 1. Draft institute template for fees.payment_confirmed MUST be ignored.
    const draftTpl = (await db.from('communication_templates').insert({
      ownership_model: 'institute', institute_id: a.instituteId,
      template_key: 'fees.payment_confirmed', event_type: 'fees.payment_confirmed',
      category: 'fees', channel: 'in_app', language: 'en', name: 'Draft Pay',
      content: { title: 'DRAFT TITLE', message: 'DRAFT {{payment_amount}}' },
      variable_schema: ['payment_amount'], mandatory_variables: ['payment_amount'],
      version_number: 1, status: 'draft', allow_customization: true,
      created_by_member_id: a.ownerMemberId, updated_by_member_id: a.ownerMemberId,
    }).select('id').single().throwOnError()).data.id;

    const pay1 = (await db.from('student_fee_payments').insert({
      institute_id: a.instituteId, branch_id: a.mainBranchId, fee_agreement_id: agreementId,
      payment_code: `P-${randomUUID().slice(0, 7)}`, amount: 1000, payment_method: 'cash',
      status: 'recorded', payment_date: '2026-12-28', recorded_by: a.ownerMemberId, idempotency_key: randomUUID(),
    }).select('id').single().throwOnError()).data.id;
    await runOutbox('fees.payment_confirmed', a.instituteId, pay1, 'service_handle_fee_communication_event');
    const n1 = await db.from('institute_notifications').select('title,message')
      .eq('institute_id', a.instituteId).eq('event_key', `payment_confirmed:${pay1}`).single().throwOnError();
    expect(n1.data.title).toBe('Payment confirmed');

    // 2. Activate custom institute template -> new event uses customized rendered text with authoritative variables!
    await db.from('communication_templates').update({
      status: 'active', activated_at: new Date().toISOString(),
      content: { title: 'Thanks {{student_name}}!', message: 'Custom receipt for {{payment_amount}} at {{institute_name}}.' },
      variable_schema: ['student_name', 'payment_amount', 'institute_name'],
    }).eq('id', draftTpl).throwOnError();

    const pay2 = (await db.from('student_fee_payments').insert({
      institute_id: a.instituteId, branch_id: a.mainBranchId, fee_agreement_id: agreementId,
      payment_code: `P-${randomUUID().slice(0, 7)}`, amount: 500, payment_method: 'cash',
      status: 'recorded', payment_date: '2026-12-28', recorded_by: a.ownerMemberId, idempotency_key: randomUUID(),
    }).select('id').single().throwOnError()).data.id;
    await runOutbox('fees.payment_confirmed', a.instituteId, pay2, 'service_handle_fee_communication_event');
    const n2 = await db.from('institute_notifications').select('title,message')
      .eq('institute_id', a.instituteId).eq('event_key', `payment_confirmed:${pay2}`).single().throwOnError();
    expect(n2.data.title).toBe('Thanks Dev!');
    expect(n2.data.message).toContain('500.00');
    expect(n2.data.message).toContain('Apex COM33');

    // Historical notification n1 must NOT be mutated retroactively!
    const n1After = await db.from('institute_notifications').select('title')
      .eq('institute_id', a.instituteId).eq('event_key', `payment_confirmed:${pay1}`).single().throwOnError();
    expect(n1After.data.title).toBe('Payment confirmed');

    // 3. Cross-tenant isolation: Institute B cannot resolve Institute A's private template override.
    const cross = await resolveTemplate({
      instituteId: b.instituteId, templateKey: 'fees.payment_confirmed', channel: 'in_app', templateIdOverride: draftTpl,
    });
    expect(cross.available).toBe(false);
    expect(cross.reason).toBe('TEMPLATE_NOT_AUTHORIZED');
    const bResolved = await resolveTemplate({
      instituteId: b.instituteId, templateKey: 'fees.payment_confirmed', channel: 'in_app',
    });
    expect(bResolved.ownership_model).toBe('system');

    // 4. Unresolved placeholder in active institute template v2 falls back safely (never emits '{{...}}').
    // Activated template versions are immutable, so disable v1 and create active v2.
    await db.from('communication_templates').update({ status: 'disabled' }).eq('id', draftTpl).throwOnError();
    await db.from('communication_templates').insert({
      ownership_model: 'institute', institute_id: a.instituteId,
      template_key: 'fees.payment_confirmed', event_type: 'fees.payment_confirmed',
      category: 'fees', channel: 'in_app', language: 'en', name: 'Broken Pay v2',
      content: { title: 'Broken {{unknown_var}}', message: 'Oops {{unknown_var}}' },
      variable_schema: ['payment_amount'], mandatory_variables: [],
      version_number: 2, status: 'active', allow_customization: true, activated_at: new Date().toISOString(),
      created_by_member_id: a.ownerMemberId, updated_by_member_id: a.ownerMemberId,
    }).throwOnError();
    const pay3 = (await db.from('student_fee_payments').insert({
      institute_id: a.instituteId, branch_id: a.mainBranchId, fee_agreement_id: agreementId,
      payment_code: `P-${randomUUID().slice(0, 7)}`, amount: 250, payment_method: 'cash',
      status: 'recorded', payment_date: '2026-12-28', recorded_by: a.ownerMemberId, idempotency_key: randomUUID(),
    }).select('id').single().throwOnError()).data.id;
    await runOutbox('fees.payment_confirmed', a.instituteId, pay3, 'service_handle_fee_communication_event');
    const n3 = await db.from('institute_notifications').select('title,message')
      .eq('institute_id', a.instituteId).eq('event_key', `payment_confirmed:${pay3}`).single().throwOnError();
    expect(n3.data.title).toBe('Payment confirmed');
    expect(n3.data.message).not.toContain('{{');

    // 5. Customized enquiry.created template renders authoritative enquiry_name!
    await db.from('communication_templates').insert({
      ownership_model: 'institute', institute_id: a.instituteId,
      template_key: 'enquiry.created', event_type: 'enquiry.created',
      category: 'enquiry', channel: 'in_app', language: 'en', name: 'Custom Enquiry',
      content: { title: 'Lead from {{enquiry_source}}', message: 'Contact {{enquiry_name}} promptly.' },
      variable_schema: ['enquiry_name', 'enquiry_source'], mandatory_variables: ['enquiry_name'],
      version_number: 1, status: 'active', allow_customization: true, activated_at: new Date().toISOString(),
      created_by_member_id: a.ownerMemberId, updated_by_member_id: a.ownerMemberId,
    }).throwOnError();
    const enq = (await db.from('student_enquiries').insert({
      institute_id: a.instituteId, branch_id: a.mainBranchId, enquiry_code: `ENQ-${randomUUID().slice(0, 8)}`,
      student_name: 'Neha Patel', phone: '+919876500001', source: 'walk_in', status: 'new',
    }).select('id').single().throwOnError()).data.id;
    await runOutbox('enquiry.created', a.instituteId, enq, 'service_handle_student_lifecycle_notification');
    const enqNotice = await db.from('institute_notifications').select('title,message')
      .eq('institute_id', a.instituteId).eq('member_id', a.ownerMemberId).eq('event_key', `enquiry.created:${enq}`).single().throwOnError();
    expect(enqNotice.data).toEqual({ title: 'Lead from walk_in', message: 'Contact Neha Patel promptly.' });

    // Zero communication credit ledger rows written.
    expect((await db.from('communication_credit_ledger').select('id').eq('institute_id', a.instituteId).throwOnError()).data).toHaveLength(0);
  });
});
