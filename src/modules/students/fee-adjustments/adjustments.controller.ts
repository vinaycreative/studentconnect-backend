import type { Request, Response } from 'express';
import { AppError } from '../../../middleware/error.middleware.js';
import { adjustmentInput, adjustmentQuery, agreementParams, allocationParams, allocationReverseInput, paymentParams, refundInput, refundQuery, rescheduleInput, voidInput } from './adjustments.schema.js';
import type { AdjustmentsService } from './adjustments.service.js';
const auth=(r:Request)=>{if(!r.instituteAuth)throw new AppError(401,'UNAUTHENTICATED','Authentication required');if(!r.instituteContext)throw new AppError(400,'INSTITUTE_CONTEXT_REQUIRED','Institute context is required');return {token:r.instituteAuth.accessToken,context:r.instituteContext};};
export const createAdjustmentsController=(s:AdjustmentsService)=>({
  adjustment:async(req:Request,res:Response)=>{const a=auth(req);const p=agreementParams.parse(req.params);res.status(201).json({data:await s.adjustment(a.token,a.context,p.agreementId,adjustmentInput.parse(req.body))});},
  reschedule:async(req:Request,res:Response)=>{const a=auth(req);const p=agreementParams.parse(req.params);res.json({data:await s.reschedule(a.token,a.context,p.agreementId,rescheduleInput.parse(req.body))});},
  refund:async(req:Request,res:Response)=>{const a=auth(req);const p=paymentParams.parse(req.params);res.status(201).json({data:await s.refund(a.token,a.context,p.paymentId,refundInput.parse(req.body))});},
  void:async(req:Request,res:Response)=>{const a=auth(req);const p=paymentParams.parse(req.params);res.json({data:await s.void(a.token,a.context,p.paymentId,voidInput.parse(req.body).reason)});},
  reverse:async(req:Request,res:Response)=>{const a=auth(req);const p=allocationParams.parse(req.params);res.json({data:await s.reverse(a.token,a.context,p.allocationId,allocationReverseInput.parse(req.body))});},
  adjustments:async(req:Request,res:Response)=>{const a=auth(req);const q=adjustmentQuery.parse(req.query);const x=await s.adjustments(a.token,a.context,q);res.json({data:{adjustments:x.adjustments},pagination:{total:x.total,limit:q.limit,offset:q.offset}});},
  refunds:async(req:Request,res:Response)=>{const a=auth(req);const q=refundQuery.parse(req.query);const x=await s.refunds(a.token,a.context,q);res.json({data:{refunds:x.refunds},pagination:{total:x.total,limit:q.limit,offset:q.offset}});},
});
