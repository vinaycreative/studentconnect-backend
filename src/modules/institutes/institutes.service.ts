import { AppError } from '../../middleware/error.middleware.js';
import {
  type LoadInstituteAuthorizationFn,
  loadInstituteAuthorization,
} from '../../middleware/institute-rbac.middleware.js';
import {
  type ActivateInput,
  type AuthService,
  authService,
  type ClientMeta,
} from '../auth/institute/index.js';
import { subscriptionsService } from '../platform/subscriptions/index.js';
import * as repo from './institutes.repository.js';
import { type MembersService, membersService } from './members/index.js';
import type {
  CreateAdditionalInstituteInput,
  ListInstitutesQuery,
  RegisterInstituteInput,
  SetupInstituteInput,
  UpdateInstituteInput,
} from './institutes.schema.js';
import type {
  ActivateInstituteResult,
  AdditionalInstituteResult,
  InstituteWithMembership,
  OnboardingStatusResult,
  PaginatedInstitutes,
  RegisterInstituteResult,
  SetupInstituteResult,
  WorkspaceEntitlementChecker,
} from './institutes.types.js';

/**
 * Owner-level workspace entitlement check (DEC-2026-011):
 * Evaluates the owner's active subscription and `institutes.limit` entitlement.
 */
const defaultAdditionalWorkspaceCheck: WorkspaceEntitlementChecker = (authId) =>
  subscriptionsService.canOwnerCreateAdditionalInstitute(authId);

export interface InstitutesServiceOptions {
  auth?: AuthService;
  members?: MembersService;
  canCreateAdditionalWorkspace?: WorkspaceEntitlementChecker;
  loadAuthorization?: LoadInstituteAuthorizationFn;
}

