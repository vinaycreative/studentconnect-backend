import { AppError } from '../../../middleware/error.middleware.js';
import type { InstituteContext } from '../../../shared/express.d.js';
import { assertInstituteActive, fetchBranchStatus } from '../academic.helper.js';
import * as repo from './professor-assignments.repository.js';
import type {
  AssignProfessorSubjectInput,
  CompleteProfessorBatchAssignmentInput,
  CreateProfessorBatchAssignmentInput,
  ListProfessorAssignmentsQuery,
  ListProfessorSubjectsQuery,
  UpdateProfessorBatchAssignmentInput,
} from './professor-assignments.schema.js';
import type {
  PaginatedProfessorBatchAssignments,
  PaginatedProfessorSubjects,
  ProfessorBatchAssignment,
  ProfessorSubjectItem,
} from './professor-assignments.types.js';

export const createProfessorAssignmentsService = () => {
  const assertVisibleProfessor = async (
    accessToken: string,
    context: InstituteContext,
    professorId: string,
  ): Promise<void> => {
    const profMap = await repo.fetchAcademicProfessorSummaries(accessToken, context.instituteId, [
      professorId,
    ]);
    if (!profMap.has(professorId)) {
      throw new AppError(404, 'PROFESSOR_NOT_FOUND', 'Professor not found in this institute');
    }
  };

  const listProfessorSubjectMappings = async (
    accessToken: string,
    context: InstituteContext,
    query: ListProfessorSubjectsQuery,
  ): Promise<PaginatedProfessorSubjects> => {
    const { professor_subjects, total } = await repo.listProfessorSubjectMappings(
      accessToken,
      context.instituteId,
      query,
    );
    return {
      professor_subjects,
      pagination: {
        total,
        limit: query.limit,
        offset: query.offset,
      },
    };
  };

  const getProfessorExpertise = async (
    accessToken: string,
    context: InstituteContext,
    professorId: string,
  ): Promise<{ professor_id: string; subjects: ProfessorSubjectItem[] }> => {
    await assertVisibleProfessor(accessToken, context, professorId);
    const subjects = await repo.listProfessorExpertise(
      accessToken,
      context.instituteId,
      professorId,
    );
    return {
      professor_id: professorId,
      subjects,
    };
  };

  const assignProfessorSubject = async (
    accessToken: string,
    context: InstituteContext,
    professorId: string,
    input: AssignProfessorSubjectInput,
  ): Promise<{
    professor_id: string;
    subject: ProfessorSubjectItem;
    subjects: ProfessorSubjectItem[];
  }> => {
    assertInstituteActive(context, 'Institute must be active to assign professor subject expertise');
    const subject = await repo.assignProfessorSubjectRpc(
      accessToken,
      context.instituteId,
      professorId,
      input.subject_id,
    );
    const subjects = await repo.listProfessorExpertise(
      accessToken,
      context.instituteId,
      professorId,
    );
    return {
      professor_id: professorId,
      subject,
      subjects,
    };
  };

  const removeProfessorSubject = async (
    accessToken: string,
    context: InstituteContext,
    professorId: string,
    subjectId: string,
  ): Promise<{
    professor_id: string;
    removed_subject_id: string;
    subjects: ProfessorSubjectItem[];
  }> => {
    assertInstituteActive(context, 'Institute must be active to remove professor subject expertise');
    await repo.removeProfessorSubjectRpc(
      accessToken,
      context.instituteId,
      professorId,
      subjectId,
    );
    const subjects = await repo.listProfessorExpertise(
      accessToken,
      context.instituteId,
      professorId,
    );
    return {
      professor_id: professorId,
      removed_subject_id: subjectId,
      subjects,
    };
  };

  const listAssignments = async (
    accessToken: string,
    context: InstituteContext,
    query: ListProfessorAssignmentsQuery,
  ): Promise<PaginatedProfessorBatchAssignments> => {
    if (query.branch_id) {
      const branch = await fetchBranchStatus(accessToken, context.instituteId, query.branch_id);
      if (!branch) {
        if (context.isOwner || context.branchAccessType === 'all') {
          throw new AppError(404, 'BRANCH_NOT_FOUND', 'Branch not found in this institute');
        }
        throw new AppError(403, 'BRANCH_ACCESS_DENIED', 'You do not have access to this branch');
      }
    }

    const { assignments, total } = await repo.listProfessorBatchAssignments(
      accessToken,
      context.instituteId,
      query,
    );
    return {
      assignments,
      pagination: {
        total,
        limit: query.limit,
        offset: query.offset,
      },
    };
  };

  const listAssignmentsByProfessor = async (
    accessToken: string,
    context: InstituteContext,
    professorId: string,
    query: ListProfessorAssignmentsQuery,
  ): Promise<PaginatedProfessorBatchAssignments> => {
    await assertVisibleProfessor(accessToken, context, professorId);
    return listAssignments(accessToken, context, {
      ...query,
      professor_id: professorId,
    });
  };

  const listAssignmentsByBatch = async (
    accessToken: string,
    context: InstituteContext,
    batchId: string,
    query: ListProfessorAssignmentsQuery,
  ): Promise<PaginatedProfessorBatchAssignments> => {
    const batch = await repo.findVisibleBatchSummary(accessToken, context.instituteId, batchId);
    if (!batch) {
      throw new AppError(404, 'BATCH_NOT_FOUND', 'Batch not found in this institute');
    }
    return listAssignments(accessToken, context, {
      ...query,
      batch_id: batchId,
    });
  };

  const getAssignment = async (
    accessToken: string,
    context: InstituteContext,
    assignmentId: string,
  ): Promise<ProfessorBatchAssignment> => {
    const assignment = await repo.findProfessorBatchAssignmentById(
      accessToken,
      context.instituteId,
      assignmentId,
    );
    if (!assignment) {
      throw new AppError(
        404,
        'ASSIGNMENT_NOT_FOUND',
        'Teaching assignment not found in this institute',
      );
    }
    return assignment;
  };

  const createAssignment = async (
    accessToken: string,
    context: InstituteContext,
    input: CreateProfessorBatchAssignmentInput,
  ): Promise<ProfessorBatchAssignment> => {
    assertInstituteActive(context, 'Institute must be active before creating teaching assignments');
    return repo.createProfessorBatchAssignmentRpc(accessToken, context.instituteId, input);
  };

  const updateAssignment = async (
    accessToken: string,
    context: InstituteContext,
    assignmentId: string,
    input: UpdateProfessorBatchAssignmentInput,
  ): Promise<ProfessorBatchAssignment> => {
    assertInstituteActive(context, 'Institute must be active to update teaching assignments');
    return repo.updateProfessorBatchAssignmentRpc(
      accessToken,
      context.instituteId,
      assignmentId,
      input,
    );
  };

  const deactivateAssignment = async (
    accessToken: string,
    context: InstituteContext,
    assignmentId: string,
  ): Promise<ProfessorBatchAssignment> => {
    assertInstituteActive(context, 'Institute must be active to deactivate teaching assignments');
    return repo.deactivateProfessorBatchAssignmentRpc(
      accessToken,
      context.instituteId,
      assignmentId,
    );
  };

  const reactivateAssignment = async (
    accessToken: string,
    context: InstituteContext,
    assignmentId: string,
  ): Promise<ProfessorBatchAssignment> => {
    assertInstituteActive(context, 'Institute must be active to reactivate teaching assignments');
    return repo.reactivateProfessorBatchAssignmentRpc(
      accessToken,
      context.instituteId,
      assignmentId,
    );
  };

  const completeAssignment = async (
    accessToken: string,
    context: InstituteContext,
    assignmentId: string,
    input: CompleteProfessorBatchAssignmentInput,
  ): Promise<ProfessorBatchAssignment> => {
    assertInstituteActive(context, 'Institute must be active to complete teaching assignments');
    return repo.completeProfessorBatchAssignmentRpc(
      accessToken,
      context.instituteId,
      assignmentId,
      input,
    );
  };

  const cancelAssignment = async (
    accessToken: string,
    context: InstituteContext,
    assignmentId: string,
  ): Promise<ProfessorBatchAssignment> => {
    assertInstituteActive(context, 'Institute must be active to cancel teaching assignments');
    return repo.cancelProfessorBatchAssignmentRpc(accessToken, context.instituteId, assignmentId);
  };

  return {
    listProfessorSubjectMappings,
    getProfessorExpertise,
    assignProfessorSubject,
    removeProfessorSubject,
    listAssignments,
    listAssignmentsByProfessor,
    listAssignmentsByBatch,
    getAssignment,
    createAssignment,
    updateAssignment,
    deactivateAssignment,
    reactivateAssignment,
    completeAssignment,
    cancelAssignment,
  };
};

export type ProfessorAssignmentsService = ReturnType<typeof createProfessorAssignmentsService>;
export const professorAssignmentsService = createProfessorAssignmentsService();
