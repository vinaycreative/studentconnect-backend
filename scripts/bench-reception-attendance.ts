import { execFileSync } from 'node:child_process';
import { randomInt, randomUUID } from 'node:crypto';
import request from 'supertest';

process.env.LOG_LEVEL = process.env.BENCH_LOG_LEVEL ?? 'fatal';

const { createApp } = await import('../src/app.js');
const { adminDb } = await import('../src/config/db.js');
const { env } = await import('../src/config/env.js');
const { createAuthService } = await import('../src/modules/auth/institute/index.js');
const { createInstitutesRouter } = await import('../src/modules/institutes/index.js');
const { getRegistrationRefs, retireTrialForFixture } = await import('../tests/helpers/registration.js');

const activationNotices: Array<{ authId: string; token: string }> = [];

interface TenantFixture {
  authId: string;
  instituteId: string;
  branchId: string;
  ownerMemberId: string;
  token: string;
  courseIds: string[];
  batchIds: string[];
  lectureIds: string[];
  professorId?: string;
  students: string[];
  enrollments: string[];
  assignments: string[];
  cards: string[];
  visits: string[];
  sessionIds: string[];
  planId?: string;
  subscriptionId?: string;
}

interface ScanInput {
  tenant: TenantFixture;
  cardToken: string;
  studentId: string;
  enrollmentId: string;
  lectureId: string;
}

const app = createApp({ institutesRouter: createInstitutesRouter({
  auth: createAuthService({ sendActivation: (notice) => { activationNotices.push(notice); } }),
  sendMemberInvitation: () => undefined,
  rateLimitEnabled: false,
}) });
const db = adminDb();
const fixtures: TenantFixture[] = [];
const phone = () => `+9192${randomInt(10_000_000, 99_999_999)}`;
const chunks = <T>(rows: T[], size: number) => Array.from({ length: Math.ceil(rows.length / size) }, (_, index) => rows.slice(index * size, (index + 1) * size));
const unwrap = <T>(result: { data: T | null; error: { message: string } | null }, context: string): T => {
  if (result.error || result.data === null) throw new Error(`${context}: ${result.error?.message ?? 'no row returned'}`);
  return result.data;
};

const createTenant = async (suffix: string): Promise<TenantFixture> => {
  const email = `reception.load.${suffix}@example.com`;
  await request(app).post('/v1/institutes/register').send({
    first_name: 'Load', last_name: 'Owner', email, phone: phone(),
    institute_name: `Reception Load ${suffix}`, city: 'Pune', state: 'MH',
  }).expect(201);
  const refs = await getRegistrationRefs(email);
  const activation = [...activationNotices].reverse().find((notice) => notice.authId === refs.authId)?.token;
  if (!activation) throw new Error('Registration activation notice was not captured');
  const activated = await request(app).post('/v1/institutes/activate')
    .send({ token: activation, password: 'OwnerPassword123!' }).expect(200);
  const token = activated.body.data.access_token as string;
  await request(app).post(`/v1/institutes/${refs.instituteId}/setup`).set('Authorization', `Bearer ${token}`).send({}).expect(200);
  const fixture: TenantFixture = {
    ...refs, branchId: refs.mainBranchId, token,
    students: [], enrollments: [], assignments: [], cards: [], visits: [], sessionIds: [],
    courseIds: [], batchIds: [], lectureIds: [],
  };
  fixtures.push(fixture);
  await activateAcademic(fixture, suffix);
  const courses = unwrap(await db.from('academic_courses').insert([1, 2].map((index) => ({
    institute_id: fixture.instituteId, code: `L${suffix}${index}`, name: `Load ${suffix} ${index}`, base_fee: 0,
  }))).select('id'), 'Course creation');
  fixture.courseIds.push(...courses.map((row) => row.id));
  const batches = unwrap(await db.from('academic_batches').insert(courses.map((course, index) => ({
    institute_id: fixture.instituteId, branch_id: fixture.branchId, course_id: course.id,
    code: `LB${suffix}${index}`, name: `Load batch ${suffix} ${index}`, status: 'active',
  }))).select('id'), 'Batch creation');
  fixture.batchIds.push(...batches.map((row) => row.id));
  const professor = unwrap(await db.from('institute_professors').insert({
    institute_id: fixture.instituteId, member_id: fixture.ownerMemberId, professor_code: `LP${suffix}`,
  }).select('id').single(), 'Professor creation');
  fixture.professorId = professor.id;
  const startsAt = new Date(Date.now() - 10 * 60_000).toISOString();
  const lectures = unwrap(await db.from('academic_lectures').insert(batches.map((batch, index) => ({
    institute_id: fixture.instituteId, batch_id: batch.id, professor_id: fixture.professorId,
    title: `Load lecture ${suffix} ${index}`, starts_at: startsAt,
    ends_at: new Date(Date.now() + 50 * 60_000).toISOString(), status: 'in_progress',
  }))).select('id'), 'Lecture creation');
  fixture.lectureIds.push(...lectures.map((row) => row.id));
  return fixture;
};

