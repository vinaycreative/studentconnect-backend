import type { InstituteContext } from '../../../shared/express.d.js';
import * as repository from './adjustments.repository.js';
import type { AdjustmentInput, AdjustmentQuery, AllocationReverseInput, RefundInput, RefundQuery, RescheduleInput } from './adjustments.schema.js';
export const createAdjustmentsService = () => ({
  adjustment: (t:string,c:InstituteContext,a:string,v:AdjustmentInput)=>repository.recordAdjustment(t,c.instituteId,a,v),
  reschedule: (t:string,c:InstituteContext,a:string,v:RescheduleInput)=>repository.reschedule(t,c.instituteId,a,v),
  refund: (t:string,c:InstituteContext,p:string,v:RefundInput)=>repository.recordRefund(t,c.instituteId,p,v),
  void: (t:string,c:InstituteContext,p:string,r:string)=>repository.voidPayment(t,c.instituteId,p,r),
  reverse: (t:string,c:InstituteContext,a:string,v:AllocationReverseInput)=>repository.reverseAllocation(t,c.instituteId,a,v),
  adjustments: (t:string,c:InstituteContext,q:AdjustmentQuery)=>repository.listAdjustments(t,c.instituteId,q),
  refunds: (t:string,c:InstituteContext,q:RefundQuery)=>repository.listRefunds(t,c.instituteId,q),
});
export type AdjustmentsService = ReturnType<typeof createAdjustmentsService>;
export const adjustmentsService = createAdjustmentsService();
