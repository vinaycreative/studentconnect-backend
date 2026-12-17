import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { adminDb } from '../src/config/db.js';
import { env } from '../src/config/env.js';

const hasLiveSupabase = Boolean(
  env.SUPABASE_URL && env.SUPABASE_PUBLISHABLE_KEY &&
  (env.SUPABASE_SECRET_KEY || env.SUPABASE_SERVICE_ROLE_KEY) && env.SUPABASE_JWT_SECRET,
);
const describeLive = hasLiveSupabase ? describe : describe.skip;

describeLive('BE-01 timetable and lecture database integration', () => {
  it('exposes the approved tenant-scoped scheduling tables', async () => {
    const db = adminDb();
    const [timetables, lectures, holidays] = await Promise.all([
      db.from('academic_timetables').select('id').limit(1),
      db.from('academic_lectures').select('id').limit(1),
      db.from('academic_holidays').select('id').limit(1),
    ]);
    expect(timetables.error).toBeNull();
    expect(lectures.error).toBeNull();
    expect(holidays.error).toBeNull();
  });

  it('rejects scheduling RPC calls without institute membership and manage permission', async () => {
    const { error } = await adminDb().rpc('manage_academic_timetable', {
      p_institute_id: randomUUID(),
      p_action: 'create',
      p_timetable_id: null,
      p_payload: {},
    });
    expect(error).not.toBeNull();
    expect(error?.code).toBe('42501');
  });
});