const activateAcademic = async (fixture: TenantFixture, suffix: string) => {
  await retireTrialForFixture(fixture.authId);
  const plan = unwrap(await db.from('platform_plans').insert({
    code: `reception-load-${suffix.toLowerCase()}`, name: `Reception Load ${suffix}`, status: 'active',
  }).select('id').single(), 'Plan creation');
  fixture.planId = plan.id;
  const actor = unwrap(await db.from('platform_auth').select('id').limit(1).single(), 'Platform actor lookup');
  const version = unwrap(await db.from('platform_plan_versions').insert({
    plan_id: fixture.planId, version_number: 1, billing_interval: 'monthly', price: 1000,
    currency: 'INR', status: 'draft', effective_from: new Date(Date.now() - 60_000).toISOString(), created_by: actor.id,
  }).select('id').single(), 'Plan version creation');
  const { data: features, error: featureError } = await db.from('platform_features').select('id,key,feature_type');
  if (featureError) throw featureError;
  const { error: entitlementError } = await db.from('platform_plan_entitlements').insert((features ?? []).map((feature) => ({
    plan_version_id: version.id, feature_id: feature.id,
    is_enabled: feature.key === 'academic.enabled' || feature.key === 'fees.enabled' || feature.feature_type !== 'boolean',
    limit_value: feature.feature_type === 'limit' ? 6000 : null,
  })));
  if (entitlementError) throw entitlementError;
  const { error: publishError } = await db.from('platform_plan_versions').update({ status: 'published' }).eq('id', version.id);
  if (publishError) throw publishError;
  const { data: subscription, error: subscriptionError } = await db.rpc('service_activate_owner_subscription', {
    p_owner_auth_id: fixture.authId, p_plan_version_id: version.id,
    p_payment_confirmed: true, p_payment_reference: `RECEPTION-LOAD-${suffix}`,
  });
  if (subscriptionError || !subscription) throw subscriptionError ?? new Error('Subscription activation failed');
  fixture.subscriptionId = (subscription as { id: string }).id;
};

