import type { Request, Response } from 'express';
import { AppError } from '../../../middleware/error.middleware.js';
import {
  createEmployeeSchema,
  employeeInstituteParamsSchema,
  employeeParamsSchema,
  listEmployeesQuerySchema,
  terminateEmployeeSchema,
  updateEmployeeSchema,
} from './employees.schema.js';
import { type EmployeesService, employeesService } from './employees.service.js';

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

export const createEmployeesController = (service: EmployeesService = employeesService) => ({
  listEmployees: async (req: Request, res: Response): Promise<void> => {
    const { auth, context } = requireAuthAndContext(req);
    employeeInstituteParamsSchema.parse(req.params);
    const query = listEmployeesQuerySchema.parse(req.query);
    const { employees, pagination } = await service.listEmployees(auth.accessToken, context, query);
    res.status(200).json({ data: { employees }, pagination });
  },

  getEmployee: async (req: Request, res: Response): Promise<void> => {
    const { auth, context } = requireAuthAndContext(req);
    const { employeeId } = employeeParamsSchema.parse(req.params);
    const employee = await service.getEmployee(auth.accessToken, context, employeeId);
    res.status(200).json({ data: { employee } });
  },

  createEmployee: async (req: Request, res: Response): Promise<void> => {
    const { auth, context } = requireAuthAndContext(req);
    employeeInstituteParamsSchema.parse(req.params);
    const input = createEmployeeSchema.parse(req.body ?? {});
    const employee = await service.createEmployee(auth.accessToken, context, input);
    res.status(201).json({ data: { employee } });
  },

  updateEmployee: async (req: Request, res: Response): Promise<void> => {
    const { auth, context } = requireAuthAndContext(req);
    const { employeeId } = employeeParamsSchema.parse(req.params);
    const input = updateEmployeeSchema.parse(req.body ?? {});
    const employee = await service.updateEmployee(auth.accessToken, context, employeeId, input);
    res.status(200).json({ data: { employee } });
  },

  deactivateEmployee: async (req: Request, res: Response): Promise<void> => {
    const { auth, context } = requireAuthAndContext(req);
    const { employeeId } = employeeParamsSchema.parse(req.params);
    const employee = await service.deactivateEmployee(auth.accessToken, context, employeeId);
    res.status(200).json({ data: { employee } });
  },

  reactivateEmployee: async (req: Request, res: Response): Promise<void> => {
    const { auth, context } = requireAuthAndContext(req);
    const { employeeId } = employeeParamsSchema.parse(req.params);
    const employee = await service.reactivateEmployee(auth.accessToken, context, employeeId);
    res.status(200).json({ data: { employee } });
  },

  terminateEmployee: async (req: Request, res: Response): Promise<void> => {
    const { auth, context } = requireAuthAndContext(req);
    const { employeeId } = employeeParamsSchema.parse(req.params);
    const input = terminateEmployeeSchema.parse(req.body ?? {});
    const employee = await service.terminateEmployee(auth.accessToken, context, employeeId, input);
    res.status(200).json({ data: { employee } });
  },

  archiveEmployee: async (req: Request, res: Response): Promise<void> => {
    const { auth, context } = requireAuthAndContext(req);
    const { employeeId } = employeeParamsSchema.parse(req.params);
    const employee = await service.archiveEmployee(auth.accessToken, context, employeeId);
    res.status(200).json({ data: { employee } });
  },
});

