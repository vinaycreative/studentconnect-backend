import type { Request, Response } from 'express';
import { AppError } from '../../../middleware/error.middleware.js';
import { getClientMeta, setRefreshCookie } from '../../auth/institute/index.js';
import {
  acceptInvitationSchema,
  createMemberSchema,
  inspectInvitationSchema,
  invitationParamsSchema,
  inviteMemberSchema,
  listInvitationsQuerySchema,
  listMembersQuerySchema,
  memberInstituteParamsSchema,
  memberParamsSchema,
  updateMemberSchema,
} from './members.schema.js';
import { type MembersService, membersService } from './members.service.js';

const requireAuthAndContext = (req: Request) => {
  if (!req.instituteAuth) {
    throw new AppError(401, 'UNAUTHENTICATED', 'Authentication required');
  }
  if (!req.instituteContext) {
    throw new AppError(400, 'INSTITUTE_CONTEXT_REQUIRED', 'Institute context is required');
  }
  return {
    auth: req.instituteAuth,
    context: req.instituteContext,
  };
};

export const createMembersController = (service: MembersService = membersService) => ({
  listMembers: async (req: Request, res: Response): Promise<void> => {
    const { auth, context } = requireAuthAndContext(req);
    memberInstituteParamsSchema.parse(req.params);
    const query = listMembersQuerySchema.parse(req.query);
    const { members, pagination } = await service.listMembers(auth.accessToken, context, query);
    res.status(200).json({ data: { members }, pagination });
  },

  getMember: async (req: Request, res: Response): Promise<void> => {
    const { auth, context } = requireAuthAndContext(req);
    const { memberId } = memberParamsSchema.parse(req.params);
    const member = await service.getMember(auth.accessToken, context, memberId);
    res.status(200).json({ data: { member } });
  },

  createMember: async (req: Request, res: Response): Promise<void> => {
    const { auth, context } = requireAuthAndContext(req);
    memberInstituteParamsSchema.parse(req.params);
    const input = createMemberSchema.parse(req.body ?? {});
    const member = await service.createMember(auth.accessToken, context, input);
    res.status(201).json({ data: { member } });
  },

  updateMember: async (req: Request, res: Response): Promise<void> => {
    const { auth, context } = requireAuthAndContext(req);
    const { memberId } = memberParamsSchema.parse(req.params);
    const input = updateMemberSchema.parse(req.body ?? {});
    const member = await service.updateMember(auth.accessToken, context, memberId, input);
    res.status(200).json({ data: { member } });
  },

  deactivateMember: async (req: Request, res: Response): Promise<void> => {
    const { auth, context } = requireAuthAndContext(req);
    const { memberId } = memberParamsSchema.parse(req.params);
    const member = await service.deactivateMember(auth.accessToken, context, memberId);
    res.status(200).json({ data: { member } });
  },

  reactivateMember: async (req: Request, res: Response): Promise<void> => {
    const { auth, context } = requireAuthAndContext(req);
    const { memberId } = memberParamsSchema.parse(req.params);
    const member = await service.reactivateMember(auth.accessToken, context, memberId);
    res.status(200).json({ data: { member } });
  },

  archiveMember: async (req: Request, res: Response): Promise<void> => {
    const { auth, context } = requireAuthAndContext(req);
    const { memberId } = memberParamsSchema.parse(req.params);
    const member = await service.archiveMember(auth.accessToken, context, memberId);
    res.status(200).json({ data: { member } });
  },

  listInvitations: async (req: Request, res: Response): Promise<void> => {
    const { auth, context } = requireAuthAndContext(req);
    memberInstituteParamsSchema.parse(req.params);
    const query = listInvitationsQuerySchema.parse(req.query);
    const { invitations, pagination } = await service.listInvitations(
      auth.accessToken,
      context,
      query,
    );
    res.status(200).json({ data: { invitations }, pagination });
  },

  inviteMember: async (req: Request, res: Response): Promise<void> => {
    const { auth, context } = requireAuthAndContext(req);
    const { memberId } = memberParamsSchema.parse(req.params);
    const input = inviteMemberSchema.parse(req.body ?? {});
    const invitation = await service.inviteMember(auth.accessToken, context, memberId, input);
    res.status(201).json({ data: { invitation } });
  },

  resendInvitation: async (req: Request, res: Response): Promise<void> => {
    const { auth, context } = requireAuthAndContext(req);
    const { invitationId } = invitationParamsSchema.parse(req.params);
    const invitation = await service.resendInvitation(auth.accessToken, context, invitationId);
    res.status(200).json({ data: { invitation } });
  },

  revokeInvitation: async (req: Request, res: Response): Promise<void> => {
    const { auth, context } = requireAuthAndContext(req);
    const { invitationId } = invitationParamsSchema.parse(req.params);
    const invitation = await service.revokeInvitation(auth.accessToken, context, invitationId);
    res.status(200).json({ data: { invitation } });
  },

  inspectInvitation: async (req: Request, res: Response): Promise<void> => {
    const { token } = inspectInvitationSchema.parse(req.body ?? {});
    const data = await service.inspectInvitation(token);
    res.status(200).json({ data });
  },

  acceptInvitation: async (req: Request, res: Response): Promise<void> => {
    const input = acceptInvitationSchema.parse(req.body ?? {});

    if (req.instituteAuth) {
      if (input.password !== undefined) {
        throw new AppError(
          400,
          'VALIDATION_ERROR',
          'Password must not be provided when accepting an invitation with an existing authenticated account',
        );
      }
      const data = await service.acceptInvitationExistingAccount(
        req.instituteAuth.authId,
        input.token,
      );
      res.status(200).json({ data });
      return;
    }

    if (!input.password) {
      throw new AppError(
        400,
        'VALIDATION_ERROR',
        'Password is required to activate a new account, or authenticate first to link an existing account',
      );
    }

    const data = await service.acceptInvitationNewAccount(
      input.token,
      input.password,
      getClientMeta(req),
    );
    if (data.refresh_token) {
      setRefreshCookie(res, data.refresh_token);
    }
    res.status(200).json({ data });
  },
});
