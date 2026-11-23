import type { Request, Response } from 'express';
import { AppError } from '../../shared/errors.js';
import { inviteStaffSchema, updateStaffSchema } from './staff.schema.js';
import type { StaffService } from './staff.service.js';

export function createStaffController(getService: () => StaffService) {
  const getInstituteId = (req: Request) => {
    const instId = req.auth?.instituteId;
    if (!instId) {
      throw new AppError(400, 'TENANT_CONTEXT_MISSING', 'Active institute tenant context required');
    }
    return instId;
  };

  return {
    async inviteStaff(req: Request, res: Response) {
      const instituteId = getInstituteId(req);
      const parsed = inviteStaffSchema.safeParse(req.body);
      if (!parsed.success) {
        throw new AppError(400, 'VALIDATION_ERROR', 'Validation failed: ' + parsed.error.issues.map((i) => i.message).join(', '));
      }
      const service = getService();
      const result = await service.inviteStaff(instituteId, parsed.data, req.auth?.userId);
      res.status(201).json({ data: result });
    },

    async listStaff(req: Request, res: Response) {
      const instituteId = getInstituteId(req);
      const service = getService();
      const staff = await service.listStaff(instituteId);
      res.status(200).json({ data: staff });
    },

    async getStaffMember(req: Request, res: Response) {
      const instituteId = getInstituteId(req);
      const id = String(req.params.id);
      const service = getService();
      const member = await service.getStaffMember(instituteId, id);
      res.status(200).json({ data: member });
    },

    async updateStaff(req: Request, res: Response) {
      const instituteId = getInstituteId(req);
      const id = String(req.params.id);
      const parsed = updateStaffSchema.safeParse(req.body);
      if (!parsed.success) {
        throw new AppError(400, 'VALIDATION_ERROR', 'Validation failed: ' + parsed.error.issues.map((i) => i.message).join(', '));
      }
      const service = getService();
      const updated = await service.updateStaff(instituteId, id, parsed.data, req.auth?.userId);
      res.status(200).json({ data: updated });
    },

    async suspendStaff(req: Request, res: Response) {
      const instituteId = getInstituteId(req);
      const id = String(req.params.id);
      const service = getService();
      const result = await service.suspendStaff(instituteId, id, req.auth?.userId);
      res.status(200).json({ data: result });
    },

    async reactivateStaff(req: Request, res: Response) {
      const instituteId = getInstituteId(req);
      const id = String(req.params.id);
      const service = getService();
      const result = await service.reactivateStaff(instituteId, id, req.auth?.userId);
      res.status(200).json({ data: result });
    },

    async resendInvitation(req: Request, res: Response) {
      const instituteId = getInstituteId(req);
      const id = String(req.params.id);
      const service = getService();
      const result = await service.resendInvitation(instituteId, id, req.auth?.userId);
      res.status(200).json({ data: result });
    },
  };
}

export type StaffController = ReturnType<typeof createStaffController>;
