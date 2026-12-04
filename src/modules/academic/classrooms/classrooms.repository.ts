import { userDb } from '../../../config/db.js';
import type { Database, Json } from '../../../types/supabase.js';
import { mapAcademicPgError, sanitizeSearch } from '../academic.helper.js';
import type {
  CreateClassroomInput,
  ListClassroomsQuery,
  UpdateClassroomInput,
} from './classrooms.schema.js';
import type {
  ClassroomAmenities,
  ClassroomBranchSummary,
  ClassroomStatus,
  InstituteClassroom,
} from './classrooms.types.js';

type ClassroomRow = Database['public']['Tables']['institute_classrooms']['Row'];

const CLASSROOM_FIELDS =
  'id, institute_id, branch_id, code, name, capacity, description, amenities, status, created_at, updated_at';

const hydrateClassroomDetails = async (
  accessToken: string,
  instituteId: string,
  rows: ClassroomRow[],
): Promise<InstituteClassroom[]> => {
  if (rows.length === 0) return [];

  const branchIds = [...new Set(rows.map((r) => r.branch_id))];
  const { data: branches, error } = await userDb(accessToken)
    .from('institute_branches')
    .select('id, code, name, status')
    .eq('institute_id', instituteId)
    .in('id', branchIds);

  if (error) throw error;

  const branchMap = new Map<string, ClassroomBranchSummary>();
  for (const b of branches ?? []) {
    branchMap.set(b.id, {
      id: b.id,
      code: b.code,
      name: b.name,
      status: b.status as ClassroomBranchSummary['status'],
    });
  }

  return rows.map((row) => {
    const branch = branchMap.get(row.branch_id);
    if (!branch) {
      throw new Error(`Missing hydrated branch ${row.branch_id} for classroom ${row.id}`);
    }
    return {
      ...row,
      amenities: (row.amenities ?? {}) as ClassroomAmenities,
      status: row.status as ClassroomStatus,
      branch,
    };
  });
};

export const listClassrooms = async (
  accessToken: string,
  instituteId: string,
  filters: ListClassroomsQuery,
): Promise<{ classrooms: InstituteClassroom[]; total: number }> => {
  let query = userDb(accessToken)
    .from('institute_classrooms')
    .select(CLASSROOM_FIELDS, { count: 'exact' })
    .eq('institute_id', instituteId)
    .order('name', { ascending: true })
    .order('code', { ascending: true })
    .order('id', { ascending: true })
    .range(filters.offset, filters.offset + filters.limit - 1);

  if (filters.status) {
    query = query.eq('status', filters.status);
  } else if (!filters.include_archived) {
    query = query.neq('status', 'archived');
  }

  if (filters.branch_id) {
    query = query.eq('branch_id', filters.branch_id);
  }

  if (filters.search) {
    const safe = sanitizeSearch(filters.search);
    if (safe.length > 0) {
      query = query.or(
        `code.ilike."%${safe}%",name.ilike."%${safe}%",description.ilike."%${safe}%"`,
      );
    }
  }

  const { data, count, error } = await query;
  if (error) throw error;

  const rows = (data ?? []) as ClassroomRow[];
  const classrooms = await hydrateClassroomDetails(accessToken, instituteId, rows);
  return {
    classrooms,
    total: count ?? classrooms.length,
  };
};

export const findClassroomById = async (
  accessToken: string,
  instituteId: string,
  classroomId: string,
): Promise<InstituteClassroom | null> => {
  const { data, error } = await userDb(accessToken)
    .from('institute_classrooms')
    .select(CLASSROOM_FIELDS)
    .eq('institute_id', instituteId)
    .eq('id', classroomId)
    .maybeSingle();

  if (error) throw error;
  if (!data) return null;

  const [classroom] = await hydrateClassroomDetails(accessToken, instituteId, [
    data as ClassroomRow,
  ]);
  return classroom ?? null;
};

const hydrateSingleClassroomRpc = async (
  accessToken: string,
  instituteId: string,
  row: Json | null,
): Promise<InstituteClassroom> => {
  const classroomRow = row as unknown as ClassroomRow;
  const [hydrated] = await hydrateClassroomDetails(accessToken, instituteId, [classroomRow]);
  if (!hydrated) {
    throw new Error(`Unable to hydrate classroom ${classroomRow.id}`);
  }
  return hydrated;
};

export const createClassroomRpc = async (
  accessToken: string,
  instituteId: string,
  input: CreateClassroomInput,
): Promise<InstituteClassroom> => {
  const { data, error } = await userDb(accessToken).rpc('create_institute_classroom', {
    p_institute_id: instituteId,
    p_branch_id: input.branch_id,
    p_name: input.name,
    p_capacity: input.capacity ?? undefined,
    p_description: input.description ?? undefined,
    p_amenities: (input.amenities ?? {}) as unknown as Json,
  });

  if (error) mapAcademicPgError(error);
  return hydrateSingleClassroomRpc(accessToken, instituteId, data);
};

export const updateClassroomRpc = async (
  accessToken: string,
  instituteId: string,
  classroomId: string,
  input: UpdateClassroomInput,
): Promise<InstituteClassroom> => {
  const { data, error } = await userDb(accessToken).rpc('update_institute_classroom', {
    p_institute_id: instituteId,
    p_classroom_id: classroomId,
    p_name: input.name,
    p_capacity: input.capacity ?? undefined,
    p_set_capacity: input.capacity !== undefined,
    p_description: input.description ?? undefined,
    p_set_description: input.description !== undefined,
    p_amenities: (input.amenities as unknown as Json) ?? undefined,
    p_set_amenities: input.amenities !== undefined,
  });

  if (error) mapAcademicPgError(error);
  return hydrateSingleClassroomRpc(accessToken, instituteId, data);
};

const transitionClassroomRpc = async (
  accessToken: string,
  instituteId: string,
  classroomId: string,
  fnName:
    | 'deactivate_institute_classroom'
    | 'reactivate_institute_classroom'
    | 'archive_institute_classroom',
): Promise<InstituteClassroom> => {
  const { data, error } = await userDb(accessToken).rpc(fnName, {
    p_institute_id: instituteId,
    p_classroom_id: classroomId,
  });

  if (error) mapAcademicPgError(error);
  return hydrateSingleClassroomRpc(accessToken, instituteId, data);
};

export const deactivateClassroomRpc = (
  accessToken: string,
  instituteId: string,
  classroomId: string,
) => transitionClassroomRpc(accessToken, instituteId, classroomId, 'deactivate_institute_classroom');

export const reactivateClassroomRpc = (
  accessToken: string,
  instituteId: string,
  classroomId: string,
) => transitionClassroomRpc(accessToken, instituteId, classroomId, 'reactivate_institute_classroom');

export const archiveClassroomRpc = (
  accessToken: string,
  instituteId: string,
  classroomId: string,
) => transitionClassroomRpc(accessToken, instituteId, classroomId, 'archive_institute_classroom');
