import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { createEmployeesService } from '../src/modules/institutes/employees/employees.service.js';
import {
  createEmployeeSchema,
  listEmployeesQuerySchema,
  terminateEmployeeSchema,
  updateEmployeeSchema,
} from '../src/modules/institutes/employees/employees.schema.js';
import { createProfessorsService } from '../src/modules/institutes/professors/professors.service.js';
import {
  createProfessorSchema,
  listProfessorsQuerySchema,
  updateProfessorSchema,
} from '../src/modules/institutes/professors/professors.schema.js';
import type { InstituteContext } from '../src/shared/express.d.js';

const INSTITUTE_ID = randomUUID();
const MEMBER_ID = randomUUID();
const EMPLOYEE_ID = randomUUID();
const PROFESSOR_ID = randomUUID();
const BRANCH_ID = randomUUID();
const ROLE_ID = randomUUID();

describe('Task 11 — institute employees & professors unit tests', () => {
  describe('employee schemas', () => {
    it('validates createEmployeeSchema for existing member and atomic new member', () => {
      expect(
        createEmployeeSchema.parse({
          member_id: MEMBER_ID,
          designation: '  Academic Coordinator  ',
          employment_type: 'full_time',
          joining_date: '2026-01-15',
          leaving_date: '2026-12-31',
        }),
      ).toEqual({
        member_id: MEMBER_ID,
        designation: 'Academic Coordinator',
        employment_type: 'full_time',
        joining_date: '2026-01-15',
        leaving_date: '2026-12-31',
      });

      const atomic = createEmployeeSchema.parse({
        member: {
          first_name: '  Rohan ',
          last_name: ' Mehta ',
          email: '  ROHAN@Example.com ',
          branch_access_type: 'selected',
          branch_ids: [BRANCH_ID],
          role_ids: [ROLE_ID],
        },
        designation: 'Counselor',
        employment_type: 'contract',
      });
      expect(atomic.member?.first_name).toBe('Rohan');
      expect(atomic.member?.email).toBe('rohan@example.com');
      expect(atomic.employment_type).toBe('contract');

      // Mutually exclusive member_id vs member
      expect(() =>
        createEmployeeSchema.parse({
          designation: 'Counselor',
          employment_type: 'full_time',
        }),
      ).toThrow();
      expect(() =>
        createEmployeeSchema.parse({
          member_id: MEMBER_ID,
          member: { first_name: 'Rohan' },
          designation: 'Counselor',
          employment_type: 'full_time',
        }),
      ).toThrow();

      // Date and protected-field validations
      expect(() =>
        createEmployeeSchema.parse({
          member_id: MEMBER_ID,
          designation: 'Counselor',
          employment_type: 'full_time',
          joining_date: '2026-05-10',
          leaving_date: '2026-05-09',
        }),
      ).toThrow();
      expect(() =>
        createEmployeeSchema.parse({
          member_id: MEMBER_ID,
          designation: 'Counselor',
          employment_type: 'full_time',
          joining_date: '2026-02-30',
        }),
      ).toThrow();
      expect(() =>
        createEmployeeSchema.parse({
          member_id: MEMBER_ID,
          designation: 'Counselor',
          employment_type: 'freelance',
        }),
      ).toThrow();
      expect(() =>
        createEmployeeSchema.parse({
          member_id: MEMBER_ID,
          designation: 'Counselor',
          employment_type: 'full_time',
          employee_code: 'EMP-CUSTOM',
        }),
      ).toThrow();
      expect(() =>
        createEmployeeSchema.parse({
          member_id: MEMBER_ID,
          designation: 'Counselor',
          employment_type: 'full_time',
          status: 'inactive',
        }),
      ).toThrow();
    });

    it('validates updateEmployeeSchema, terminateEmployeeSchema, and listEmployeesQuerySchema', () => {
      expect(
        updateEmployeeSchema.parse({
          designation: '  Senior Counselor ',
          leaving_date: null,
        }),
      ).toEqual({
        designation: 'Senior Counselor',
        leaving_date: null,
      });

      expect(() => updateEmployeeSchema.parse({})).toThrow();
      expect(() =>
        updateEmployeeSchema.parse({
          joining_date: '2026-06-01',
          leaving_date: '2026-05-01',
        }),
      ).toThrow();
      expect(() => updateEmployeeSchema.parse({ employee_code: 'EMP-1' })).toThrow();
      expect(() => updateEmployeeSchema.parse({ status: 'terminated' })).toThrow();

      expect(terminateEmployeeSchema.parse({})).toEqual({});
      expect(terminateEmployeeSchema.parse({ leaving_date: '2026-11-30' })).toEqual({
        leaving_date: '2026-11-30',
      });
      expect(() => terminateEmployeeSchema.parse({ leaving_date: '2026-99-01' })).toThrow();

      expect(
        listEmployeesQuerySchema.parse({
          include_archived: 'false',
          is_professor: 'true',
          search: '  EMP-123 ',
        }),
      ).toEqual({
        include_archived: false,
        is_professor: true,
        search: 'EMP-123',
        limit: 50,
        offset: 0,
      });

      expect(() =>
        listEmployeesQuerySchema.parse({
          joining_date_from: '2026-05-01',
          joining_date_to: '2026-04-01',
        }),
      ).toThrow();
    });
  });

  describe('professor schemas', () => {
    it('validates createProfessorSchema, updateProfessorSchema, and listProfessorsQuerySchema', () => {
      expect(
        createProfessorSchema.parse({
          member_id: MEMBER_ID,
          qualifications: '  M.Sc. Physics  ',
          teaching_experience_months: 0,
          bio: '  IIT JEE Physics faculty ',
        }),
      ).toEqual({
        member_id: MEMBER_ID,
        qualifications: 'M.Sc. Physics',
        teaching_experience_months: 0,
        bio: 'IIT JEE Physics faculty',
      });

      const atomic = createProfessorSchema.parse({
        member: {
          first_name: 'Ananya',
          email: 'ananya@example.com',
        },
        teaching_experience_months: 48,
      });
      expect(atomic.member?.first_name).toBe('Ananya');
      expect(atomic.teaching_experience_months).toBe(48);

      expect(() => createProfessorSchema.parse({})).toThrow();
      expect(() =>
        createProfessorSchema.parse({
          member_id: MEMBER_ID,
          member: { first_name: 'A' },
        }),
      ).toThrow();
      expect(() =>
        createProfessorSchema.parse({
          member_id: MEMBER_ID,
          teaching_experience_months: -1,
        }),
      ).toThrow();
      expect(() =>
        createProfessorSchema.parse({
          member_id: MEMBER_ID,
          professor_code: 'PROF-1',
        }),
      ).toThrow();

      expect(
        updateProfessorSchema.parse({
          qualifications: null,
          teaching_experience_months: 60,
        }),
      ).toEqual({
        qualifications: null,
        teaching_experience_months: 60,
      });
      expect(() => updateProfessorSchema.parse({})).toThrow();
      expect(() => updateProfessorSchema.parse({ teaching_experience_months: -5 })).toThrow();
      expect(() => updateProfessorSchema.parse({ status: 'inactive' })).toThrow();

      expect(
        listProfessorsQuerySchema.parse({
          include_archived: 'false',
          is_employee: 'false',
          min_experience_months: '12',
        }),
      ).toEqual({
        include_archived: false,
        is_employee: false,
        min_experience_months: 12,
        limit: 50,
        offset: 0,
      });
      expect(() => listProfessorsQuerySchema.parse({ min_experience_months: -1 })).toThrow();
    });
  });

  describe('route authentication & service guards', () => {
    it('requires authentication on all employee and professor endpoints', async () => {
      const app = createApp();

      for (const reqPromise of [
        request(app).get(`/v1/institutes/${INSTITUTE_ID}/employees`),
        request(app).get(`/v1/institutes/${INSTITUTE_ID}/employees/${EMPLOYEE_ID}`),
        request(app)
          .post(`/v1/institutes/${INSTITUTE_ID}/employees`)
          .send({ member_id: MEMBER_ID, designation: 'Admin', employment_type: 'full_time' }),
        request(app)
          .patch(`/v1/institutes/${INSTITUTE_ID}/employees/${EMPLOYEE_ID}`)
          .send({ designation: 'Updated' }),
        request(app).post(`/v1/institutes/${INSTITUTE_ID}/employees/${EMPLOYEE_ID}/deactivate`),
        request(app).post(`/v1/institutes/${INSTITUTE_ID}/employees/${EMPLOYEE_ID}/reactivate`),
        request(app).post(`/v1/institutes/${INSTITUTE_ID}/employees/${EMPLOYEE_ID}/terminate`),
        request(app).post(`/v1/institutes/${INSTITUTE_ID}/employees/${EMPLOYEE_ID}/archive`),
        request(app).get(`/v1/institutes/${INSTITUTE_ID}/professors`),
        request(app).get(`/v1/institutes/${INSTITUTE_ID}/professors/${PROFESSOR_ID}`),
        request(app)
          .post(`/v1/institutes/${INSTITUTE_ID}/professors`)
          .send({ member_id: MEMBER_ID }),
        request(app)
          .patch(`/v1/institutes/${INSTITUTE_ID}/professors/${PROFESSOR_ID}`)
          .send({ qualifications: 'PhD' }),
        request(app).post(`/v1/institutes/${INSTITUTE_ID}/professors/${PROFESSOR_ID}/deactivate`),
        request(app).post(`/v1/institutes/${INSTITUTE_ID}/professors/${PROFESSOR_ID}/reactivate`),
        request(app).post(`/v1/institutes/${INSTITUTE_ID}/professors/${PROFESSOR_ID}/archive`),
      ]) {
        const res = await reqPromise;
        expect(res.status).toBe(401);
        expect(res.body.error.code).toBe('UNAUTHENTICATED');
      }
    });

    it('enforces active institute status for employee and professor mutations', async () => {
      const empSvc = createEmployeesService();
      const profSvc = createProfessorsService();
      const pendingCtx: InstituteContext = {
        instituteId: INSTITUTE_ID,
        memberId: MEMBER_ID,
        branchAccessType: 'all',
        isOwner: true,
        instituteStatus: 'pending',
      };

      await expect(
        empSvc.createEmployee('tok', pendingCtx, {
          member_id: MEMBER_ID,
          designation: 'Staff',
          employment_type: 'full_time',
        }),
      ).rejects.toMatchObject({ status: 409, code: 'INSTITUTE_NOT_ACTIVE' });

      await expect(
        empSvc.terminateEmployee('tok', pendingCtx, EMPLOYEE_ID, {}),
      ).rejects.toMatchObject({ status: 409, code: 'INSTITUTE_NOT_ACTIVE' });

      await expect(
        profSvc.createProfessor('tok', pendingCtx, {
          member_id: MEMBER_ID,
          qualifications: 'M.Tech',
        }),
      ).rejects.toMatchObject({ status: 409, code: 'INSTITUTE_NOT_ACTIVE' });

      await expect(
        profSvc.archiveProfessor('tok', pendingCtx, PROFESSOR_ID),
      ).rejects.toMatchObject({ status: 409, code: 'INSTITUTE_NOT_ACTIVE' });
    });
  });
});

