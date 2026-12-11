import { AppError } from '../../../middleware/error.middleware.js';
import type { InstituteContext } from '../../../shared/express.d.js';
import {
  assertAllBranchAccess,
  assertInstituteActive,
  fetchBranchStatus,
} from '../academic.helper.js';
import * as repo from './courses.repository.js';
import type {
  AssignCourseSubjectInput,
  CreateCourseInput,
  ListCoursesQuery,
  ReorderCourseSubjectsInput,
  SetCourseBranchesInput,
  SetCourseBranchPricingInput,
  UpdateCourseInput,
} from './courses.schema.js';
import type {
  AcademicCourseDetail,
  CourseBranchAvailability,
  CourseBranchesResponse,
  CourseSubjectItem,
  PaginatedAcademicCourses,
} from './courses.types.js';

export const createCoursesService = () => {
  const listCourses = async (
    accessToken: string,
    context: InstituteContext,
    query: ListCoursesQuery,
  ): Promise<PaginatedAcademicCourses> => {
    if (query.branch_id) {
      const branch = await fetchBranchStatus(accessToken, context.instituteId, query.branch_id);
      if (!branch) {
        if (context.isOwner || context.branchAccessType === 'all') {
          throw new AppError(404, 'BRANCH_NOT_FOUND', 'Branch not found in this institute');
        }
        throw new AppError(403, 'BRANCH_ACCESS_DENIED', 'You do not have access to this branch');
      }
      if (branch.status !== 'active') {
        return {
          courses: [],
          pagination: {
            total: 0,
            limit: query.limit,
            offset: query.offset,
          },
        };
      }
    }

    const { courses, total } = await repo.listCourses(accessToken, context.instituteId, query);
    return {
      courses,
      pagination: {
        total,
        limit: query.limit,
        offset: query.offset,
      },
    };
  };

  const getCourse = async (
    accessToken: string,
    context: InstituteContext,
    courseId: string,
  ): Promise<AcademicCourseDetail> => {
    const course = await repo.findCourseDetailById(accessToken, context.instituteId, courseId);
    if (!course) {
      throw new AppError(404, 'COURSE_NOT_FOUND', 'Course not found in this institute');
    }
    return course;
  };

  const createCourse = async (
    accessToken: string,
    context: InstituteContext,
    input: CreateCourseInput,
  ): Promise<AcademicCourseDetail> => {
    assertInstituteActive(context, 'Institute must be active before creating courses');
    assertAllBranchAccess(
      context,
      'All-branch access is required to create institute-wide courses',
    );
    return repo.createCourseRpc(accessToken, context.instituteId, input);
  };

  const updateCourse = async (
    accessToken: string,
    context: InstituteContext,
    courseId: string,
    input: UpdateCourseInput,
  ): Promise<AcademicCourseDetail> => {
    assertInstituteActive(context, 'Institute must be active to update courses');
    assertAllBranchAccess(
      context,
      'All-branch access is required to update institute-wide course definitions',
    );
    return repo.updateCourseRpc(accessToken, context.instituteId, courseId, input);
  };

  const deactivateCourse = async (
    accessToken: string,
    context: InstituteContext,
    courseId: string,
  ): Promise<AcademicCourseDetail> => {
    assertInstituteActive(context, 'Institute must be active to deactivate courses');
    assertAllBranchAccess(
      context,
      'All-branch access is required to manage institute-wide courses',
    );
    return repo.deactivateCourseRpc(accessToken, context.instituteId, courseId);
  };

  const reactivateCourse = async (
    accessToken: string,
    context: InstituteContext,
    courseId: string,
  ): Promise<AcademicCourseDetail> => {
    assertInstituteActive(context, 'Institute must be active to reactivate courses');
    assertAllBranchAccess(
      context,
      'All-branch access is required to manage institute-wide courses',
    );
    return repo.reactivateCourseRpc(accessToken, context.instituteId, courseId);
  };

  const archiveCourse = async (
    accessToken: string,
    context: InstituteContext,
    courseId: string,
  ): Promise<AcademicCourseDetail> => {
    assertInstituteActive(context, 'Institute must be active to archive courses');
    assertAllBranchAccess(
      context,
      'All-branch access is required to manage institute-wide courses',
    );
    return repo.archiveCourseRpc(accessToken, context.instituteId, courseId);
  };

  const getCourseBranches = async (
    accessToken: string,
    context: InstituteContext,
    courseId: string,
  ): Promise<CourseBranchesResponse> => {
    const result = await repo.getCourseBranches(accessToken, context.instituteId, courseId);
    if (!result) {
      throw new AppError(404, 'COURSE_NOT_FOUND', 'Course not found in this institute');
    }
    return result;
  };

  const setCourseBranches = async (
    accessToken: string,
    context: InstituteContext,
    courseId: string,
    input: SetCourseBranchesInput,
  ): Promise<CourseBranchesResponse> => {
    assertInstituteActive(context, 'Institute must be active to configure course availability');
    assertAllBranchAccess(
      context,
      'All-branch access is required to configure course branch availability',
    );
    return repo.setCourseBranchesRpc(accessToken, context.instituteId, courseId, input);
  };

  const setCourseBranchPricing = async (
    accessToken: string,
    context: InstituteContext,
    courseId: string,
    branchId: string,
    input: SetCourseBranchPricingInput,
  ): Promise<CourseBranchAvailability> => {
    assertInstituteActive(context, 'Institute must be active to configure branch pricing');
    return repo.setCourseBranchPricingRpc(
      accessToken,
      context.instituteId,
      courseId,
      branchId,
      input.fee_override,
    );
  };

  const getCourseSubjects = async (
    accessToken: string,
    context: InstituteContext,
    courseId: string,
  ): Promise<{ course_id: string; subjects: CourseSubjectItem[] }> => {
    const course = await repo.findCourseRowById(accessToken, context.instituteId, courseId);
    if (!course) {
      throw new AppError(404, 'COURSE_NOT_FOUND', 'Course not found in this institute');
    }
    const subjects = await repo.listCourseSubjects(accessToken, context.instituteId, courseId);
    return { course_id: course.id, subjects };
  };

  const assignCourseSubject = async (
    accessToken: string,
    context: InstituteContext,
    courseId: string,
    input: AssignCourseSubjectInput,
  ): Promise<{
    course_id: string;
    subject: CourseSubjectItem;
    subjects: CourseSubjectItem[];
  }> => {
    assertInstituteActive(context, 'Institute must be active to assign course subjects');
    assertAllBranchAccess(
      context,
      'All-branch access is required to manage course subjects',
    );
    const subject = await repo.assignCourseSubjectRpc(
      accessToken,
      context.instituteId,
      courseId,
      input,
    );
    const subjects = await repo.listCourseSubjects(accessToken, context.instituteId, courseId);
    return { course_id: courseId, subject, subjects };
  };

  const reorderCourseSubjects = async (
    accessToken: string,
    context: InstituteContext,
    courseId: string,
    input: ReorderCourseSubjectsInput,
  ): Promise<{ course_id: string; subjects: CourseSubjectItem[] }> => {
    assertInstituteActive(context, 'Institute must be active to reorder course subjects');
    assertAllBranchAccess(
      context,
      'All-branch access is required to reorder course subjects',
    );
    const subjects = await repo.reorderCourseSubjectsRpc(
      accessToken,
      context.instituteId,
      courseId,
      input,
    );
    return { course_id: courseId, subjects };
  };

  const removeCourseSubject = async (
    accessToken: string,
    context: InstituteContext,
    courseId: string,
    subjectId: string,
  ): Promise<{
    course_id: string;
    removed_subject_id: string;
    subjects: CourseSubjectItem[];
  }> => {
    assertInstituteActive(context, 'Institute must be active to remove course subjects');
    assertAllBranchAccess(
      context,
      'All-branch access is required to remove course subjects',
    );
    const subjects = await repo.removeCourseSubjectRpc(
      accessToken,
      context.instituteId,
      courseId,
      subjectId,
    );
    return { course_id: courseId, removed_subject_id: subjectId, subjects };
  };

  return {
    listCourses,
    getCourse,
    createCourse,
    updateCourse,
    deactivateCourse,
    reactivateCourse,
    archiveCourse,
    getCourseBranches,
    setCourseBranches,
    setCourseBranchPricing,
    getCourseSubjects,
    assignCourseSubject,
    reorderCourseSubjects,
    removeCourseSubject,
  };
};

export type CoursesService = ReturnType<typeof createCoursesService>;
export const coursesService = createCoursesService();
