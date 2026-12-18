import { userDb } from '../../../config/db.js';
import { mapAcademicPgError } from '../academic.helper.js';
import type {
  BatchReportFilters,
  CourseReportFilters,
  OverviewReportFilters,
  StudentReportFilters,
  SubjectReportFilters,
} from './reporting.schema.js';

export async function getInstituteAcademicOverview(
  token: string,
  instituteId: string,
  filters: OverviewReportFilters,
) {
  const { data, error } = await userDb(token).rpc('get_institute_academic_overview', {
    p_institute_id: instituteId,
    ...(filters.branch_id ? { p_branch_id: filters.branch_id } : {}),
    ...(filters.from_date ? { p_from_date: filters.from_date } : {}),
    ...(filters.to_date ? { p_to_date: filters.to_date } : {}),
  });
  if (error) mapAcademicPgError(error);
  return data as Record<string, unknown>;
}

export async function getStudentAcademicPerformance(
  token: string,
  instituteId: string,
  studentId: string,
  filters: StudentReportFilters,
) {
  const { data, error } = await userDb(token).rpc('get_student_academic_performance', {
    p_institute_id: instituteId,
    p_student_id: studentId,
    ...(filters.course_id ? { p_course_id: filters.course_id } : {}),
    ...(filters.batch_id ? { p_batch_id: filters.batch_id } : {}),
    ...(filters.subject_id ? { p_subject_id: filters.subject_id } : {}),
    ...(filters.from_date ? { p_from_date: filters.from_date } : {}),
    ...(filters.to_date ? { p_to_date: filters.to_date } : {}),
  });
  if (error) mapAcademicPgError(error);
  return data as Record<string, unknown>;
}

export async function getBatchAcademicPerformance(
  token: string,
  instituteId: string,
  batchId: string,
  filters: BatchReportFilters,
) {
  const { data, error } = await userDb(token).rpc('get_batch_academic_performance', {
    p_institute_id: instituteId,
    p_batch_id: batchId,
    ...(filters.exam_id ? { p_exam_id: filters.exam_id } : {}),
    ...(filters.subject_id ? { p_subject_id: filters.subject_id } : {}),
    ...(filters.from_date ? { p_from_date: filters.from_date } : {}),
    ...(filters.to_date ? { p_to_date: filters.to_date } : {}),
    p_limit: filters.limit,
    p_offset: filters.offset,
  });
  if (error) mapAcademicPgError(error);
  return data as Record<string, unknown>;
}

export async function getCourseAcademicPerformance(
  token: string,
  instituteId: string,
  courseId: string,
  filters: CourseReportFilters,
) {
  const { data, error } = await userDb(token).rpc('get_course_academic_performance', {
    p_institute_id: instituteId,
    p_course_id: courseId,
    ...(filters.subject_id ? { p_subject_id: filters.subject_id } : {}),
    ...(filters.from_date ? { p_from_date: filters.from_date } : {}),
    ...(filters.to_date ? { p_to_date: filters.to_date } : {}),
  });
  if (error) mapAcademicPgError(error);
  return data as Record<string, unknown>;
}

export async function getSubjectAcademicPerformance(
  token: string,
  instituteId: string,
  subjectId: string,
  filters: SubjectReportFilters,
) {
  const { data, error } = await userDb(token).rpc('get_subject_academic_performance', {
    p_institute_id: instituteId,
    p_subject_id: subjectId,
    ...(filters.course_id ? { p_course_id: filters.course_id } : {}),
    ...(filters.batch_id ? { p_batch_id: filters.batch_id } : {}),
    ...(filters.from_date ? { p_from_date: filters.from_date } : {}),
    ...(filters.to_date ? { p_to_date: filters.to_date } : {}),
  });
  if (error) mapAcademicPgError(error);
  return data as Record<string, unknown>;
}