const provisionScans = async (tenant: TenantFixture, count: number, prefix: string): Promise<ScanInput[]> => {
  const today = new Date().toISOString().slice(0, 10);
  const inputs: ScanInput[] = [];
  for (const [groupIndex, studentCodes] of chunks(Array.from({ length: count }, (_, i) => i), 500).entries()) {
    const offset = groupIndex * 500;
    const students = unwrap(await db.from('students').insert(studentCodes.map((index) => ({
      institute_id: tenant.instituteId, student_code: `${prefix}${offset + index}`,
      first_name: 'Load', last_name: `Student ${offset + index}`, status: 'active',
    }))).select('id'), 'Student batch creation');
    tenant.students.push(...students.map((student) => student.id));
    const enrollments = unwrap(await db.from('student_enrollments').insert(students.map((student, index) => ({
      institute_id: tenant.instituteId, student_id: student.id, course_id: tenant.courseIds[(offset + index) % tenant.courseIds.length],
      branch_id: tenant.branchId, enrollment_code: `${prefix}E${offset + index}`,
      admission_date: '2026-12-01', start_date: today, status: 'active', admitted_by: tenant.ownerMemberId,
      idempotency_key: randomUUID(),
    }))).select('id'), 'Enrollment batch creation');
    tenant.enrollments.push(...enrollments.map((enrollment) => enrollment.id));
    const assignments = unwrap(await db.from('student_batch_assignments').insert(enrollments.map((enrollment, index) => ({
      institute_id: tenant.instituteId, enrollment_id: enrollment.id, batch_id: tenant.batchIds[(offset + index) % tenant.batchIds.length],
      start_date: today, assigned_by: tenant.ownerMemberId,
    }))).select('id'), 'Batch assignment creation');
    tenant.assignments.push(...assignments.map((assignment) => assignment.id));
    const overdueEnrollments = enrollments.filter((_enrollment, index) => (offset + index) % 5 === 0);
    if (overdueEnrollments.length) {
      const agreements = unwrap(await db.from('student_fee_agreements').insert(overdueEnrollments.map((enrollment) => ({
        institute_id: tenant.instituteId, enrollment_id: enrollment.id, currency: 'INR', base_amount: 100,
        discount_value: 0, discount_amount: 0, scholarship_amount: 0, additional_charges: [],
        agreed_amount: 100, agreed_by: tenant.ownerMemberId,
      }))).select('id'), 'Fee agreement creation');
      unwrap(await db.from('student_fee_installments').insert(agreements.map((agreement) => ({
        institute_id: tenant.instituteId, fee_agreement_id: agreement.id, installment_number: 1,
        name: 'Benchmark overdue installment', amount: 100, due_date: '2026-12-16', created_by: tenant.ownerMemberId,
      }))).select('id'), 'Fee installment creation');
    }
  }

  const ids = tenant.students.slice(-count);
  for (const studentIds of chunks(ids, 100)) {
    const start = tenant.cards.length;
    const response = await request(app).post(`/v1/institutes/${tenant.instituteId}/student-id-cards/issue`)
      .set('Authorization', `Bearer ${tenant.token}`)
      .send({ cards: studentIds.map((studentId, index) => ({
        student_id: studentId, external_identifier: `${prefix}CARD${start + index}`,
      })) }).expect(201);
    for (const [index, item] of (response.body.data.cards as Array<{ card: { id: string; card_token: string } }>).entries()) {
      tenant.cards.push(item.card.id);
      const globalIndex = start + index;
      const studentId = ids[globalIndex]!;
      const enrollmentId = tenant.enrollments[tenant.enrollments.length - count + globalIndex]!;
      const courseIndex = globalIndex % tenant.courseIds.length;
      inputs.push({ tenant, cardToken: item.card.card_token, studentId, enrollmentId, lectureId: tenant.lectureIds[courseIndex]! });
    }
  }
  return inputs;
};

const stats = (name: string, elapsedMs: number, durations: number[], results: Array<{ status: number; errorCode: string | null }>) => {
  const ordered = [...durations].sort((a, b) => a - b);
  const percentile = (value: number) => ordered[Math.min(ordered.length - 1, Math.ceil(value * ordered.length) - 1)] ?? 0;
  const successes = results.filter((result) => result.status === 201).length;
  const failureStatuses = results.filter((result) => result.status !== 201).reduce<Record<string, number>>((counts, result) => {
    const key = `${result.status}:${result.errorCode ?? 'no_error_code'}`;
    counts[key] = (counts[key] ?? 0) + 1;
    return counts;
  }, {});
  return {
    name, requests: results.length, elapsed_ms: Math.round(elapsedMs),
    throughput_rps: Number((results.length / (elapsedMs / 1000)).toFixed(2)),
    average_latency_ms: Number((durations.reduce((sum, value) => sum + value, 0) / Math.max(1, durations.length)).toFixed(2)),
    p95_latency_ms: Number(percentile(0.95).toFixed(2)), p99_latency_ms: Number(percentile(0.99).toFixed(2)),
    success_count: successes, failure_count: results.length - successes, failure_statuses: failureStatuses,
  };
};

