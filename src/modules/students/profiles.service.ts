import { AppError } from '../../middleware/error.middleware.js';
import type { InstituteContext, InstituteRbacContext } from '../../shared/express.d.js';
import { assertInstituteActive } from '../academic/academic.helper.js';
import { subscriptionsService } from '../platform/subscriptions/index.js';
import * as repo from './profiles.repository.js';
import type { CreateDocumentInput, CreateStudentInput, ImportStudentsInput, ListStudentsQuery, UpdateStudentInput, VerifyDocumentInput } from './profiles.schema.js';

export type CheckFeatureEnabledFn = (instituteId: string, featureKey: string) => Promise<unknown>;
const defaultCheckFeature: CheckFeatureEnabledFn = (instituteId, featureKey) =>
  subscriptionsService.assertInstituteFeatureEnabled(instituteId, featureKey);

export const createStudentsService = (checkFeature: CheckFeatureEnabledFn = defaultCheckFeature) => ({
  list: (t:string,c:InstituteContext,q:ListStudentsQuery) => repo.listStudents(t,c.instituteId,q),
  get: async(t:string,c:InstituteContext,id:string) => { const r=await repo.getStudent(t,c.instituteId,id); if(!r) throw new AppError(404,'STUDENT_NOT_FOUND','Student not found in this institute'); return r; },
  overview: async (t: string, c: InstituteContext, rbac: InstituteRbacContext | undefined, id: string) => {
    const student = await repo.getStudent(t, c.instituteId, id);
    if (!student) throw new AppError(404, 'STUDENT_NOT_FOUND', 'Student not found in this institute');

    const held = new Set(rbac?.permissions ?? []);
    const isOwner = Boolean(rbac?.isOwner ?? c.isOwner);
    const hasAny = (...keys: string[]) => isOwner || keys.some((k) => held.has(k));

    const canEnrollments = hasAny('student.enrollments.read', 'student.enrollments.manage');
    const canDocuments = hasAny('student.documents.read', 'student.documents.manage');
    const canEnquiries = hasAny('student.enquiries.read', 'student.enquiries.manage');
    let canFees = hasAny('student.fees.read', 'student.fees.manage');
    if (canFees) {
      try {
        await checkFeature(c.instituteId, 'fees.enabled');
      } catch {
        canFees = false;
      }
    }

    const summary = await repo.getStudentOverviewSummary(t, c.instituteId, id, {
      enrollments: canEnrollments,
      fees: canFees,
      documents: canDocuments,
      enquiries: canEnquiries,
    });
    return { student, ...summary };
  },
  create: async(t:string,c:InstituteContext,i:CreateStudentInput) => { assertInstituteActive(c,'Institute must be active to create students'); return repo.createStudent(t,c.instituteId,i); },
  update: async(t:string,c:InstituteContext,id:string,i:UpdateStudentInput) => { assertInstituteActive(c,'Institute must be active to update students'); return repo.updateStudent(t,c.instituteId,id,i); },
  documents: async(t:string,c:InstituteContext,id:string) => { await (async()=>{const s=await repo.getStudent(t,c.instituteId,id);if(!s)throw new AppError(404,'STUDENT_NOT_FOUND','Student not found in this institute');})(); return repo.listDocuments(t,c.instituteId,id); },
  createDocument: async(t:string,c:InstituteContext,id:string,i:CreateDocumentInput) => { assertInstituteActive(c,'Institute must be active to upload documents'); return repo.createDocument(t,c.instituteId,id,i); },
  verifyDocument: async(t:string,c:InstituteContext,sid:string,did:string,i:VerifyDocumentInput) => { assertInstituteActive(c,'Institute must be active to verify documents'); return repo.verifyDocument(t,c.instituteId,sid,did,i); },
  import: async(t:string,c:InstituteContext,input:ImportStudentsInput) => { assertInstituteActive(c,'Institute must be active to import students'); const created=[]; for(const row of input.rows) created.push(await repo.createStudent(t,c.instituteId,row)); return {created:created.length,students:created}; },
});
export type StudentsService = ReturnType<typeof createStudentsService>; export const studentsService=createStudentsService();
