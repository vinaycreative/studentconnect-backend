import { userDb } from '../../../config/db.js';
import type { Json } from '../../../types/supabase.js';
import { mapAcademicPgError } from '../academic.helper.js';
import type { CreateHolidayInput, ListHolidaysQuery, UpdateHolidayInput } from './holidays.schema.js';
import type { AcademicHoliday } from './holidays.types.js';

export const listHolidays = async (token: string, instituteId: string, filters: ListHolidaysQuery) => {
  let query = userDb(token).from('academic_holidays').select('*', { count: 'exact' })
    .eq('institute_id', instituteId).order('start_date', { ascending: true })
    .order('name', { ascending: true }).order('id', { ascending: true })
    .range(filters.offset, filters.offset + filters.limit - 1);
  if (filters.branch_id) query = query.or(`branch_id.is.null,branch_id.eq.${filters.branch_id}`);
  if (filters.from_date) query = query.gte('end_date', filters.from_date);
  if (filters.to_date) query = query.lte('start_date', filters.to_date);
  const { data, count, error } = await query;
  if (error) mapAcademicPgError(error);
  return { holidays: (data ?? []) as AcademicHoliday[], total: count ?? 0 };
};

export const getHoliday = async (token: string, instituteId: string, holidayId: string) => {
  const { data, error } = await userDb(token).from('academic_holidays').select('*')
    .eq('institute_id', instituteId).eq('id', holidayId).maybeSingle();
  if (error) mapAcademicPgError(error);
  return data as AcademicHoliday | null;
};

export const getBranchStatus = async (token: string, instituteId: string, branchId: string) => {
  const { data, error } = await userDb(token).from('institute_branches').select('status')
    .eq('institute_id', instituteId).eq('id', branchId).maybeSingle();
  if (error) mapAcademicPgError(error);
  return data?.status ?? null;
};

const holidayRpc = async (token: string, instituteId: string, action: string, id: string | null, payload: object) => {
  const { data, error } = await userDb(token).rpc('manage_academic_holiday', {
    p_institute_id: instituteId, p_action: action, ...(id ? { p_holiday_id: id } : {}), p_payload: payload as Json,
  });
  if (error) mapAcademicPgError(error);
  return data as unknown as AcademicHoliday;
};

export const createHoliday = (token: string, instituteId: string, input: CreateHolidayInput) => holidayRpc(token, instituteId, 'create', null, input);
export const updateHoliday = (token: string, instituteId: string, id: string, input: UpdateHolidayInput) => holidayRpc(token, instituteId, 'update', id, input);
export const deleteHoliday = (token: string, instituteId: string, id: string) => holidayRpc(token, instituteId, 'delete', id, {});
