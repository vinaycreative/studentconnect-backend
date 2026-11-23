import { AppError } from '../../shared/errors.js';
import { env } from '../../config/env.js';
import { generateSecureToken, hashToken } from '../auth/password-policy.js';
import type { StaffRepository } from './staff.repository.js';
import type { InviteStaffInput, UpdateStaffInput } from './staff.schema.js';
import type { AuthRepository } from '../auth/auth.repository.js';

export function createStaffService(
  staffRepo: StaffRepository,
  authRepo?: AuthRepository,
) {
  return {
    async inviteStaff(
      activeInstituteId: string,
      input: InviteStaffInput,
      adminUserId?: string,
    ) {
      const normalizedEmail = input.email.trim().toLowerCase();

      // 1. Check if user already exists
      let user = await staffRepo.findUserByNormalizedEmail(normalizedEmail);
      if (!user) {
        user = await staffRepo.createUser(input.fullName, input.email);
      }
      if (!user) {
        throw new AppError(500, 'USER_CREATION_FAILED', 'Failed to create or resolve user account');
      }

      // 2. Check if user already has a membership at this institute
      const existingMem = await staffRepo.findMembership(activeInstituteId, user.id);
      if (existingMem) {
        if (existingMem.status === 'ACTIVE') {
          throw new AppError(409, 'MEMBERSHIP_EXISTS', 'User is already an active member of this institute');
        }
        if (existingMem.status === 'INVITED') {
          throw new AppError(409, 'INVITATION_PENDING', 'An invitation is already pending for this user');
        }
      }

      // 3. Atomically allocate next employee sequence & login ID
      const { sequence, loginId } = await staffRepo.allocateEmployeeLoginId(activeInstituteId);

      // 4. Create membership in INVITED status
      const membership = await staffRepo.createMembership({
        instituteId: activeInstituteId,
        userId: user.id,
        branchId: input.branchId,
        loginId,
        employeeSequence: sequence,
        role: input.role,
        invitedBy: adminUserId,
      });

      // 5. Generate secure invitation token
      const rawToken = generateSecureToken(32);
      const tokenHash = hashToken(rawToken);
      const expiresAt = new Date(Date.now() + env.INVITATION_EXPIRY_HOURS * 3600 * 1000);

      const _invitation = await staffRepo.createInvitation({
        userId: user.id,
        membershipId: membership.id,
        email: input.email,
        tokenHash,
        expiresAt,
        createdBy: adminUserId,
      });

      // 6. Record audit log
      if (authRepo) {
        await authRepo.createAuditLog({
          actorUserId: adminUserId,
          targetInstituteId: activeInstituteId,
          targetUserId: user.id,
          action: 'STAFF_INVITED',
          result: 'SUCCESS',
          metadata: {
            membershipId: membership.id,
            loginId,
            role: input.role,
            email: input.email,
          },
        });
      }

      return {
        member: {
          id: membership.id,
          fullName: user.full_name,
          email: user.email,
          loginId,
          sequence,
          role: input.role,
          status: 'INVITED',
        },
        invitationToken: rawToken,
      };
    },

    async listStaff(activeInstituteId: string) {
      return staffRepo.listStaff(activeInstituteId);
    },

    async getStaffMember(activeInstituteId: string, id: string) {
      const member = await staffRepo.getStaffMember(activeInstituteId, id);
      if (!member) {
        throw new AppError(404, 'STAFF_NOT_FOUND', 'Staff member not found');
      }
      return member;
    },

    async updateStaff(
      activeInstituteId: string,
      id: string,
      input: UpdateStaffInput,
      adminUserId?: string,
    ) {
      const existing = await staffRepo.getStaffMember(activeInstituteId, id);
      if (!existing) {
        throw new AppError(404, 'STAFF_NOT_FOUND', 'Staff member not found');
      }

      // Updating role/details NEVER regenerates employee ID
      const updated = await staffRepo.updateStaffMember(activeInstituteId, id, input);

      if (authRepo) {
        await authRepo.createAuditLog({
          actorUserId: adminUserId,
          targetInstituteId: activeInstituteId,
          targetUserId: existing.user_id,
          action: 'STAFF_UPDATED',
          result: 'SUCCESS',
          metadata: { membershipId: id, updates: input },
        });
      }

      return updated;
    },

    async suspendStaff(activeInstituteId: string, id: string, adminUserId?: string) {
      const existing = await staffRepo.getStaffMember(activeInstituteId, id);
      if (!existing) {
        throw new AppError(404, 'STAFF_NOT_FOUND', 'Staff member not found');
      }

      await staffRepo.suspendStaffMember(activeInstituteId, id);

      if (authRepo) {
        await authRepo.createAuditLog({
          actorUserId: adminUserId,
          targetInstituteId: activeInstituteId,
          targetUserId: existing.user_id,
          action: 'STAFF_SUSPENDED',
          result: 'SUCCESS',
          metadata: { membershipId: id },
        });
      }

      return { success: true, message: 'Staff member suspended' };
    },

    async reactivateStaff(activeInstituteId: string, id: string, adminUserId?: string) {
      const existing = await staffRepo.getStaffMember(activeInstituteId, id);
      if (!existing) {
        throw new AppError(404, 'STAFF_NOT_FOUND', 'Staff member not found');
      }

      await staffRepo.reactivateStaffMember(activeInstituteId, id);

      if (authRepo) {
        await authRepo.createAuditLog({
          actorUserId: adminUserId,
          targetInstituteId: activeInstituteId,
          targetUserId: existing.user_id,
          action: 'STAFF_REACTIVATED',
          result: 'SUCCESS',
          metadata: { membershipId: id },
        });
      }

      return { success: true, message: 'Staff member reactivated' };
    },

    async resendInvitation(activeInstituteId: string, id: string, adminUserId?: string) {
      const existing = await staffRepo.getStaffMember(activeInstituteId, id);
      if (!existing) {
        throw new AppError(404, 'STAFF_NOT_FOUND', 'Staff member not found');
      }

      if (existing.status !== 'INVITED') {
        throw new AppError(400, 'STAFF_ALREADY_ACTIVE', 'Staff member is already active');
      }

      const rawToken = generateSecureToken(32);
      const tokenHash = hashToken(rawToken);
      const expiresAt = new Date(Date.now() + env.INVITATION_EXPIRY_HOURS * 3600 * 1000);

      const result = await staffRepo.resendInvitation({
        instituteId: activeInstituteId,
        membershipId: id,
        tokenHash,
        expiresAt,
        createdBy: adminUserId,
      });

      if (authRepo) {
        await authRepo.createAuditLog({
          actorUserId: adminUserId,
          targetInstituteId: activeInstituteId,
          targetUserId: existing.user_id,
          action: 'STAFF_INVITATION_RESENT',
          result: 'SUCCESS',
          metadata: { membershipId: id, email: result.email },
        });
      }

      return {
        success: true,
        email: result.email,
        loginId: result.loginId,
        invitationToken: rawToken,
      };
    },
  };
}

export type StaffService = ReturnType<typeof createStaffService>;
