import { AppError } from '../../../middleware/error.middleware.js';
import type { InstituteContext } from '../../../shared/express.d.js';
import { assertInstituteActive } from '../../academic/academic.helper.js';
import * as repo from './admissions.repository.js';
import type { CreateAdmissionInput, ListEnrollmentsQuery } from './admissions.schema.js';
export const createAdmissionsService=()=>({
  admit: async(token:string,c:InstituteContext,i:CreateAdmissionInput)=>{assertInstituteActive(c,'Institute must be active to admit students');return repo.createAdmission(token,c.instituteId,i);},
  list: (token:string,c:InstituteContext,q:ListEnrollmentsQuery)=>repo.listEnrollments(token,c.instituteId,q),
  get: async(token:string,c:InstituteContext,id:string)=>{const r=await repo.getEnrollment(token,c.instituteId,id);if(!r)throw new AppError(404,'ENROLLMENT_NOT_FOUND','Enrollment not found in this institute');return r;},
});
export type AdmissionsService=ReturnType<typeof createAdmissionsService>; export const admissionsService=createAdmissionsService();
