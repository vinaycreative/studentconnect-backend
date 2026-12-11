export { createProfessorAssignmentsController } from './professor-assignments.controller.js';
export {
  batchScopedProfessorRouter,
  createBatchScopedProfessorRouter,
  createProfessorAssignmentsRouter,
  createProfessorScopedAcademicRouter,
  createProfessorSubjectsRouter,
  professorAssignmentsRouter,
  type ProfessorAssignmentsRouterOptions,
  professorScopedAcademicRouter,
  professorSubjectsRouter,
} from './professor-assignments.routes.js';
export * from './professor-assignments.schema.js';
export {
  createProfessorAssignmentsService,
  type ProfessorAssignmentsService,
  professorAssignmentsService,
} from './professor-assignments.service.js';
export * from './professor-assignments.types.js';
