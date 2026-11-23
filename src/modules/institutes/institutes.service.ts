import { AppError } from '../../shared/errors.js';
import type { InstitutesRepository } from './institutes.repository.js';
import type { CreateBranchInput, OnboardInstituteInput, UpdateInstituteInput } from './institutes.schema.js';

export function createInstitutesService(repo: InstitutesRepository) {
  return {
    async onboard(input: OnboardInstituteInput) {
      try {
        const result = await repo.onboard(input);
        return result;
      } catch (err: unknown) {
        const message = err instanceof Error ? err.message : String(err);
        if (message.includes('slug already taken') || message.includes('violates unique constraint')) {
          throw new AppError(409, 'SLUG_CONFLICT', 'Institute slug is already registered');
        }
        throw new AppError(500, 'ONBOARDING_FAILED', `Institute onboarding failed: ${message}`);
      }
    },

    async getCurrent(instituteId: string) {
      const institute = await repo.getById(instituteId);
      if (!institute) {
        throw new AppError(404, 'INSTITUTE_NOT_FOUND', 'Institute not found');
      }
      return institute;
    },

    async updateCurrent(instituteId: string, input: UpdateInstituteInput) {
      const updated = await repo.update(instituteId, input);
      return updated;
    },

    async listBranches(instituteId: string) {
      return repo.listBranches(instituteId);
    },

    async createBranch(instituteId: string, input: CreateBranchInput) {
      try {
        return await repo.createBranch(instituteId, input);
      } catch (err: unknown) {
        const message = err instanceof Error ? err.message : String(err);
        if (message.includes('uq_branches_institute_code') || message.includes('unique constraint')) {
          throw new AppError(409, 'BRANCH_CODE_CONFLICT', `Branch code '${input.code}' already exists for this institute`);
        }
        throw new AppError(500, 'BRANCH_CREATION_FAILED', `Failed to create branch: ${message}`);
      }
    },
  };
}

export type InstitutesService = ReturnType<typeof createInstitutesService>;