const scan = async (input: ScanInput) => {
  const started = performance.now();
  const response = await request(app).post(`/v1/institutes/${input.tenant.instituteId}/attendance/check-in`)
    .set('Authorization', `Bearer ${input.tenant.token}`)
    .send({ branch_id: input.tenant.branchId, card_token: input.cardToken, lecture_id: input.lectureId, enrollment_id: input.enrollmentId });
  if (response.body.data?.visit?.id && response.body.data.reception?.visit_created) input.tenant.visits.push(response.body.data.visit.id as string);
  let finalStatus = response.status;
  let errorCode = (response.body?.error?.code as string | undefined) ?? null;
  if (response.body.data?.outcome === 'fee_approval_required') {
    const decision = await request(app).post(`/v1/institutes/${input.tenant.instituteId}/attendance/fee-decisions`)
      .set('Authorization', `Bearer ${input.tenant.token}`)
      .send({ branch_id: input.tenant.branchId, student_id: input.studentId, visit_id: response.body.data.visit.id,
        lecture_id: input.lectureId, enrollment_id: input.enrollmentId, decision: 'approve',
        reason: 'Approved by the local benchmark operator', idempotency_key: randomUUID() });
    finalStatus = decision.status;
    errorCode = (decision.body?.error?.code as string | undefined) ?? null;
  }
  return {
    duration: performance.now() - started,
    status: finalStatus,
    errorCode,
  };
};

const runConcurrent = async (name: string, inputs: ScanInput[], concurrency: number) => {
  const durations: number[] = [];
  const resultsSummary: Array<{ status: number; errorCode: string | null }> = [];
  const started = performance.now();
  for (const group of chunks(inputs, concurrency)) {
    const results = await Promise.all(group.map(scan));
    durations.push(...results.map((result) => result.duration));
    resultsSummary.push(...results.map((result) => ({ status: result.status, errorCode: result.errorCode })));
  }
  return stats(name, performance.now() - started, durations, resultsSummary);
};

const runSustained = async (inputs: ScanInput[]) => {
  const durations: number[] = [];
  const resultsSummary: Array<{ status: number; errorCode: string | null }> = [];
  let nextIndex = 0;
  const start = performance.now();
  const intervalMs = (5 * 60 * 1000) / inputs.length;
  const workers = Array.from({ length: 500 }, async () => {
    while (true) {
      const index = nextIndex++;
      if (index >= inputs.length) return;
      const target = start + index * intervalMs;
      const delay = target - performance.now();
      if (delay > 0) await new Promise((resolve) => setTimeout(resolve, delay));
      const result = await scan(inputs[index]!);
      durations.push(result.duration);
      resultsSummary.push({ status: result.status, errorCode: result.errorCode });
    }
  });
  await Promise.all(workers);
  return stats('sustained_5000_in_5m', performance.now() - start, durations, resultsSummary);
};

