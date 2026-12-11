import { AppError } from '../../../middleware/error.middleware.js';
import type { InstituteContext } from '../../../shared/express.d.js';
import { assertInstituteActive, fetchBranchStatus } from '../academic.helper.js';
import * as repo from './classrooms.repository.js';
import type {
  CreateClassroomInput,
  ListClassroomsQuery,
  UpdateClassroomInput,
} from './classrooms.schema.js';
import type { InstituteClassroom, PaginatedInstituteClassrooms } from './classrooms.types.js';

export const createClassroomsService = () => {
  const listClassrooms = async (
    accessToken: string,
    context: InstituteContext,
    query: ListClassroomsQuery,
  ): Promise<PaginatedInstituteClassrooms> => {
    if (query.branch_id) {
      const branch = await fetchBranchStatus(accessToken, context.instituteId, query.branch_id);
      if (!branch) {
        if (context.isOwner || context.branchAccessType === 'all') {
          throw new AppError(404, 'BRANCH_NOT_FOUND', 'Branch not found in this institute');
        }
        throw new AppError(403, 'BRANCH_ACCESS_DENIED', 'You do not have access to this branch');
      }
    }

    const { classrooms, total } = await repo.listClassrooms(
      accessToken,
      context.instituteId,
      query,
    );
    return {
      classrooms,
      pagination: {
        total,
        limit: query.limit,
        offset: query.offset,
      },
    };
  };

  const getClassroom = async (
    accessToken: string,
    context: InstituteContext,
    classroomId: string,
  ): Promise<InstituteClassroom> => {
    const classroom = await repo.findClassroomById(accessToken, context.instituteId, classroomId);
    if (!classroom) {
      throw new AppError(404, 'CLASSROOM_NOT_FOUND', 'Classroom not found in this institute');
    }
    return classroom;
  };

  const createClassroom = async (
    accessToken: string,
    context: InstituteContext,
    input: CreateClassroomInput,
  ): Promise<InstituteClassroom> => {
    assertInstituteActive(context, 'Institute must be active before creating classrooms');
    return repo.createClassroomRpc(accessToken, context.instituteId, input);
  };

  const updateClassroom = async (
    accessToken: string,
    context: InstituteContext,
    classroomId: string,
    input: UpdateClassroomInput,
  ): Promise<InstituteClassroom> => {
    assertInstituteActive(context, 'Institute must be active to update classrooms');
    return repo.updateClassroomRpc(accessToken, context.instituteId, classroomId, input);
  };

  const deactivateClassroom = async (
    accessToken: string,
    context: InstituteContext,
    classroomId: string,
  ): Promise<InstituteClassroom> => {
    assertInstituteActive(context, 'Institute must be active to deactivate classrooms');
    return repo.deactivateClassroomRpc(accessToken, context.instituteId, classroomId);
  };

  const reactivateClassroom = async (
    accessToken: string,
    context: InstituteContext,
    classroomId: string,
  ): Promise<InstituteClassroom> => {
    assertInstituteActive(context, 'Institute must be active to reactivate classrooms');
    return repo.reactivateClassroomRpc(accessToken, context.instituteId, classroomId);
  };

  const archiveClassroom = async (
    accessToken: string,
    context: InstituteContext,
    classroomId: string,
  ): Promise<InstituteClassroom> => {
    assertInstituteActive(context, 'Institute must be active to archive classrooms');
    return repo.archiveClassroomRpc(accessToken, context.instituteId, classroomId);
  };

  return {
    listClassrooms,
    getClassroom,
    createClassroom,
    updateClassroom,
    deactivateClassroom,
    reactivateClassroom,
    archiveClassroom,
  };
};

export type ClassroomsService = ReturnType<typeof createClassroomsService>;
export const classroomsService = createClassroomsService();
