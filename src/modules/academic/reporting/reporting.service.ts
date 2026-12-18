import type { InstituteContext } from '../../../shared/express.d.js';
import * as repo from './reporting.repository.js';
import type {
  BatchReportFilters,
  CourseReportFilters,
  OverviewReportFilters,
  StudentReportFilters,
  SubjectReportFilters,
} from './reporting.schema.js';

export const createAcademicReportingService = () => ({
  overview: (token: string, context: InstituteContext, filters: OverviewReportFilters) =>
    repo.getInstituteAcademicOverview(token, context.instituteId, filters),
  student: (token: string, context: InstituteContext, studentId: string, filters: StudentReportFilters) =>
    repo.getStudentAcademicPerformance(token, context.instituteId, studentId, filters),
  batch: (token: string, context: InstituteContext, batchId: string, filters: BatchReportFilters) =>
    repo.getBatchAcademicPerformance(token, context.instituteId, batchId, filters),
  course: (token: string, context: InstituteContext, courseId: string, filters: CourseReportFilters) =>
    repo.getCourseAcademicPerformance(token, context.instituteId, courseId, filters),
  subject: (token: string, context: InstituteContext, subjectId: string, filters: SubjectReportFilters) =>
    repo.getSubjectAcademicPerformance(token, context.instituteId, subjectId, filters),
});

export type AcademicReportingService = ReturnType<typeof createAcademicReportingService>;
export const academicReportingService = createAcademicReportingService();
