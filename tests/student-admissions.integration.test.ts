import { randomInt, randomUUID } from 'node:crypto';
import argon2 from 'argon2';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { adminDb } from '../src/config/db.js';
import { env } from '../src/config/env.js';
import { createAuthService, type ActivationNotice } from '../src/modules/auth/institute/index.js';
import { createInstitutesRouter } from '../src/modules/institutes/index.js';
import { getRegistrationRefs, retireTrialForFixture } from './helpers/registration.js';

const live = Boolean(
  env.SUPABASE_URL &&
    env.SUPABASE_PUBLISHABLE_KEY &&
    (env.SUPABASE_SECRET_KEY || env.SUPABASE_SERVICE_ROLE_KEY) &&
    env.SUPABASE_JWT_SECRET,
);
const describeLive = live ? describe : describe.skip;

describeLive('Milestone 02 — BE-10 complete admission API contract (local Supabase)', () => {
  const notices: ActivationNotice[] = [];
  const app = createApp({
    institutesRouter: createInstitutesRouter({
      auth: createAuthService({
        sendActivation: (notice) => {
          notices.push(notice);
        },
      }),
      rateLimitEnabled: false,
    }),
  });

  const registerInstitute = async (prefix: string) => {
    const suffix = randomUUID().slice(0, 8);
    const email = `${prefix}.${suffix}@example.com`;
    await request(app)
      .post('/v1/institutes/register')
      .send({
        first_name: 'Admin',
        last_name: 'Owner',
        email,
        phone: `+91${randomInt(10_000_000, 99_999_999)}`,
        institute_name: `Institute ${prefix} ${suffix}`,
        city: 'Pune',
        state: 'MH',
      })
      .expect(201);

    const refs = await getRegistrationRefs(email);
    const notice = notices.find((item) => item.email === email);
    if (!notice) throw new Error(`Missing activation notice for ${email}`);
    const activation = await request(app)
      .post('/v1/institutes/activate')
      .send({ token: notice.token, password: 'OwnerPassword123!' })
      .expect(200);
    const token = activation.body.data.access_token as string;
    await request(app)
      .post(`/v1/institutes/${refs.instituteId}/setup`)
      .set('Authorization', `Bearer ${token}`)
      .send({})
      .expect(200);

    return { ...refs, token, suffix, email };
  };

  const activateOwnerPlan = async (
    ownerAuthId: string,
    codePrefix: string,
    options: { branchesLimit?: number; feesEnabled?: boolean; academicEnabled?: boolean } = {},
  ) => {
    await retireTrialForFixture(ownerAuthId);
    const { data: plan, error: planErr } = await adminDb()
      .from('platform_plans')
      .insert({ code: `${codePrefix.toLowerCase()}-plan`, name: `${codePrefix} Plan`, status: 'active' })
      .select('id')
      .single();
    if (planErr || !plan) throw planErr ?? new Error('Plan insert failed');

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
      let isEnabled = true;
      if (f.key === 'fees.enabled' && options.feesEnabled === false) isEnabled = false;
      if (f.key === 'academic.enabled' && options.academicEnabled === false) isEnabled = false;
      const limitValue = f.feature_type === 'limit' ? (f.key === 'branches.limit' ? (options.branchesLimit ?? 5) : 50) : null;
      return { plan_version_id: version.id, feature_id: f.id, is_enabled: isEnabled, limit_value: limitValue };
    });
    const { error: entErr } = await adminDb().from('platform_plan_entitlements').insert(entitlementsPayload);
    if (entErr) throw entErr;

    const { error: pubErr } = await adminDb().from('platform_plan_versions').update({ status: 'published' }).eq('id', version.id);
    if (pubErr) throw pubErr;

    const { error: subErr } = await adminDb().rpc('service_activate_owner_subscription', {
      p_owner_auth_id: ownerAuthId,
      p_plan_version_id: version.id,
      p_payment_confirmed: true,
      p_payment_reference: `TEST-ADM-${codePrefix}`,
    });
    if (subErr) throw subErr;
  };

  const createMemberWithRole = async (input: {
    instituteId: string;
    email: string;
    phone: string;
    roleSystemKey: 'receptionist' | 'professor' | 'accountant';
    branchAccessType: 'all' | 'selected';
    branchIds?: string[];
  }) => {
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
    if (authErr || !authRow) throw authErr ?? new Error('Member auth insert failed');

    const { data: memberRow, error: memberErr } = await adminDb()
      .from('institute_members')
      .insert({
        institute_id: input.instituteId,
        auth_id: authRow.id,
        first_name: 'Staff',
        last_name: input.roleSystemKey,
        email: input.email.toLowerCase(),
        phone: input.phone,
        branch_access_type: input.branchAccessType,
        status: 'active',
      })
      .select('id')
      .single();
    if (memberErr || !memberRow) throw memberErr ?? new Error('Member insert failed');

    const { data: roleRow, error: roleErr } = await adminDb()
      .from('institute_roles')
      .select('id')
      .eq('institute_id', input.instituteId)
      .eq('system_key', input.roleSystemKey)
      .single();
    if (roleErr || !roleRow) throw roleErr ?? new Error('Role lookup failed');

    const { error: assignErr } = await adminDb()
      .from('institute_member_roles')
      .insert({
        institute_id: input.instituteId,
        member_id: memberRow.id,
        role_id: roleRow.id,
      });
    if (assignErr) throw assignErr;

    if (input.branchAccessType === 'selected' && input.branchIds?.length) {
      const { error: branchErr } = await adminDb()
        .from('institute_member_branches')
        .insert(
          input.branchIds.map((branchId) => ({
            institute_id: input.instituteId,
            member_id: memberRow.id,
            branch_id: branchId,
          })),
        );
      if (branchErr) throw branchErr;
    }

    const loginRes = await request(app)
      .post('/v1/auth/institute/login')
      .send({ identifier: input.email, password })
      .expect(200);

    return {
      authId: authRow.id,
      memberId: memberRow.id,
      token: loginRes.body.data.access_token as string,
    };
  };

  it('supports complete student registration, enquiry conversion, profile reuse without overwrite, batch/pricing/installments, payment+receipt, retry and rollback', async () => {
    const inst = await registerInstitute('adm-main');
    const { authId, instituteId, mainBranchId, token, suffix } = inst;
    await activateOwnerPlan(authId, `adm-${suffix}`, { branchesLimit: 5 });

    // Create secondary branch, academic sessions, courses (all + selected + override), and batches
    const branch2Res = await request(app)
      .post(`/v1/institutes/${instituteId}/branches`)
      .set('Authorization', `Bearer ${token}`)
      .send({ name: 'West Campus', city: 'Pune', state: 'MH' })
      .expect(201);
    const branch2Id = branch2Res.body.data.branch.id as string;

    const { data: sessions, error: sessErr } = await adminDb()
      .from('academic_sessions')
      .insert([
        { institute_id: instituteId, name: '2026-27', start_date: '2026-04-01', end_date: '2027-03-31', status: 'active' },
        { institute_id: instituteId, name: '2027-28', start_date: '2027-04-01', end_date: '2028-03-31', status: 'upcoming' },
      ])
      .select('id,name');
    if (sessErr || !sessions?.length) throw sessErr ?? new Error('Sessions insert failed');
    const session1Id = sessions.find((s) => s.name === '2026-27')!.id;
    const session2Id = sessions.find((s) => s.name === '2027-28')!.id;

    const { data: courses, error: courseErr } = await adminDb()
      .from('academic_courses')
      .insert([
        { institute_id: instituteId, code: `JEE-${suffix}`, name: 'JEE Foundation', base_fee: 10000, branch_availability_type: 'all', status: 'active' },
        { institute_id: instituteId, code: `NEET-${suffix}`, name: 'NEET Crash', base_fee: 5000, branch_availability_type: 'selected', status: 'active' },
      ])
      .select('id,code');
    if (courseErr || !courses?.length) throw courseErr ?? new Error('Courses insert failed');
    const jeeCourseId = courses.find((c) => c.code === `JEE-${suffix}`)!.id;
    const neetCourseId = courses.find((c) => c.code === `NEET-${suffix}`)!.id;

    // Branch override for JEE at branch2 (8000) and selected branch availability for NEET at mainBranch only
    const { error: cbErr } = await adminDb()
      .from('academic_course_branches')
      .insert([
        { institute_id: instituteId, course_id: jeeCourseId, branch_id: branch2Id, fee_override: 8000 },
        { institute_id: instituteId, course_id: neetCourseId, branch_id: mainBranchId, fee_override: null },
      ]);
    if (cbErr) throw cbErr;

    const { data: batches, error: batchErr } = await adminDb()
      .from('academic_batches')
      .insert([
        { institute_id: instituteId, branch_id: mainBranchId, course_id: jeeCourseId, session_id: session1Id, code: `B1-${suffix}`, name: 'JEE Morning', capacity: 1, status: 'active' },
        { institute_id: instituteId, branch_id: mainBranchId, course_id: jeeCourseId, session_id: session2Id, code: `B2-${suffix}`, name: 'JEE Next Session', capacity: 5, status: 'upcoming' },
        { institute_id: instituteId, branch_id: mainBranchId, course_id: neetCourseId, session_id: session1Id, code: `B3-${suffix}`, name: 'NEET Roll Test', capacity: 5, status: 'active' },
      ])
      .select('id,code');
    if (batchErr || !batches?.length) throw batchErr ?? new Error('Batches insert failed');
    const batch1Id = batches.find((b) => b.code === `B1-${suffix}`)!.id;
    const batch2Id = batches.find((b) => b.code === `B2-${suffix}`)!.id;
    const batch3Id = batches.find((b) => b.code === `B3-${suffix}`)!.id;

    // 1. Direct admission with COMPLETE student info, multiple guardians, education, discount, scholarship, additional charges, installments, batch & roll number
    const fullAdmission = await request(app)
      .post(`/v1/institutes/${instituteId}/admissions`)
      .set('Authorization', `Bearer ${token}`)
      .send({
        course_id: jeeCourseId,
        branch_id: mainBranchId,
        session_id: session1Id,
        admission_date: '2026-12-16',
        start_date: '2026-12-20',
        expected_end_date: '2027-03-31',
        notes: 'Full profile admission',
        idempotency_key: `adm-full-${suffix}`,
        student: {
          first_name: 'Aarav',
          last_name: 'Kulkarni',
          date_of_birth: '2006-05-14',
          gender: 'male',
          email: `aarav.${suffix}@example.com`,
          phone: '+919800000001',
          photo_url: 'https://cdn.example.com/aarav.png',
          blood_group: 'B+',
          address: '101 FC Road',
          city: 'Pune',
          state: 'MH',
          postal_code: '411004',
          notes: 'Prefers morning batch',
          notification_preferences: { sms: true, email: false },
          guardian_details: [
            { name: 'Suresh Kulkarni', relationship: 'father', phone: '+919800000002', email: 'suresh@example.com', occupation: 'Doctor', is_primary: true },
            { name: 'Kavita Kulkarni', relationship: 'mother', phone: '+919800000003', occupation: 'Architect', is_primary: false },
          ],
          education_details: {
            school_name: 'Fergusson Junior College',
            board: 'Maharashtra State Board',
            qualification: '11th',
            passing_year: 2026,
            percentage: 93.25,
          },
        },
        discount_type: 'percentage',
        discount_value: 10, // 1000 off 10000
        scholarship_amount: 500,
        additional_charges: [{ name: 'Study Material', amount: 250.5 }],
        // agreed = 10000 - 1000 - 500 + 250.50 = 8750.50
        installments: [
          { amount: 4750.5, due_date: '2026-12-16', name: 'Down Payment' },
          { amount: 4000, due_date: '2027-01-15', name: 'Second Term' },
        ],
        batch_id: batch1Id,
        roll_number: 'R-001',
      })
      .expect(201);

    expect(fullAdmission.body.data.replayed).toBe(false);
    expect(fullAdmission.body.data.student_id).toBeTruthy();
    expect(fullAdmission.body.data.fee_agreement_id).toBeTruthy();
    expect(fullAdmission.body.data.fee_agreement.agreed_amount).toBe(8750.5);
    expect(fullAdmission.body.data.installments).toHaveLength(2);
    expect(fullAdmission.body.data.batch_assignment.roll_number).toBe('R-001');

    // Verify GET /enrollments/:enrollmentId returns fee_agreement_id, fee_agreement, installments, batch_assignments
    const enrollmentDetailRes = await request(app)
      .get(`/v1/institutes/${instituteId}/enrollments/${fullAdmission.body.data.enrollment.id}`)
      .set('Authorization', `Bearer ${token}`)
      .expect(200);
    expect(enrollmentDetailRes.body.data.enrollment.fee_agreement_id).toBe(fullAdmission.body.data.fee_agreement_id);
    expect(enrollmentDetailRes.body.data.enrollment.installments).toHaveLength(2);
    expect(enrollmentDetailRes.body.data.enrollment.batch_assignments).toHaveLength(1);

    // Verify all personal, guardian & education fields persisted on student profile
    const aaravId = fullAdmission.body.data.student_id as string;
    const studentProfileRes = await request(app)
      .get(`/v1/institutes/${instituteId}/students/${aaravId}`)
      .set('Authorization', `Bearer ${token}`)
      .expect(200);
    const aarav = studentProfileRes.body.data.student;
    expect(aarav.photo_url).toBe('https://cdn.example.com/aarav.png');
    expect(aarav.blood_group).toBe('B+');
    expect(aarav.address).toBe('101 FC Road');
    expect(aarav.city).toBe('Pune');
    expect(aarav.state).toBe('MH');
    expect(aarav.postal_code).toBe('411004');
    expect(aarav.notification_preferences).toEqual({ sms: true, email: false });
    expect(aarav.guardian_details).toHaveLength(2);
    expect(aarav.education_details).toMatchObject({
      school_name: 'Fergusson Junior College',
      board: 'Maharashtra State Board',
      qualification: '11th',
      passing_year: 2026,
      percentage: 93.25,
    });

    // 2. Admission idempotent replay returns complete identifiers & objects (no duplicate enrollment)
    const replayRes = await request(app)
      .post(`/v1/institutes/${instituteId}/admissions`)
      .set('Authorization', `Bearer ${token}`)
      .send({
        course_id: jeeCourseId,
        branch_id: mainBranchId,
        session_id: session1Id,
        idempotency_key: `adm-full-${suffix}`,
        student: { first_name: 'Aarav' },
      })
      .expect(201);
    expect(replayRes.body.data.replayed).toBe(true);
    expect(replayRes.body.data.enrollment.id).toBe(fullAdmission.body.data.enrollment.id);
    expect(replayRes.body.data.student_id).toBe(aaravId);
    expect(replayRes.body.data.fee_agreement_id).toBe(fullAdmission.body.data.fee_agreement_id);
    expect(replayRes.body.data.installments).toHaveLength(2);
    expect(replayRes.body.data.batch_assignment.id).toBe(fullAdmission.body.data.batch_assignment.id);

    // Incompatible idempotency key reuse fails with 409
    await request(app)
      .post(`/v1/institutes/${instituteId}/admissions`)
      .set('Authorization', `Bearer ${token}`)
      .send({
        course_id: neetCourseId,
        branch_id: mainBranchId,
        idempotency_key: `adm-full-${suffix}`,
        student_id: aaravId,
      })
      .expect(409);

    // 3. Duplicate student profile & duplicate active enrollment prevention
    const dupStudentRes = await request(app)
      .post(`/v1/institutes/${instituteId}/admissions`)
      .set('Authorization', `Bearer ${token}`)
      .send({
        course_id: neetCourseId,
        branch_id: mainBranchId,
        idempotency_key: `adm-dup-stu-${suffix}`,
        student: {
          first_name: 'Aarav',
          last_name: 'Kulkarni',
          date_of_birth: '2006-05-14',
          phone: '+919800000001',
        },
      })
      .expect(409);
    expect(dupStudentRes.body.error.code).toBe('STUDENT_DUPLICATE_SUSPECTED');

    const dupEnrollRes = await request(app)
      .post(`/v1/institutes/${instituteId}/admissions`)
      .set('Authorization', `Bearer ${token}`)
      .send({
        course_id: jeeCourseId,
        branch_id: mainBranchId,
        session_id: session1Id,
        student_id: aaravId,
        idempotency_key: `adm-dup-enr-${suffix}`,
      })
      .expect(409);
    expect(dupEnrollRes.body.error.code).toBe('DUPLICATE_ACTIVE_ENROLLMENT');

    // 4. Existing student admission into another course, reusing profile & completing only missing fields without overwriting existing ones
    const secondCourseAdm = await request(app)
      .post(`/v1/institutes/${instituteId}/admissions`)
      .set('Authorization', `Bearer ${token}`)
      .send({
        course_id: neetCourseId,
        branch_id: mainBranchId,
        session_id: session1Id,
        student_id: aaravId,
        idempotency_key: `adm-existing-${suffix}`,
        student: {
          first_name: 'ShouldNotOverwrite',
          blood_group: 'O-', // Already B+, must NOT overwrite
          address: 'ShouldNotOverwrite',
          notification_preferences: { email: true, whatsapp: true }, // email already false (must stay false), whatsapp missing (must be added)
        },
      })
      .expect(201);
    expect(secondCourseAdm.body.data.student_id).toBe(aaravId);
    expect(secondCourseAdm.body.data.batch_assignment).toBeNull();
    const afterReuseProfile = await request(app)
      .get(`/v1/institutes/${instituteId}/students/${aaravId}`)
      .set('Authorization', `Bearer ${token}`)
      .expect(200);
    expect(afterReuseProfile.body.data.student.first_name).toBe('Aarav');
    expect(afterReuseProfile.body.data.student.blood_group).toBe('B+');
    expect(afterReuseProfile.body.data.student.notification_preferences).toEqual({
      sms: true,
      email: false,
      whatsapp: true,
    });

    // 5. Initial payment + receipt retrieval + failed payment & safe independent retry
    const agreementId = fullAdmission.body.data.fee_agreement_id as string;
    // Failed payment (invalid amount 0 -> 400) does not create duplicate admission
    await request(app)
      .post(`/v1/institutes/${instituteId}/fee-agreements/${agreementId}/payments`)
      .set('Authorization', `Bearer ${token}`)
      .send({
        branch_id: mainBranchId,
        amount: 0,
        payment_method: 'upi',
        idempotency_key: `pay-bad-${suffix}`,
      })
      .expect(400);

    // Safe independent retry succeeds
    const paymentRes = await request(app)
      .post(`/v1/institutes/${instituteId}/fee-agreements/${agreementId}/payments`)
      .set('Authorization', `Bearer ${token}`)
      .send({
        branch_id: mainBranchId,
        amount: 4750.5,
        payment_method: 'upi',
        transaction_reference: `UTR-${suffix}`,
        idempotency_key: `pay-init-${suffix}`,
      })
      .expect(201);
    expect(paymentRes.body.data.replayed).toBe(false);
    expect(paymentRes.body.data.allocated_amount).toBe(4750.5);
    const paymentId = paymentRes.body.data.payment.id as string;
    const receiptId = paymentRes.body.data.receipt.id as string;

    // Retrieve receipt via both endpoints
    const receiptByPayment = await request(app)
      .get(`/v1/institutes/${instituteId}/payments/${paymentId}/receipt`)
      .set('Authorization', `Bearer ${token}`)
      .expect(200);
    expect(receiptByPayment.body.data.receipt.id).toBe(receiptId);
    const receiptById = await request(app)
      .get(`/v1/institutes/${instituteId}/receipts/${receiptId}`)
      .set('Authorization', `Bearer ${token}`)
      .expect(200);
    expect(receiptById.body.data.receipt.receipt_number).toMatch(/^RCP-2026-/);

    // Payment idempotency replay
    const paymentReplay = await request(app)
      .post(`/v1/institutes/${instituteId}/fee-agreements/${agreementId}/payments`)
      .set('Authorization', `Bearer ${token}`)
      .send({
        branch_id: mainBranchId,
        amount: 4750.5,
        payment_method: 'upi',
        idempotency_key: `pay-init-${suffix}`,
      })
      .expect(201);
    expect(paymentReplay.body.data.replayed).toBe(true);
    expect(paymentReplay.body.data.payment.id).toBe(paymentId);

    // 6. Enquiry conversion completing missing student info + partial conversion across multiple interested courses
    const enqRes = await request(app)
      .post(`/v1/institutes/${instituteId}/enquiries`)
      .set('Authorization', `Bearer ${token}`)
      .send({
        student_name: 'Meera',
        email: `meera.${suffix}@example.com`,
        phone: '+919800000010',
        guardian_name: 'Anil Joshi',
        guardian_phone: '+919800000011',
        source: 'walk_in',
        branch_id: mainBranchId,
        course_ids: [jeeCourseId, neetCourseId],
      })
      .expect(201);
    const enquiryId = enqRes.body.data.enquiry.id as string;

    // Convert first course while supplying missing student fields (without re-sending first_name/email/phone/guardians)
    const enqConvert1 = await request(app)
      .post(`/v1/institutes/${instituteId}/admissions`)
      .set('Authorization', `Bearer ${token}`)
      .send({
        course_id: neetCourseId,
        branch_id: mainBranchId,
        session_id: session1Id,
        enquiry_id: enquiryId,
        idempotency_key: `adm-enq1-${suffix}`,
        student: {
          last_name: 'Joshi',
          date_of_birth: '2007-02-20',
          blood_group: 'A+',
          address: '77 JM Road',
          city: 'Pune',
          education_details: { school_name: 'Modern High', board: 'SSC', percentage: 88 },
        },
      })
      .expect(201);
    const meeraId = enqConvert1.body.data.student_id as string;
    const meeraProfile = await request(app)
      .get(`/v1/institutes/${instituteId}/students/${meeraId}`)
      .set('Authorization', `Bearer ${token}`)
      .expect(200);
    expect(meeraProfile.body.data.student.first_name).toBe('Meera');
    expect(meeraProfile.body.data.student.last_name).toBe('Joshi');
    expect(meeraProfile.body.data.student.email).toBe(`meera.${suffix}@example.com`);
    expect(meeraProfile.body.data.student.address).toBe('77 JM Road');
    expect(meeraProfile.body.data.student.guardian_details[0].name).toBe('Anil Joshi');

    // Verify enquiry conversion metadata preserved
    const convertedEnq = await request(app)
      .get(`/v1/institutes/${instituteId}/enquiries/${enquiryId}`)
      .set('Authorization', `Bearer ${token}`)
      .expect(200);
    expect(convertedEnq.body.data.enquiry.status).toBe('converted');
    expect(convertedEnq.body.data.enquiry.student_id).toBe(meeraId);
    const firstConvertedAt = convertedEnq.body.data.enquiry.converted_at as string;
    expect(firstConvertedAt).toBeTruthy();

    // Partial conversion of second interested course on the same enquiry with branch override pricing (8000) & zero-fee discount
    const enqConvert2 = await request(app)
      .post(`/v1/institutes/${instituteId}/admissions`)
      .set('Authorization', `Bearer ${token}`)
      .send({
        course_id: jeeCourseId,
        branch_id: branch2Id,
        session_id: session1Id,
        enquiry_id: enquiryId,
        idempotency_key: `adm-enq2-${suffix}`,
        discount_type: 'fixed',
        discount_value: 8000,
        installments: [],
        student: {
          address: 'ShouldNotOverwrite77JM',
          postal_code: '411005', // Missing field should be completed
        },
      })
      .expect(201);
    expect(enqConvert2.body.data.student_id).toBe(meeraId);
    expect(enqConvert2.body.data.fee_agreement.base_amount).toBe(8000);
    expect(enqConvert2.body.data.fee_agreement.agreed_amount).toBe(0);
    expect(enqConvert2.body.data.installments).toEqual([]);

    const meeraAfterSecond = await request(app)
      .get(`/v1/institutes/${instituteId}/students/${meeraId}`)
      .set('Authorization', `Bearer ${token}`)
      .expect(200);
    expect(meeraAfterSecond.body.data.student.address).toBe('77 JM Road');
    expect(meeraAfterSecond.body.data.student.postal_code).toBe('411005');

    // 7. Required-only direct admission + batch capacity/session/course-availability checks + atomic rollback
    const minAdm = await request(app)
      .post(`/v1/institutes/${instituteId}/admissions`)
      .set('Authorization', `Bearer ${token}`)
      .send({
        course_id: jeeCourseId,
        branch_id: branch2Id,
        idempotency_key: `adm-min-${suffix}`,
        student: { first_name: 'Rohan' },
      })
      .expect(201);
    expect(minAdm.body.data.fee_agreement.base_amount).toBe(8000);
    expect(minAdm.body.data.installments).toHaveLength(1);
    expect(minAdm.body.data.installments[0].amount).toBe(8000);

    // Course not available at branch2 (NEET is selected for mainBranch only)
    await request(app)
      .post(`/v1/institutes/${instituteId}/admissions`)
      .set('Authorization', `Bearer ${token}`)
      .send({
        course_id: neetCourseId,
        branch_id: branch2Id,
        idempotency_key: `adm-unavail-${suffix}`,
        student: { first_name: 'NoBranch' },
      })
      .expect(409);

    // Batch session mismatch (batch2 is session2Id, admission requests session1Id) -> atomic rollback
    const mismatchKey = `adm-sess-mismatch-${suffix}`;
    const mismatchRes = await request(app)
      .post(`/v1/institutes/${instituteId}/admissions`)
      .set('Authorization', `Bearer ${token}`)
      .send({
        course_id: jeeCourseId,
        branch_id: mainBranchId,
        session_id: session1Id,
        batch_id: batch2Id,
        idempotency_key: mismatchKey,
        student: { first_name: 'RollbackBatchSession' },
      })
      .expect(409);
    expect(mismatchRes.body.error.code).toBe('BATCH_SESSION_MISMATCH');

    // Batch capacity exceeded (batch1 capacity is 1, already taken by Aarav) -> atomic rollback (no orphan student or enrollment)
    const capKey = `adm-cap-${suffix}`;
    const capRes = await request(app)
      .post(`/v1/institutes/${instituteId}/admissions`)
      .set('Authorization', `Bearer ${token}`)
      .send({
        course_id: jeeCourseId,
        branch_id: mainBranchId,
        session_id: session1Id,
        batch_id: batch1Id,
        idempotency_key: capKey,
        student: { first_name: 'RollbackCapacityStudent', email: `rollback.cap.${suffix}@example.com` },
      })
      .expect(409);
    expect(capRes.body.error.code).toBe('BATCH_CAPACITY_EXCEEDED');

    const { data: orphanStudents } = await adminDb()
      .from('students')
      .select('id')
      .eq('institute_id', instituteId)
      .eq('email', `rollback.cap.${suffix}@example.com`);
    expect(orphanStudents).toEqual([]);
    const { data: orphanEnrollments } = await adminDb()
      .from('student_enrollments')
      .select('id')
      .eq('institute_id', instituteId)
      .eq('idempotency_key', capKey);
    expect(orphanEnrollments).toEqual([]);

    // Roll number conflict in batch3 (capacity 5)
    await request(app)
      .post(`/v1/institutes/${instituteId}/admissions`)
      .set('Authorization', `Bearer ${token}`)
      .send({
        course_id: neetCourseId,
        branch_id: mainBranchId,
        session_id: session1Id,
        batch_id: batch3Id,
        roll_number: 'NR-10',
        idempotency_key: `adm-roll1-${suffix}`,
        student: { first_name: 'RollOne' },
      })
      .expect(201);

    const rollConflictRes = await request(app)
      .post(`/v1/institutes/${instituteId}/admissions`)
      .set('Authorization', `Bearer ${token}`)
      .send({
        course_id: neetCourseId,
        branch_id: mainBranchId,
        session_id: session1Id,
        batch_id: batch3Id,
        roll_number: 'NR-10',
        idempotency_key: `adm-roll2-${suffix}`,
        student: { first_name: 'RollTwo' },
      })
      .expect(409);
    expect(rollConflictRes.body.error.code).toBe('BATCH_ROLL_NUMBER_CONFLICT');

    // Zero-fee admission rejects non-empty installment schedule
    await request(app)
      .post(`/v1/institutes/${instituteId}/admissions`)
      .set('Authorization', `Bearer ${token}`)
      .send({
        course_id: neetCourseId,
        branch_id: mainBranchId,
        discount_type: 'fixed',
        discount_value: 5000,
        installments: [{ amount: 100, due_date: '2026-12-20' }],
        idempotency_key: `adm-zero-bad-${suffix}`,
        student: { first_name: 'ZeroBadInstallments' },
      })
      .expect(400);
  }, 45_000);

  it('enforces tenant isolation, branch authorization, RBAC permissions, and subscription/feature entitlements', async () => {
    const instA = await registerInstitute('adm-sec-a');
    const instB = await registerInstitute('adm-sec-b');
    await activateOwnerPlan(instA.authId, `sec-${instA.suffix}`, { branchesLimit: 5 });

    const branch2Res = await request(app)
      .post(`/v1/institutes/${instA.instituteId}/branches`)
      .set('Authorization', `Bearer ${instA.token}`)
      .send({ name: 'Branch Two', city: 'Mumbai', state: 'MH' })
      .expect(201);
    const branch2Id = branch2Res.body.data.branch.id as string;

    const { data: courseA, error: courseErr } = await adminDb()
      .from('academic_courses')
      .insert({
        institute_id: instA.instituteId,
        code: `SEC-${instA.suffix}`,
        name: 'Security Course',
        base_fee: 3000,
        branch_availability_type: 'all',
        status: 'active',
      })
      .select('id')
      .single();
    if (courseErr || !courseA) throw courseErr ?? new Error('Course insert failed');

    // Receptionist restricted to mainBranchId ONLY:
    // - CAN admit on mainBranchId without student.fees.manage
    // - CANNOT admit on branch2Id (403)
    // - CANNOT collect payment without student.fees.manage (403)
    const receptionist = await createMemberWithRole({
      instituteId: instA.instituteId,
      email: `rec.${instA.suffix}@example.com`,
      phone: `+91${randomInt(10_000_000, 99_999_999)}`,
      roleSystemKey: 'receptionist',
      branchAccessType: 'selected',
      branchIds: [instA.mainBranchId],
    });

    const recAdm = await request(app)
      .post(`/v1/institutes/${instA.instituteId}/admissions`)
      .set('Authorization', `Bearer ${receptionist.token}`)
      .send({
        course_id: courseA.id,
        branch_id: instA.mainBranchId,
        idempotency_key: `rec-adm-${instA.suffix}`,
        student: { first_name: 'ReceptionistStudent' },
      })
      .expect(201);
    const recAgreementId = recAdm.body.data.fee_agreement_id as string;

    // Unauthorized branch
    await request(app)
      .post(`/v1/institutes/${instA.instituteId}/admissions`)
      .set('Authorization', `Bearer ${receptionist.token}`)
      .send({
        course_id: courseA.id,
        branch_id: branch2Id,
        idempotency_key: `rec-branch2-${instA.suffix}`,
        student: { first_name: 'BlockedBranch' },
      })
      .expect(403);

    // Branch-restricted receptionist cannot convert an enquiry belonging to an unauthorized branch
    const branch2EnquiryRes = await request(app)
      .post(`/v1/institutes/${instA.instituteId}/enquiries`)
      .set('Authorization', `Bearer ${instA.token}`)
      .send({
        student_name: 'Branch2Lead',
        phone: `+91${randomInt(10_000_000, 99_999_999)}`,
        source: 'walk_in',
        branch_id: branch2Id,
        course_ids: [courseA.id],
      })
      .expect(201);
    await request(app)
      .post(`/v1/institutes/${instA.instituteId}/admissions`)
      .set('Authorization', `Bearer ${receptionist.token}`)
      .send({
        course_id: courseA.id,
        branch_id: instA.mainBranchId,
        enquiry_id: branch2EnquiryRes.body.data.enquiry.id,
        idempotency_key: `rec-enq-branch2-${instA.suffix}`,
      })
      .expect(403);

    // Receptionist cannot collect payment without student.fees.manage
    await request(app)
      .post(`/v1/institutes/${instA.instituteId}/fee-agreements/${recAgreementId}/payments`)
      .set('Authorization', `Bearer ${receptionist.token}`)
      .send({
        branch_id: instA.mainBranchId,
        amount: 1000,
        payment_method: 'cash',
        idempotency_key: `rec-pay-${instA.suffix}`,
      })
      .expect(403);

    // Accountant (with student.fees.manage) CAN collect payment and retrieve receipt
    const accountant = await createMemberWithRole({
      instituteId: instA.instituteId,
      email: `acc.${instA.suffix}@example.com`,
      phone: `+91${randomInt(10_000_000, 99_999_999)}`,
      roleSystemKey: 'accountant',
      branchAccessType: 'all',
    });

    await request(app)
      .post(`/v1/institutes/${instA.instituteId}/fee-agreements/${recAgreementId}/payments`)
      .set('Authorization', `Bearer ${accountant.token}`)
      .send({
        branch_id: instA.mainBranchId,
        amount: 1000,
        payment_method: 'cash',
        idempotency_key: `acc-pay-${instA.suffix}`,
      })
      .expect(201);

    // Professor lacks student.enrollments.manage -> 403
    const professor = await createMemberWithRole({
      instituteId: instA.instituteId,
      email: `prof.${instA.suffix}@example.com`,
      phone: `+91${randomInt(10_000_000, 99_999_999)}`,
      roleSystemKey: 'professor',
      branchAccessType: 'all',
    });

    await request(app)
      .post(`/v1/institutes/${instA.instituteId}/admissions`)
      .set('Authorization', `Bearer ${professor.token}`)
      .send({
        course_id: courseA.id,
        branch_id: instA.mainBranchId,
        idempotency_key: `prof-adm-${instA.suffix}`,
        student: { first_name: 'BlockedProf' },
      })
      .expect(403);

    // Cross-tenant isolation: instB owner cannot admit into instA
    await request(app)
      .post(`/v1/institutes/${instA.instituteId}/admissions`)
      .set('Authorization', `Bearer ${instB.token}`)
      .send({
        course_id: courseA.id,
        branch_id: instA.mainBranchId,
        idempotency_key: `cross-adm-${instA.suffix}`,
        student: { first_name: 'CrossTenant' },
      })
      .expect(403);

    // Feature entitlement restriction: fees.enabled = false blocks admission (403)
    const instNoFees = await registerInstitute('adm-nofees');
    await activateOwnerPlan(instNoFees.authId, `nofees-${instNoFees.suffix}`, { feesEnabled: false });
    const { data: courseNoFees, error: cnfErr } = await adminDb()
      .from('academic_courses')
      .insert({
        institute_id: instNoFees.instituteId,
        code: `CNF-${instNoFees.suffix}`,
        name: 'No Fees Course',
        base_fee: 1000,
        branch_availability_type: 'all',
        status: 'active',
      })
      .select('id')
      .single();
    if (cnfErr || !courseNoFees) throw cnfErr ?? new Error('Course insert failed');
    await request(app)
      .post(`/v1/institutes/${instNoFees.instituteId}/admissions`)
      .set('Authorization', `Bearer ${instNoFees.token}`)
      .send({
        course_id: courseNoFees.id,
        branch_id: instNoFees.mainBranchId,
        idempotency_key: `nofees-adm-${instNoFees.suffix}`,
        student: { first_name: 'BlockedEntitlement' },
      })
      .expect(403);

    // Subscription restriction: unsubscribed institute cannot admit (403)
    await adminDb().from('platform_subscriptions').update({ status: 'superseded', cancellation_reason: 'TEST_UNSUB' }).eq('owner_auth_id', instA.authId).in('status', ['active', 'trial']);
    await request(app)
      .post(`/v1/institutes/${instA.instituteId}/admissions`)
      .set('Authorization', `Bearer ${instA.token}`)
      .send({
        course_id: courseA.id,
        branch_id: instA.mainBranchId,
        idempotency_key: `unsub-adm-${instA.suffix}`,
        student: { first_name: 'Unsubscribed' },
      })
      .expect(403);
  }, 45_000);
});
