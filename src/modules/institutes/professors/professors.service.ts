import { AppError } from '../../../middleware/error.middleware.js';
import type { InstituteContext } from '../../../shared/express.d.js';
import { assertBranchVisibleToActor } from '../staff-member.helper.js';
import * as repo from './professors.repository.js';
import type {
  CreateProfessorInput,
  ListProfessorsQuery,
  UpdateProfessorInput,
} from './professors.schema.js';
import type { InstituteProfessorDetail, PaginatedProfessors } from './professors.types.js';

const assertInstituteActive = (context: InstituteContext, message: string): void => {
  if (context.instituteStatus !== 'active') {
    throw new AppError(409, 'INSTITUTE_NOT_ACTIVE', message);
  }
};

export const createProfessorsService = () => {
  const listProfessors = async (
    accessToken: string,
    context: InstituteContext,
    query: ListProfessorsQuery,
  ): Promise<PaginatedProfessors> => {
    if (query.branch_id && !context.isOwner && context.branchAccessType !== 'all') {
      const visible = await assertBranchVisibleToActor(
        accessToken,
        context.instituteId,
        query.branch_id,
      );
      if (!visible) {
        throw new AppError(403, 'BRANCH_ACCESS_DENIED', 'You do not have access to this branch');
      }
    }

    const { professors, total } = await repo.listProfessors(accessToken, context.instituteId, query);
    return {
      professors,
      pagination: {
        total,
        limit: query.limit,
        offset: query.offset,
      },
    };
  };

  const getProfessor = async (
    accessToken: string,
    context: InstituteContext,
    professorId: string,
  ): Promise<InstituteProfessorDetail> => {
    const professor = await repo.findProfessorById(accessToken, context.instituteId, professorId);
    if (!professor) {
      throw new AppError(404, 'PROFESSOR_NOT_FOUND', 'Institute professor not found');
    }
    return professor;
  };

  const createProfessor = async (
    accessToken: string,
    context: InstituteContext,
    input: CreateProfessorInput,
  ): Promise<InstituteProfessorDetail> => {
    assertInstituteActive(context, 'Institute must be active before creating professors');
    return repo.createProfessorRpc(accessToken, context.instituteId, input);
  };

  const updateProfessor = async (
    accessToken: string,
    context: InstituteContext,
    professorId: string,
    input: UpdateProfessorInput,
  ): Promise<InstituteProfessorDetail> => {
    assertInstituteActive(context, 'Institute must be active to update professors');
    return repo.updateProfessorRpc(accessToken, context.instituteId, professorId, input);
  };

  const deactivateProfessor = async (
    accessToken: string,
    context: InstituteContext,
    professorId: string,
  ): Promise<InstituteProfessorDetail> => {
    assertInstituteActive(context, 'Institute must be active to deactivate professors');
    return repo.deactivateProfessorRpc(accessToken, context.instituteId, professorId);
  };

  const reactivateProfessor = async (
    accessToken: string,
    context: InstituteContext,
    professorId: string,
  ): Promise<InstituteProfessorDetail> => {
    assertInstituteActive(context, 'Institute must be active to reactivate professors');
    return repo.reactivateProfessorRpc(accessToken, context.instituteId, professorId);
  };

  const archiveProfessor = async (
    accessToken: string,
    context: InstituteContext,
    professorId: string,
  ): Promise<InstituteProfessorDetail> => {
    assertInstituteActive(context, 'Institute must be active to archive professors');
    return repo.archiveProfessorRpc(accessToken, context.instituteId, professorId);
  };

  return {
    listProfessors,
    getProfessor,
    createProfessor,
    updateProfessor,
    deactivateProfessor,
    reactivateProfessor,
    archiveProfessor,
  };
};

export type ProfessorsService = ReturnType<typeof createProfessorsService>;
export const professorsService = createProfessorsService();

