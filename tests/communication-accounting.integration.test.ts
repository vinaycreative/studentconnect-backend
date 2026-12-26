import { createClient } from '@supabase/supabase-js';
import { expect, it } from 'vitest';
import { adminDb } from '../src/config/db.js';
import { env } from '../src/config/env.js';
import { describeLive } from './helpers/live-supabase.js';

describeLive('COM-BE-17 communication accounting database', () => {
  const internalDb = adminDb() as unknown as { rpc: (name: string, args: Record<string, unknown>) => Promise<{ data: unknown; error: { message: string } | null }> };
  it('resolves institute calendar months using IANA timezone boundaries', async () => {
    const { data, error } = await internalDb.rpc('service_communication_usage_period_bounds', {
      p_timezone: 'America/New_York', p_at: '2024-03-31T16:00:00.000Z',
    });
    expect(error).toBeNull();
    expect(data).toEqual([{ period_start: '2024-03-01T05:00:00+00:00', period_end: '2024-04-01T04:00:00+00:00' }]);
  });

  it('rejects invalid timezones and denies anonymous execution', async () => {
    const invalid = await internalDb.rpc('service_communication_usage_period_bounds', {
      p_timezone: 'Not/A_Timezone', p_at: '2024-03-31T16:00:00.000Z',
    });
    expect(invalid.error).not.toBeNull();
    const publicDb = createClient(env.SUPABASE_URL!, env.SUPABASE_PUBLISHABLE_KEY!, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const denied = await (publicDb as unknown as { rpc: (name: string, args: Record<string, unknown>) => Promise<{ data: unknown; error: { message: string } | null }> }).rpc('service_get_communication_accounting_reconciliation', {
      p_institute_id: '00000000-0000-0000-0000-000000000001', p_is_test: false,
    });
    expect(denied.error).not.toBeNull();
  });
});
