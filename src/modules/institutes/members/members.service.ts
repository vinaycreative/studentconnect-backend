import { env } from '../../../config/env.js';
import { AppError } from '../../../middleware/error.middleware.js';
import { type EmailService, emailService } from '../../../shared/email.service.js';
import type { InstituteContext } from '../../../shared/express.d.js';
import { logger } from '../../../shared/logger.js';
import { randomToken, sha256 } from '../../../utils/jwt.js';
import { type AuthService, authService, type ClientMeta } from '../../auth/institute/index.js';
import { buildMemberInvitationEmail } from './member-invitation-email.template.js';
import * as repo from './members.repository.js';
import type {
  CreateMemberInput,
  InviteMemberInput,
  ListInvitationsQuery,
  ListMembersQuery,
  UpdateMemberInput,
} from './members.schema.js';
import type {
  AcceptInvitationResult,
  InstituteMemberDetail,
  InstituteMemberInvitation,
  InvitationInspectionResult,
  PaginatedInvitations,
  PaginatedMembers,
  SendMemberInvitationFn,
} from './members.types.js';

export const createSmtpSendMemberInvitation = (
  mailer: EmailService = emailService,
): SendMemberInvitationFn => async (notice) => {
  const { subject, html, text } = buildMemberInvitationEmail(notice);
  const result = await mailer.sendMail({
    to: notice.email,
    subject,
    html,
    text,
  });

  logger.info(
    {
      invitationId: notice.invitationId,
      instituteId: notice.instituteId,
      memberId: notice.memberId,
      expiresAt: notice.expiresAt,
      accountExists: notice.accountExists,
      messageId: result.messageId,
    },
    'Institute member invitation email sent',
  );
};

const defaultSendMemberInvitation: SendMemberInvitationFn = createSmtpSendMemberInvitation();

export const buildMemberInvitationUrl = (rawToken: string): string => {
  const base = env.INSTITUTE_ACTIVATION_BASE_URL;
  const sep = base.includes('?') ? '&' : '?';
  return `${base}${sep}token=${encodeURIComponent(rawToken)}`;
};

export interface MembersServiceOptions {
  auth?: AuthService;
  sendMemberInvitation?: SendMemberInvitationFn;
  emailService?: EmailService;
  invitationTtlSeconds?: number;
  invitationResendCooldownSeconds?: number;
}

