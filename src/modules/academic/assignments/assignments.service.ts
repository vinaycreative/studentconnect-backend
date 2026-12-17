import type { InstituteContext } from '../../../shared/express.d.js';
import { AppError } from '../../../middleware/error.middleware.js';
import { assertInstituteActive } from '../academic.helper.js';
import * as repo from './assignments.repository.js';
import type { AssignmentFilters, CreateAssignmentInput, UpdateAssignmentInput } from './assignments.schema.js';

export const createAssignmentsService=()=>({
  list:(t:string,c:InstituteContext,f:AssignmentFilters)=>repo.listAssignments(t,c.instituteId,f),
  get:async(t:string,c:InstituteContext,id:string)=>{const x=await repo.getAssignment(t,c.instituteId,id);if(!x)throw new AppError(404,'ASSIGNMENT_NOT_FOUND','Academic assignment not found');return x;},
  create:(t:string,c:InstituteContext,p:CreateAssignmentInput)=>{assertInstituteActive(c,'Institute must be active to create assignments');return repo.createAssignment(t,c.instituteId,p);},
  update:(t:string,c:InstituteContext,id:string,p:UpdateAssignmentInput)=>{assertInstituteActive(c,'Institute must be active to update assignments');return repo.updateAssignment(t,c.instituteId,id,p);},
  targets:(t:string,c:InstituteContext,id:string,p:object[])=>{assertInstituteActive(c,'Institute must be active to manage assignment targets');return repo.setTargets(t,c.instituteId,id,p);},
  transition:(t:string,c:InstituteContext,id:string,a:'publish'|'close'|'cancel'|'archive')=>{assertInstituteActive(c,'Institute must be active to change assignment lifecycle');return repo.transitionAssignment(t,c.instituteId,id,a);},
  submissions:(t:string,c:InstituteContext,id:string,offset:number,limit:number)=>repo.listSubmissions(t,c.instituteId,id,offset,limit),
  getSubmission:async(t:string,c:InstituteContext,id:string,sid:string)=>{const x=await repo.getSubmission(t,c.instituteId,id,sid);if(!x)throw new AppError(404,'SUBMISSION_NOT_FOUND','Assignment submission not found');return x;},
  submit:(t:string,c:InstituteContext,id:string,p:object,offline=false)=>offline?repo.recordOffline(t,c.instituteId,id,p):repo.createOrResubmit(t,c.instituteId,id,p),
  evaluate:(t:string,c:InstituteContext,id:string,sid:string,p:object)=>repo.evaluate(t,c.instituteId,id,sid,p),
  studentList:(t:string,c:InstituteContext,sid:string,l:number,o:number,status?:string)=>repo.studentAssignments(t,c.instituteId,sid,l,o,status),
  summary:(t:string,c:InstituteContext,id:string)=>repo.summary(t,c.instituteId,id),
});
export type AssignmentsService=ReturnType<typeof createAssignmentsService>;
export const assignmentsService=createAssignmentsService();
