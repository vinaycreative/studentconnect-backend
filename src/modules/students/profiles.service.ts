import { AppError } from '../../middleware/error.middleware.js';
import type { InstituteContext } from '../../shared/express.d.js';
import { assertInstituteActive } from '../academic/academic.helper.js';
import * as repo from './profiles.repository.js';
import type { CreateDocumentInput, CreateStudentInput, ImportStudentsInput, ListStudentsQuery, UpdateStudentInput, VerifyDocumentInput } from './profiles.schema.js';
export const createStudentsService = () => ({
  list: (t:string,c:InstituteContext,q:ListStudentsQuery) => repo.listStudents(t,c.instituteId,q),
  get: async(t:string,c:InstituteContext,id:string) => { const r=await repo.getStudent(t,c.instituteId,id); if(!r) throw new AppError(404,'STUDENT_NOT_FOUND','Student not found in this institute'); return r; },
  create: async(t:string,c:InstituteContext,i:CreateStudentInput) => { assertInstituteActive(c,'Institute must be active to create students'); return repo.createStudent(t,c.instituteId,i); },
  update: async(t:string,c:InstituteContext,id:string,i:UpdateStudentInput) => { assertInstituteActive(c,'Institute must be active to update students'); return repo.updateStudent(t,c.instituteId,id,i); },
  documents: async(t:string,c:InstituteContext,id:string) => { await (async()=>{const s=await repo.getStudent(t,c.instituteId,id);if(!s)throw new AppError(404,'STUDENT_NOT_FOUND','Student not found in this institute');})(); return repo.listDocuments(t,c.instituteId,id); },
  createDocument: async(t:string,c:InstituteContext,id:string,i:CreateDocumentInput) => { assertInstituteActive(c,'Institute must be active to upload documents'); return repo.createDocument(t,c.instituteId,id,i); },
  verifyDocument: async(t:string,c:InstituteContext,sid:string,did:string,i:VerifyDocumentInput) => { assertInstituteActive(c,'Institute must be active to verify documents'); return repo.verifyDocument(t,c.instituteId,sid,did,i); },
  import: async(t:string,c:InstituteContext,input:ImportStudentsInput) => { assertInstituteActive(c,'Institute must be active to import students'); const created=[]; for(const row of input.rows) created.push(await repo.createStudent(t,c.instituteId,row)); return {created:created.length,students:created}; },
});
export type StudentsService = ReturnType<typeof createStudentsService>; export const studentsService=createStudentsService();