export const createMembersService = (options: MembersServiceOptions = {}) => {
  const auth = options.auth ?? authService;
  const sendMemberInvitation =
    options.sendMemberInvitation ??
    (options.emailService
      ? createSmtpSendMemberInvitation(options.emailService)
      : defaultSendMemberInvitation);
  const invitationTtl = options.invitationTtlSeconds ?? env.INSTITUTE_ACTIVATION_TTL_SECONDS;
  const resendCooldown =
    options.invitationResendCooldownSeconds ?? env.INSTITUTE_ACTIVATION_RESEND_COOLDOWN_SECONDS;

  const createInvitationTokenPayload = () => {
    const rawToken = randomToken('sc_inv_', 32);
    const expiresAt = new Date(Date.now() + invitationTtl * 1000).toISOString();
    return {
      rawToken,
      tokenHash: sha256(rawToken),
      expiresAt,
    };
  };

  const listMembers = async (
    accessToken: string,
    context: InstituteContext,
    query: ListMembersQuery,
  ): Promise<PaginatedMembers> => {
    if (query.branch_id && !context.isOwner && context.branchAccessType !== 'all') {
      const visible = await repo.assertBranchVisibleToActor(
        accessToken,
        context.instituteId,
        query.branch_id,
      );
      if (!visible) {
        throw new AppError(403, 'BRANCH_ACCESS_DENIED', 'You do not have access to this branch');
      }
    }

    const { members, total } = await repo.listMembers(accessToken, context.instituteId, query);
    return {
      members,
      pagination: {
        total,
        limit: query.limit,
        offset: query.offset,
      },
    };
  };

  const getMember = async (
    accessToken: string,
    context: InstituteContext,
    memberId: string,
  ): Promise<InstituteMemberDetail> => {
    const member = await repo.findMemberById(accessToken, context.instituteId, memberId);
    if (!member) {
      throw new AppError(404, 'MEMBER_NOT_FOUND', 'Institute member not found');
    }
    return member;
  };

  const createMember = async (
    accessToken: string,
    context: InstituteContext,
    input: CreateMemberInput,
  ): Promise<InstituteMemberDetail> => {
    if (context.instituteStatus !== 'active') {
      throw new AppError(
        409,
        'INSTITUTE_NOT_ACTIVE',
        'Institute must be active before creating members',
      );
    }

    return repo.createMemberRpc(accessToken, context.instituteId, input);
  };

  const updateMember = async (
    accessToken: string,
    context: InstituteContext,
    memberId: string,
    input: UpdateMemberInput,
  ): Promise<InstituteMemberDetail> => {
    if (context.instituteStatus !== 'active') {
      throw new AppError(
        409,
        'INSTITUTE_NOT_ACTIVE',
        'Institute must be active to update members',
      );
    }

    return repo.updateMemberRpc(accessToken, context.instituteId, memberId, input);
  };

  const deactivateMember = async (
    accessToken: string,
    context: InstituteContext,
    memberId: string,
  ): Promise<InstituteMemberDetail> => {
    if (context.instituteStatus !== 'active') {
      throw new AppError(
        409,
        'INSTITUTE_NOT_ACTIVE',
        'Institute must be active to deactivate members',
      );
    }

    return repo.deactivateMemberRpc(accessToken, context.instituteId, memberId);
  };

  const reactivateMember = async (
    accessToken: string,
    context: InstituteContext,
    memberId: string,
  ): Promise<InstituteMemberDetail> => {
    if (context.instituteStatus !== 'active') {
      throw new AppError(
        409,
        'INSTITUTE_NOT_ACTIVE',
        'Institute must be active to reactivate members',
      );
    }

    return repo.reactivateMemberRpc(accessToken, context.instituteId, memberId);
  };

  const archiveMember = async (
    accessToken: string,
    context: InstituteContext,
    memberId: string,
  ): Promise<InstituteMemberDetail> => {
    if (context.instituteStatus !== 'active') {
      throw new AppError(
        409,
        'INSTITUTE_NOT_ACTIVE',
        'Institute must be active to archive members',
      );
    }

    return repo.archiveMemberRpc(accessToken, context.instituteId, memberId);
  };

  const listInvitations = async (
    accessToken: string,
    context: InstituteContext,
    query: ListInvitationsQuery,
  ): Promise<PaginatedInvitations> => {
    const { invitations, total } = await repo.listInvitations(
      accessToken,
      context.instituteId,
      query,
    );
    return {
      invitations,
      pagination: {
        total,
        limit: query.limit,
        offset: query.offset,
      },
    };
  };

  const inviteMember = async (
    accessToken: string,
    context: InstituteContext,
    memberId: string,
    input: InviteMemberInput,
  ): Promise<InstituteMemberInvitation> => {
    if (context.instituteStatus !== 'active') {
      throw new AppError(
        409,
        'INSTITUTE_NOT_ACTIVE',
        'Institute must be active before inviting members',
      );
    }

    const { rawToken, tokenHash, expiresAt } = createInvitationTokenPayload();
    const created = await repo.createMemberInvitationRpc(accessToken, {
      instituteId: context.instituteId,
      memberId,
      email: input.email,
      tokenHash,
      expiresAt,
    });

    await sendMemberInvitation({
      invitationId: created.invitation.id,
      instituteId: created.invitation.institute_id,
      instituteName: created.institute_name,
      memberId: created.invitation.member_id,
      email: created.invitation.email,
      token: rawToken,
      invitationUrl: buildMemberInvitationUrl(rawToken),
      expiresAt: created.invitation.expires_at,
      accountExists: created.account_exists,
    });

    return created.invitation;
  };

  const resendInvitation = async (
    accessToken: string,
    context: InstituteContext,
    invitationId: string,
  ): Promise<InstituteMemberInvitation> => {
    if (context.instituteStatus !== 'active') {
      throw new AppError(
        409,
        'INSTITUTE_NOT_ACTIVE',
        'Institute must be active to resend invitations',
      );
    }

    const { rawToken, tokenHash, expiresAt } = createInvitationTokenPayload();
    const updated = await repo.resendMemberInvitationRpc(accessToken, {
      instituteId: context.instituteId,
      invitationId,
      tokenHash,
      expiresAt,
      cooldownSeconds: resendCooldown,
    });

    await sendMemberInvitation({
      invitationId: updated.invitation.id,
      instituteId: updated.invitation.institute_id,
      instituteName: updated.institute_name,
      memberId: updated.invitation.member_id,
      email: updated.invitation.email,
      token: rawToken,
      invitationUrl: buildMemberInvitationUrl(rawToken),
      expiresAt: updated.invitation.expires_at,
      accountExists: updated.account_exists,
    });

    return updated.invitation;
  };

  const revokeInvitation = async (
    accessToken: string,
    context: InstituteContext,
    invitationId: string,
  ): Promise<InstituteMemberInvitation> => {
    if (context.instituteStatus !== 'active') {
      throw new AppError(
        409,
        'INSTITUTE_NOT_ACTIVE',
        'Institute must be active to revoke invitations',
      );
    }

    return repo.revokeMemberInvitationRpc(accessToken, context.instituteId, invitationId);
  };

  const inspectInvitation = async (token: string): Promise<InvitationInspectionResult> =>
    repo.inspectMemberInvitationRpc(sha256(token));

  const acceptInvitationNewAccount = async (
    token: string,
    password: string,
    meta: ClientMeta,
  ): Promise<AcceptInvitationResult> => {
    const tokenHash = sha256(token);
    const passwordHash = await auth.hashAccountPassword(password);
    const accepted = await repo.acceptInvitationNewAccountRpc(tokenHash, passwordHash);
    const tokens = await auth.issueSessionForAccount(accepted.account, meta);

    return {
      flow: 'create_account',
      account: { ...accepted.account, last_login_at: tokens.session.created_at },
      institute: accepted.institute,
      member: accepted.member,
      invitation: accepted.invitation,
      ...tokens,
    };
  };

  const acceptInvitationExistingAccount = async (
    authId: string,
    token: string,
  ): Promise<AcceptInvitationResult> => {
    const tokenHash = sha256(token);
    const accepted = await repo.acceptInvitationExistingAccountRpc(tokenHash, authId);

    return {
      flow: 'link_existing_account',
      account: accepted.account,
      institute: accepted.institute,
      member: accepted.member,
      invitation: accepted.invitation,
    };
  };

  return {
    listMembers,
    getMember,
    createMember,
    updateMember,
    deactivateMember,
    reactivateMember,
    archiveMember,
    listInvitations,
    inviteMember,
    resendInvitation,
    revokeInvitation,
    inspectInvitation,
    acceptInvitationNewAccount,
    acceptInvitationExistingAccount,
  };
};

export type MembersService = ReturnType<typeof createMembersService>;
export const membersService = createMembersService();
