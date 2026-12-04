import type { Request, Response } from 'express';
import { AppError } from '../../../middleware/error.middleware.js';
import {
  assignProfessorSubjectSchema,
  batchProfessorsParamsSchema,
  completeProfessorBatchAssignmentSchema,
  createProfessorBatchAssignmentSchema,
  listProfessorAssignmentsQuerySchema,
  listProfessorSubjectsQuerySchema,
  professorAssignmentParamsSchema,
  professorAssignmentsInstituteParamsSchema,
  professorExpertiseParamsSchema,
  professorExpertiseSubjectParamsSchema,
  updateProfessorBatchAssignmentSchema,
} from './professor-assignments.schema.js';
import {
  type ProfessorAssignmentsService,
  professorAssignmentsService,
} from './professor-assignments.service.js';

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

export const createProfessorAssignmentsController = (
  service: ProfessorAssignmentsService = professorAssignmentsService,
) => ({
  listProfessorSubjects: async (req: Request, res: Response): Promise<void> => {
    const { auth, context } = requireAuthAndContext(req);
    professorAssignmentsInstituteParamsSchema.parse(req.params);
    const query = listProfessorSubjectsQuerySchema.parse(req.query);
    const { professor_subjects, pagination } = await service.listProfessorSubjectMappings(
      auth.accessToken,
      context,
      query,
    );
    res.status(200).json({ data: { professor_subjects }, pagination });
  },

  getProfessorExpertise: async (req: Request, res: Response): Promise<void> => {
    const { auth, context } = requireAuthAndContext(req);
    const { professorId } = professorExpertiseParamsSchema.parse(req.params);
    const data = await service.getProfessorExpertise(auth.accessToken, context, professorId);
    res.status(200).json({ data });
  },

  assignProfessorSubject: async (req: Request, res: Response): Promise<void> => {
    const { auth, context } = requireAuthAndContext(req);
    const { professorId } = professorExpertiseParamsSchema.parse(req.params);
    const input = assignProfessorSubjectSchema.parse(req.body ?? {});
    const data = await service.assignProfessorSubject(
      auth.accessToken,
      context,
      professorId,
      input,
    );
    res.status(201).json({ data });
  },

  removeProfessorSubject: async (req: Request, res: Response): Promise<void> => {
    const { auth, context } = requireAuthAndContext(req);
    const { professorId, subjectId } = professorExpertiseSubjectParamsSchema.parse(req.params);
    const data = await service.removeProfessorSubject(
      auth.accessToken,
      context,
      professorId,
      subjectId,
    );
    res.status(200).json({ data });
  },

  listAssignments: async (req: Request, res: Response): Promise<void> => {
    const { auth, context } = requireAuthAndContext(req);
    professorAssignmentsInstituteParamsSchema.parse(req.params);
    const query = listProfessorAssignmentsQuerySchema.parse(req.query);
    const { assignments, pagination } = await service.listAssignments(
      auth.accessToken,
      context,
      query,
    );
    res.status(200).json({ data: { assignments }, pagination });
  },

  listProfessorAssignments: async (req: Request, res: Response): Promise<void> => {
    const { auth, context } = requireAuthAndContext(req);
    const { professorId } = professorExpertiseParamsSchema.parse(req.params);
    const query = listProfessorAssignmentsQuerySchema.parse(req.query);
    const { assignments, pagination } = await service.listAssignmentsByProfessor(
      auth.accessToken,
      context,
      professorId,
      query,
    );
    res.status(200).json({ data: { professor_id: professorId, assignments }, pagination });
  },

  listBatchProfessors: async (req: Request, res: Response): Promise<void> => {
    const { auth, context } = requireAuthAndContext(req);
    const { batchId } = batchProfessorsParamsSchema.parse(req.params);
    const query = listProfessorAssignmentsQuerySchema.parse(req.query);
    const { assignments, pagination } = await service.listAssignmentsByBatch(
      auth.accessToken,
      context,
      batchId,
      query,
    );
    res.status(200).json({ data: { batch_id: batchId, assignments }, pagination });
  },

  getAssignmentById: async (req: Request, res: Response): Promise<void> => {
    const { auth, context } = requireAuthAndContext(req);
    const { assignmentId } = professorAssignmentParamsSchema.parse(req.params);
    const assignment = await service.getAssignment(auth.accessToken, context, assignmentId);
    res.status(200).json({ data: { assignment } });
  },

  createAssignment: async (req: Request, res: Response): Promise<void> => {
    const { auth, context } = requireAuthAndContext(req);
    professorAssignmentsInstituteParamsSchema.parse(req.params);
    const input = createProfessorBatchAssignmentSchema.parse(req.body ?? {});
    const assignment = await service.createAssignment(auth.accessToken, context, input);
    res.status(201).json({ data: { assignment } });
  },

  updateAssignment: async (req: Request, res: Response): Promise<void> => {
    const { auth, context } = requireAuthAndContext(req);
    const { assignmentId } = professorAssignmentParamsSchema.parse(req.params);
    const input = updateProfessorBatchAssignmentSchema.parse(req.body ?? {});
    const assignment = await service.updateAssignment(
      auth.accessToken,
      context,
      assignmentId,
      input,
    );
    res.status(200).json({ data: { assignment } });
  },

  deactivateAssignment: async (req: Request, res: Response): Promise<void> => {
    const { auth, context } = requireAuthAndContext(req);
    const { assignmentId } = professorAssignmentParamsSchema.parse(req.params);
    const assignment = await service.deactivateAssignment(auth.accessToken, context, assignmentId);
    res.status(200).json({ data: { assignment } });
  },

  reactivateAssignment: async (req: Request, res: Response): Promise<void> => {
    const { auth, context } = requireAuthAndContext(req);
    const { assignmentId } = professorAssignmentParamsSchema.parse(req.params);
    const assignment = await service.reactivateAssignment(auth.accessToken, context, assignmentId);
    res.status(200).json({ data: { assignment } });
  },

  completeAssignment: async (req: Request, res: Response): Promise<void> => {
    const { auth, context } = requireAuthAndContext(req);
    const { assignmentId } = professorAssignmentParamsSchema.parse(req.params);
    const input = completeProfessorBatchAssignmentSchema.parse(req.body ?? {});
    const assignment = await service.completeAssignment(
      auth.accessToken,
      context,
      assignmentId,
      input,
    );
    res.status(200).json({ data: { assignment } });
  },

  cancelAssignment: async (req: Request, res: Response): Promise<void> => {
    const { auth, context } = requireAuthAndContext(req);
    const { assignmentId } = professorAssignmentParamsSchema.parse(req.params);
    const assignment = await service.cancelAssignment(auth.accessToken, context, assignmentId);
    res.status(200).json({ data: { assignment } });
  },
});
