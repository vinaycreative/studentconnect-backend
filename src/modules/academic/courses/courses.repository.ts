import { userDb } from '../../../config/db.js';
import type { Database, Json } from '../../../types/supabase.js';
import { formatMoney, mapAcademicPgError, sanitizeSearch } from '../academic.helper.js';
import type {
  AssignCourseSubjectInput,
  CreateCourseInput,
  ListCoursesQuery,
  ReorderCourseSubjectsInput,
  SetCourseBranchesInput,
  UpdateCourseInput,
} from './courses.schema.js';
import type {
  AcademicCourse,
  AcademicCourseDetail,
  CourseBranchAvailability,
  CourseBranchAvailabilityType,
  CourseBranchesResponse,
  CourseDurationUnit,
  CourseStatus,
  CourseSubjectItem,
} from './courses.types.js';

type CourseRow = Database['public']['Tables']['academic_courses']['Row'];
type CourseBranchRow = Database['public']['Tables']['academic_course_branches']['Row'];

const COURSE_FIELDS =
  'id, institute_id, code, name, description, duration_value, duration_unit, base_fee, branch_availability_type, status, created_at, updated_at';

const toCourse = (row: CourseRow): AcademicCourse => ({
  id: row.id,
  institute_id: row.institute_id,
  code: row.code,
  name: row.name,
  description: row.description,
  duration_value: row.duration_value,
  duration_unit: row.duration_unit as CourseDurationUnit | null,
  base_fee: formatMoney(row.base_fee),
  branch_availability_type: row.branch_availability_type as CourseBranchAvailabilityType,
  status: row.status as CourseStatus,
  created_at: row.created_at,
  updated_at: row.updated_at,
});

interface JoinedCourseSubjectRow {
  subject_id: string;
  sort_order: number;
  academic_subjects: {
    id: string;
    code: string;
    name: string;
    description: string | null;
    status: string;
  } | null;
}

const fetchCourseBranchesAvailability = async (
  accessToken: string,
  instituteId: string,
  course: AcademicCourse,
): Promise<CourseBranchAvailability[]> => {
  const db = userDb(accessToken);

  const [branchesRes, overridesRes] = await Promise.all([
    db
      .from('institute_branches')
      .select('id, code, name, is_default, status')
      .eq('institute_id', instituteId)
      .eq('status', 'active')
      .order('is_default', { ascending: false })
      .order('name', { ascending: true }),
    db
      .from('academic_course_branches')
      .select('branch_id, fee_override')
      .eq('institute_id', instituteId)
      .eq('course_id', course.id),
  ]);

  if (branchesRes.error) throw branchesRes.error;
  if (overridesRes.error) throw overridesRes.error;

  const overrideMap = new Map<string, string | null>();
  for (const row of (overridesRes.data ?? []) as Pick<
    CourseBranchRow,
    'branch_id' | 'fee_override'
  >[]) {
    overrideMap.set(row.branch_id, row.fee_override === null ? null : formatMoney(row.fee_override));
  }

  const results: CourseBranchAvailability[] = [];
  for (const b of branchesRes.data ?? []) {
    const hasRow = overrideMap.has(b.id);
    if (course.branch_availability_type === 'selected' && !hasRow) {
      continue;
    }

    const feeOverride = overrideMap.get(b.id) ?? null;
    results.push({
      branch_id: b.id,
      branch_code: b.code,
      branch_name: b.name,
      is_default: b.is_default,
      branch_status: b.status as CourseBranchAvailability['branch_status'],
      fee_override: feeOverride,
      effective_fee: feeOverride ?? course.base_fee,
      is_fee_overridden: feeOverride !== null,
    });
  }

  return results;
};

