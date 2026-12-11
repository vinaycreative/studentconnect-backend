import { userDb } from '../../../config/db.js';
import type { Database } from '../../../types/supabase.js';
import { mapAcademicPgError, sanitizeSearch } from '../academic.helper.js';
import type {
  CreateSessionInput,
  ListSessionsQuery,
  UpdateSessionInput,
} from './sessions.schema.js';
import type { AcademicSession, AcademicSessionStatus } from './sessions.types.js';

type SessionRow = Database['public']['Tables']['academic_sessions']['Row'];

const SESSION_FIELDS =
  'id, institute_id, name, start_date, end_date, status, created_at, updated_at';

const toSession = (row: SessionRow): AcademicSession => ({
  ...row,
  status: row.status as AcademicSessionStatus,
});

export const listSessions = async (
  accessToken: string,
  instituteId: string,
  filters: ListSessionsQuery,
): Promise<{ sessions: AcademicSession[]; total: number }> => {
  let query = userDb(accessToken)
    .from('academic_sessions')
    .select(SESSION_FIELDS, { count: 'exact' })
    .eq('institute_id', instituteId)
    .order('start_date', { ascending: false })
    .order('created_at', { ascending: false })
    .order('id', { ascending: true })
    .range(filters.offset, filters.offset + filters.limit - 1);

  if (filters.status) {
    query = query.eq('status', filters.status);
  } else if (!filters.include_archived) {
    query = query.neq('status', 'archived');
  }

  if (filters.start_date_from) {
    query = query.gte('start_date', filters.start_date_from);
  }
  if (filters.start_date_to) {
    query = query.lte('start_date', filters.start_date_to);
  }
  if (filters.end_date_from) {
    query = query.gte('end_date', filters.end_date_from);
  }
  if (filters.end_date_to) {
    query = query.lte('end_date', filters.end_date_to);
  }

  if (filters.search) {
    const safe = sanitizeSearch(filters.search);
    if (safe.length > 0) {
      query = query.ilike('name', `%${safe}%`);
    }
  }

  const { data, count, error } = await query;
  if (error) throw error;

  const rows = (data ?? []) as SessionRow[];
  return {
    sessions: rows.map(toSession),
    total: count ?? rows.length,
  };
};

export const findSessionById = async (
  accessToken: string,
  instituteId: string,
  sessionId: string,
): Promise<AcademicSession | null> => {
  const { data, error } = await userDb(accessToken)
    .from('academic_sessions')
    .select(SESSION_FIELDS)
    .eq('institute_id', instituteId)
    .eq('id', sessionId)
    .maybeSingle();

  if (error) throw error;
  return data ? toSession(data as SessionRow) : null;
};

export const createSessionRpc = async (
  accessToken: string,
  instituteId: string,
  input: CreateSessionInput,
): Promise<AcademicSession> => {
  const { data, error } = await userDb(accessToken).rpc('create_academic_session', {
    p_institute_id: instituteId,
    p_name: input.name,
    p_start_date: input.start_date,
    p_end_date: input.end_date,
  });

  if (error) mapAcademicPgError(error);
  return toSession(data as unknown as SessionRow);
};

export const updateSessionRpc = async (
  accessToken: string,
  instituteId: string,
  sessionId: string,
  input: UpdateSessionInput,
): Promise<AcademicSession> => {
  const { data, error } = await userDb(accessToken).rpc('update_academic_session', {
    p_institute_id: instituteId,
    p_session_id: sessionId,
    p_name: input.name,
    p_start_date: input.start_date,
    p_end_date: input.end_date,
  });

  if (error) mapAcademicPgError(error);
  return toSession(data as unknown as SessionRow);
};

export const activateSessionRpc = async (
  accessToken: string,
  instituteId: string,
  sessionId: string,
): Promise<AcademicSession> => {
  const { data, error } = await userDb(accessToken).rpc('activate_academic_session', {
    p_institute_id: instituteId,
    p_session_id: sessionId,
  });

  if (error) mapAcademicPgError(error);
  return toSession(data as unknown as SessionRow);
};

export const completeSessionRpc = async (
  accessToken: string,
  instituteId: string,
  sessionId: string,
): Promise<AcademicSession> => {
  const { data, error } = await userDb(accessToken).rpc('complete_academic_session', {
    p_institute_id: instituteId,
    p_session_id: sessionId,
  });

  if (error) mapAcademicPgError(error);
  return toSession(data as unknown as SessionRow);
};

export const archiveSessionRpc = async (
  accessToken: string,
  instituteId: string,
  sessionId: string,
): Promise<AcademicSession> => {
  const { data, error } = await userDb(accessToken).rpc('archive_academic_session', {
    p_institute_id: instituteId,
    p_session_id: sessionId,
  });

  if (error) mapAcademicPgError(error);
  return toSession(data as unknown as SessionRow);
};
