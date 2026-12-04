import type { Request, Response } from 'express';
import { AppError } from '../../../middleware/error.middleware.js';
import {
  assignCourseSubjectSchema,
  courseBranchParamsSchema,
  courseInstituteParamsSchema,
  courseParamsSchema,
  courseSubjectParamsSchema,
  createCourseSchema,
  listCoursesQuerySchema,
  reorderCourseSubjectsSchema,
  setCourseBranchesSchema,
  setCourseBranchPricingSchema,
  updateCourseSchema,
} from './courses.schema.js';
import { type CoursesService, coursesService } from './courses.service.js';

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

export const createCoursesController = (service: CoursesService = coursesService) => ({
  list: async (req: Request, res: Response): Promise<void> => {
    const { auth, context } = requireAuthAndContext(req);
    courseInstituteParamsSchema.parse(req.params);
    const query = listCoursesQuerySchema.parse(req.query);
    const { courses, pagination } = await service.listCourses(auth.accessToken, context, query);
    res.status(200).json({ data: { courses }, pagination });
  },

  getById: async (req: Request, res: Response): Promise<void> => {
    const { auth, context } = requireAuthAndContext(req);
    const { courseId } = courseParamsSchema.parse(req.params);
    const course = await service.getCourse(auth.accessToken, context, courseId);
    res.status(200).json({ data: { course } });
  },

  create: async (req: Request, res: Response): Promise<void> => {
    const { auth, context } = requireAuthAndContext(req);
    courseInstituteParamsSchema.parse(req.params);
    const input = createCourseSchema.parse(req.body ?? {});
    const course = await service.createCourse(auth.accessToken, context, input);
    res.status(201).json({ data: { course } });
  },

  update: async (req: Request, res: Response): Promise<void> => {
    const { auth, context } = requireAuthAndContext(req);
    const { courseId } = courseParamsSchema.parse(req.params);
    const input = updateCourseSchema.parse(req.body ?? {});
    const course = await service.updateCourse(auth.accessToken, context, courseId, input);
    res.status(200).json({ data: { course } });
  },

  deactivate: async (req: Request, res: Response): Promise<void> => {
    const { auth, context } = requireAuthAndContext(req);
    const { courseId } = courseParamsSchema.parse(req.params);
    const course = await service.deactivateCourse(auth.accessToken, context, courseId);
    res.status(200).json({ data: { course } });
  },

  reactivate: async (req: Request, res: Response): Promise<void> => {
    const { auth, context } = requireAuthAndContext(req);
    const { courseId } = courseParamsSchema.parse(req.params);
    const course = await service.reactivateCourse(auth.accessToken, context, courseId);
    res.status(200).json({ data: { course } });
  },

  archive: async (req: Request, res: Response): Promise<void> => {
    const { auth, context } = requireAuthAndContext(req);
    const { courseId } = courseParamsSchema.parse(req.params);
    const course = await service.archiveCourse(auth.accessToken, context, courseId);
    res.status(200).json({ data: { course } });
  },

  getBranches: async (req: Request, res: Response): Promise<void> => {
    const { auth, context } = requireAuthAndContext(req);
    const { courseId } = courseParamsSchema.parse(req.params);
    const data = await service.getCourseBranches(auth.accessToken, context, courseId);
    res.status(200).json({ data });
  },

  setBranches: async (req: Request, res: Response): Promise<void> => {
    const { auth, context } = requireAuthAndContext(req);
    const { courseId } = courseParamsSchema.parse(req.params);
    const input = setCourseBranchesSchema.parse(req.body ?? {});
    const data = await service.setCourseBranches(auth.accessToken, context, courseId, input);
    res.status(200).json({ data });
  },

  setBranchPricing: async (req: Request, res: Response): Promise<void> => {
    const { auth, context } = requireAuthAndContext(req);
    const { courseId, branchId } = courseBranchParamsSchema.parse(req.params);
    const input = setCourseBranchPricingSchema.parse(req.body ?? {});
    const branch = await service.setCourseBranchPricing(
      auth.accessToken,
      context,
      courseId,
      branchId,
      input,
    );
    res.status(200).json({ data: { branch } });
  },

  getSubjects: async (req: Request, res: Response): Promise<void> => {
    const { auth, context } = requireAuthAndContext(req);
    const { courseId } = courseParamsSchema.parse(req.params);
    const data = await service.getCourseSubjects(auth.accessToken, context, courseId);
    res.status(200).json({ data });
  },

  assignSubject: async (req: Request, res: Response): Promise<void> => {
    const { auth, context } = requireAuthAndContext(req);
    const { courseId } = courseParamsSchema.parse(req.params);
    const input = assignCourseSubjectSchema.parse(req.body ?? {});
    const data = await service.assignCourseSubject(auth.accessToken, context, courseId, input);
    res.status(201).json({ data });
  },

  reorderSubjects: async (req: Request, res: Response): Promise<void> => {
    const { auth, context } = requireAuthAndContext(req);
    const { courseId } = courseParamsSchema.parse(req.params);
    const input = reorderCourseSubjectsSchema.parse(req.body ?? {});
    const data = await service.reorderCourseSubjects(auth.accessToken, context, courseId, input);
    res.status(200).json({ data });
  },

  removeSubject: async (req: Request, res: Response): Promise<void> => {
    const { auth, context } = requireAuthAndContext(req);
    const { courseId, subjectId } = courseSubjectParamsSchema.parse(req.params);
    const data = await service.removeCourseSubject(auth.accessToken, context, courseId, subjectId);
    res.status(200).json({ data });
  },
});
