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

describeLive('Milestone 02 — BE-11 admission draft management (local Supabase)', () => {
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
    const password = 'OwnerPassword123!';
    await request(app)
      .post('/v1/institutes/register')
      .send({
        first_name: 'Draft',
        last_name: 'Owner',
        email,
        phone: `+91${randomInt(10_000_000, 99_999_999)}`,
        institute_name: `Draft Inst ${prefix} ${suffix}`,
        city: 'Pune',
        state: 'MH',
      })
      .expect(201);

    const refs = await getRegistrationRefs(email);
    const notice = notices.find((item) => item.email === email);
    if (!notice) throw new Error(`Missing activation notice for ${email}`);
    const activation = await request(app)
      .post('/v1/institutes/activate')
      .send({ token: notice.token, password })
      .expect(200);
    const token = activation.body.data.access_token as string;
    await request(app)
      .post(`/v1/institutes/${refs.instituteId}/setup`)
      .set('Authorization', `Bearer ${token}`)
      .send({})
      .expect(200);

    return { ...refs, token, suffix, email, password };
  };

  const activateOwnerPlan = async (
    ownerAuthId: string,
    codePrefix: string,
    options: { branchesLimit?: number; feesEnabled?: boolean } = {},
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
      p_payment_reference: `TEST-DRAFT-${codePrefix}`,
    });
    if (subErr) throw subErr;
  };

  const createMemberWithRole = async (input: {
    instituteId: string;
    email: string;
    phone: string;
    roleSystemKey: 'receptionist' | 'accountant' | 'professor';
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

    const { error: assignErr } = await adminDb().from('institute_member_roles').insert({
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
      email: input.email,
      password,
      token: loginRes.body.data.access_token as string,
    };
  };

  it('supports saving, auto-saving, resuming across sessions, searching/filtering, discarding, price/batch validation, atomic completion, and optional payment', async () => {
    const inst = await registerInstitute('drf-main');
    const { authId, instituteId, mainBranchId, token, suffix } = inst;
    await activateOwnerPlan(authId, `drf-${suffix}`, { branchesLimit: 5 });

    const branch2Res = await request(app)
      .post(`/v1/institutes/${instituteId}/branches`)
      .set('Authorization', `Bearer ${token}`)
      .send({ name: 'South Campus', city: 'Pune', state: 'MH' })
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

    const { data: course, error: courseErr } = await adminDb()
      .from('academic_courses')
      .insert({
        institute_id: instituteId,
        code: `CRS-${suffix}`,
        name: 'Foundation Batch Course',
        base_fee: 10000,
        branch_availability_type: 'all',
        status: 'active',
      })
      .select('id')
      .single();
    if (courseErr || !course) throw courseErr ?? new Error('Course insert failed');

    const { data: batchFull, error: batchErr } = await adminDb()
      .from('academic_batches')
      .insert([
        {
          institute_id: instituteId,
          branch_id: mainBranchId,
          course_id: course.id,
          session_id: session.id,
          code: `BF-${suffix}`,
          name: 'Small Batch',
          capacity: 1,
          status: 'active',
        },
        {
          institute_id: instituteId,
          branch_id: mainBranchId,
          course_id: course.id,
          session_id: session.id,
          code: `BO-${suffix}`,
          name: 'Open Batch',
          capacity: 5,
          status: 'active',
        },
      ])
      .select('id,code');
    if (batchErr || !batchFull?.length) throw batchErr ?? new Error('Batch insert failed');
    const smallBatchId = batchFull.find((b) => b.code === `BF-${suffix}`)!.id;
    const openBatchId = batchFull.find((b) => b.code === `BO-${suffix}`)!.id;

    // 1. Direct draft saved at Step 1 with incomplete info & auto-save idempotency key
    const createDraft1 = await request(app)
      .post(`/v1/institutes/${instituteId}/admission-drafts`)
      .set('Authorization', `Bearer ${token}`)
      .send({
        entry_type: 'direct',
        current_step: 1,
        idempotency_key: `draft-create-1-${suffix}`,
        student_payload: {
          first_name: 'Neha',
          phone: '+919700000001',
        },
      })
      .expect(201);
    expect(createDraft1.body.data.replayed).toBe(false);
    const draft1Id = createDraft1.body.data.draft.id as string;
    expect(createDraft1.body.data.draft.status).toBe('draft');
    expect(createDraft1.body.data.draft.revision).toBe(1);

    // Auto-save retry with same idempotency_key replays same draft instead of creating duplicate
    const createDraft1Replay = await request(app)
      .post(`/v1/institutes/${instituteId}/admission-drafts`)
      .set('Authorization', `Bearer ${token}`)
      .send({
        entry_type: 'direct',
        current_step: 1,
        idempotency_key: `draft-create-1-${suffix}`,
        student_payload: { first_name: 'Neha' },
      })
      .expect(201);
    expect(createDraft1Replay.body.data.replayed).toBe(true);
    expect(createDraft1Replay.body.data.draft.id).toBe(draft1Id);

    // 2. Verify NO operational or financial records were created by saving a draft
    const { data: preStudents } = await adminDb()
      .from('students')
      .select('id')
      .eq('institute_id', instituteId);
    const { data: preEnrollments } = await adminDb()
      .from('student_enrollments')
      .select('id')
      .eq('institute_id', instituteId);
    const { data: preAgreements } = await adminDb()
      .from('student_fee_agreements')
      .select('id')
      .eq('institute_id', instituteId);
    expect(preStudents).toEqual([]);
    expect(preEnrollments).toEqual([]);
    expect(preAgreements).toEqual([]);

    // 3. Auto-save Step 1 -> Step 2 -> Step 3 with revision checks
    const patchStep2 = await request(app)
      .patch(`/v1/institutes/${instituteId}/admission-drafts/${draft1Id}`)
      .set('Authorization', `Bearer ${token}`)
      .send({
        expected_revision: 1,
        current_step: 2,
        branch_id: mainBranchId,
        course_id: course.id,
        session_id: session.id,
        batch_id: smallBatchId,
        admission_date: '2026-12-16',
        roll_number: 'D-01',
        student_payload: {
          last_name: 'Deshmukh',
          blood_group: 'AB+',
          address: '12 Baner Road',
          city: 'Pune',
          guardian_details: [{ name: 'Prakash Deshmukh', relationship: 'father', is_primary: true }],
          education_details: { school_name: 'Symbiosis', board: 'CBSE', percentage: 90 },
        },
      })
      .expect(200);
    expect(patchStep2.body.data.draft.revision).toBe(2);
    expect(Number(patchStep2.body.data.draft.observed_base_amount)).toBe(10000);

    // Stale auto-save using old revision 1 is rejected with 409 DRAFT_REVISION_CONFLICT
    const staleRes = await request(app)
      .patch(`/v1/institutes/${instituteId}/admission-drafts/${draft1Id}`)
      .set('Authorization', `Bearer ${token}`)
      .send({
        expected_revision: 1,
        student_payload: { notes: 'Stale overwrite' },
      })
      .expect(409);
    expect(staleRes.body.error.code).toBe('DRAFT_REVISION_CONFLICT');

    // Step 3 save with fee config (intentional mismatch to test failed completion preserving draft!) + intended payment
    const patchStep3 = await request(app)
      .patch(`/v1/institutes/${instituteId}/admission-drafts/${draft1Id}`)
      .set('Authorization', `Bearer ${token}`)
      .send({
        expected_revision: 2,
        current_step: 3,
        fee_payload: {
          discount_type: 'fixed',
          discount_value: 1000,
          scholarship_amount: 500,
          additional_charges: [{ name: 'Kit', amount: 500 }], // agreed = 9000
          installments: [{ amount: 4000, due_date: '2026-12-16', name: 'Installment 1' }], // mismatch!
        },
        intended_payment_payload: {
          collect_now: true,
          amount: 4500,
          payment_method: 'upi',
          transaction_reference: `UPI-${suffix}`,
        },
      })
      .expect(200);
    expect(patchStep3.body.data.draft.revision).toBe(3);

    // 4. Resume from another authorized session (fresh login on another "device")
    const secondLogin = await request(app)
      .post('/v1/auth/institute/login')
      .send({ identifier: inst.email, password: inst.password })
      .expect(200);
    const device2Token = secondLogin.body.data.access_token as string;

    const resumed = await request(app)
      .get(`/v1/institutes/${instituteId}/admission-drafts/${draft1Id}`)
      .set('Authorization', `Bearer ${device2Token}`)
      .expect(200);
    expect(resumed.body.data.draft.current_step).toBe(3);
    expect(resumed.body.data.draft.student_payload.first_name).toBe('Neha');
    expect(resumed.body.data.draft.student_payload.last_name).toBe('Deshmukh');
    expect(resumed.body.data.draft.course.id).toBe(course.id);
    expect(resumed.body.data.draft.intended_payment_payload.amount).toBe(4500);
    expect(resumed.body.data.draft.live_status.price_changed).toBe(false);

    // 5. Failed completion (installments don't reconcile) preserves draft intact
    await request(app)
      .post(`/v1/institutes/${instituteId}/admission-drafts/${draft1Id}/complete`)
      .set('Authorization', `Bearer ${device2Token}`)
      .send({ idempotency_key: `complete-fail-${suffix}`, expected_revision: 3 })
      .expect(400);

    const draftAfterFail = await request(app)
      .get(`/v1/institutes/${instituteId}/admission-drafts/${draft1Id}`)
      .set('Authorization', `Bearer ${device2Token}`)
      .expect(200);
    expect(draftAfterFail.body.data.draft.status).toBe('draft');
    expect(draftAfterFail.body.data.draft.revision).toBe(3);

    // 6. Course price changes while draft is open -> completion detects change & requires confirmation
    await adminDb().from('academic_courses').update({ base_fee: 11000 }).eq('id', course.id);
    // Fix installments to match original 9000 first, then see ADMISSION_PRICE_CHANGED (agreed is now 10000)
    await request(app)
      .patch(`/v1/institutes/${instituteId}/admission-drafts/${draft1Id}`)
      .set('Authorization', `Bearer ${device2Token}`)
      .send({
        expected_revision: 3,
        fee_payload: {
          discount_type: 'fixed',
          discount_value: 1000,
          scholarship_amount: 500,
          additional_charges: [{ name: 'Kit', amount: 500 }],
          installments: [
            { amount: 4500, due_date: '2026-12-16', name: 'Part 1' },
            { amount: 4500, due_date: '2027-01-16', name: 'Part 2' },
          ],
        },
      })
      .expect(200);
    // Restore base_fee to 10000, wait — note PATCH updated observed_base_amount to 11000, so change base_fee to 12000 to simulate drift AFTER last save!
    await adminDb().from('academic_courses').update({ base_fee: 12000 }).eq('id', course.id);

    const driftedGet = await request(app)
      .get(`/v1/institutes/${instituteId}/admission-drafts/${draft1Id}`)
      .set('Authorization', `Bearer ${device2Token}`)
      .expect(200);
    expect(driftedGet.body.data.draft.live_status.price_changed).toBe(true);
    expect(driftedGet.body.data.draft.live_status.current_base_amount).toBe('12000.00');

    const priceChangedRes = await request(app)
      .post(`/v1/institutes/${instituteId}/admission-drafts/${draft1Id}/complete`)
      .set('Authorization', `Bearer ${device2Token}`)
      .send({ idempotency_key: `complete-drift-${suffix}`, expected_revision: 4 })
      .expect(409);
    expect(priceChangedRes.body.error.code).toBe('ADMISSION_PRICE_CHANGED');

    // Update installments for new agreed amount (12000 - 1000 - 500 + 500 = 11000) and confirm price change
    const fixInstallments = await request(app)
      .patch(`/v1/institutes/${instituteId}/admission-drafts/${draft1Id}`)
      .set('Authorization', `Bearer ${device2Token}`)
      .send({
        expected_revision: 4,
        fee_payload: {
          discount_type: 'fixed',
          discount_value: 1000,
          scholarship_amount: 500,
          additional_charges: [{ name: 'Kit', amount: 500 }],
          installments: [
            { amount: 5500, due_date: '2026-12-16', name: 'Part 1' },
            { amount: 5500, due_date: '2027-01-16', name: 'Part 2' },
          ],
        },
      })
      .expect(200);
    expect(fixInstallments.body.data.draft.revision).toBe(5);

    // 7. Concurrent completion requests: one completes, the other with a different key is rejected with 409 DRAFT_ALREADY_COMPLETED
    const [compA, compB] = await Promise.all([
      request(app)
        .post(`/v1/institutes/${instituteId}/admission-drafts/${draft1Id}/complete`)
        .set('Authorization', `Bearer ${device2Token}`)
        .send({ idempotency_key: `complete-a-${suffix}`, expected_revision: 5, confirm_price_change: true }),
      request(app)
        .post(`/v1/institutes/${instituteId}/admission-drafts/${draft1Id}/complete`)
        .set('Authorization', `Bearer ${device2Token}`)
        .send({ idempotency_key: `complete-b-${suffix}`, expected_revision: 5, confirm_price_change: true }),
    ]);
    expect([compA.status, compB.status].sort()).toEqual([201, 409]);
    const winner = compA.status === 201 ? compA : compB;
    const winnerKey = compA.status === 201 ? `complete-a-${suffix}` : `complete-b-${suffix}`;
    expect(winner.body.data.draft.status).toBe('completed');
    expect(winner.body.data.draft.completed_enrollment_id).toBe(winner.body.data.enrollment.id);
    expect(winner.body.data.draft.completed_fee_agreement_id).toBe(winner.body.data.fee_agreement_id);

    // Idempotent completion retry with the SAME key returns original admission (even with pre-completion expected_revision: 5)
    const replayComplete = await request(app)
      .post(`/v1/institutes/${instituteId}/admission-drafts/${draft1Id}/complete`)
      .set('Authorization', `Bearer ${device2Token}`)
      .send({ idempotency_key: winnerKey, expected_revision: 5 })
      .expect(201);
    expect(replayComplete.body.data.replayed).toBe(true);
    expect(replayComplete.body.data.enrollment.id).toBe(winner.body.data.enrollment.id);

    // Completed draft cannot be updated or discarded
    await request(app)
      .patch(`/v1/institutes/${instituteId}/admission-drafts/${draft1Id}`)
      .set('Authorization', `Bearer ${device2Token}`)
      .send({ notes: 'Cannot edit' })
      .expect(409);
    await request(app)
      .post(`/v1/institutes/${instituteId}/admission-drafts/${draft1Id}/discard`)
      .set('Authorization', `Bearer ${device2Token}`)
      .send({})
      .expect(409);

    // 8. Optional initial payment after draft completion + safe retry without duplicate admission
    const agreementId = winner.body.data.fee_agreement_id as string;
    await request(app)
      .post(`/v1/institutes/${instituteId}/fee-agreements/${agreementId}/payments`)
      .set('Authorization', `Bearer ${device2Token}`)
      .send({ branch_id: mainBranchId, amount: -5, payment_method: 'upi', idempotency_key: `bad-pay-${suffix}` })
      .expect(400);

    const payRes = await request(app)
      .post(`/v1/institutes/${instituteId}/fee-agreements/${agreementId}/payments`)
      .set('Authorization', `Bearer ${device2Token}`)
      .send({
        branch_id: mainBranchId,
        amount: 5500,
        payment_method: 'upi',
        transaction_reference: `UPI-${suffix}`,
        idempotency_key: `pay-ok-${suffix}`,
      })
      .expect(201);
    const receiptRes = await request(app)
      .get(`/v1/institutes/${instituteId}/payments/${payRes.body.data.payment.id}/receipt`)
      .set('Authorization', `Bearer ${device2Token}`)
      .expect(200);
    expect(receiptRes.body.data.receipt.receipt_number).toMatch(/^RCP-2026-/);

    // 9. Enquiry conversion draft & existing_student draft & multiple unfinished drafts + search/filter/pagination + discard
    const enqRes = await request(app)
      .post(`/v1/institutes/${instituteId}/enquiries`)
      .set('Authorization', `Bearer ${token}`)
      .send({
        student_name: 'Karan Lead',
        phone: '+919700000022',
        source: 'website',
        branch_id: branch2Id,
        course_ids: [course.id],
      })
      .expect(201);
    const enquiryId = enqRes.body.data.enquiry.id as string;

    const enqDraft = await request(app)
      .post(`/v1/institutes/${instituteId}/admission-drafts`)
      .set('Authorization', `Bearer ${token}`)
      .send({
        entry_type: 'enquiry',
        enquiry_id: enquiryId,
        branch_id: branch2Id,
        course_id: course.id,
        current_step: 2,
        student_payload: { address: 'Camp, Pune' },
      })
      .expect(201);
    const enqDraftId = enqDraft.body.data.draft.id as string;

    // Enquiry stays unconverted while draft is still 'draft'
    const enqBefore = await request(app)
      .get(`/v1/institutes/${instituteId}/enquiries/${enquiryId}`)
      .set('Authorization', `Bearer ${token}`)
      .expect(200);
    expect(enqBefore.body.data.enquiry.status).toBe('new');

    // Existing student draft referencing Neha (who already took smallBatchId) -> test batch capacity full failure preserves draft!
    const existingStudentId = winner.body.data.student_id as string;
    const existingDraft = await request(app)
      .post(`/v1/institutes/${instituteId}/admission-drafts`)
      .set('Authorization', `Bearer ${token}`)
      .send({
        entry_type: 'existing_student',
        student_id: existingStudentId,
        branch_id: mainBranchId,
        course_id: course.id,
        session_id: session.id,
        batch_id: smallBatchId, // capacity=1, already taken by Neha!
        current_step: 2,
      })
      .expect(201);
    const existingDraftId = existingDraft.body.data.draft.id as string;

    // Attempting completion fails with DUPLICATE_ACTIVE_ENROLLMENT (or BATCH_CAPACITY_EXCEEDED if different course) and preserves draft
    await request(app)
      .post(`/v1/institutes/${instituteId}/admission-drafts/${existingDraftId}/complete`)
      .set('Authorization', `Bearer ${token}`)
      .send({ idempotency_key: `existing-fail-${suffix}` })
      .expect(409);

    // Search, filter & pagination (3 drafts total: 1 completed, 2 draft)
    const searchKaran = await request(app)
      .get(`/v1/institutes/${instituteId}/admission-drafts`)
      .query({ search: 'Karan', status: 'draft', entry_type: 'enquiry', branch_id: branch2Id })
      .set('Authorization', `Bearer ${token}`)
      .expect(200);
    expect(searchKaran.body.data.drafts).toHaveLength(1);
    expect(searchKaran.body.data.drafts[0].id).toBe(enqDraftId);
    expect(searchKaran.body.pagination.total).toBe(1);

    const pagedOutOfRange = await request(app)
      .get(`/v1/institutes/${instituteId}/admission-drafts`)
      .query({ status: 'draft', limit: 1, offset: 50 })
      .set('Authorization', `Bearer ${token}`)
      .expect(200);
    expect(pagedOutOfRange.body.data.drafts).toEqual([]);
    expect(pagedOutOfRange.body.pagination.total).toBe(2);

    // Discard existingDraft
    const discarded = await request(app)
      .post(`/v1/institutes/${instituteId}/admission-drafts/${existingDraftId}/discard`)
      .set('Authorization', `Bearer ${token}`)
      .send({ reason: 'Student withdrew interest' })
      .expect(200);
    expect(discarded.body.data.draft.status).toBe('discarded');
    expect(discarded.body.data.draft.discard_reason).toBe('Student withdrew interest');

    // Discarded draft cannot be updated, discarded again, or completed
    await request(app)
      .patch(`/v1/institutes/${instituteId}/admission-drafts/${existingDraftId}`)
      .set('Authorization', `Bearer ${token}`)
      .send({ current_step: 3 })
      .expect(409);
    await request(app)
      .post(`/v1/institutes/${instituteId}/admission-drafts/${existingDraftId}/complete`)
      .set('Authorization', `Bearer ${token}`)
      .send({ idempotency_key: `discarded-comp-${suffix}` })
      .expect(409);

    // Complete enquiry draft -> converts enquiry
    const enqCompleted = await request(app)
      .post(`/v1/institutes/${instituteId}/admission-drafts/${enqDraftId}/complete`)
      .set('Authorization', `Bearer ${token}`)
      .send({ idempotency_key: `enq-comp-${suffix}` })
      .expect(201);
    expect(enqCompleted.body.data.draft.status).toBe('completed');

    const enqAfter = await request(app)
      .get(`/v1/institutes/${instituteId}/enquiries/${enquiryId}`)
      .set('Authorization', `Bearer ${token}`)
      .expect(200);
    expect(enqAfter.body.data.enquiry.status).toBe('converted');

    // Batch capacity availability change test: batch capacity filled while draft open
    const capDraft = await request(app)
      .post(`/v1/institutes/${instituteId}/admission-drafts`)
      .set('Authorization', `Bearer ${token}`)
      .send({
        entry_type: 'direct',
        branch_id: mainBranchId,
        course_id: course.id,
        session_id: session.id,
        batch_id: smallBatchId,
        current_step: 3,
        student_payload: { first_name: 'Waitlisted' },
      })
      .expect(201);
    const capRes = await request(app)
      .post(`/v1/institutes/${instituteId}/admission-drafts/${capDraft.body.data.draft.id}/complete`)
      .set('Authorization', `Bearer ${token}`)
      .send({ idempotency_key: `cap-fail-${suffix}` })
      .expect(409);
    expect(capRes.body.error.code).toBe('BATCH_CAPACITY_EXCEEDED');

    // Correct draft to openBatchId and retry succeeds
    await request(app)
      .patch(`/v1/institutes/${instituteId}/admission-drafts/${capDraft.body.data.draft.id}`)
      .set('Authorization', `Bearer ${token}`)
      .send({ batch_id: openBatchId })
      .expect(200);
    await request(app)
      .post(`/v1/institutes/${instituteId}/admission-drafts/${capDraft.body.data.draft.id}/complete`)
      .set('Authorization', `Bearer ${token}`)
      .send({ idempotency_key: `cap-retry-ok-${suffix}` })
      .expect(201);
  }, 45_000);

  it('enforces tenant isolation, branch authorization, RBAC permissions, and subscription/entitlement restrictions for admission drafts', async () => {
    const instA = await registerInstitute('drf-sec-a');
    const instB = await registerInstitute('drf-sec-b');
    await activateOwnerPlan(instA.authId, `drfsec-${instA.suffix}`, { branchesLimit: 5 });

    const branch2Res = await request(app)
      .post(`/v1/institutes/${instA.instituteId}/branches`)
      .set('Authorization', `Bearer ${instA.token}`)
      .send({ name: 'Branch Two', city: 'Mumbai', state: 'MH' })
      .expect(201);
    const branch2Id = branch2Res.body.data.branch.id as string;

    const { data: courseA, error: cErr } = await adminDb()
      .from('academic_courses')
      .insert({
        institute_id: instA.instituteId,
        code: `DSEC-${instA.suffix}`,
        name: 'Draft Security Course',
        base_fee: 4000,
        branch_availability_type: 'all',
        status: 'active',
      })
      .select('id')
      .single();
    if (cErr || !courseA) throw cErr ?? new Error('Course insert failed');

    // Receptionist restricted to mainBranchId ONLY
    const rec1 = await createMemberWithRole({
      instituteId: instA.instituteId,
      email: `rec1.${instA.suffix}@example.com`,
      phone: `+91${randomInt(10_000_000, 99_999_999)}`,
      roleSystemKey: 'receptionist',
      branchAccessType: 'selected',
      branchIds: [instA.mainBranchId],
    });
    // Receptionist restricted to branch2Id ONLY
    const rec2 = await createMemberWithRole({
      instituteId: instA.instituteId,
      email: `rec2.${instA.suffix}@example.com`,
      phone: `+91${randomInt(10_000_000, 99_999_999)}`,
      roleSystemKey: 'receptionist',
      branchAccessType: 'selected',
      branchIds: [branch2Id],
    });

    // rec1 creates draft on mainBranchId
    const rec1Draft = await request(app)
      .post(`/v1/institutes/${instA.instituteId}/admission-drafts`)
      .set('Authorization', `Bearer ${rec1.token}`)
      .send({
        entry_type: 'direct',
        branch_id: instA.mainBranchId,
        course_id: courseA.id,
        student_payload: { first_name: 'BranchOneDraft' },
      })
      .expect(201);
    const rec1DraftId = rec1Draft.body.data.draft.id as string;

    // rec1 cannot create draft on unauthorized branch2Id
    await request(app)
      .post(`/v1/institutes/${instA.instituteId}/admission-drafts`)
      .set('Authorization', `Bearer ${rec1.token}`)
      .send({
        entry_type: 'direct',
        branch_id: branch2Id,
        student_payload: { first_name: 'UnauthorizedBranch' },
      })
      .expect(403);

    // rec2 (branch2 only) cannot read, update, discard, or complete rec1's branch1 draft
    await request(app)
      .get(`/v1/institutes/${instA.instituteId}/admission-drafts/${rec1DraftId}`)
      .set('Authorization', `Bearer ${rec2.token}`)
      .expect(404);
    await request(app)
      .patch(`/v1/institutes/${instA.instituteId}/admission-drafts/${rec1DraftId}`)
      .set('Authorization', `Bearer ${rec2.token}`)
      .send({ current_step: 2 })
      .expect(403);
    await request(app)
      .post(`/v1/institutes/${instA.instituteId}/admission-drafts/${rec1DraftId}/discard`)
      .set('Authorization', `Bearer ${rec2.token}`)
      .send({})
      .expect(403);
    await request(app)
      .post(`/v1/institutes/${instA.instituteId}/admission-drafts/${rec1DraftId}/complete`)
      .set('Authorization', `Bearer ${rec2.token}`)
      .send({ idempotency_key: `rec2-steal-${instA.suffix}` })
      .expect(404);

    // Cross-tenant isolation: instB owner cannot access or mutate instA draft
    await request(app)
      .get(`/v1/institutes/${instA.instituteId}/admission-drafts/${rec1DraftId}`)
      .set('Authorization', `Bearer ${instB.token}`)
      .expect(403);

    // Accountant has student.enrollments.read ONLY -> can read, CANNOT create/update/discard/complete
    const accountant = await createMemberWithRole({
      instituteId: instA.instituteId,
      email: `acc.${instA.suffix}@example.com`,
      phone: `+91${randomInt(10_000_000, 99_999_999)}`,
      roleSystemKey: 'accountant',
      branchAccessType: 'all',
    });
    await request(app)
      .get(`/v1/institutes/${instA.instituteId}/admission-drafts/${rec1DraftId}`)
      .set('Authorization', `Bearer ${accountant.token}`)
      .expect(200);
    await request(app)
      .post(`/v1/institutes/${instA.instituteId}/admission-drafts`)
      .set('Authorization', `Bearer ${accountant.token}`)
      .send({ entry_type: 'direct', student_payload: { first_name: 'AccBlocked' } })
      .expect(403);
    await request(app)
      .post(`/v1/institutes/${instA.instituteId}/admission-drafts/${rec1DraftId}/complete`)
      .set('Authorization', `Bearer ${accountant.token}`)
      .send({ idempotency_key: `acc-comp-${instA.suffix}` })
      .expect(403);

    // Entitlement restriction: fees.enabled = false blocks draft creation (403)
    const instNoFees = await registerInstitute('drf-nofees');
    await activateOwnerPlan(instNoFees.authId, `drfnofees-${instNoFees.suffix}`, { feesEnabled: false });
    await request(app)
      .post(`/v1/institutes/${instNoFees.instituteId}/admission-drafts`)
      .set('Authorization', `Bearer ${instNoFees.token}`)
      .send({ entry_type: 'direct', student_payload: { first_name: 'NoFees' } })
      .expect(403);

    // Subscription restriction: unsubscribed institute blocks draft operations (403)
    await adminDb()
      .from('platform_subscriptions')
      .update({ status: 'superseded', cancellation_reason: 'TEST_UNSUB' })
      .eq('owner_auth_id', instA.authId)
      .in('status', ['active', 'trial']);
    await request(app)
      .post(`/v1/institutes/${instA.instituteId}/admission-drafts/${rec1DraftId}/complete`)
      .set('Authorization', `Bearer ${instA.token}`)
      .send({ idempotency_key: `unsub-comp-${instA.suffix}` })
      .expect(403);
  }, 45_000);
});
