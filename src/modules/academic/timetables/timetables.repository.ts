import { userDb } from '../../../config/db.js';
import type { Json } from '../../../types/supabase.js';
import { mapAcademicPgError } from '../academic.helper.js';
import type {
  CreateLectureInput,
  CreateTimetableInput,
  ListLecturesQuery,
  ListTimetablesQuery,
  RescheduleLectureInput,
  SubstituteProfessorInput,
  UpdateTimetableInput,
} from './timetables.schema.js';
import type { AcademicLecture, AcademicTimetable, GenerateLecturesResult } from './timetables.types.js';

const rpcRow = <T>(data: unknown): T => data as T;

export const listTimetables = async (
  accessToken: string, instituteId: string, filters: ListTimetablesQuery,
): Promise<{ timetables: AcademicTimetable[]; total: number }> => {
  let query = userDb(accessToken).from('academic_timetables').select('*', { count: 'exact' })
    .eq('institute_id', instituteId).order('effective_from', { ascending: false })
    .order('start_time', { ascending: true }).range(filters.offset, filters.offset + filters.limit - 1);
  if (filters.batch_id) query = query.eq('batch_id', filters.batch_id);
  if (filters.professor_id) query = query.eq('professor_id', filters.professor_id);
  if (filters.status) query = query.eq('status', filters.status);
  else query = query.neq('status', 'archived');
  if (filters.effective_on) {
    query = query.lte('effective_from', filters.effective_on)
      .or(`effective_until.is.null,effective_until.gte.${filters.effective_on}`);
  }
  const { data, count, error } = await query;
  if (error) mapAcademicPgError(error);
  return { timetables: (data ?? []) as AcademicTimetable[], total: count ?? 0 };
};

export const getTimetable = async (accessToken: string, instituteId: string, id: string): Promise<AcademicTimetable | null> => {
  const { data, error } = await userDb(accessToken).from('academic_timetables').select('*')
    .eq('institute_id', instituteId).eq('id', id).maybeSingle();
  if (error) mapAcademicPgError(error);
  return data as AcademicTimetable | null;
};

const timetableRpc = async (accessToken: string, action: string, instituteId: string, id: string | null, payload: object): Promise<AcademicTimetable> => {
  const { data, error } = await userDb(accessToken).rpc('manage_academic_timetable', {
    p_institute_id: instituteId, p_action: action, ...(id ? { p_timetable_id: id } : {}), p_payload: payload as Json,
  });
  if (error) mapAcademicPgError(error);
  return rpcRow<AcademicTimetable>(data);
};

export const createTimetable = (token: string, instituteId: string, input: CreateTimetableInput) => timetableRpc(token, 'create', instituteId, null, input);
export const updateTimetable = (token: string, instituteId: string, id: string, input: UpdateTimetableInput) => timetableRpc(token, 'update', instituteId, id, input);
export const transitionTimetable = (token: string, instituteId: string, id: string, action: 'deactivate'|'reactivate'|'archive') => timetableRpc(token, action, instituteId, id, {});

export const generateLectures = async (token: string, instituteId: string, timetableId: string): Promise<GenerateLecturesResult> => {
  const { data, error } = await userDb(token).rpc('generate_academic_lectures', { p_institute_id: instituteId, p_timetable_id: timetableId });
  if (error) mapAcademicPgError(error);
  return data as unknown as GenerateLecturesResult;
};

export const listLectures = async (
  token: string, instituteId: string, filters: ListLecturesQuery,
): Promise<{ lectures: AcademicLecture[]; total: number }> => {
  let query = userDb(token).from('academic_lectures').select('*', { count: 'exact' })
    .eq('institute_id', instituteId).order('starts_at', { ascending: true })
    .range(filters.offset, filters.offset + filters.limit - 1);
  if (filters.batch_id) query = query.eq('batch_id', filters.batch_id);
  if (filters.professor_id) query = query.eq('professor_id', filters.professor_id);
  if (filters.status) query = query.eq('status', filters.status);
  if (filters.starts_after) query = query.gte('starts_at', filters.starts_after);
  if (filters.starts_before) query = query.lt('starts_at', filters.starts_before);
  const { data, count, error } = await query;
  if (error) mapAcademicPgError(error);
  return { lectures: (data ?? []) as AcademicLecture[], total: count ?? 0 };
};

export const getLecture = async (token: string, instituteId: string, id: string): Promise<AcademicLecture | null> => {
  const { data, error } = await userDb(token).from('academic_lectures').select('*')
    .eq('institute_id', instituteId).eq('id', id).maybeSingle();
  if (error) mapAcademicPgError(error);
  return data as AcademicLecture | null;
};

const lectureRpc = async (token: string, instituteId: string, action: string, id: string | null, payload: object): Promise<AcademicLecture> => {
  const { data, error } = await userDb(token).rpc('manage_academic_lecture', {
    p_institute_id: instituteId, p_action: action, ...(id ? { p_lecture_id: id } : {}), p_payload: payload as Json,
  });
  if (error) mapAcademicPgError(error);
  return rpcRow<AcademicLecture>(data);
};

export const createLecture = (token: string, instituteId: string, input: CreateLectureInput) => lectureRpc(token, instituteId, 'create', null, input);
export const rescheduleLecture = (token: string, instituteId: string, id: string, input: RescheduleLectureInput) => lectureRpc(token, instituteId, 'reschedule', id, input);
export const substituteProfessor = (token: string, instituteId: string, id: string, input: SubstituteProfessorInput) => lectureRpc(token, instituteId, 'substitute', id, input);
export const transitionLecture = (token: string, instituteId: string, id: string, action: 'cancel'|'start'|'complete', payload: object = {}) => lectureRpc(token, instituteId, action, id, payload);