export const createInstitutesService = (options: InstitutesServiceOptions = {}) => {
  const auth = options.auth ?? authService;
  const members = options.members ?? membersService;
  const hasCustomWorkspaceChecker = options.canCreateAdditionalWorkspace !== undefined;
  const canCreateAdditionalWorkspace =
    options.canCreateAdditionalWorkspace ?? defaultAdditionalWorkspaceCheck;
  const loadAuthorization = options.loadAuthorization ?? loadInstituteAuthorization;

  const registerInstitute = async (
    input: RegisterInstituteInput,
  ): Promise<RegisterInstituteResult> => {
    const { rawToken, tokenHash, expiresAt } = auth.createActivationTokenPayload();
    const created = await repo.registerInstituteRpc(input, tokenHash, expiresAt);

    await auth.dispatchActivation({
      authId: created.account.id,
      email: created.account.email ?? input.email,
      rawToken,
      expiresAt,
      recipientName: created.owner_membership.first_name,
      instituteName: created.institute.name,
    });

    return {
      ...created,
      workspace_state: repo.getInitialWorkspaceState(),
      activation_required: true,
    };
  };

  const activateInstituteAccount = async (
    input: ActivateInput,
    meta: ClientMeta,
  ): Promise<ActivateInstituteResult> => {
    if (input.token.startsWith('sc_inv_')) {
      const accepted = await members.acceptInvitationNewAccount(input.token, input.password, meta);
      const { institutes } = await repo.listUserInstitutes(
        accepted.access_token!,
        accepted.account.id,
        { limit: 50, offset: 0 },
      );

      return {
        account: accepted.account,
        access_token: accepted.access_token!,
        token_type: 'Bearer',
        expires_in: accepted.expires_in!,
        refresh_token: accepted.refresh_token!,
        session: accepted.session!,
        trial: null,
        setup_required: false,
        institutes,
      };
    }

    const { account, tokens, trial } = await auth.activateAccount(input, meta);
    const { institutes } = await repo.listUserInstitutes(tokens.access_token, account.id, {
      limit: 50,
      offset: 0,
    });

    return {
      account,
      ...tokens,
      trial,
      setup_required: institutes.some((inst) => inst.status === 'pending'),
      institutes,
    };
  };

  const resendActivation = (email: string): Promise<void> => auth.resendActivation(email);

  const getOnboardingStatus = async (
    accessToken: string,
    authId: string,
  ): Promise<OnboardingStatusResult> => {
    const [account, counts, { institutes }] = await Promise.all([
      auth.getCurrentAccount(accessToken),
      repo.getMyOnboardingCounts(accessToken),
      repo.listUserInstitutes(accessToken, authId, { limit: 100, offset: 0 }),
    ]);

    const pendingInstitute = institutes.find((inst) => inst.status === 'pending') ?? null;
    const onboardingCompleted = counts.active_count > 0;
    const canCreateAdditional = onboardingCompleted
      ? Boolean(await canCreateAdditionalWorkspace(authId, counts.owned_count))
      : false;

    return {
      account,
      setup_required: pendingInstitute !== null,
      onboarding_completed: onboardingCompleted,
      pending_institute: pendingInstitute,
      can_create_additional_institute: canCreateAdditional,
      workspace_count: counts.total_count,
      workspaces: institutes,
    };
  };

  const completeSetup = async (
    accessToken: string,
    authId: string,
    instituteId: string,
    input: SetupInstituteInput,
  ): Promise<SetupInstituteResult> => {
    const existing = await repo.findUserInstituteById(accessToken, authId, instituteId);
    if (!existing) {
      throw new AppError(404, 'INSTITUTE_NOT_FOUND', 'Institute not found');
    }
    if (!existing.membership?.is_owner) {
      throw new AppError(403, 'OWNER_REQUIRED', 'Only the institute primary owner can complete setup');
    }
    if (existing.status !== 'pending') {
      throw new AppError(
        409,
        'SETUP_ALREADY_COMPLETED',
        'Institute setup has already been completed',
      );
    }

    const institute = await repo.completeInstituteSetup({
      instituteId: existing.id,
      ownerMemberId: existing.owner_member_id,
      existingSettings: existing.settings,
      patch: input,
      membership: existing.membership,
    });

    return {
      institute,
      workspace_state: institute.workspace_state,
    };
  };

  const createAdditionalInstitute = async (
    _accessToken: string,
    authId: string,
    input: CreateAdditionalInstituteInput,
  ): Promise<AdditionalInstituteResult> => {
    const counts = await repo.getMyOnboardingCounts(_accessToken);

    if (counts.total_count === 0) {
      throw new AppError(
        403,
        'ONBOARDING_REQUIRED',
        'Complete initial registration and setup before creating additional institutes',
      );
    }
    if (counts.active_count === 0) {
      throw new AppError(
        403,
        'SETUP_REQUIRED',
        'Complete initial institute setup before creating additional institutes',
      );
    }

    const allowed = await canCreateAdditionalWorkspace(authId, counts.owned_count);
    if (!allowed) {
      throw new AppError(
        403,
        'SUBSCRIPTION_ENTITLEMENT_REQUIRED',
        'An active subscription with multi-institute entitlement is required to create additional institutes',
      );
    }

    const created = await repo.createAdditionalInstituteRpc(
      authId,
      input,
      !hasCustomWorkspaceChecker,
    );
    const workspaceState = await repo.resolveSingleWorkspaceState(created.institute);
    return {
      ...created,
      workspace_state: workspaceState,
    };
  };

  const listForAccount = async (
    accessToken: string,
    authId: string,
    query: ListInstitutesQuery,
  ): Promise<PaginatedInstitutes> => {
    const { institutes, total } = await repo.listUserInstitutes(accessToken, authId, query);
    return {
      institutes,
      pagination: {
        total,
        limit: query.limit,
        offset: query.offset,
      },
    };
  };

  const getForAccount = async (
    accessToken: string,
    authId: string,
    instituteId: string,
  ): Promise<InstituteWithMembership> => {
    const institute = await repo.findUserInstituteById(accessToken, authId, instituteId);
    if (!institute) {
      throw new AppError(404, 'INSTITUTE_NOT_FOUND', 'Institute not found');
    }
    if (!institute.membership) {
      throw new AppError(403, 'INSTITUTE_ACCESS_DENIED', 'Active membership in this institute is required');
    }

    if (!institute.membership.is_owner) {
      const rbac = await loadAuthorization(accessToken, {
        instituteId: institute.id,
        memberId: institute.membership.id,
        isOwner: false,
      });
      const held = new Set(rbac.permissions);
      if (!held.has('institute.read') && !held.has('institute.update')) {
        throw new AppError(
          403,
          'PERMISSION_DENIED',
          'You do not have permission to view this institute profile',
        );
      }
    }

    return institute;
  };

  const updateInstitute = async (
    accessToken: string,
    authId: string,
    instituteId: string,
    input: UpdateInstituteInput,
  ): Promise<InstituteWithMembership> => {
    const existing = await repo.findUserInstituteById(accessToken, authId, instituteId);
    if (!existing || !existing.membership || existing.status === 'deactivated') {
      throw new AppError(404, 'INSTITUTE_NOT_FOUND', 'Institute not found');
    }
    if (existing.status === 'pending') {
      throw new AppError(
        409,
        'SETUP_REQUIRED',
        'Complete initial institute setup before updating institute profile',
      );
    }
    if (existing.status !== 'active') {
      throw new AppError(
        403,
        'INSTITUTE_SUSPENDED',
        'Suspended institutes cannot update profile information',
      );
    }

    return repo.updateInstituteProfile(accessToken, instituteId, {
      existingBranding: existing.branding,
      existingSettings: existing.settings,
      patch: input,
      membership: existing.membership,
    });
  };

  return {
    registerInstitute,
    activateInstituteAccount,
    resendActivation,
    getOnboardingStatus,
    completeSetup,
    createAdditionalInstitute,
    listForAccount,
    getForAccount,
    updateInstitute,
  };
};

export type InstitutesService = ReturnType<typeof createInstitutesService>;
export const institutesService = createInstitutesService();