const startResourceSampling = () => {
  const statusOutput = execFileSync('supabase', ['status', '--output', 'json'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
  const jsonStart = statusOutput.indexOf('{');
  const jsonEnd = statusOutput.lastIndexOf('}') + 1;
  const localDbUrl = (JSON.parse(statusOutput.slice(jsonStart, jsonEnd)) as { DB_URL?: string }).DB_URL;
  const localDbHost = localDbUrl ? new URL(localDbUrl).hostname : '';
  if (!localDbUrl || !['localhost', '127.0.0.1'].includes(localDbHost)) {
    throw new Error('Refusing database metrics query: Supabase CLI did not report a local DB URL');
  }
  const samples: Array<{ db_cpu_percent: number | null; db_memory: string | null; db_connections: number | null }> = [];
  const sample = () => {
    let dbCpu: number | null = null;
    let dbMemory: string | null = null;
    let dbConnections: number | null = null;
    try {
      const statsOutput = execFileSync('docker', [
        'stats', '--no-stream', '--format', '{{.CPUPerc}}|{{.MemUsage}}', 'supabase_db_studentconnect-backend',
      ], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
      const [cpuText, memoryText] = statsOutput.split('|');
      dbCpu = cpuText ? Number.parseFloat(cpuText.replace('%', '')) : null;
      dbMemory = memoryText ?? null;
    } catch { /* Docker resource metrics may be unavailable on some local runtimes. */ }
    try {
      const output = execFileSync('psql', ['--dbname', localDbUrl, '--no-psqlrc', '--tuples-only', '--no-align', '-c',
        'select count(*) from pg_stat_activity where datname = current_database()'],
      { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
      dbConnections = Number.parseInt(output, 10);
    } catch { /* Database connection metrics may be unavailable without local psql. */ }
    samples.push({ db_cpu_percent: dbCpu, db_memory: dbMemory, db_connections: dbConnections });
  };
  sample();
  const timer = setInterval(sample, 5000);
  return () => {
    clearInterval(timer);
    sample();
    const cpus = samples.map((item) => item.db_cpu_percent).filter((value): value is number => value !== null);
    const memories = samples.map((item) => item.db_memory).filter((value): value is string => value !== null);
    const connections = samples.map((item) => item.db_connections).filter((value): value is number => value !== null);
    return {
      sample_count: samples.length,
      peak_db_cpu_percent: cpus.length ? Math.max(...cpus) : null,
      max_db_connections: connections.length ? Math.max(...connections) : null,
      memory_samples: memories.length ? [memories[0], memories[memories.length - 1]] : [],
    };
  };
};

const cleanup = async () => {
  if (!fixtures.length) return;
  const statusOutput = execFileSync('supabase', ['status', '--output', 'json'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
  const jsonStart = statusOutput.indexOf('{');
  const jsonEnd = statusOutput.lastIndexOf('}') + 1;
  const localDbUrl = (JSON.parse(statusOutput.slice(jsonStart, jsonEnd)) as { DB_URL?: string }).DB_URL;
  const localDbHost = localDbUrl ? new URL(localDbUrl).hostname : '';
  if (!localDbUrl || !['localhost', '127.0.0.1'].includes(localDbHost)) {
    throw new Error('Refusing fixture cleanup: Supabase CLI did not report a local DB URL');
  }
  const ids = (values: Array<string | undefined>) => {
    const present = values.filter((value): value is string => Boolean(value));
    if (present.some((value) => !/^[0-9a-f-]{36}$/i.test(value))) throw new Error('Invalid fixture UUID in cleanup set');
    return present.length ? `array[${present.map((value) => `'${value}'::uuid`).join(',')}]` : 'array[]::uuid[]';
  };
  const instituteIds = ids(fixtures.map((fixture) => fixture.instituteId));
  const planIds = ids(fixtures.map((fixture) => fixture.planId));
  const sql = `
    BEGIN;
    SET LOCAL session_replication_role = replica;
    CREATE TEMP TABLE target_benchmark_institutes ON COMMIT DROP AS SELECT unnest(${instituteIds}) AS id;
    CREATE TEMP TABLE target_benchmark_sessions ON COMMIT DROP AS
      SELECT id FROM public.academic_attendance_sessions WHERE institute_id IN (SELECT id FROM target_benchmark_institutes);
    CREATE TEMP TABLE target_benchmark_visits ON COMMIT DROP AS
      SELECT id FROM public.institute_attendance_visits WHERE institute_id IN (SELECT id FROM target_benchmark_institutes);
    DELETE FROM public.academic_attendance_events WHERE attendance_session_id IN (SELECT id FROM target_benchmark_sessions);
    DELETE FROM public.academic_student_attendance WHERE attendance_session_id IN (SELECT id FROM target_benchmark_sessions);
    DELETE FROM public.academic_attendance_sessions WHERE id IN (SELECT id FROM target_benchmark_sessions);
    DELETE FROM public.institute_attendance_visit_events WHERE visit_id IN (SELECT id FROM target_benchmark_visits);
    DELETE FROM public.institute_attendance_visits WHERE id IN (SELECT id FROM target_benchmark_visits);
    DELETE FROM public.student_fee_installments WHERE institute_id IN (SELECT id FROM target_benchmark_institutes);
    DELETE FROM public.student_fee_agreements WHERE institute_id IN (SELECT id FROM target_benchmark_institutes);
    DELETE FROM public.academic_lectures WHERE institute_id IN (SELECT id FROM target_benchmark_institutes);
    DELETE FROM public.student_id_cards WHERE institute_id IN (SELECT id FROM target_benchmark_institutes);
    DELETE FROM public.student_batch_assignments WHERE institute_id IN (SELECT id FROM target_benchmark_institutes);
    DELETE FROM public.student_enrollments WHERE institute_id IN (SELECT id FROM target_benchmark_institutes);
    DELETE FROM public.students WHERE institute_id IN (SELECT id FROM target_benchmark_institutes);
    DELETE FROM public.academic_batches WHERE institute_id IN (SELECT id FROM target_benchmark_institutes) AND name LIKE 'Load batch %';
    DELETE FROM public.academic_courses WHERE institute_id IN (SELECT id FROM target_benchmark_institutes) AND name LIKE 'Load %';
    DELETE FROM public.institute_professors WHERE institute_id IN (SELECT id FROM target_benchmark_institutes);
    UPDATE public.platform_subscriptions SET status='cancelled', cancelled_at=now(), cancellation_reason='LOCAL_LOAD_FIXTURE_CLEANUP'
      WHERE owner_auth_id IN (SELECT a.id FROM public.institute_auth a JOIN public.institute_members m ON m.auth_id=a.id
        WHERE m.institute_id IN (SELECT id FROM target_benchmark_institutes)) AND status IN ('active','trial');
    UPDATE public.institutes SET status='deactivated' WHERE id IN (SELECT id FROM target_benchmark_institutes);
    UPDATE public.institute_auth SET status='disabled'
      WHERE id IN (SELECT m.auth_id FROM public.institute_members m WHERE m.institute_id IN (SELECT id FROM target_benchmark_institutes));
    UPDATE public.platform_plans SET status='archived' WHERE id = ANY(${planIds});
    COMMIT;
  `;
  execFileSync('psql', ['--dbname', localDbUrl, '--no-psqlrc', '--set', 'ON_ERROR_STOP=1', '--command', sql], {
    encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'],
  });
};

const main = async () => {
  if (!env.SUPABASE_URL?.match(/^http:\/\/(127\.0\.0\.1|localhost):/)) {
    throw new Error('Refusing load test: SUPABASE_URL must point to the local Supabase stack');
  }
  if (!env.SUPABASE_PUBLISHABLE_KEY || !(env.SUPABASE_SECRET_KEY || env.SUPABASE_SERVICE_ROLE_KEY)) {
    throw new Error('Local Supabase keys are not configured');
  }
  const suffix = randomUUID().slice(0, 7).toUpperCase();
  let stopResourceSampling: (() => unknown) | null = null;
  try {
    process.stderr.write('Provisioning first local institute and batch...\n');
    const tenantOne = await createTenant(`${suffix}A`);
    process.stderr.write('Provisioning second local institute and batch...\n');
    const tenantTwo = await createTenant(`${suffix}B`);
    const skipSustained = process.env.BENCH_SKIP_SUSTAINED === '1';
    const total = skipSustained ? 910 : 5910;
    process.stderr.write(`Creating ${total.toLocaleString()} local students, enrollments, assignments, and cards...\n`);
    const scansOne = await provisionScans(tenantOne, skipSustained ? total : total / 2, `LA${suffix}`);
    const scansTwo = await provisionScans(tenantTwo, skipSustained ? 0 : total / 2, `LB${suffix}`);
    const inputs = [...scansOne, ...scansTwo];
    process.stderr.write('Running concurrency levels and sustained arrivals...\n');
    const stopSampling = startResourceSampling();
    stopResourceSampling = stopSampling;
    const reports = [];
    let offset = 0;
    for (const concurrency of [10, 50, 100, 250, 500]) {
      reports.push(await runConcurrent(`concurrency_${concurrency}`, inputs.slice(offset, offset + concurrency), concurrency));
      offset += concurrency;
    }
    if (!skipSustained) reports.push(await runSustained(inputs.slice(offset)));

    const totals = await Promise.all(fixtures.filter((tenant) => tenant.students.length > 0).map(async (tenant) => {
      const { count: visitCount, error: visitError } = await db.from('institute_attendance_visits')
        .select('id', { count: 'exact', head: true }).eq('institute_id', tenant.instituteId);
      if (visitError) throw visitError;
      const { count: markCount, error: markError } = await db.from('academic_student_attendance')
        .select('id', { count: 'exact', head: true }).eq('institute_id', tenant.instituteId);
      if (markError) throw markError;
      return { visits: visitCount ?? 0, academic_marks: markCount ?? 0 };
    }));
    const resources = stopResourceSampling();
    stopResourceSampling = null;
    process.stdout.write(`${JSON.stringify({ local_only: true, institutes: fixtures.length, reports, totals, resources }, null, 2)}\n`);
    if (reports.some((report) => report.failure_count > 0)) throw new Error('One or more scanner requests failed');
  } finally {
    if (stopResourceSampling) stopResourceSampling();
    await cleanup();
  }
};

try {
  await main();
} catch (error) {
  const details = error instanceof Error ? error.stack ?? error.message : JSON.stringify(error);
  process.stderr.write(`${details ?? String(error)}\n`);
  process.exitCode = 1;
}
