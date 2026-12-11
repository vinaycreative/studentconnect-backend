import { AppError } from '../../../middleware/error.middleware.js';
import type { InstituteContext } from '../../../shared/express.d.js';
import * as repository from './fees.repository.js';
import type { FeeAgreementQuery } from './fees.schema.js';

export const createFeesService = () => ({
  list: (token: string, context: InstituteContext, query: FeeAgreementQuery) => repository.listAgreements(token, context.instituteId, query),
  getByEnrollment: async (token: string, context: InstituteContext, enrollmentId: string) => {
    const result = await repository.getAgreement(token, context.instituteId, enrollmentId);
    if (!result) throw new AppError(404, 'FEE_AGREEMENT_NOT_FOUND', 'Fee agreement not found for this enrollment');
    return result;
  },
  get: async (token: string, context: InstituteContext, agreementId: string) => {
    const result = await repository.getAgreementById(token, context.instituteId, agreementId);
    if (!result) throw new AppError(404, 'FEE_AGREEMENT_NOT_FOUND', 'Fee agreement not found');
    return result;
  },
});

export type FeesService = ReturnType<typeof createFeesService>;
export const feesService = createFeesService();
