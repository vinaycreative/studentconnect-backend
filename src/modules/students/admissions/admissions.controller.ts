import type { Request,Response } from 'express';
import { AppError } from '../../../middleware/error.middleware.js';
import { admissionParamsSchema, batchAssignmentSchema, createAdmissionSchema, enrollmentParamsSchema, enrollmentStatusSchema, listEnrollmentsQuerySchema } from './admissions.schema.js';
import type { AdmissionsService } from './admissions.service.js';
const auth=(req:Request)=>{if(!req.instituteAuth)throw new AppError(401,'UNAUTHENTICATED','Authentication required');if(!req.instituteContext)throw new AppError(400,'INSTITUTE_CONTEXT_REQUIRED','Institute context is required');return {token:req.instituteAuth.accessToken,context:req.instituteContext};};
export const createAdmissionsController=(service:AdmissionsService)=>({
  admit:async(req:Request,res:Response)=>{const a=auth(req);admissionParamsSchema.parse(req.params);const data=await service.admit(a.token,a.context,createAdmissionSchema.parse(req.body??{}));res.status(201).json({data});},
  list:async(req:Request,res:Response)=>{const a=auth(req);admissionParamsSchema.parse(req.params);const q=listEnrollmentsQuerySchema.parse(req.query);const r=await service.list(a.token,a.context,q);res.json({data:{enrollments:r.enrollments},pagination:{total:r.total,limit:q.limit,offset:q.offset}});},
  get:async(req:Request,res:Response)=>{const a=auth(req);const p=enrollmentParamsSchema.parse(req.params);res.json({data:{enrollment:await service.get(a.token,a.context,p.enrollmentId)}});},
  assignBatch:async(req:Request,res:Response)=>{const a=auth(req);const p=enrollmentParamsSchema.parse(req.params);res.status(201).json({data:await service.assignBatch(a.token,a.context,p.enrollmentId,batchAssignmentSchema.parse(req.body??{}))});},
  updateStatus:async(req:Request,res:Response)=>{const a=auth(req);const p=enrollmentParamsSchema.parse(req.params);res.json({data:{enrollment:await service.updateStatus(a.token,a.context,p.enrollmentId,enrollmentStatusSchema.parse(req.body??{}))}});},
});