export const listCourseSubjects = async (
  accessToken: string,
  instituteId: string,
  courseId: string,
): Promise<CourseSubjectItem[]> => {
  const { data, error } = await userDb(accessToken)
    .from('academic_course_subjects')
    .select('subject_id, sort_order, academic_subjects (id, code, name, description, status)')
    .eq('institute_id', instituteId)
    .eq('course_id', courseId)
    .order('sort_order', { ascending: true });

  if (error) throw error;

  return ((data ?? []) as unknown as JoinedCourseSubjectRow[])
    .filter((r) => r.academic_subjects !== null)
    .map((r) => ({
      subject_id: r.subject_id,
      code: r.academic_subjects!.code,
      name: r.academic_subjects!.name,
      description: r.academic_subjects!.description,
      status: r.academic_subjects!.status as CourseSubjectItem['status'],
      sort_order: r.sort_order,
    }))
    .sort((a, b) => a.sort_order - b.sort_order || a.code.localeCompare(b.code));
};

export const findCourseRowById = async (
  accessToken: string,
  instituteId: string,
  courseId: string,
): Promise<AcademicCourse | null> => {
  const { data, error } = await userDb(accessToken)
    .from('academic_courses')
    .select(COURSE_FIELDS)
    .eq('institute_id', instituteId)
    .eq('id', courseId)
    .maybeSingle();

  if (error) throw error;
  return data ? toCourse(data as CourseRow) : null;
};

export const findCourseDetailById = async (
  accessToken: string,
  instituteId: string,
  courseId: string,
): Promise<AcademicCourseDetail | null> => {
  const course = await findCourseRowById(accessToken, instituteId, courseId);
  if (!course) return null;

  const [branches, subjects] = await Promise.all([
    fetchCourseBranchesAvailability(accessToken, instituteId, course),
    listCourseSubjects(accessToken, instituteId, course.id),
  ]);

  return {
    ...course,
    branches,
    subjects,
  };
};

export const getCourseBranches = async (
  accessToken: string,
  instituteId: string,
  courseId: string,
): Promise<CourseBranchesResponse | null> => {
  const course = await findCourseRowById(accessToken, instituteId, courseId);
  if (!course) return null;

  const branches = await fetchCourseBranchesAvailability(accessToken, instituteId, course);
  return {
    course_id: course.id,
    branch_availability_type: course.branch_availability_type,
    base_fee: course.base_fee,
    branches,
  };
};

