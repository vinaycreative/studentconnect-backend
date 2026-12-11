import type { Request, Response } from 'express';
import { AppError } from '../../../middleware/error.middleware.js';
import { createExpenseInput, expenseParams, expenseQuery, expenseReportQuery, voidExpenseInput } from './expenses.schema.js';
import type { ExpensesService } from './expenses.service.js';
const auth=(r:Request)=>{if(!r.instituteAuth)throw new AppError(401,'UNAUTHENTICATED','Authentication required');if(!r.instituteContext)throw new AppError(400,'INSTITUTE_CONTEXT_REQUIRED','Institute context is required');return {token:r.instituteAuth.accessToken,context:r.instituteContext};};
export const createExpensesController=(s:ExpensesService)=>({
  create:async(req:Request,res:Response)=>{const a=auth(req);res.status(201).json({data:await s.create(a.token,a.context,createExpenseInput.parse(req.body))});},
  list:async(req:Request,res:Response)=>{const a=auth(req);const q=expenseQuery.parse(req.query);const x=await s.list(a.token,a.context,q);res.json({data:{expenses:x.expenses},pagination:{total:x.total,limit:q.limit,offset:q.offset}});},
  get:async(req:Request,res:Response)=>{const a=auth(req);const p=expenseParams.parse(req.params);res.json({data:{expense:await s.get(a.token,a.context,p.expenseId)}});},
  void:async(req:Request,res:Response)=>{const a=auth(req);const p=expenseParams.parse(req.params);const v=voidExpenseInput.parse(req.body);res.json({data:await s.void(a.token,a.context,p.expenseId,v.reason)});},
  report:async(req:Request,res:Response)=>{const a=auth(req);res.json({data:await s.report(a.token,a.context,expenseReportQuery.parse(req.query))});},
});
