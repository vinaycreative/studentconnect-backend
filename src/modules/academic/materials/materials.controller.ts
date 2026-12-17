import type { Request, Response } from 'express';
import { AppError } from '../../../middleware/error.middleware.js';
import { createMaterialSchema, listMaterialsSchema, materialParamsSchema, setMaterialTargetsSchema, studentMaterialsParamsSchema, updateMaterialSchema } from './materials.schema.js';
import { materialsService, type MaterialsService } from './materials.service.js';

const authAndContext = (req: Request) => {
  if (!req.instituteAuth) throw new AppError(401, 'UNAUTHENTICATED', 'Authentication required');
  if (!req.instituteContext) throw new AppError(400, 'INSTITUTE_CONTEXT_REQUIRED', 'Institute context is required');
  return { token: req.instituteAuth.accessToken, context: req.instituteContext };
};
export const createMaterialsController = (service: MaterialsService = materialsService) => ({
  list: async (req: Request, res: Response) => {
    const { token, context } = authAndContext(req); const query = listMaterialsSchema.parse(req.query);
    const result = await service.list(token, context, query);
    res.status(200).json({ data: { materials: result.materials }, pagination: { total: result.total, limit: query.limit, offset: query.offset } });
  },
  get: async (req: Request, res: Response) => {
    const { token, context } = authAndContext(req); const { materialId } = materialParamsSchema.parse(req.params);
    res.status(200).json({ data: { material: await service.get(token, context, materialId) } });
  },
  create: async (req: Request, res: Response) => {
    const { token, context } = authAndContext(req);
    res.status(201).json({ data: await service.create(token, context, createMaterialSchema.parse(req.body ?? {})) });
  },
  update: async (req: Request, res: Response) => {
    const { token, context } = authAndContext(req); const { materialId } = materialParamsSchema.parse(req.params);
    res.status(200).json({ data: await service.update(token, context, materialId, updateMaterialSchema.parse(req.body ?? {})) });
  },
  targets: async (req: Request, res: Response) => {
    const { token, context } = authAndContext(req); const { materialId } = materialParamsSchema.parse(req.params);
    res.status(200).json({ data: await service.setTargets(token, context, materialId, setMaterialTargetsSchema.parse(req.body ?? {}).targets) });
  },
  publish: async (req: Request, res: Response) => transition(req, res, service, 'publish'),
  unpublish: async (req: Request, res: Response) => transition(req, res, service, 'unpublish'),
  archive: async (req: Request, res: Response) => transition(req, res, service, 'archive'),
  studentList: async (req: Request, res: Response) => {
    const { token, context } = authAndContext(req); const { studentId } = studentMaterialsParamsSchema.parse(req.params);
    const query = listMaterialsSchema.pick({ limit: true, offset: true }).parse(req.query);
    const result = await service.studentList(token, context, studentId, query.limit, query.offset);
    res.status(200).json({ data: { materials: result.materials }, pagination: { total: result.total, limit: query.limit, offset: query.offset } });
  },
});
async function transition(req: Request, res: Response, service: MaterialsService, action: 'publish'|'unpublish'|'archive') {
  const { token, context } = authAndContext(req); const { materialId } = materialParamsSchema.parse(req.params);
  res.status(200).json({ data: await service.transition(token, context, materialId, action) });
}
