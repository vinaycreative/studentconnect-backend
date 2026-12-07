import type { Request, Response } from 'express';
import { AppError } from '../../middleware/error.middleware.js';
import {
  activateSchema,
  getClientMeta,
  resendActivationSchema,
  setRefreshCookie,
} from '../auth/institute/index.js';
import {
  createAdditionalInstituteSchema,
  instituteIdParamsSchema,
  listInstitutesQuerySchema,
  registerInstituteSchema,
  setupInstituteSchema,
  updateInstituteSchema,
} from './institutes.schema.js';
import { type InstitutesService, institutesService } from './institutes.service.js';

const getAuth = (req: Request) => {
  if (!req.instituteAuth) {
    throw new AppError(401, 'UNAUTHENTICATED', 'Authentication required');
  }
  return req.instituteAuth;
};

export const createInstitutesController = (service: InstitutesService = institutesService) => ({
  register: async (req: Request, res: Response): Promise<void> => {
    const input = registerInstituteSchema.parse(req.body ?? {});
    await service.registerInstitute(input);
    res.status(201).json({
      data: {
        message: 'Registration successful. Please check your email to activate your account.',
      },
    });
  },

  activate: async (req: Request, res: Response): Promise<void> => {
    const input = activateSchema.parse(req.body ?? {});
    const data = await service.activateInstituteAccount(input, getClientMeta(req));
    setRefreshCookie(res, data.refresh_token);
    res.status(200).json({ data });
  },

  resendActivation: async (req: Request, res: Response): Promise<void> => {
    const { email } = resendActivationSchema.parse(req.body ?? {});
    await service.resendActivation(email);
    res.status(200).json({ data: { sent: true } });
  },

  getOnboardingStatus: async (req: Request, res: Response): Promise<void> => {
    const auth = getAuth(req);
    const data = await service.getOnboardingStatus(auth.accessToken, auth.authId);
    res.status(200).json({ data });
  },

  completeSetup: async (req: Request, res: Response): Promise<void> => {
    const auth = getAuth(req);
    const { instituteId } = instituteIdParamsSchema.parse(req.params);
    const input = setupInstituteSchema.parse(req.body ?? {});
    const data = await service.completeSetup(auth.accessToken, auth.authId, instituteId, input);
    res.status(200).json({ data });
  },

  createAdditional: async (req: Request, res: Response): Promise<void> => {
    const auth = getAuth(req);
    const input = createAdditionalInstituteSchema.parse(req.body ?? {});
    const data = await service.createAdditionalInstitute(auth.accessToken, auth.authId, input);
    res.status(201).json({ data });
  },

  list: async (req: Request, res: Response): Promise<void> => {
    const auth = getAuth(req);
    const query = listInstitutesQuerySchema.parse(req.query);
    const { institutes, pagination } = await service.listForAccount(
      auth.accessToken,
      auth.authId,
      query,
    );
    res.status(200).json({ data: { institutes }, pagination });
  },

  getById: async (req: Request, res: Response): Promise<void> => {
    const auth = getAuth(req);
    const { instituteId } = instituteIdParamsSchema.parse(req.params);
    const institute = await service.getForAccount(auth.accessToken, auth.authId, instituteId);
    res.status(200).json({ data: { institute } });
  },

  updateById: async (req: Request, res: Response): Promise<void> => {
    const auth = getAuth(req);
    const { instituteId } = instituteIdParamsSchema.parse(req.params);
    const input = updateInstituteSchema.parse(req.body ?? {});
    const institute = await service.updateInstitute(auth.accessToken, auth.authId, instituteId, input);
    res.status(200).json({ data: { institute } });
  },
});
