import { randomInt, randomUUID } from 'node:crypto';
import request from 'supertest';
import { afterAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { adminDb, userDb } from '../src/config/db.js';
import { env } from '../src/config/env.js';
import { type ActivationNotice, createAuthService } from '../src/modules/auth/institute/index.js';
import { createInstitutesRouter } from '../src/modules/institutes/index.js';
import { getRegistrationRefs, retireTrialForFixture } from './helpers/registration.js';
import { ACADEMIC_FILE_BUCKET, cleanupUnreferencedAcademicFiles } from '../src/modules/academic/files/academic-files.service.js';
import { createStudentPortalAccessService, type StudentPortalAccessEmailNotice } from '../src/modules/students/index.js';
import { registerAcademicCommunicationHandlers } from '../src/modules/communication/notifications/academic-communication.handler.js';
import { CommunicationHandlerRegistry } from '../src/modules/communication/worker/handler-registry.js';
import type { ClaimedOutboxEvent } from '../src/modules/communication/worker/types.js';

const live = Boolean(env.SUPABASE_URL && env.SUPABASE_PUBLISHABLE_KEY && (env.SUPABASE_SECRET_KEY || env.SUPABASE_SERVICE_ROLE_KEY) && env.SUPABASE_JWT_SECRET);
const describeLive = live ? describe : describe.skip;

describeLive('BE-09 academic materials API (local Supabase integration)', () => {
  const notices: ActivationNotice[] = [];
  const studentEmails: StudentPortalAccessEmailNotice[] = [];
  const createdAuthIds: string[] = [];
  const createdInstituteIds: string[] = [];
  const createdPlanIds: string[] = [];
  const createdSubscriptionIds: string[] = [];
  const createdMaterialIds: string[] = [];
  const createdFileIds: Array<{ id: string; instituteId: string; key: string }> = [];
  const createdCourseIds: string[] = [];
  const auth = createAuthService({ sendActivation: (notice) => { notices.push(notice); } });
  const app = createApp({ institutesRouter: createInstitutesRouter({ auth, studentPortalAccessService: createStudentPortalAccessService({ sendEmail: (notice) => { studentEmails.push(notice); } }), rateLimitEnabled: false }) });

  const register = async (suffix: string) => {
    const email = `materials.${suffix}@example.com`;
    await request(app).post('/v1/institutes/register').send({ first_name: 'Material', last_name: 'Owner', email,
      phone: `+919${randomInt(10_000_000,99_999_999)}`, institute_name: `Materials ${suffix}`, city: 'Pune', state: 'MH' }).expect(201);
    const refs = await getRegistrationRefs(email);
    createdAuthIds.push(refs.authId); createdInstituteIds.push(refs.instituteId);
    const notice = [...notices].reverse().find((item) => item.authId === refs.authId);
    if (!notice) throw new Error('Activation notice not captured');
    const activation = await request(app).post('/v1/institutes/activate').send({ token: notice.token, password: 'OwnerPassword123!' }).expect(200);
    const token = activation.body.data.access_token as string;
    await retireTrialForFixture(refs.authId);
    const db = adminDb();
    const { data: plan, error: planError } = await db.from('platform_plans').insert({ code: `mat-${suffix}`, name: `Material ${suffix}`, status: 'active' }).select('id').single();
    if (planError || !plan) throw planError ?? new Error('Plan setup failed');
    createdPlanIds.push(plan.id);
    const { data: actor, error: actorError } = await db.from('platform_auth').select('id').limit(1).single();
    if (actorError || !actor) throw actorError ?? new Error('Platform actor missing');
    const { data: version, error: versionError } = await db.from('platform_plan_versions').insert({ plan_id: plan.id, version_number: 1,
      billing_interval: 'monthly', price: 1000, currency: 'INR', status: 'draft', effective_from: new Date(Date.now()-60_000).toISOString(), created_by: actor.id }).select('id').single();
    if (versionError || !version) throw versionError ?? new Error('Plan version setup failed');
    const { data: features, error: featuresError } = await db.from('platform_features').select('id,key,feature_type');
    if (featuresError) throw featuresError;
    const { error: entitlementError } = await db.from('platform_plan_entitlements').insert((features ?? []).map((feature) => ({
      plan_version_id: version.id, feature_id: feature.id, is_enabled: ['student_portal.enabled','academic.enabled','fees.enabled'].includes(feature.key) || feature.feature_type !== 'boolean',
      limit_value: feature.feature_type === 'limit' ? 100 : null,
    })));
    if (entitlementError) throw entitlementError;
    const { error: publishError } = await db.from('platform_plan_versions').update({ status: 'published' }).eq('id', version.id);
    if (publishError) throw publishError;
    const { data: sub, error: subError } = await db.rpc('service_activate_owner_subscription', { p_owner_auth_id: refs.authId,
      p_plan_version_id: version.id, p_payment_confirmed: true, p_payment_reference: `MAT-${suffix}` });
    if (subError || !sub) throw subError ?? new Error('Subscription setup failed');
    createdSubscriptionIds.push((sub as { id: string }).id);
    return { ...refs, token };
  };

  afterAll(async () => {
    const db = adminDb();
    if (createdMaterialIds.length) await db.from('academic_materials').delete().in('id', createdMaterialIds);
    for (const file of createdFileIds) {
      await db.storage.from(ACADEMIC_FILE_BUCKET).remove([file.key]);
      await db.from('shared_files').delete().eq('id', file.id).eq('institute_id', file.instituteId);
    }
    if (createdCourseIds.length) await db.from('academic_courses').delete().in('id', createdCourseIds);
    if (createdSubscriptionIds.length) await db.from('platform_subscriptions').update({ status: 'cancelled', cancelled_at: new Date().toISOString() }).in('id', createdSubscriptionIds);
    if (createdInstituteIds.length) await db.from('institutes').update({ status: 'deactivated' }).in('id', createdInstituteIds);
    if (createdAuthIds.length) await db.from('institute_auth').update({ status: 'disabled' }).in('id', createdAuthIds);
    if (createdPlanIds.length) await db.from('platform_plans').update({ status: 'archived' }).in('id', createdPlanIds);
  }, 20_000);

  it('creates, targets, publishes, filters by current enrollment, unpublishes and archives', async () => {
    const suffix = randomUUID().slice(0, 8);
    const owner = await register(suffix);
    const db = adminDb();
    const { data: course, error: courseError } = await db.from('academic_courses').insert({ institute_id: owner.instituteId,
      code: `MAT-${suffix.toUpperCase()}`, name: `Materials ${suffix}`, base_fee: 1000, branch_availability_type: 'all', status: 'active' }).select('id').single();
    if (courseError || !course) throw courseError ?? new Error('Course fixture failed');
    createdCourseIds.push(course.id);
    const base = `/v1/institutes/${owner.instituteId}`;
    const authHeader = { Authorization: `Bearer ${owner.token}` };
    const created = await request(app).post(`${base}/academic-materials`).set(authHeader).send({
      title: 'Course handbook', description: 'Current course material', resource_type: 'external_link', external_url: 'https://example.edu/handbook',
    }).expect(201);
    const materialId = created.body.data.material.id as string;
    createdMaterialIds.push(materialId);
    await request(app).put(`${base}/academic-materials/${materialId}/targets`).set(authHeader).send({ targets: [{ course_id: course.id }] }).expect(200);
    await request(app).post(`${base}/academic-materials/${materialId}/publish`).set(authHeader).send({}).expect(200);
    const listing = await request(app).get(`${base}/academic-materials?status=published&course_id=${course.id}`).set(authHeader).expect(200);
    expect(listing.body.data.materials).toHaveLength(1);
    expect(listing.body.data.materials[0].external_url).toBe('https://example.edu/handbook');

    const admission = await request(app).post(`${base}/admissions`).set(authHeader).send({ course_id: course.id, branch_id: owner.mainBranchId,
      idempotency_key: `mat-admit-${suffix}`, student: { first_name: 'Materials', last_name: 'Student', email: `materials-student-${suffix}@example.test` } }).expect(201);
    const studentId = admission.body.data.student.id as string;
    const studentMaterials = await request(app).get(`${base}/students/${studentId}/academic-materials`).set(authHeader).expect(200);
    expect(studentMaterials.body.data.materials).toHaveLength(1);
    expect(studentMaterials.body.data.materials[0].material.id).toBe(materialId);

    const access = await request(app).post(`${base}/students/${studentId}/access/activate`).set(authHeader).send({}).expect(201);
    const activationLink = studentEmails.at(-1)!.text.match(/https?:\/\/[^\s]+/)![0];
    const studentActivationToken = new URL(activationLink).searchParams.get('token')!;
    await request(app).post('/v1/auth/student/activate').send({ token: studentActivationToken, password: 'StudentPassword123!' }).expect(200);
    const studentLogin = await request(app).post('/v1/auth/student/login').send({ identifier: access.body.data.login_code, password: 'StudentPassword123!' }).expect(200);
    const studentToken = studentLogin.body.data.access_token as string;
    const studentBase = `/v1/student/institutes/${owner.instituteId}`;
    const announcedMaterial = await request(app).post(`${base}/academic-materials`).set(authHeader).send({
      title: 'Published portal notice', resource_type: 'external_link', external_url: 'https://example.edu/notice',
    }).expect(201);
    const announcedMaterialId = announcedMaterial.body.data.material.id as string;
    createdMaterialIds.push(announcedMaterialId);
    await request(app).put(`${base}/academic-materials/${announcedMaterialId}/targets`).set(authHeader).send({ targets: [{ course_id: course.id }] }).expect(200);
    await request(app).post(`${base}/academic-materials/${announcedMaterialId}/publish`).set(authHeader).send({}).expect(200);
    // COM-BE-21 migrated material publication notices to the shared transactional outbox.
    const { data: pubEvent } = await adminDb().from('shared_outbox_events').select('*')
      .eq('institute_id', owner.instituteId).eq('event_type', 'academic.material_published')
      .eq('aggregate_id', announcedMaterialId).order('created_at', { ascending: false }).limit(1).single().throwOnError();
    const workerId = `be09-mat-${randomUUID()}`;
    await adminDb().from('shared_outbox_events').update({
      status: 'processing', locked_by: workerId, locked_until: new Date(Date.now() + 60_000).toISOString(), fencing_token: 1,
    }).eq('id', pubEvent.id).throwOnError();
    const registry = new CommunicationHandlerRegistry();
    registerAcademicCommunicationHandlers(registry);
    const resolved = registry.resolve({ ...pubEvent, status: 'processing', locked_by: workerId, fencing_token: 1 } as unknown as ClaimedOutboxEvent);
    if (resolved.kind !== 'handler') throw new Error(`Expected handler for academic.material_published, got ${resolved.kind}`);
    await resolved.execute({ ...pubEvent, status: 'processing', locked_by: workerId, fencing_token: 1 } as unknown as ClaimedOutboxEvent, {
      workerId, attempt: 1, signal: new AbortController().signal,
    });
    const materialNotice = await request(app).get('/v1/student/notifications?category=academic_material_published').set({ Authorization: `Bearer ${studentToken}` }).expect(200);
    expect(materialNotice.body.data.notifications).toEqual(expect.arrayContaining([
      expect.objectContaining({ notification_type: 'academic_material_published', action_data: expect.objectContaining({ resource_id: announcedMaterialId }) }),
    ]));
    const portalMaterials = await request(app).get(`${studentBase}/academic-materials?course_id=${course.id}&search=Course&limit=1`).set({ Authorization: `Bearer ${studentToken}` }).expect(200);
    expect(portalMaterials.body.data.pagination.total).toBe(1);
    expect(portalMaterials.body.data.materials[0]).toMatchObject({ id: materialId, title: 'Course handbook', resource_url: 'https://example.edu/handbook', courses: [expect.objectContaining({ id: course.id })], branches: [expect.objectContaining({ id: owner.mainBranchId })], attachments: [] });
    const portalDetail = await request(app).get(`${studentBase}/academic-materials/${materialId}`).set({ Authorization: `Bearer ${studentToken}` }).expect(200);
    expect(portalDetail.body.data.material).toMatchObject({ id: materialId, subject: null, author: expect.objectContaining({ name: 'Material Owner' }) });
    await request(app).get(`${studentBase}/academic-materials/${randomUUID()}`).set({ Authorization: `Bearer ${studentToken}` }).expect(404);

    const attachmentBytes = Buffer.from('%PDF-1.7\nstudent material attachment\n');
    const uploaded = await request(app).put(`${base}/academic-files`).set(authHeader).set('Content-Type', 'application/octet-stream')
      .set('x-file-name', 'student-notes.pdf').set('x-file-mime-type', 'application/pdf').send(attachmentBytes).expect(201);
    const file = uploaded.body.data.file as { id: string };
    createdFileIds.push({ id: file.id, instituteId: owner.instituteId, key: `${owner.instituteId}/${file.id}` });
    const attachmentMaterial = await request(app).post(`${base}/academic-materials`).set(authHeader).send({ title: 'Student notes', resource_type: 'document', file_id: file.id }).expect(201);
    const attachmentMaterialId = attachmentMaterial.body.data.material.id as string;
    createdMaterialIds.push(attachmentMaterialId);
    await request(app).put(`${base}/academic-materials/${attachmentMaterialId}/targets`).set(authHeader).send({ targets: [{ course_id: course.id }] }).expect(200);
    await request(app).post(`${base}/academic-materials/${attachmentMaterialId}/publish`).set(authHeader).send({}).expect(200);
    const attachmentDetail = await request(app).get(`${studentBase}/academic-materials/${attachmentMaterialId}`).set({ Authorization: `Bearer ${studentToken}` }).expect(200);
    expect(attachmentDetail.body.data.material.attachments).toMatchObject([{ id: file.id, file_name: 'student-notes.pdf', mime_type: 'application/pdf' }]);
    const studentDownload = await request(app).get(`${studentBase}/academic-files/${file.id}/download?type=material&id=${attachmentMaterialId}`).set({ Authorization: `Bearer ${studentToken}` }).expect(200);
    expect(studentDownload.body.data.expires_in_seconds).toBe(60);
    expect((await fetch(studentDownload.body.data.url as string)).ok).toBe(true);

    await request(app).post(`${base}/academic-materials/${announcedMaterialId}/unpublish`).set(authHeader).send({}).expect(200);
    await request(app).post(`${base}/academic-materials/${materialId}/unpublish`).set(authHeader).send({}).expect(200);
    const portalAfterUnpublish = await request(app).get(`${studentBase}/academic-materials`).set({ Authorization: `Bearer ${studentToken}` }).expect(200);
    expect(portalAfterUnpublish.body.data.materials.map((row: { id: string }) => row.id)).not.toContain(materialId);
    const noLongerAvailable = await request(app).get(`${base}/students/${studentId}/academic-materials`).set(authHeader).expect(200);
    expect(noLongerAvailable.body.data.materials).toHaveLength(1);
    await request(app).post(`${base}/academic-materials/${materialId}/archive`).set(authHeader).send({}).expect(200);
    const archived = await request(app).get(`${base}/academic-materials/${materialId}`).set(authHeader).expect(200);
    expect(archived.body.data.material.status).toBe('archived');

    const other = await register(`${suffix}-other`);
    await request(app).get(`/v1/student/institutes/${other.instituteId}/academic-materials`).set({ Authorization: `Bearer ${studentToken}` }).expect(404);
    await request(app).get(`/v1/institutes/${other.instituteId}/academic-materials/${materialId}`)
      .set({ Authorization: `Bearer ${other.token}` }).expect(404);
  }, 30_000);

  it('stores academic files privately and signs only files referenced by an authorized record', async () => {
    const suffix = randomUUID().slice(0, 8);
    const owner = await register(`storage-${suffix}`);
    const bytes = Buffer.from('%PDF-1.7\nSP-BE-10 file test\n');
    const base = `/v1/institutes/${owner.instituteId}`;
    const authHeader = { Authorization: `Bearer ${owner.token}` };
    const uploaded = await request(app).put(`${base}/academic-files`).set(authHeader).set('Content-Type', 'application/octet-stream')
      .set('x-file-name', 'course-notes.pdf').set('x-file-mime-type', 'application/pdf').send(bytes).expect(201);
    const file = uploaded.body.data.file as { id: string; size_bytes: number; status: string };
    createdFileIds.push({ id: file.id, instituteId: owner.instituteId, key: `${owner.instituteId}/${file.id}` });
    expect(file).toMatchObject({ size_bytes: bytes.length, status: 'available' });

    const direct = await userDb(owner.token).storage.from(ACADEMIC_FILE_BUCKET).download(`${owner.instituteId}/${file.id}`);
    expect(direct.error).not.toBeNull();

    const material = await request(app).post(`${base}/academic-materials`).set(authHeader).send({
      title: 'Private file', resource_type: 'document', file_id: file.id,
    }).expect(201);
    const materialId = material.body.data.material.id as string;
    createdMaterialIds.push(materialId);
    const signed = await request(app).get(`${base}/academic-files/${file.id}/download?type=material&id=${materialId}`).set(authHeader).expect(200);
    expect(signed.body.data.expires_in_seconds).toBe(60);
    const response = await fetch(signed.body.data.url as string);
    expect(response.ok).toBe(true);
    expect(Buffer.from(await response.arrayBuffer())).toEqual(bytes);

    await request(app).get(`${base}/academic-files/${file.id}/download?type=material&id=${randomUUID()}`).set(authHeader).expect(404);
    const other = await register(`storage-other-${suffix}`);
    await request(app).get(`/v1/institutes/${other.instituteId}/academic-files/${file.id}/download?type=material&id=${materialId}`)
      .set({ Authorization: `Bearer ${other.token}` }).expect(404);

    await request(app).put(`${base}/academic-files`).set(authHeader).set('Content-Type', 'application/octet-stream')
      .set('x-file-name', 'bad.pdf').set('x-file-mime-type', 'application/pdf').send(Buffer.from('not a pdf')).expect(415);

    const orphanId = randomUUID(); const orphanKey = `${owner.instituteId}/${orphanId}`;
    const orphanBytes = Buffer.from('%PDF-1.7\norphan after interrupted request\n');
    const { error: orphanMetadataError } = await adminDb().from('shared_files').insert({
      id: orphanId, institute_id: owner.instituteId, storage_provider: 'supabase-storage', storage_key: orphanKey,
      original_filename: 'orphan.pdf', mime_type: 'application/pdf', size_bytes: orphanBytes.length, visibility: 'private', status: 'pending',
      uploaded_by_member_id: owner.ownerMemberId, created_at: new Date(Date.now() - 25 * 60 * 60 * 1000).toISOString(),
    });
    if (orphanMetadataError) throw orphanMetadataError;
    createdFileIds.push({ id: orphanId, instituteId: owner.instituteId, key: orphanKey });
    const { error: orphanUploadError } = await adminDb().storage.from(ACADEMIC_FILE_BUCKET).upload(orphanKey, orphanBytes, { contentType: 'application/pdf' });
    if (orphanUploadError) throw orphanUploadError;
    expect(await cleanupUnreferencedAcademicFiles(new Date(), owner.instituteId)).toMatchObject({ inspected: 1, removed: 1 });
    const { data: orphan, error: orphanLookupError } = await adminDb().from('shared_files').select('status,deleted_at').eq('id', orphanId).single();
    if (orphanLookupError) throw orphanLookupError;
    expect(orphan.status).toBe('deleted'); expect(orphan.deleted_at).not.toBeNull();
    expect((await adminDb().storage.from(ACADEMIC_FILE_BUCKET).info(orphanKey)).error).not.toBeNull();
  }, 30_000);
});
