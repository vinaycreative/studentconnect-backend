import { describe, expect, it } from 'vitest';
import express from 'express';
import request from 'supertest';
import type { SupabaseClient } from '@supabase/supabase-js';
import { createStudentsController } from '../src/modules/students/students.controller.js';
import { createStudentsService } from '../src/modules/students/students.service.js';
import { errorHandler } from '../src/shared/errors.js';
import { requireRole } from '../src/shared/tenant.js';
import type {
  CourseRecord,
  BatchRecord,
  StudentRecord,
  EnrollmentRecord,
  StudentsRepository,
} from '../src/modules/students/students.repository.js';
import type { AuthContext } from '../src/shared/express.d.js';

describe('Students Module', () => {
  const dummyDb = {} as unknown as SupabaseClient;

  const validCourseId = 'a0000000-0000-4000-a000-000000000001';
  const validAcademicYearId = 'b0000000-0000-4000-a000-000000000001';
  const validBatchId = 'c0000000-0000-4000-a000-000000000001';
  const validStudentId = 'd0000000-0000-4000-a000-000000000001';

  function createMockRepo(overrides: Partial<StudentsRepository> = {}): StudentsRepository {
    const courses: CourseRecord[] = [
      {
        id: validCourseId,
        institute_id: 'inst-1',
        branch_id: null,
        name: 'Class 11 - Science',
        code: '11-SCI',
        description: 'Physics, Chemistry, Math',
        status: 'active',
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      },
    ];

    const batches: BatchRecord[] = [
      {
        id: validBatchId,
        institute_id: 'inst-1',
        branch_id: null,
        course_id: validCourseId,
        academic_year_id: validAcademicYearId,
        name: 'Morning Batch A',
        code: 'MBA',
        start_time: '08:00:00',
        end_time: '12:00:00',
        max_capacity: 40,
        status: 'active',
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      },
    ];

    const students: StudentRecord[] = [
      {
        id: validStudentId,
        institute_id: 'inst-1',
        branch_id: null,
        user_id: null,
        admission_number: 'ADM-2026-0001',
        roll_number: '101',
        first_name: 'Aarav',
        last_name: 'Patil',
        email: 'aarav@example.com',
        phone: '9876543210',
        date_of_birth: '2008-05-15',
        gender: 'male',
        blood_group: 'O+',
        address: { city: 'Pune', state: 'Maharashtra' },
        guardian_name: 'Suresh Patil',
        guardian_relation: 'Father',
        guardian_phone: '9876543211',
        guardian_email: 'suresh@example.com',
        admission_date: '2026-06-01',
        status: 'active',
        photo_url: null,
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      },
    ];

    const enrollments: EnrollmentRecord[] = [
      {
        id: 'e0000000-0000-4000-a000-000000000001',
        institute_id: 'inst-1',
        student_id: validStudentId,
        batch_id: validBatchId,
        enrolled_at: new Date().toISOString(),
        status: 'active',
        created_at: new Date().toISOString(),
        batch: batches[0],
      },
    ];

    return {
      listCourses: async () => courses,
      createCourse: async (_instId, input) => {
        const newCourse: CourseRecord = {
          id: 'a0000000-0000-4000-a000-000000000002',
          institute_id: 'inst-1',
          branch_id: input.branchId ?? null,
          name: input.name,
          code: input.code ?? null,
          description: input.description ?? null,
          status: 'active',
          created_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        };
        return newCourse;
      },
      getCourseById: async (_instId, id) => courses.find((c) => c.id === id) ?? null,
      listBatches: async () => batches,
      createBatch: async (_instId, input) => {
        const newBatch: BatchRecord = {
          id: 'c0000000-0000-4000-a000-000000000002',
          institute_id: 'inst-1',
          branch_id: input.branchId ?? null,
          course_id: input.courseId,
          academic_year_id: input.academicYearId,
          name: input.name,
          code: input.code ?? null,
          start_time: input.startTime ?? null,
          end_time: input.endTime ?? null,
          max_capacity: input.maxCapacity,
          status: 'active',
          created_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        };
        return newBatch;
      },
      getBatchById: async (_instId, id) => batches.find((b) => b.id === id) ?? null,
      admitStudent: async (_instId, input) => {
        const newStudent: StudentRecord = {
          id: 'd0000000-0000-4000-a000-000000000002',
          institute_id: 'inst-1',
          branch_id: input.branchId ?? null,
          user_id: null,
          admission_number: input.admissionNumber,
          roll_number: input.rollNumber ?? null,
          first_name: input.firstName,
          last_name: input.lastName,
          email: input.email ?? null,
          phone: input.phone ?? null,
          date_of_birth: input.dateOfBirth ?? null,
          gender: input.gender ?? null,
          blood_group: input.bloodGroup ?? null,
          address: input.address ?? {},
          guardian_name: input.guardianName ?? null,
          guardian_relation: input.guardianRelation ?? null,
          guardian_phone: input.guardianPhone ?? null,
          guardian_email: input.guardianEmail ?? null,
          admission_date: input.admissionDate ?? '2026-06-01',
          status: 'active',
          photo_url: null,
          created_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        };
        return newStudent;
      },
      enrollInBatch: async (_instId, studentId, batchId) => ({
        id: 'e0000000-0000-4000-a000-000000000002',
        institute_id: 'inst-1',
        student_id: studentId,
        batch_id: batchId,
        enrolled_at: new Date().toISOString(),
        status: 'active',
        created_at: new Date().toISOString(),
      }),
      unenrollFromBatch: async () => {},
      listStudents: async () => ({ students, total: students.length }),
      getStudentById: async (_instId, id) => students.find((s) => s.id === id) ?? null,
      updateStudent: async (_instId, id, input) => {
        const student = students.find((s) => s.id === id);
        return {
          ...student!,
          first_name: input.firstName ?? student!.first_name,
          phone: input.phone ?? student!.phone,
        };
      },
      getStudentEnrollments: async () => enrollments,
      ...overrides,
    };
  }

  function createTestApp(options: {
    repo?: StudentsRepository;
    authContext?: AuthContext;
  } = {}) {
    const app = express();
    app.use(express.json());

    app.use((req, _res, next) => {
      if (options.authContext) {
        req.auth = { ...options.authContext };
      }
      next();
    });

    const repo = options.repo ?? createMockRepo();
    const service = createStudentsService(repo);
    const controller = createStudentsController(() => service);

    app.get('/v1/classes', controller.listCourses);
    app.post('/v1/classes', requireRole(['institute_admin', 'staff']), controller.createCourse);
    app.get('/v1/classes/:id', controller.getCourse);

    app.get('/v1/batches', controller.listBatches);
    app.post('/v1/batches', requireRole(['institute_admin', 'staff']), controller.createBatch);
    app.get('/v1/batches/:id', controller.getBatch);

    app.post('/v1/students/admit', requireRole(['institute_admin', 'staff']), controller.admitStudent);
    app.get('/v1/students', controller.listStudents);
    app.get('/v1/students/:id', controller.getStudent);
    app.patch('/v1/students/:id', requireRole(['institute_admin', 'staff']), controller.updateStudent);

    app.post('/v1/students/:id/enroll', requireRole(['institute_admin', 'staff']), controller.enrollStudent);
    app.delete('/v1/students/:id/enroll/:batchId', requireRole(['institute_admin', 'staff']), controller.unenrollStudent);

    app.get('/v1/students/:id/id-card', controller.getIdCard);

    app.use(errorHandler);
    return app;
  }

  describe('Classes & Batches API', () => {
    it('lists classes for the institute', async () => {
      const app = createTestApp({
        authContext: { userId: 'u1', email: 'staff@inst.com', instituteId: 'inst-1', role: 'staff', db: dummyDb },
      });

      const res = await request(app).get('/v1/classes');
      expect(res.status).toBe(200);
      expect(Array.isArray(res.body.data)).toBe(true);
      expect(res.body.data[0].name).toBe('Class 11 - Science');
    });

    it('allows staff to create a class', async () => {
      const app = createTestApp({
        authContext: { userId: 'u1', email: 'staff@inst.com', instituteId: 'inst-1', role: 'staff', db: dummyDb },
      });

      const res = await request(app)
        .post('/v1/classes')
        .send({ name: 'Class 12 - Commerce', code: '12-COMM' });

      expect(res.status).toBe(201);
      expect(res.body.data.name).toBe('Class 12 - Commerce');
    });

    it('rejects duplicate class name with 409', async () => {
      const repo = createMockRepo({
        createCourse: async () => {
          throw new Error('uq_courses_institute_name unique constraint violated');
        },
      });
      const app = createTestApp({
        repo,
        authContext: { userId: 'u1', email: 'staff@inst.com', instituteId: 'inst-1', role: 'staff', db: dummyDb },
      });

      const res = await request(app)
        .post('/v1/classes')
        .send({ name: 'Class 11 - Science' });

      expect(res.status).toBe(409);
      expect(res.body.error.code).toBe('COURSE_NAME_CONFLICT');
    });

    it('creates a batch under an existing course', async () => {
      const app = createTestApp({
        authContext: { userId: 'u1', email: 'staff@inst.com', instituteId: 'inst-1', role: 'staff', db: dummyDb },
      });

      const res = await request(app)
        .post('/v1/batches')
        .send({
          name: 'Evening Batch B',
          courseId: validCourseId,
          academicYearId: validAcademicYearId,
          startTime: '14:00',
          endTime: '18:00',
          maxCapacity: 35,
        });

      expect(res.status).toBe(201);
      expect(res.body.data.name).toBe('Evening Batch B');
    });
  });

  describe('Admissions & Student Records API', () => {
    it('successfully admits a new student', async () => {
      const app = createTestApp({
        authContext: { userId: 'u1', email: 'staff@inst.com', instituteId: 'inst-1', role: 'staff', db: dummyDb },
      });

      const res = await request(app)
        .post('/v1/students/admit')
        .send({
          admissionNumber: 'ADM-2026-0002',
          firstName: 'Ananya',
          lastName: 'Deshmukh',
          phone: '9822001122',
          gender: 'female',
          guardianName: 'Rahul Deshmukh',
          guardianPhone: '9822001133',
        });

      expect(res.status).toBe(201);
      expect(res.body.data.student.admission_number).toBe('ADM-2026-0002');
      expect(res.body.data.student.first_name).toBe('Ananya');
    });

    it('rejects duplicate admission number with 409', async () => {
      const repo = createMockRepo({
        admitStudent: async () => {
          throw new Error('uq_students_institute_admission unique constraint violated');
        },
      });
      const app = createTestApp({
        repo,
        authContext: { userId: 'u1', email: 'staff@inst.com', instituteId: 'inst-1', role: 'staff', db: dummyDb },
      });

      const res = await request(app)
        .post('/v1/students/admit')
        .send({
          admissionNumber: 'ADM-2026-0001',
          firstName: 'Duplicate',
          lastName: 'Student',
        });

      expect(res.status).toBe(409);
      expect(res.body.error.code).toBe('ADMISSION_NUMBER_CONFLICT');
    });

    it('lists students with pagination metadata', async () => {
      const app = createTestApp({
        authContext: { userId: 'u1', email: 'staff@inst.com', instituteId: 'inst-1', role: 'staff', db: dummyDb },
      });

      const res = await request(app).get('/v1/students?page=1&limit=10');
      expect(res.status).toBe(200);
      expect(Array.isArray(res.body.data)).toBe(true);
      expect(res.body.pagination).toBeDefined();
      expect(res.body.pagination.total).toBe(1);
    });

    it('gets student details and active enrollments', async () => {
      const app = createTestApp({
        authContext: { userId: 'u1', email: 'staff@inst.com', instituteId: 'inst-1', role: 'staff', db: dummyDb },
      });

      const res = await request(app).get(`/v1/students/${validStudentId}`);
      expect(res.status).toBe(200);
      expect(res.body.data.id).toBe(validStudentId);
      expect(res.body.data.enrollments).toHaveLength(1);
      expect(res.body.data.enrollments[0].batch.name).toBe('Morning Batch A');
    });

    it('updates student profile details', async () => {
      const app = createTestApp({
        authContext: { userId: 'u1', email: 'staff@inst.com', instituteId: 'inst-1', role: 'staff', db: dummyDb },
      });

      const res = await request(app)
        .patch(`/v1/students/${validStudentId}`)
        .send({ phone: '9999888877' });

      expect(res.status).toBe(200);
      expect(res.body.data.phone).toBe('9999888877');
    });

    it('enrolls student in a batch and unenrolls', async () => {
      const app = createTestApp({
        authContext: { userId: 'u1', email: 'staff@inst.com', instituteId: 'inst-1', role: 'staff', db: dummyDb },
      });

      const enrollRes = await request(app)
        .post(`/v1/students/${validStudentId}/enroll`)
        .send({ batchId: validBatchId });

      expect(enrollRes.status).toBe(201);
      expect(enrollRes.body.data.id).toBe('e0000000-0000-4000-a000-000000000002');

      const unenrollRes = await request(app).delete(`/v1/students/${validStudentId}/enroll/${validBatchId}`);
      expect(unenrollRes.status).toBe(204);
    });

    it('returns formatted ID card data', async () => {
      const app = createTestApp({
        authContext: { userId: 'u1', email: 'staff@inst.com', instituteId: 'inst-1', role: 'staff', db: dummyDb },
      });

      const res = await request(app).get(`/v1/students/${validStudentId}/id-card`);
      expect(res.status).toBe(200);
      expect(res.body.data).toEqual({
        studentId: validStudentId,
        admissionNumber: 'ADM-2026-0001',
        rollNumber: '101',
        fullName: 'Aarav Patil',
        dateOfBirth: '2008-05-15',
        gender: 'male',
        bloodGroup: 'O+',
        phone: '9876543210',
        guardianName: 'Suresh Patil',
        guardianPhone: '9876543211',
        admissionDate: '2026-06-01',
        photoUrl: null,
        primaryBatchName: 'Morning Batch A',
      });
    });

    it('denies teachers and students from admitting new students (403)', async () => {
      const app = createTestApp({
        authContext: { userId: 'u2', email: 'teacher@inst.com', instituteId: 'inst-1', role: 'teacher', db: dummyDb },
      });

      const res = await request(app)
        .post('/v1/students/admit')
        .send({
          admissionNumber: 'ADM-2026-0099',
          firstName: 'Unauthorized',
          lastName: 'Student',
        });

      expect(res.status).toBe(403);
      expect(res.body.error.code).toBe('INSUFFICIENT_PERMISSIONS');
    });
  });
});
