import { AppError } from '../../../middleware/error.middleware.js';
import type { InstituteContext } from '../../../shared/express.d.js';
import { assertAllBranchAccess, assertInstituteActive } from '../academic.helper.js';
import * as repo from './sessions.repository.js';
import type {
  CreateSessionInput,
  ListSessionsQuery,
  UpdateSessionInput,
} from './sessions.schema.js';
import type { AcademicSession, PaginatedAcademicSessions } from './sessions.types.js';

export const createSessionsService = () => {
  const listSessions = async (
    accessToken: string,
    context: InstituteContext,
    query: ListSessionsQuery,
  ): Promise<PaginatedAcademicSessions> => {
    const { sessions, total } = await repo.listSessions(accessToken, context.instituteId, query);
    return {
      sessions,
      pagination: {
        total,
        limit: query.limit,
        offset: query.offset,
      },
    };
  };

  const getSession = async (
    accessToken: string,
    context: InstituteContext,
    sessionId: string,
  ): Promise<AcademicSession> => {
    const session = await repo.findSessionById(accessToken, context.instituteId, sessionId);
    if (!session) {
      throw new AppError(404, 'SESSION_NOT_FOUND', 'Academic session not found in this institute');
    }
    return session;
  };

  const createSession = async (
    accessToken: string,
    context: InstituteContext,
    input: CreateSessionInput,
  ): Promise<AcademicSession> => {
    assertInstituteActive(context, 'Institute must be active before creating academic sessions');
    assertAllBranchAccess(
      context,
      'All-branch access is required to manage institute-wide academic sessions',
    );
    return repo.createSessionRpc(accessToken, context.instituteId, input);
  };

  const updateSession = async (
    accessToken: string,
    context: InstituteContext,
    sessionId: string,
    input: UpdateSessionInput,
  ): Promise<AcademicSession> => {
    assertInstituteActive(context, 'Institute must be active to update academic sessions');
    assertAllBranchAccess(
      context,
      'All-branch access is required to manage institute-wide academic sessions',
    );
    return repo.updateSessionRpc(accessToken, context.instituteId, sessionId, input);
  };

  const activateSession = async (
    accessToken: string,
    context: InstituteContext,
    sessionId: string,
  ): Promise<AcademicSession> => {
    assertInstituteActive(context, 'Institute must be active to activate academic sessions');
    assertAllBranchAccess(
      context,
      'All-branch access is required to manage institute-wide academic sessions',
    );
    return repo.activateSessionRpc(accessToken, context.instituteId, sessionId);
  };

  const completeSession = async (
    accessToken: string,
    context: InstituteContext,
    sessionId: string,
  ): Promise<AcademicSession> => {
    assertInstituteActive(context, 'Institute must be active to complete academic sessions');
    assertAllBranchAccess(
      context,
      'All-branch access is required to manage institute-wide academic sessions',
    );
    return repo.completeSessionRpc(accessToken, context.instituteId, sessionId);
  };

  const archiveSession = async (
    accessToken: string,
    context: InstituteContext,
    sessionId: string,
  ): Promise<AcademicSession> => {
    assertInstituteActive(context, 'Institute must be active to archive academic sessions');
    assertAllBranchAccess(
      context,
      'All-branch access is required to manage institute-wide academic sessions',
    );
    return repo.archiveSessionRpc(accessToken, context.instituteId, sessionId);
  };

  return {
    listSessions,
    getSession,
    createSession,
    updateSession,
    activateSession,
    completeSession,
    archiveSession,
  };
};

export type SessionsService = ReturnType<typeof createSessionsService>;
export const sessionsService = createSessionsService();
