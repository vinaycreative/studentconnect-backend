import type { Request, Response } from 'express';
import { AppError } from '../../middleware/error.middleware.js';
import { createDocumentSchema, createStudentSchema, documentParamsSchema, importStudentsSchema, listStudentsQuerySchema, studentInstituteParamsSchema, studentParamsSchema, updateStudentSchema, verifyDocumentSchema } from './profiles.schema.js';
import type { StudentsService } from './profiles.service.js';
const auth=(req:Request)=>{if(!req.instituteAuth)throw new AppError(401,'UNAUTHENTICATED','Authentication required');if(!req.instituteContext)throw new AppError(400,'INSTITUTE_CONTEXT_REQUIRED','Institute context is required');return {token:req.instituteAuth.accessToken,context:req.instituteContext};};
export const createStudentsController=(service:StudentsService)=>({
 list:async(req:Request,res:Response)=>{const a=auth(req);studentInstituteParamsSchema.parse(req.params);const q=listStudentsQuerySchema.parse(req.query);const r=await service.list(a.token,a.context,q);res.json({data:{students:r.students},pagination:{total:r.total,limit:q.limit,offset:q.offset}});},
 get:async(req:Request,res:Response)=>{const a=auth(req);const p=studentParamsSchema.parse(req.params);res.json({data:{student:await service.get(a.token,a.context,p.studentId)}});},
 overview:async(req:Request,res:Response)=>{const a=auth(req);const p=studentParamsSchema.parse(req.params);res.json({data:await service.overview(a.token,a.context,req.instituteRbac,p.studentId)});},
 create:async(req:Request,res:Response)=>{const a=auth(req);studentInstituteParamsSchema.parse(req.params);res.status(201).json({data:{student:await service.create(a.token,a.context,createStudentSchema.parse(req.body??{}))}});},
 update:async(req:Request,res:Response)=>{const a=auth(req);const p=studentParamsSchema.parse(req.params);res.json({data:{student:await service.update(a.token,a.context,p.studentId,updateStudentSchema.parse(req.body??{}))}});},
 documents:async(req:Request,res:Response)=>{const a=auth(req);const p=studentParamsSchema.parse(req.params);res.json({data:{documents:await service.documents(a.token,a.context,p.studentId)}});},
 createDocument:async(req:Request,res:Response)=>{const a=auth(req);const p=studentParamsSchema.parse(req.params);res.status(201).json({data:{document:await service.createDocument(a.token,a.context,p.studentId,createDocumentSchema.parse(req.body??{}))}});},
 verifyDocument:async(req:Request,res:Response)=>{const a=auth(req);const p=documentParamsSchema.parse(req.params);res.json({data:{document:await service.verifyDocument(a.token,a.context,p.studentId,p.documentId,verifyDocumentSchema.parse(req.body??{}))}});},
 import:async(req:Request,res:Response)=>{const a=auth(req);studentInstituteParamsSchema.parse(req.params);res.status(201).json({data:await service.import(a.token,a.context,importStudentsSchema.parse(req.body??{}))});},
 export:async(req:Request,res:Response)=>{const a=auth(req);studentInstituteParamsSchema.parse(req.params);const q=listStudentsQuerySchema.parse({...req.query,limit:100});const r=await service.list(a.token,a.context,{...q,offset:0,limit:100});const headers=['student_code','first_name','last_name','email','phone','status'];const csv=[headers.join(','),...(r.students as Array<Record<string,unknown>>).map(s=>headers.map(h=>`"${String(s[h]??'').replaceAll('"','""')}"`).join(','))].join('\n');res.type('text/csv').send(csv);},
});
