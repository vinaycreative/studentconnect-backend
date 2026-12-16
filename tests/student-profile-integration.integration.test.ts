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

describeLive('Milestone 02 — BE-13 student profile & related data integration (local Supabase)', () => {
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
        first_name: 'Profile',
        last_name: 'Owner',
        email,
        phone: `+91${randomInt(10_000_000, 99_999_999)}`,
        institute_name: `Profile Inst ${prefix} ${suffix}`,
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
    options: { branchesLimit?: number; feesEnabled?: boolean } = {},
  ) => {
    await retireTrialForFixture(ownerAuthId);
    await adminDb()
      .from('platform_subscriptions')
      .update({ status: 'expired' })
      .eq('owner_auth_id', ownerAuthId)
      .in('status', ['active', 'scheduled']);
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

    const entitlementsPayload = (features ?? []).map((f) => ({
      plan_version_id: version.id,
      feature_id: f.id,
      is_enabled: f.key === 'fees.enabled' && options.feesEnabled === false ? false : true,
      limit_value:
        f.feature_type === 'limit' ? (f.key === 'branches.limit' ? (options.branchesLimit ?? 5) : 50) : null,
    }));
    const { error: entErr } = await adminDb().from('platform_plan_entitlements').insert(entitlementsPayload);
    if (entErr) throw entErr;
    const { error: pubErr } = await adminDb()
      .from('platform_plan_versions')
      .update({ status: 'published' })
      .eq('id', version.id);
    if (pubErr) throw pubErr;

    const { error: subErr } = await adminDb().rpc('service_activate_owner_subscription', {
      p_owner_auth_id: ownerAuthId,
      p_plan_version_id: version.id,
      p_payment_confirmed: true,
      p_payment_reference: `TEST-PROF-${codePrefix}`,
    });
    if (subErr) throw subErr;
  };

  const createCustomRoleMember = async (input: {
    instituteId: string;
    email: string;
    phone: string;
    permissionKeys: string[];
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
        first_name: 'Scoped',
        last_name: 'Staff',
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
      .insert({
        institute_id: input.instituteId,
        name: `Custom-${randomUUID().slice(0, 6)}`,
        status: 'active',
      })
      .select('id')
      .single();
    if (roleErr || !roleRow) throw roleErr ?? new Error('Custom role insert failed');

    const { data: perms, error: pErr } = await adminDb()
      .from('institute_permissions')
      .select('id, key')
      .in('key', input.permissionKeys);
    if (pErr || !perms?.length) throw pErr ?? new Error('Permissions lookup failed');

    await adminDb().from('institute_role_permissions').insert(
      perms.map((p) => ({
        institute_id: input.instituteId,
        role_id: roleRow.id,
        permission_id: p.id,
      })),
    );
    await adminDb().from('institute_member_roles').insert({
      institute_id: input.instituteId,
      member_id: memberRow.id,
      role_id: roleRow.id,
    });

    if (input.branchAccessType === 'selected' && input.branchIds?.length) {
      await adminDb().from('institute_member_branches').insert(
        input.branchIds.map((branchId) => ({
          institute_id: input.instituteId,
          member_id: memberRow.id,
          branch_id: branchId,
        })),
      );
    }

    const loginRes = await request(app)
      .post('/v1/auth/institute/login')
      .send({ identifier: input.email, password })
      .expect(200);
    return { token: loginRes.body.data.access_token as string, memberId: memberRow.id };
  };

  it('retrieves unified student overview, multi-branch enrollments, batch transfers, consolidated/overdue financials, payments, receipts, adjustments, refunds, documents, and enforces RBAC & branch isolation', async () => {
    const inst = await registerInstitute('prof-int');
    const instOther = await registerInstitute('prof-other');
    const { authId, instituteId, mainBranchId, token, suffix } = inst;
    await activateOwnerPlan(authId, `prof-${suffix}`, { branchesLimit: 5 });

    const branch2Res = await request(app)
      .post(`/v1/institutes/${instituteId}/branches`)
      .set('Authorization', `Bearer ${token}`)
      .send({ name: 'East Campus', city: 'Pune', state: 'MH' })
      .expect(201);
    const branch2Id = branch2Res.body.data.branch.id as string;

    const { data: session, error: sessErr } = await adminDb()
      .from('academic_sessions')
      .insert({
        institute_id: instituteId,
        name: '2026-27',
        start_date: '2026-04-01',
        end_date: '2027-03-31',
        status: 'active',
      })
      .select('id')
      .single();
    if (sessErr || !session) throw sessErr ?? new Error('Session insert failed');

    const { data: courses, error: cErr } = await adminDb()
      .from('academic_courses')
      .insert([
        { institute_id: instituteId, code: `C1-${suffix}`, name: 'Physics Core', base_fee: 1000, branch_availability_type: 'all', status: 'active' },
        { institute_id: instituteId, code: `C2-${suffix}`, name: 'Chemistry Plus', base_fee: 2000, branch_availability_type: 'all', status: 'active' },
      ])
      .select('id,code');
    if (cErr || !courses?.length) throw cErr ?? new Error('Courses insert failed');
    const course1 = courses.find((c) => c.code === `C1-${suffix}`)!.id;
    const course2 = courses.find((c) => c.code === `C2-${suffix}`)!.id;

    const { data: batches, error: bErr } = await adminDb()
      .from('academic_batches')
      .insert([
        { institute_id: instituteId, branch_id: mainBranchId, course_id: course1, session_id: session.id, code: `B1A-${suffix}`, name: 'Morning Batch', capacity: 10, status: 'active' },
        { institute_id: instituteId, branch_id: mainBranchId, course_id: course1, session_id: session.id, code: `B1B-${suffix}`, name: 'Evening Batch', capacity: 10, status: 'active' },
        { institute_id: instituteId, branch_id: branch2Id, course_id: course2, session_id: session.id, code: `B2A-${suffix}`, name: 'East Batch', capacity: 10, status: 'active' },
      ])
      .select('id,code');
    if (bErr || !batches?.length) throw bErr ?? new Error('Batches insert failed');
    const batch1A = batches.find((b) => b.code === `B1A-${suffix}`)!.id;
    const batch1B = batches.find((b) => b.code === `B1B-${suffix}`)!.id;
    const batch2A = batches.find((b) => b.code === `B2A-${suffix}`)!.id;

    // 1. Student with NO enrollments: overview returns 0 enrollments and 0.00 financial summary
    const emptyStuRes = await request(app)
      .post(`/v1/institutes/${instituteId}/students`)
      .set('Authorization', `Bearer ${token}`)
      .send({ first_name: 'Unenrolled', last_name: 'Student' })
      .expect(201);
    const emptyStuId = emptyStuRes.body.data.student.id as string;

    const emptyOverview = await request(app)
      .get(`/v1/institutes/${instituteId}/students/${emptyStuId}/overview`)
      .set('Authorization', `Bearer ${token}`)
      .expect(200);
    expect(emptyOverview.body.data.enrollment_summary).toEqual({
      total: 0,
      active: 0,
      on_hold: 0,
      completed: 0,
      cancelled: 0,
    });
    expect(emptyOverview.body.data.financial_summary.agreement_count).toBe(0);
    expect(emptyOverview.body.data.financial_summary.outstanding_balance).toBe('0.00');

    // 2. Enquiry -> First Admission (Branch 1, Course 1, with overdue past installment via admission_date: '2026-12-01')
    const enqRes = await request(app)
      .post(`/v1/institutes/${instituteId}/enquiries`)
      .set('Authorization', `Bearer ${token}`)
      .send({
        student_name: 'Priya Nair',
        phone: '+919900000001',
        source: 'website',
        branch_id: mainBranchId,
        course_ids: [course1, course2],
      })
      .expect(201);
    const enquiryId = enqRes.body.data.enquiry.id as string;

    // Course 1 at Branch 1: base 1000 - discount 100 - scholarship 50 + charge 150 = 1000
    // Installment 1: 400 due 2026-12-01 (overdue relative to 2026-12-16!), Installment 2: 600 due 2027-01-15
    const adm1 = await request(app)
      .post(`/v1/institutes/${instituteId}/admissions`)
      .set('Authorization', `Bearer ${token}`)
      .send({
        course_id: course1,
        branch_id: mainBranchId,
        session_id: session.id,
        enquiry_id: enquiryId,
        admission_date: '2026-12-01',
        start_date: '2026-12-02',
        batch_id: batch1A,
        roll_number: 'P-01',
        idempotency_key: `be13-adm1-${suffix}`,
        student: {
          first_name: 'Priya',
          last_name: 'Nair',
          email: `priya.${suffix}@example.com`,
          photo_url: 'https://cdn.example.com/priya.jpg',
          guardian_details: [{ name: 'Ravi Nair', relationship: 'father', phone: '+919900000002', is_primary: true }],
          education_details: { school_name: 'St. Xavier', board: 'ICSE', qualification: '10th', passing_year: 2025, percentage: 95 },
        },
        discount_type: 'fixed',
        discount_value: 100,
        scholarship_amount: 50,
        additional_charges: [{ name: 'Lab Kit', amount: 150 }],
        installments: [
          { amount: 400, due_date: '2026-12-01', name: 'Overdue Inst 1' },
          { amount: 600, due_date: '2027-01-15', name: 'Future Inst 2' },
        ],
      })
      .expect(201);
    const studentId = adm1.body.data.student_id as string;
    const enr1Id = adm1.body.data.enrollment.id as string;
    const agr1Id = adm1.body.data.fee_agreement_id as string;

    // Update student profile notes
    await request(app)
      .patch(`/v1/institutes/${instituteId}/students/${studentId}`)
      .set('Authorization', `Bearer ${token}`)
      .send({ notes: 'Updated profile notes' })
      .expect(200);

    // Batch transfer on Course 1 (batch1A -> batch1B) preserves historical assignment
    await request(app)
      .post(`/v1/institutes/${instituteId}/enrollments/${enr1Id}/batch-transfers`)
      .set('Authorization', `Bearer ${token}`)
      .send({ batch_id: batch1B, start_date: '2026-12-10', roll_number: 'P-12', change_reason: 'Timing change' })
      .expect(201);

    // 3. Second simultaneous enrollment at Branch 2 (Course 2: base 2000, full payment due 2027-02-01)
    const adm2 = await request(app)
      .post(`/v1/institutes/${instituteId}/admissions`)
      .set('Authorization', `Bearer ${token}`)
      .send({
        course_id: course2,
        branch_id: branch2Id,
        session_id: session.id,
        student_id: studentId,
        admission_date: '2026-12-16',
        batch_id: batch2A,
        roll_number: 'C-07',
        idempotency_key: `be13-adm2-${suffix}`,
        installments: [{ amount: 2000, due_date: '2027-02-01', name: 'Course 2 Fee' }],
      })
      .expect(201);
    const enr2Id = adm2.body.data.enrollment.id as string;
    const agr2Id = adm2.body.data.fee_agreement_id as string;

    // 4. Financial transactions across both enrollments:
    // Agr 1: pay 200 (partially pays overdue 400 -> 200 still overdue!), pay 100 and void it, adjust -100 (concession -> effective 900, reschedule 300 due 2026-12-01 + 600 due 2027-01-15 -> 100 overdue)
    const pay1 = await request(app)
      .post(`/v1/institutes/${instituteId}/fee-agreements/${agr1Id}/payments`)
      .set('Authorization', `Bearer ${token}`)
      .send({ branch_id: mainBranchId, amount: 200, payment_method: 'cash', idempotency_key: `p1-${suffix}` })
      .expect(201);
    const pay1Id = pay1.body.data.payment.id as string;

    const payVoid = await request(app)
      .post(`/v1/institutes/${instituteId}/fee-agreements/${agr1Id}/payments`)
      .set('Authorization', `Bearer ${token}`)
      .send({ branch_id: mainBranchId, amount: 100, payment_method: 'upi', idempotency_key: `pvoid-${suffix}` })
      .expect(201);
    await request(app)
      .post(`/v1/institutes/${instituteId}/payments/${payVoid.body.data.payment.id}/void`)
      .set('Authorization', `Bearer ${token}`)
      .send({ reason: 'Entered twice' })
      .expect(200);

    // Reverse allocation of 50 on pay1 (leaving 150 allocated, 50 unallocated credit!)
    const pay1Detail = await request(app)
      .get(`/v1/institutes/${instituteId}/payments/${pay1Id}`)
      .set('Authorization', `Bearer ${token}`)
      .expect(200);
    const alloc1Id = pay1Detail.body.data.payment.allocations[0].id as string;
    await request(app)
      .post(`/v1/institutes/${instituteId}/allocations/${alloc1Id}/reverse`)
      .set('Authorization', `Bearer ${token}`)
      .send({ amount: 50, reason: 'Partial reversal test' })
      .expect(200);

    // Adjustment -100 on Agr 1 with updated installments (300 overdue due 2026-12-01 + 600 due 2027-01-15 = 900 effective)
    await request(app)
      .post(`/v1/institutes/${instituteId}/fee-agreements/${agr1Id}/adjustments`)
      .set('Authorization', `Bearer ${token}`)
      .send({
        adjustment_type: 'concession',
        direction: 'decrease',
        amount: 100,
        reason: 'Sibling concession',
        idempotency_key: `adj1-${suffix}`,
        installments: [
          { amount: 300, due_date: '2026-12-01', name: 'Inst 1' },
          { amount: 600, due_date: '2027-01-15', name: 'Inst 2' },
        ],
      })
      .expect(201);

    // Agr 2 (Branch 2): pay 1000, refund 250 -> net paid 750, outstanding 1250
    const pay2 = await request(app)
      .post(`/v1/institutes/${instituteId}/fee-agreements/${agr2Id}/payments`)
      .set('Authorization', `Bearer ${token}`)
      .send({ branch_id: branch2Id, amount: 1000, payment_method: 'bank_transfer', idempotency_key: `p2-${suffix}` })
      .expect(201);
    await request(app)
      .post(`/v1/institutes/${instituteId}/payments/${pay2.body.data.payment.id}/refunds`)
      .set('Authorization', `Bearer ${token}`)
      .send({
        branch_id: branch2Id,
        amount: 250,
        refund_method: 'bank_transfer',
        reason: 'Scholarship refund',
        idempotency_key: `ref2-${suffix}`,
      })
      .expect(201);

    // 5. Documents: upload & verify, check hydrated file metadata
    const docCreate = await request(app)
      .post(`/v1/institutes/${instituteId}/students/${studentId}/documents`)
      .set('Authorization', `Bearer ${token}`)
      .send({
        file: {
          storage_provider: 'supabase',
          storage_key: `students/${studentId}/id-card.pdf`,
          original_filename: 'aadhaar.pdf',
          mime_type: 'application/pdf',
          size_bytes: 2048,
        },
        document_type: 'id_proof',
        name: 'Aadhaar Card',
      })
      .expect(201);
    await request(app)
      .patch(`/v1/institutes/${instituteId}/students/${studentId}/documents/${docCreate.body.data.document.id}`)
      .set('Authorization', `Bearer ${token}`)
      .send({ verification_status: 'verified' })
      .expect(200);

    const docsList = await request(app)
      .get(`/v1/institutes/${instituteId}/students/${studentId}/documents`)
      .set('Authorization', `Bearer ${token}`)
      .expect(200);
    expect(docsList.body.data.documents).toHaveLength(1);
    expect(docsList.body.data.documents[0].file.original_filename).toBe('aadhaar.pdf');
    expect(docsList.body.data.documents[0].verification_status).toBe('verified');

    // 6. Overview for Owner (all branches):
    // Agr1: agreed 1000, adj -100, effective 900, paid 200, outstanding 700, overdue 300 - 150 = 150, unallocated 50, next_due 2026-12-01
    // Agr2: agreed 2000, adj 0, effective 2000, paid 750 (1000 - 250), outstanding 1250, overdue 0, unallocated 0, next_due 2027-02-01
    // Consolidated: agreed 3000, adj -100, effective 2900, paid 950, outstanding 1950, overdue 150, unallocated 50, next_due 2026-12-01
    const ownerOverview = await request(app)
      .get(`/v1/institutes/${instituteId}/students/${studentId}/overview`)
      .set('Authorization', `Bearer ${token}`)
      .expect(200);
    expect(ownerOverview.body.data.student.notes).toBe('Updated profile notes');
    expect(ownerOverview.body.data.enrollment_summary).toEqual({
      total: 2,
      active: 2,
      on_hold: 0,
      completed: 0,
      cancelled: 0,
    });
    expect(ownerOverview.body.data.financial_summary).toMatchObject({
      agreement_count: 2,
      base_amount: '3000.00',
      discount_amount: '100.00',
      scholarship_amount: '50.00',
      additional_charges_amount: '150.00',
      agreed_amount: '3000.00',
      effective_adjustment_amount: '-100.00',
      effective_amount: '2900.00',
      paid_amount: '950.00',
      outstanding_balance: '1950.00',
      overdue_amount: '150.00',
      unallocated_credit: '50.00',
      next_due_date: '2026-12-01',
    });
    expect(ownerOverview.body.data.document_summary).toEqual({
      total: 1,
      pending: 0,
      verified: 1,
      rejected: 0,
    });
    expect(ownerOverview.body.data.enquiries).toHaveLength(1);
    expect(ownerOverview.body.data.enquiries[0].id).toBe(enquiryId);

    // 7. Hydrated enrollments, student-scoped fee agreements, payments, receipts, adjustments, refunds with pagination
    const enrList = await request(app)
      .get(`/v1/institutes/${instituteId}/enrollments`)
      .query({ student_id: studentId })
      .set('Authorization', `Bearer ${token}`)
      .expect(200);
    expect(enrList.body.data.enrollments).toHaveLength(2);
    const enr1Item = enrList.body.data.enrollments.find((e: { id: string }) => e.id === enr1Id);
    expect(enr1Item.course.name).toBe('Physics Core');
    expect(enr1Item.session.name).toBe('2026-27');
    expect(enr1Item.current_batch_assignment.batch.id).toBe(batch1B);
    expect(enr1Item.current_batch_assignment.roll_number).toBe('P-12');
    expect(enr1Item.batch_assignments).toHaveLength(2); // batch1B + historical batch1A

    const agrList = await request(app)
      .get(`/v1/institutes/${instituteId}/fee-agreements`)
      .query({ student_id: studentId })
      .set('Authorization', `Bearer ${token}`)
      .expect(200);
    expect(agrList.body.data.agreements).toHaveLength(2);

    const payList = await request(app)
      .get(`/v1/institutes/${instituteId}/payments`)
      .query({ student_id: studentId, limit: 2, offset: 0 })
      .set('Authorization', `Bearer ${token}`)
      .expect(200);
    expect(payList.body.pagination.total).toBe(3); // pay1 + payVoid + pay2
    expect(payList.body.data.payments).toHaveLength(2);
    expect(payList.body.data.payments[0].enrollment_id).toBeTruthy();

    const rcpList = await request(app)
      .get(`/v1/institutes/${instituteId}/receipts`)
      .query({ student_id: studentId })
      .set('Authorization', `Bearer ${token}`)
      .expect(200);
    expect(rcpList.body.pagination.total).toBe(3); // includes voided receipt snapshot

    const adjList = await request(app)
      .get(`/v1/institutes/${instituteId}/fee-adjustments`)
      .query({ student_id: studentId })
      .set('Authorization', `Bearer ${token}`)
      .expect(200);
    expect(adjList.body.pagination.total).toBe(1);

    const refList = await request(app)
      .get(`/v1/institutes/${instituteId}/fee-refunds`)
      .query({ student_id: studentId })
      .set('Authorization', `Bearer ${token}`)
      .expect(200);
    expect(refList.body.pagination.total).toBe(1);

    // 8. Branch-restricted staff (mainBranchId ONLY) sees ONLY Branch 1 enrollment & Branch 1 financials!
    const branch1Member = await createCustomRoleMember({
      instituteId,
      email: `b1only.${suffix}@example.com`,
      phone: `+91${randomInt(10_000_000, 99_999_999)}`,
      permissionKeys: ['student.profiles.read', 'student.enrollments.read', 'student.fees.read'],
      branchAccessType: 'selected',
      branchIds: [mainBranchId],
    });
    const b1Overview = await request(app)
      .get(`/v1/institutes/${instituteId}/students/${studentId}/overview`)
      .set('Authorization', `Bearer ${branch1Member.token}`)
      .expect(200);
    expect(b1Overview.body.data.enrollment_summary.total).toBe(1);
    expect(b1Overview.body.data.financial_summary.agreement_count).toBe(1);
    expect(b1Overview.body.data.financial_summary.effective_amount).toBe('900.00');
    expect(b1Overview.body.data.financial_summary.paid_amount).toBe('200.00');
    expect(b1Overview.body.data.financial_summary.outstanding_balance).toBe('700.00');
    expect(b1Overview.body.data.document_summary).toBeNull();
    expect(b1Overview.body.data.enquiries).toBeNull();

    const b1Payments = await request(app)
      .get(`/v1/institutes/${instituteId}/payments`)
      .query({ student_id: studentId })
      .set('Authorization', `Bearer ${branch1Member.token}`)
      .expect(200);
    expect(b1Payments.body.pagination.total).toBe(2); // pay1 + payVoid only (NO branch2 pay2!)
    // Direct access to Branch 2 enrollment fails for Branch 1 member
    await request(app)
      .get(`/v1/institutes/${instituteId}/enrollments/${enr2Id}`)
      .set('Authorization', `Bearer ${branch1Member.token}`)
      .expect(404);

    // 9. Profile-only role cannot access financial/document details via overview or endpoints
    const profileOnly = await createCustomRoleMember({
      instituteId,
      email: `profonly.${suffix}@example.com`,
      phone: `+91${randomInt(10_000_000, 99_999_999)}`,
      permissionKeys: ['student.profiles.read'],
      branchAccessType: 'all',
    });
    const profOnlyOverview = await request(app)
      .get(`/v1/institutes/${instituteId}/students/${studentId}/overview`)
      .set('Authorization', `Bearer ${profileOnly.token}`)
      .expect(200);
    expect(profOnlyOverview.body.data.enrollment_summary).toBeNull();
    expect(profOnlyOverview.body.data.financial_summary).toBeNull();
    expect(profOnlyOverview.body.data.document_summary).toBeNull();

    await request(app)
      .get(`/v1/institutes/${instituteId}/fee-agreements`)
      .query({ student_id: studentId })
      .set('Authorization', `Bearer ${profileOnly.token}`)
      .expect(403);
    await request(app)
      .get(`/v1/institutes/${instituteId}/students/${studentId}/documents`)
      .set('Authorization', `Bearer ${profileOnly.token}`)
      .expect(403);

    // 10. Cross-tenant isolation + fees.enabled=false entitlement restriction
    await request(app)
      .get(`/v1/institutes/${instituteId}/students/${studentId}/overview`)
      .set('Authorization', `Bearer ${instOther.token}`)
      .expect(403);

    await activateOwnerPlan(authId, `prof-nofees-${suffix}`, { feesEnabled: false });
    const noFeesOverview = await request(app)
      .get(`/v1/institutes/${instituteId}/students/${studentId}/overview`)
      .set('Authorization', `Bearer ${token}`)
      .expect(200);
    expect(noFeesOverview.body.data.financial_summary).toBeNull();
  }, 45_000);
});
