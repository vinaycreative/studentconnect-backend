import { Router, type RequestHandler } from 'express';
import { requireInstituteAuth } from '../../middleware/institute-auth.middleware.js';
import { requireInstituteContext } from '../../middleware/institute-context.middleware.js';
import { requireActiveSubscription } from '../../middleware/subscription.middleware.js';
import { requireAnyInstitutePermission, requireInstitutePermission } from '../../middleware/institute-rbac.middleware.js';
import { createStudentsController } from './profiles.controller.js';
import { studentsService, type StudentsService } from './profiles.service.js';
export interface StudentsRouterOptions { service?:StudentsService; authMiddleware?:RequestHandler; contextMiddleware?:RequestHandler; subscriptionMiddleware?:RequestHandler; }
export const createStudentsRouter=(o:StudentsRouterOptions={})=>{const r=Router({mergeParams:true});const auth=o.authMiddleware??requireInstituteAuth;const context=o.contextMiddleware??requireInstituteContext;const sub=o.subscriptionMiddleware??requireActiveSubscription;const c=createStudentsController(o.service??studentsService);const read=[auth,context,sub,requireAnyInstitutePermission('student.profiles.read','student.profiles.manage')];const manage=[auth,context,sub,requireInstitutePermission('student.profiles.manage')];const docRead=[auth,context,sub,requireAnyInstitutePermission('student.documents.read','student.documents.manage')];const docManage=[auth,context,sub,requireInstitutePermission('student.documents.manage')];r.get('/',...read,c.list);r.get('/export',...read,c.export);r.post('/import',...manage,c.import);r.get('/:studentId',...read,c.get);r.post('/',...manage,c.create);r.patch('/:studentId',...manage,c.update);r.get('/:studentId/documents',...docRead,c.documents);r.post('/:studentId/documents',...docManage,c.createDocument);r.patch('/:studentId/documents/:documentId',...docManage,c.verifyDocument);return r;};
export const studentsRouter=createStudentsRouter();
