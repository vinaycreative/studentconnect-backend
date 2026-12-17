import {describe,expect,it} from 'vitest';
import {createAssignmentSchema,evaluateSubmissionSchema,listAssignmentsSchema,setAssignmentTargetsSchema,submitAssignmentSchema,updateAssignmentSchema} from '../src/modules/academic/assignments/assignments.schema.js';

const id='11111111-1111-4111-8111-111111111111';
describe('academic assignment validation',()=>{
  it('validates assignment submission modes, marks, due dates and attachment references',()=>{
    expect(createAssignmentSchema.safeParse({title:'Homework 1',submission_mode:'online',due_at:'2026-12-30T10:00:00Z',attachments:[{file_id:id,name:'Instructions'}]}).success).toBe(true);
    expect(createAssignmentSchema.safeParse({title:'Homework',submission_mode:'invalid'}).success).toBe(false);
    expect(createAssignmentSchema.safeParse({title:'Homework',submission_mode:'online',max_marks:0}).success).toBe(false);
    expect(createAssignmentSchema.safeParse({title:'Homework',submission_mode:'online',attachments:[{file_id:'bad',name:'x'}]}).success).toBe(false);
  });
  it('rejects empty updates and invalid or duplicate audience shapes',()=>{
    expect(updateAssignmentSchema.safeParse({}).success).toBe(false);
    expect(updateAssignmentSchema.safeParse({title:'Revised'}).success).toBe(true);
    expect(setAssignmentTargetsSchema.safeParse({targets:[{batch_id:id},{enrollment_id:id}]}).success).toBe(true);
    expect(setAssignmentTargetsSchema.safeParse({targets:[{batch_id:id,enrollment_id:id}]}).success).toBe(false);
    expect(setAssignmentTargetsSchema.safeParse({targets:[{student_id:id}]}).success).toBe(false);
  });
  it('validates online submission content and evaluation fields',()=>{
    expect(submitAssignmentSchema.safeParse({enrollment_id:id,submission_type:'online',submission_text:'Answer'}).success).toBe(true);
    expect(submitAssignmentSchema.safeParse({enrollment_id:id,submission_type:'offline',submission_text:null}).success).toBe(true);
    expect(submitAssignmentSchema.safeParse({enrollment_id:id,submission_type:'other'}).success).toBe(false);
    expect(evaluateSubmissionSchema.safeParse({marks_obtained:0,feedback:'Needs revision',return_to_student:true}).success).toBe(true);
    expect(evaluateSubmissionSchema.safeParse({marks_obtained:-1}).success).toBe(false);
  });
  it('bounds list pagination and accepts supported filters',()=>{
    expect(listAssignmentsSchema.parse({status:'published',limit:'25'})).toMatchObject({status:'published',limit:25,offset:0});
    expect(listAssignmentsSchema.safeParse({limit:'1000'}).success).toBe(false);
  });
});
