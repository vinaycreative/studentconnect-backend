import { AppError } from '../../../middleware/error.middleware.js';
import type { InstituteContext } from '../../../shared/express.d.js';
import { assertInstituteActive } from '../academic.helper.js';
import * as repo from './materials.repository.js';
import type { CreateMaterialInput, ListMaterialsQuery, UpdateMaterialInput } from './materials.schema.js';

export const createMaterialsService = () => ({
  list: (token: string, context: InstituteContext, filters: ListMaterialsQuery) => repo.listMaterials(token, context.instituteId, filters),
  get: async (token: string, context: InstituteContext, id: string) => {
    const result = await repo.getMaterial(token, context.instituteId, id);
    if (!result) throw new AppError(404, 'MATERIAL_NOT_FOUND', 'Academic material not found');
    return result;
  },
  create: (token: string, context: InstituteContext, input: CreateMaterialInput) => {
    assertInstituteActive(context, 'Institute must be active to create materials');
    return repo.createMaterial(token, context.instituteId, input);
  },
  update: (token: string, context: InstituteContext, id: string, input: UpdateMaterialInput) => {
    assertInstituteActive(context, 'Institute must be active to update materials');
    return repo.updateMaterial(token, context.instituteId, id, input);
  },
  setTargets: (token: string, context: InstituteContext, id: string, targets: object[]) => {
    assertInstituteActive(context, 'Institute must be active to manage material targets');
    return repo.setTargets(token, context.instituteId, id, targets);
  },
  transition: (token: string, context: InstituteContext, id: string, action: 'publish' | 'unpublish' | 'archive') => {
    assertInstituteActive(context, 'Institute must be active to change material lifecycle');
    return repo.transitionMaterial(token, context.instituteId, id, action);
  },
  studentList: (token: string, context: InstituteContext, studentId: string, limit: number, offset: number) =>
    repo.listStudentMaterials(token, context.instituteId, studentId, limit, offset),
});
export type MaterialsService = ReturnType<typeof createMaterialsService>;
export const materialsService = createMaterialsService();
