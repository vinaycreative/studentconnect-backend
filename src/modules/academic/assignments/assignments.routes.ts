import {Router,type RequestHandler} from 'express';
import {requireInstituteAuth} from '../../../middleware/institute-auth.middleware.js';
import {requireInstituteContext} from '../../../middleware/institute-context.middleware.js';
import {requireAnyInstitutePermission,requireInstitutePermission} from '../../../middleware/institute-rbac.middleware.js';
import {requireActiveSubscription,requireFeatureEntitlement} from '../../../middleware/subscription.middleware.js';
import {createAssignmentsController} from './assignments.controller.js';
import {assignmentsService,type AssignmentsService} from './assignments.service.js';
export interface AssignmentsRouterOptions{service?:AssignmentsService;authMiddleware?:RequestHandler;contextMiddleware?:RequestHandler;subscriptionMiddleware?:RequestHandler;featureMiddleware?:RequestHandler;}
export const createAssignmentsRouter=(options:AssignmentsRouterOptions={})=>{
  const r=Router({mergeParams:true});const auth=options.authMiddleware??requireInstituteAuth;const ctx=options.contextMiddleware??requireInstituteContext;const sub=options.subscriptionMiddleware??requireActiveSubscription;const feature=options.featureMiddleware??requireFeatureEntitlement('academic.enabled');const c=createAssignmentsController(options.service??assignmentsService);
  const read=[auth,ctx,requireAnyInstitutePermission('academic.assignments.read','academic.assignments.manage')];const manage=[auth,ctx,sub,feature,requireInstitutePermission('academic.assignments.manage')];
  r.get('/students/:studentId/academic-assignments',...read,requireAnyInstitutePermission('student.enrollments.read','student.enrollments.manage'),c.studentList);
  r.get('/academic-assignments',...read,c.list);r.post('/academic-assignments',...manage,c.create);r.get('/academic-assignments/:assignmentId',...read,c.get);r.patch('/academic-assignments/:assignmentId',...manage,c.update);r.put('/academic-assignments/:assignmentId/targets',...manage,c.targets);
  r.post('/academic-assignments/:assignmentId/publish',...manage,c.publish);r.post('/academic-assignments/:assignmentId/close',...manage,c.close);r.post('/academic-assignments/:assignmentId/cancel',...manage,c.cancel);r.post('/academic-assignments/:assignmentId/archive',...manage,c.archive);
  r.get('/academic-assignments/:assignmentId/submissions',...read,c.submissions);r.post('/academic-assignments/:assignmentId/submissions',...manage,c.submit);r.get('/academic-assignments/:assignmentId/submissions/:submissionId',...read,c.getSubmission);r.get('/academic-assignments/:assignmentId/summary',...read,c.summary);r.post('/academic-assignments/:assignmentId/submissions/:submissionId/evaluation',...manage,c.evaluate);
  return r;
};
export const assignmentsRouter=createAssignmentsRouter();
