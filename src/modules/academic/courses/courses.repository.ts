import { userDb } from '../../../config/db.js';
import type { Database, Json } from '../../../types/supabase.js';
import {
  fetchAcademicBranchSummaries,
  fetchAcademicSubjectSummaries,
  formatMoney,
  mapAcademicPgError,
} from '../academic.helper.js';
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

const fetchCourseBranchesAvailability = async (
  accessToken: string,
  instituteId: string,
  course: AcademicCourse,
): Promise<CourseBranchAvailability[]> => {
  const db = userDb(accessToken);

  const [allBranches, overridesRes] = await Promise.all([
    fetchAcademicBranchSummaries(accessToken, instituteId, {
      includeAssignmentScope: false,
    }),
    db
      .from('academic_course_branches')
      .select('branch_id, fee_override')
      .eq('institute_id', instituteId)
      .eq('course_id', course.id),
  ]);

  if (overridesRes.error) throw overridesRes.error;
  const activeBranches = allBranches.filter((b) => b.status === 'active');

  const overrideMap = new Map<string, string | null>();
  for (const row of (overridesRes.data ?? []) as Pick<
    CourseBranchRow,
    'branch_id' | 'fee_override'
  >[]) {
    overrideMap.set(row.branch_id, row.fee_override === null ? null : formatMoney(row.fee_override));
  }

  const results: CourseBranchAvailability[] = [];
  for (const b of activeBranches) {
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
  const { data: links, error } = await userDb(accessToken)
    .from('academic_course_subjects')
    .select('subject_id, sort_order')
    .eq('institute_id', instituteId)
    .eq('course_id', courseId)
    .order('sort_order', { ascending: true });

  if (error) throw error;
  const rows = links ?? [];
  if (rows.length === 0) return [];

  const subjectIds = [...new Set(rows.map((r) => r.subject_id))];
  const subjects = await fetchAcademicSubjectSummaries(accessToken, instituteId, subjectIds);
  const subjectMap = new Map(subjects.map((s) => [s.id, s]));

  return rows
    .map((r): CourseSubjectItem | null => {
      const s = subjectMap.get(r.subject_id);
      if (!s) return null;
      return {
        subject_id: r.subject_id,
        code: s.code,
        name: s.name,
        description: s.description,
        status: s.status as CourseSubjectItem['status'],
        sort_order: r.sort_order,
      };
    })
    .filter((item): item is CourseSubjectItem => item !== null)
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

  const { data: pageRows, error: filterErr } = await db.rpc('list_filtered_academic_course_ids', {
    p_institute_id: instituteId,
    p_status: filters.status,
    p_include_archived: filters.include_archived ?? false,
    p_branch_availability_type: filters.branch_availability_type,
    p_branch_id: filters.branch_id,
    p_subject_id: filters.subject_id,
    p_search: filters.search?.trim() || undefined,
    p_limit: filters.limit,
    p_offset: filters.offset,
  });
  if (filterErr) throw filterErr;

  const total = Number(pageRows?.[0]?.total_count ?? 0);
  const matched = (pageRows ?? []).filter((row) => row.id !== null);
  if (matched.length === 0) {
    return { courses: [], total };
  }

  const pageIds = matched.map((r) => r.id);

  const [coursesRes, branchOverridesRes] = await Promise.all([
    db
      .from('academic_courses')
      .select(COURSE_FIELDS)
      .eq('institute_id', instituteId)
      .in('id', pageIds)
      .order('name', { ascending: true })
      .order('code', { ascending: true })
      .order('id', { ascending: true }),
    filters.branch_id
      ? db
          .from('academic_course_branches')
          .select('course_id, fee_override')
          .eq('institute_id', instituteId)
          .eq('branch_id', filters.branch_id)
          .in('course_id', pageIds)
      : Promise.resolve({ data: [], error: null }),
  ]);

  if (coursesRes.error) throw coursesRes.error;
  if (branchOverridesRes.error) throw branchOverridesRes.error;

  const branchOverrideMap = new Map<string, string | null>();
  for (const r of (branchOverridesRes.data ?? []) as Pick<
    CourseBranchRow,
    'course_id' | 'fee_override'
  >[]) {
    branchOverrideMap.set(
      r.course_id,
      r.fee_override === null ? null : formatMoney(r.fee_override),
    );
  }

  const courses = ((coursesRes.data ?? []) as CourseRow[]).map((row) => {
    const base = toCourse(row);
    if (filters.branch_id) {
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

  return { courses, total };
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
