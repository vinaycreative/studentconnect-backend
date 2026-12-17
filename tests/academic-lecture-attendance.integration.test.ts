import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { adminDb } from '../src/config/db.js';
import { env } from '../src/config/env.js';

const hasLiveSupabase = Boolean(
  env.SUPABASE_URL && env.SUPABASE_PUBLISHABLE_KEY &&
  (env.SUPABASE_SECRET_KEY || env.SUPABASE_SERVICE_ROLE_KEY) && env.SUPABASE_JWT_SECRET,
);
const describeLive = hasLiveSupabase ? describe : describe.skip;

describeLive('BE-05 lecture attendance database integration', () => {
  it('exposes the attendance tables and permits tenant-scoped service reads', async () => {
    const db = adminDb();
    const [sessions, records, events] = await Promise.all([
      db.from('academic_attendance_sessions').select('id').limit(1),
      db.from('academic_student_attendance').select('id').limit(1),
      db.from('academic_attendance_events').select('id').limit(1),
    ]);
    expect(sessions.error).toBeNull();
    expect(records.error).toBeNull();
    expect(events.error).toBeNull();
  });

  it('rejects attendance writes without an authenticated institute member', async () => {
    const { error } = await adminDb().rpc('manage_academic_lecture_attendance', {
      p_institute_id: randomUUID(), p_action: 'create_session', p_payload: { lecture_id: randomUUID() },
    });
    expect(error).not.toBeNull();
    expect(error?.code).toBe('42501');
  });

  it('does not expose reception check-in as lecture attendance', async () => {
    const db = adminDb();
    const [sessions, visits] = await Promise.all([
      db.from('academic_attendance_sessions').select('id, attendance_type').limit(1),
      db.from('institute_attendance_visits').select('id').limit(1),
    ]);
    expect(sessions.error).toBeNull();
    expect(visits.error).toBeNull();
    expect(sessions.data?.every((row) => row.attendance_type === 'lecture' || row.attendance_type === 'daily')).toBe(true);
  });
});
