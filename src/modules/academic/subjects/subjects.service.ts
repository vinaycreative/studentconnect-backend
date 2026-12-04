import { AppError } from '../../../middleware/error.middleware.js';
import type { InstituteContext } from '../../../shared/express.d.js';
import { assertAllBranchAccess, assertInstituteActive } from '../academic.helper.js';
import * as repo from './subjects.repository.js';
import type {
  CreateSubjectInput,
  ListSubjectsQuery,
  UpdateSubjectInput,
} from './subjects.schema.js';
import type { AcademicSubject, PaginatedAcademicSubjects } from './subjects.types.js';

export const createSubjectsService = () => {
  const listSubjects = async (
    accessToken: string,
    context: InstituteContext,
    query: ListSubjectsQuery,
  ): Promise<PaginatedAcademicSubjects> => {
    const { subjects, total } = await repo.listSubjects(accessToken, context.instituteId, query);
    return {
      subjects,
      pagination: {
        total,
        limit: query.limit,
        offset: query.offset,
      },
    };
  };

  const getSubject = async (
    accessToken: string,
    context: InstituteContext,
    subjectId: string,
  ): Promise<AcademicSubject> => {
    const subject = await repo.findSubjectById(accessToken, context.instituteId, subjectId);
    if (!subject) {
      throw new AppError(404, 'SUBJECT_NOT_FOUND', 'Subject not found in this institute');
    }
    return subject;
  };

  const createSubject = async (
    accessToken: string,
    context: InstituteContext,
    input: CreateSubjectInput,
  ): Promise<AcademicSubject> => {
    assertInstituteActive(context, 'Institute must be active before creating subjects');
    assertAllBranchAccess(
      context,
      'All-branch access is required to manage institute-wide subjects',
    );
    return repo.createSubjectRpc(accessToken, context.instituteId, input);
  };

  const updateSubject = async (
    accessToken: string,
    context: InstituteContext,
    subjectId: string,
    input: UpdateSubjectInput,
  ): Promise<AcademicSubject> => {
    assertInstituteActive(context, 'Institute must be active to update subjects');
    assertAllBranchAccess(
      context,
      'All-branch access is required to manage institute-wide subjects',
    );
    return repo.updateSubjectRpc(accessToken, context.instituteId, subjectId, input);
  };

  const deactivateSubject = async (
    accessToken: string,
    context: InstituteContext,
    subjectId: string,
  ): Promise<AcademicSubject> => {
    assertInstituteActive(context, 'Institute must be active to deactivate subjects');
    assertAllBranchAccess(
      context,
      'All-branch access is required to manage institute-wide subjects',
    );
    return repo.deactivateSubjectRpc(accessToken, context.instituteId, subjectId);
  };

  const reactivateSubject = async (
    accessToken: string,
    context: InstituteContext,
    subjectId: string,
  ): Promise<AcademicSubject> => {
    assertInstituteActive(context, 'Institute must be active to reactivate subjects');
    assertAllBranchAccess(
      context,
      'All-branch access is required to manage institute-wide subjects',
    );
    return repo.reactivateSubjectRpc(accessToken, context.instituteId, subjectId);
  };

  const archiveSubject = async (
    accessToken: string,
    context: InstituteContext,
    subjectId: string,
  ): Promise<AcademicSubject> => {
    assertInstituteActive(context, 'Institute must be active to archive subjects');
    assertAllBranchAccess(
      context,
      'All-branch access is required to manage institute-wide subjects',
    );
    return repo.archiveSubjectRpc(accessToken, context.instituteId, subjectId);
  };

  return {
    listSubjects,
    getSubject,
    createSubject,
    updateSubject,
    deactivateSubject,
    reactivateSubject,
    archiveSubject,
  };
};

export type SubjectsService = ReturnType<typeof createSubjectsService>;
export const subjectsService = createSubjectsService();
