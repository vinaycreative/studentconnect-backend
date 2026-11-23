import type { Request, Response } from 'express';
import { AppError } from '../../shared/errors.js';
import { createStudentsRepository } from './students.repository.js';
import { createStudentsService, type StudentsService } from './students.service.js';
import {
  admitStudentSchema,
  createBatchSchema,
  createCourseSchema,
  enrollStudentSchema,
  listStudentsQuerySchema,
  updateStudentSchema,
} from './students.schema.js';

export function createStudentsController(serviceFactory?: (req: Request) => StudentsService) {
  const getService = (req: Request): StudentsService => {
    if (serviceFactory) return serviceFactory(req);
    if (!req.auth?.db) {
      throw new AppError(401, 'UNAUTHENTICATED', 'Database client unavailable');
    }
    const repo = createStudentsRepository(req.auth.db);
    return createStudentsService(repo);
  };

  const getInstituteId = (req: Request): string => {
    const id = req.auth?.instituteId;
    if (!id) throw new AppError(400, 'TENANT_REQUIRED', 'Institute ID required');
    return id;
  };

  const getParam = (req: Request, paramName: string): string => {
    const val = req.params[paramName];
    const str = Array.isArray(val) ? val[0] : val;
    if (!str) throw new AppError(400, 'PARAM_REQUIRED', `Parameter '${paramName}' is required`);
    return str;
  };

  return {
    async listCourses(req: Request, res: Response) {
      const instituteId = getInstituteId(req);
      const branchId = typeof req.query.branchId === 'string' ? req.query.branchId : undefined;
      const service = getService(req);
      const data = await service.listCourses(instituteId, branchId);
      res.status(200).json({ data });
    },

    async createCourse(req: Request, res: Response) {
      const instituteId = getInstituteId(req);
      const parsed = createCourseSchema.parse(req.body);
      const service = getService(req);
      const data = await service.createCourse(instituteId, parsed);
      res.status(201).json({ data });
    },

    async getCourse(req: Request, res: Response) {
      const instituteId = getInstituteId(req);
      const id = getParam(req, 'id');
      const service = getService(req);
      const data = await service.getCourse(instituteId, id);
      res.status(200).json({ data });
    },

    async listBatches(req: Request, res: Response) {
      const instituteId = getInstituteId(req);
      const courseId = typeof req.query.courseId === 'string' ? req.query.courseId : undefined;
      const academicYearId = typeof req.query.academicYearId === 'string' ? req.query.academicYearId : undefined;
      const branchId = typeof req.query.branchId === 'string' ? req.query.branchId : undefined;
      const service = getService(req);
      const data = await service.listBatches(instituteId, { courseId, academicYearId, branchId });
      res.status(200).json({ data });
    },

    async createBatch(req: Request, res: Response) {
      const instituteId = getInstituteId(req);
      const parsed = createBatchSchema.parse(req.body);
      const service = getService(req);
      const data = await service.createBatch(instituteId, parsed);
      res.status(201).json({ data });
    },

    async getBatch(req: Request, res: Response) {
      const instituteId = getInstituteId(req);
      const id = getParam(req, 'id');
      const service = getService(req);
      const data = await service.getBatch(instituteId, id);
      res.status(200).json({ data });
    },

    async admitStudent(req: Request, res: Response) {
      const instituteId = getInstituteId(req);
      const parsed = admitStudentSchema.parse(req.body);
      const service = getService(req);
      const data = await service.admitStudent(instituteId, parsed);
      res.status(201).json({ data });
    },

    async listStudents(req: Request, res: Response) {
      const instituteId = getInstituteId(req);
      const parsed = listStudentsQuerySchema.parse(req.query);
      const service = getService(req);
      const data = await service.listStudents(instituteId, parsed);
      res.status(200).json({ data: data.students, pagination: data.pagination });
    },

    async getStudent(req: Request, res: Response) {
      const instituteId = getInstituteId(req);
      const id = getParam(req, 'id');
      const service = getService(req);
      const data = await service.getStudent(instituteId, id);
      res.status(200).json({ data });
    },

    async updateStudent(req: Request, res: Response) {
      const instituteId = getInstituteId(req);
      const id = getParam(req, 'id');
      const parsed = updateStudentSchema.parse(req.body);
      const service = getService(req);
      const data = await service.updateStudent(instituteId, id, parsed);
      res.status(200).json({ data });
    },

    async enrollStudent(req: Request, res: Response) {
      const instituteId = getInstituteId(req);
      const id = getParam(req, 'id');
      const parsed = enrollStudentSchema.parse(req.body);
      const service = getService(req);
      const data = await service.enrollStudent(instituteId, id, parsed.batchId);
      res.status(201).json({ data });
    },

    async unenrollStudent(req: Request, res: Response) {
      const instituteId = getInstituteId(req);
      const id = getParam(req, 'id');
      const batchId = getParam(req, 'batchId');
      const service = getService(req);
      await service.unenrollStudent(instituteId, id, batchId);
      res.status(204).send();
    },

    async getIdCard(req: Request, res: Response) {
      const instituteId = getInstituteId(req);
      const id = getParam(req, 'id');
      const service = getService(req);
      const data = await service.getIdCardData(instituteId, id);
      res.status(200).json({ data });
    },
  };
}
