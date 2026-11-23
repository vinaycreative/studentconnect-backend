import { AppError } from '../../shared/errors.js';
import { env } from '../../config/env.js';
import { suggestInstituteInitials } from '../identity/identity-generators.js';
import { generateSecureToken, hashToken } from '../auth/password-policy.js';
import type { PlatformRepository } from './platform.repository.js';
import type { CreateCityInput, ProvisionInstituteInput, UpdateInstituteInput } from './platform.schema.js';
import type { AuthRepository } from '../auth/auth.repository.js';

export function createPlatformService(
  platformRepo: PlatformRepository,
  authRepo?: AuthRepository,
) {
  return {
    async listCities() {
      return platformRepo.listCities();
    },

    async createCity(input: CreateCityInput) {
      const existing = await platformRepo.getCityByCode(input.code);
      if (existing) {
        throw new AppError(409, 'CITY_CODE_CONFLICT', `City code '${input.code}' already exists`);
      }
      return platformRepo.createCity(input);
    },

    async provisionInstitute(input: ProvisionInstituteInput, superAdminId?: string) {
      // 1. Resolve city
      const city = await platformRepo.getCityById(input.cityId);
      if (!city) {
        throw new AppError(404, 'CITY_NOT_FOUND', 'Specified city not found in city registry');
      }

      // 2. Suggest or validate initials
      const initials = input.initials
        ? input.initials.trim().toUpperCase().slice(0, 2)
        : suggestInstituteInitials(input.name);

      // 3. Atomically allocate city sequence & code
      const { sequence, code } = await platformRepo.allocateCityInstituteCode(city.id, initials);

      // 4. Generate unique slug
      const baseSlug = input.name
        .trim()
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '');
      const slug = `${baseSlug}-${code.toLowerCase()}`;

      // 5. Generate secure initial invitation token
      const rawInvitationToken = generateSecureToken(32);
      const tokenHash = hashToken(rawInvitationToken);
      const expiresAt = new Date(Date.now() + env.INVITATION_EXPIRY_HOURS * 3600 * 1000);

      // 6. Execute atomic provisioning
      const result = await platformRepo.provisionInstitute({
        name: input.name,
        slug,
        cityId: city.id,
        citySequence: sequence,
        instituteCode: code,
        instituteInitials: initials,
        adminFullName: input.adminFullName,
        adminEmail: input.adminEmail,
        superAdminId,
        phone: input.phone,
        email: input.email,
        address: input.address,
        invitationTokenHash: tokenHash,
        invitationExpiresAt: expiresAt,
      });

      if (authRepo) {
        await authRepo.createAuditLog({
          actorUserId: superAdminId,
          targetInstituteId: result.institute.id,
          targetUserId: result.userId,
          action: 'INSTITUTE_PROVISIONED',
          result: 'SUCCESS',
          metadata: {
            instituteCode: code,
            loginId: result.loginId,
            cityCode: city.code,
            adminEmail: input.adminEmail,
          },
        });
      }

      return {
        institute: {
          id: result.institute.id,
          name: result.institute.name,
          code: result.institute.institute_code,
          initials: result.institute.institute_initials,
          city: city.name,
          cityCode: city.code,
          status: result.institute.status,
        },
        admin: {
          id: result.userId,
          fullName: input.adminFullName,
          email: input.adminEmail,
          loginId: result.loginId,
          status: 'INVITED',
        },
        invitationToken: rawInvitationToken,
      };
    },

    async listInstitutes(query: { status?: string; cityId?: string; limit?: number; offset?: number } = {}) {
      return platformRepo.listInstitutes(query);
    },

    async getInstitute(id: string) {
      const institute = await platformRepo.getInstituteById(id);
      if (!institute) {
        throw new AppError(404, 'INSTITUTE_NOT_FOUND', 'Institute not found');
      }
      return institute;
    },

    async updateInstitute(id: string, input: UpdateInstituteInput) {
      const existing = await platformRepo.getInstituteById(id);
      if (!existing) {
        throw new AppError(404, 'INSTITUTE_NOT_FOUND', 'Institute not found');
      }
      // Note: name change must NOT regenerate institute_code
      return platformRepo.updateInstitute(id, input);
    },

    async suspendInstitute(id: string, superAdminId?: string) {
      const existing = await platformRepo.getInstituteById(id);
      if (!existing) {
        throw new AppError(404, 'INSTITUTE_NOT_FOUND', 'Institute not found');
      }
      await platformRepo.suspendInstitute(id);
      if (authRepo) {
        await authRepo.createAuditLog({
          actorUserId: superAdminId,
          targetInstituteId: id,
          action: 'INSTITUTE_SUSPENDED',
          result: 'SUCCESS',
        });
      }
      return { success: true, message: 'Institute has been suspended' };
    },

    async reactivateInstitute(id: string, superAdminId?: string) {
      const existing = await platformRepo.getInstituteById(id);
      if (!existing) {
        throw new AppError(404, 'INSTITUTE_NOT_FOUND', 'Institute not found');
      }
      await platformRepo.reactivateInstitute(id);
      if (authRepo) {
        await authRepo.createAuditLog({
          actorUserId: superAdminId,
          targetInstituteId: id,
          action: 'INSTITUTE_REACTIVATED',
          result: 'SUCCESS',
        });
      }
      return { success: true, message: 'Institute has been reactivated' };
    },

    async resendAdminInvitation(instituteId: string, superAdminId?: string) {
      const rawToken = generateSecureToken(32);
      const tokenHash = hashToken(rawToken);
      const expiresAt = new Date(Date.now() + env.INVITATION_EXPIRY_HOURS * 3600 * 1000);

      const result = await platformRepo.createAdminInvitation({
        instituteId,
        superAdminId,
        tokenHash,
        expiresAt,
      });

      if (authRepo) {
        await authRepo.createAuditLog({
          actorUserId: superAdminId,
          targetInstituteId: instituteId,
          action: 'ADMIN_INVITATION_RESENT',
          result: 'SUCCESS',
          metadata: { email: result.email, loginId: result.loginId },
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

export type PlatformService = ReturnType<typeof createPlatformService>;