export const listCourses = async (
  accessToken: string,
  instituteId: string,
  filters: ListCoursesQuery,
): Promise<{ courses: AcademicCourse[]; total: number }> => {
  const db = userDb(accessToken);

  let branchOverrideMap: Map<string, string | null> | null = null;
  const assignedCourseIdsForBranch: string[] = [];
  if (filters.branch_id) {
    const { data: cbRows, error: cbErr } = await db
      .from('academic_course_branches')
      .select('course_id, fee_override')
      .eq('institute_id', instituteId)
      .eq('branch_id', filters.branch_id);

    if (cbErr) throw cbErr;
    branchOverrideMap = new Map<string, string | null>();
    for (const r of cbRows ?? []) {
      branchOverrideMap.set(
        r.course_id,
        r.fee_override === null ? null : formatMoney(r.fee_override),
      );
      assignedCourseIdsForBranch.push(r.course_id);
    }
  }

  let subjectCourseIds: string[] | null = null;
  if (filters.subject_id) {
    const { data: csRows, error: csErr } = await db
      .from('academic_course_subjects')
      .select('course_id')
      .eq('institute_id', instituteId)
      .eq('subject_id', filters.subject_id);

    if (csErr) throw csErr;
    subjectCourseIds = (csRows ?? []).map((r) => r.course_id);
    if (subjectCourseIds.length === 0) {
      return { courses: [], total: 0 };
    }
  }

  let query = db
    .from('academic_courses')
    .select(COURSE_FIELDS, { count: 'exact' })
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

  if (filters.branch_availability_type) {
    query = query.eq('branch_availability_type', filters.branch_availability_type);
  }

  if (filters.branch_id) {
    if (assignedCourseIdsForBranch.length === 0) {
      query = query.eq('branch_availability_type', 'all');
    } else {
      query = query.or(
        `branch_availability_type.eq.all,id.in.(${assignedCourseIdsForBranch.join(',')})`,
      );
    }
  }

  if (subjectCourseIds !== null) {
    query = query.in('id', subjectCourseIds);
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

  const courses = ((data ?? []) as CourseRow[]).map((row) => {
    const base = toCourse(row);
    if (filters.branch_id && branchOverrideMap) {
      const override = branchOverrideMap.get(base.id) ?? null;
      return {
        ...base,
        branch_pricing: {
          branch_id: filters.branch_id,
          fee_override: override,
          effective_fee: override ?? base.base_fee,
          is_fee_overridden: override !== null,
        },
      };
    }
    return base;
  });

  return {
    courses,
    total: count ?? courses.length,
  };
};

export const createCourseRpc = async (
  accessToken: string,
  instituteId: string,
  input: CreateCourseInput,
): Promise<AcademicCourseDetail> => {
  const { data, error } = await userDb(accessToken).rpc('create_academic_course', {
    p_institute_id: instituteId,
    p_name: input.name,
    p_base_fee: input.base_fee,
    p_description: input.description ?? undefined,
    p_duration_value: input.duration_value ?? undefined,
    p_duration_unit: input.duration_unit ?? undefined,
    p_branch_availability_type: input.branch_availability_type,
    p_branches: (input.branches as unknown as Json) ?? undefined,
    p_subjects: (input.subjects as unknown as Json) ?? undefined,
  });

  if (error) mapAcademicPgError(error);
  const created = toCourse(data as unknown as CourseRow);
  const detail = await findCourseDetailById(accessToken, instituteId, created.id);
  return detail ?? { ...created, branches: [], subjects: [] };
};

export const updateCourseRpc = async (
  accessToken: string,
  instituteId: string,
  courseId: string,
  input: UpdateCourseInput,
): Promise<AcademicCourseDetail> => {
  const { data, error } = await userDb(accessToken).rpc('update_academic_course', {
    p_institute_id: instituteId,
    p_course_id: courseId,
    p_name: input.name,
    p_description: input.description ?? undefined,
    p_set_description: input.description !== undefined,
    p_duration_value: input.duration_value ?? undefined,
    p_duration_unit: input.duration_unit ?? undefined,
    p_set_duration: input.duration_value !== undefined || input.duration_unit !== undefined,
    p_base_fee: input.base_fee,
    p_branch_availability_type: input.branch_availability_type,
    p_branches: (input.branches as unknown as Json) ?? undefined,
    p_set_branches: input.branches !== undefined,
  });

  if (error) mapAcademicPgError(error);
  const updated = toCourse(data as unknown as CourseRow);
  const detail = await findCourseDetailById(accessToken, instituteId, updated.id);
  return detail ?? { ...updated, branches: [], subjects: [] };
};

export const deactivateCourseRpc = async (
  accessToken: string,
  instituteId: string,
  courseId: string,
): Promise<AcademicCourseDetail> => {
  const { data, error } = await userDb(accessToken).rpc('deactivate_academic_course', {
    p_institute_id: instituteId,
    p_course_id: courseId,
  });

  if (error) mapAcademicPgError(error);
  const updated = toCourse(data as unknown as CourseRow);
  const detail = await findCourseDetailById(accessToken, instituteId, updated.id);
  return detail ?? { ...updated, branches: [], subjects: [] };
};

export const reactivateCourseRpc = async (
  accessToken: string,
  instituteId: string,
  courseId: string,
): Promise<AcademicCourseDetail> => {
  const { data, error } = await userDb(accessToken).rpc('reactivate_academic_course', {
    p_institute_id: instituteId,
    p_course_id: courseId,
  });

  if (error) mapAcademicPgError(error);
  const updated = toCourse(data as unknown as CourseRow);
  const detail = await findCourseDetailById(accessToken, instituteId, updated.id);
  return detail ?? { ...updated, branches: [], subjects: [] };
};

export const archiveCourseRpc = async (
  accessToken: string,
  instituteId: string,
  courseId: string,
): Promise<AcademicCourseDetail> => {
  const { data, error } = await userDb(accessToken).rpc('archive_academic_course', {
    p_institute_id: instituteId,
    p_course_id: courseId,
  });

  if (error) mapAcademicPgError(error);
  const updated = toCourse(data as unknown as CourseRow);
  const detail = await findCourseDetailById(accessToken, instituteId, updated.id);
  return detail ?? { ...updated, branches: [], subjects: [] };
};

export const setCourseBranchesRpc = async (
  accessToken: string,
  instituteId: string,
  courseId: string,
  input: SetCourseBranchesInput,
): Promise<CourseBranchesResponse> => {
  const { error } = await userDb(accessToken).rpc('set_academic_course_branches', {
    p_institute_id: instituteId,
    p_course_id: courseId,
    p_branch_availability_type: input.branch_availability_type,
    p_branches: input.branches as unknown as Json,
  });

  if (error) mapAcademicPgError(error);
  const result = await getCourseBranches(accessToken, instituteId, courseId);
  if (!result) throw new Error('Missing course after branch update');
  return result;
};

export const setCourseBranchPricingRpc = async (
  accessToken: string,
  instituteId: string,
  courseId: string,
  branchId: string,
  feeOverride: number | null,
): Promise<CourseBranchAvailability> => {
  const { data, error } = await userDb(accessToken).rpc('set_academic_course_branch_pricing', {
    p_institute_id: instituteId,
    p_course_id: courseId,
    p_branch_id: branchId,
    p_fee_override: feeOverride ?? undefined,
  });

  if (error) mapAcademicPgError(error);
  const row = data as unknown as {
    branch_id: string;
    branch_code: string;
    branch_name: string;
    is_default: boolean;
    branch_status: CourseBranchAvailability['branch_status'];
    fee_override: number | string | null;
    effective_fee: number | string;
    is_fee_overridden: boolean;
  };
  return {
    branch_id: row.branch_id,
    branch_code: row.branch_code,
    branch_name: row.branch_name,
    is_default: row.is_default,
    branch_status: row.branch_status,
    fee_override: row.fee_override === null ? null : formatMoney(row.fee_override),
    effective_fee: formatMoney(row.effective_fee),
    is_fee_overridden: row.is_fee_overridden,
  };
};

export const assignCourseSubjectRpc = async (
  accessToken: string,
  instituteId: string,
  courseId: string,
  input: AssignCourseSubjectInput,
): Promise<CourseSubjectItem> => {
  const { data, error } = await userDb(accessToken).rpc('assign_academic_course_subject', {
    p_institute_id: instituteId,
    p_course_id: courseId,
    p_subject_id: input.subject_id,
    p_sort_order: input.sort_order,
  });

  if (error) mapAcademicPgError(error);
  return data as unknown as CourseSubjectItem;
};

export const reorderCourseSubjectsRpc = async (
  accessToken: string,
  instituteId: string,
  courseId: string,
  input: ReorderCourseSubjectsInput,
): Promise<CourseSubjectItem[]> => {
  const { error } = await userDb(accessToken).rpc('reorder_academic_course_subjects', {
    p_institute_id: instituteId,
    p_course_id: courseId,
    p_subjects: input.subjects as unknown as Json,
  });

  if (error) mapAcademicPgError(error);
  return listCourseSubjects(accessToken, instituteId, courseId);
};

export const removeCourseSubjectRpc = async (
  accessToken: string,
  instituteId: string,
  courseId: string,
  subjectId: string,
): Promise<CourseSubjectItem[]> => {
  const { error } = await userDb(accessToken).rpc('remove_academic_course_subject', {
    p_institute_id: instituteId,
    p_course_id: courseId,
    p_subject_id: subjectId,
  });

  if (error) mapAcademicPgError(error);
  return listCourseSubjects(accessToken, instituteId, courseId);
};
