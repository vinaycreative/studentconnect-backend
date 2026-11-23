import { AppError } from '../../shared/errors.js';
import type { StudentsRepository } from './students.repository.js';
import type {
  AdmitStudentInput,
  CreateBatchInput,
  CreateCourseInput,
  ListStudentsQuery,
  UpdateStudentInput,
} from './students.schema.js';

export function createStudentsService(repo: StudentsRepository) {
  return {
    async listCourses(instituteId: string, branchId?: string) {
      return repo.listCourses(instituteId, branchId);
    },

    async createCourse(instituteId: string, input: CreateCourseInput) {
      try {
        return await repo.createCourse(instituteId, input);
      } catch (err: unknown) {
        const message = err instanceof Error ? err.message : String(err);
        if (message.includes('uq_courses_institute_name') || message.includes('unique constraint')) {
          throw new AppError(409, 'COURSE_NAME_CONFLICT', `Course with name '${input.name}' already exists`);
        }
        throw new AppError(500, 'COURSE_CREATION_FAILED', `Failed to create course: ${message}`);
      }
    },

    async getCourse(instituteId: string, courseId: string) {
      const course = await repo.getCourseById(instituteId, courseId);
      if (!course) {
        throw new AppError(404, 'COURSE_NOT_FOUND', 'Course not found');
      }
      return course;
    },

    async listBatches(
      instituteId: string,
      filters: { courseId?: string; academicYearId?: string; branchId?: string },
    ) {
      return repo.listBatches(instituteId, filters);
    },

    async createBatch(instituteId: string, input: CreateBatchInput) {
      // Validate that course exists
      const course = await repo.getCourseById(instituteId, input.courseId);
      if (!course) {
        throw new AppError(404, 'COURSE_NOT_FOUND', 'Specified course does not exist');
      }

      try {
        return await repo.createBatch(instituteId, input);
      } catch (err: unknown) {
        const message = err instanceof Error ? err.message : String(err);
        if (message.includes('uq_batches_institute_course_name') || message.includes('unique constraint')) {
          throw new AppError(409, 'BATCH_NAME_CONFLICT', `Batch with name '${input.name}' already exists for this course`);
        }
        throw new AppError(500, 'BATCH_CREATION_FAILED', `Failed to create batch: ${message}`);
      }
    },

    async getBatch(instituteId: string, batchId: string) {
      const batch = await repo.getBatchById(instituteId, batchId);
      if (!batch) {
        throw new AppError(404, 'BATCH_NOT_FOUND', 'Batch not found');
      }
      return batch;
    },

    async admitStudent(instituteId: string, input: AdmitStudentInput) {
      // If initial batch specified, verify it exists first
      if (input.initialBatchId) {
        const batch = await repo.getBatchById(instituteId, input.initialBatchId);
        if (!batch) {
          throw new AppError(404, 'BATCH_NOT_FOUND', 'Initial batch specified does not exist');
        }
      }

      let student;
      try {
        student = await repo.admitStudent(instituteId, input);
      } catch (err: unknown) {
        const message = err instanceof Error ? err.message : String(err);
        if (message.includes('uq_students_institute_admission') || message.includes('unique constraint')) {
          throw new AppError(
            409,
            'ADMISSION_NUMBER_CONFLICT',
            `Admission number '${input.admissionNumber}' already exists for this institute`,
          );
        }
        throw new AppError(500, 'ADMISSION_FAILED', `Failed to admit student: ${message}`);
      }

      let enrollment;
      if (input.initialBatchId) {
        try {
          enrollment = await repo.enrollInBatch(instituteId, student.id, input.initialBatchId);
        } catch (err: unknown) {
          // Non-fatal enrollment failure logged, student is already admitted
          const message = err instanceof Error ? err.message : String(err);
          throw new AppError(500, 'INITIAL_ENROLLMENT_FAILED', `Student admitted but initial enrollment failed: ${message}`);
        }
      }

      return { student, enrollment };
    },

    async listStudents(instituteId: string, query: ListStudentsQuery) {
      const { students, total } = await repo.listStudents(instituteId, query);
      return {
        students,
        pagination: {
          page: query.page,
          limit: query.limit,
          total,
          totalPages: Math.ceil(total / query.limit),
        },
      };
    },

    async getStudent(instituteId: string, studentId: string) {
      const student = await repo.getStudentById(instituteId, studentId);
      if (!student) {
        throw new AppError(404, 'STUDENT_NOT_FOUND', 'Student record not found');
      }
      const enrollments = await repo.getStudentEnrollments(instituteId, studentId);
      return { ...student, enrollments };
    },

    async updateStudent(instituteId: string, studentId: string, input: UpdateStudentInput) {
      const existing = await repo.getStudentById(instituteId, studentId);
      if (!existing) {
        throw new AppError(404, 'STUDENT_NOT_FOUND', 'Student record not found');
      }
      return repo.updateStudent(instituteId, studentId, input);
    },

    async enrollStudent(instituteId: string, studentId: string, batchId: string) {
      const student = await repo.getStudentById(instituteId, studentId);
      if (!student) {
        throw new AppError(404, 'STUDENT_NOT_FOUND', 'Student record not found');
      }
      const batch = await repo.getBatchById(instituteId, batchId);
      if (!batch) {
        throw new AppError(404, 'BATCH_NOT_FOUND', 'Batch not found');
      }

      try {
        return await repo.enrollInBatch(instituteId, studentId, batchId);
      } catch (err: unknown) {
        const message = err instanceof Error ? err.message : String(err);
        if (message.includes('uq_student_batch') || message.includes('unique constraint')) {
          throw new AppError(409, 'ALREADY_ENROLLED', 'Student is already enrolled in this batch');
        }
        throw new AppError(500, 'ENROLLMENT_FAILED', `Failed to enroll student: ${message}`);
      }
    },

    async unenrollStudent(instituteId: string, studentId: string, batchId: string) {
      await repo.unenrollFromBatch(instituteId, studentId, batchId);
    },

    async getIdCardData(instituteId: string, studentId: string) {
      const student = await this.getStudent(instituteId, studentId);
      const primaryEnrollment = student.enrollments[0];

      return {
        studentId: student.id,
        admissionNumber: student.admission_number,
        rollNumber: student.roll_number,
        fullName: `${student.first_name} ${student.last_name}`,
        dateOfBirth: student.date_of_birth,
        gender: student.gender,
        bloodGroup: student.blood_group,
        phone: student.phone,
        guardianName: student.guardian_name,
        guardianPhone: student.guardian_phone,
        admissionDate: student.admission_date,
        photoUrl: student.photo_url,
        primaryBatchName: primaryEnrollment?.batch?.name ?? null,
      };
    },
  };
}

export type StudentsService = ReturnType<typeof createStudentsService>;
