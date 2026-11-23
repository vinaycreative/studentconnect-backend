import type { SupabaseClient } from '@supabase/supabase-js';
import type {
  AdmitStudentInput,
  CreateBatchInput,
  CreateCourseInput,
  ListStudentsQuery,
  UpdateStudentInput,
} from './students.schema.js';

export interface CourseRecord {
  id: string;
  institute_id: string;
  branch_id: string | null;
  name: string;
  code: string | null;
  description: string | null;
  status: string;
  created_at: string;
  updated_at: string;
}

export interface BatchRecord {
  id: string;
  institute_id: string;
  branch_id: string | null;
  course_id: string;
  academic_year_id: string;
  name: string;
  code: string | null;
  start_time: string | null;
  end_time: string | null;
  max_capacity: number;
  status: string;
  created_at: string;
  updated_at: string;
}

export interface StudentRecord {
  id: string;
  institute_id: string;
  branch_id: string | null;
  user_id: string | null;
  admission_number: string;
  roll_number: string | null;
  first_name: string;
  last_name: string;
  email: string | null;
  phone: string | null;
  date_of_birth: string | null;
  gender: string | null;
  blood_group: string | null;
  address: Record<string, unknown>;
  guardian_name: string | null;
  guardian_relation: string | null;
  guardian_phone: string | null;
  guardian_email: string | null;
  admission_date: string;
  status: string;
  photo_url: string | null;
  created_at: string;
  updated_at: string;
}

export interface EnrollmentRecord {
  id: string;
  institute_id: string;
  student_id: string;
  batch_id: string;
  enrolled_at: string;
  status: string;
  created_at: string;
  batch?: BatchRecord;
}

export function createStudentsRepository(db: SupabaseClient) {
  return {
    async listCourses(instituteId: string, branchId?: string): Promise<CourseRecord[]> {
      let query = db
        .from('courses')
        .select('*')
        .eq('institute_id', instituteId)
        .order('name', { ascending: true });

      if (branchId) query = query.eq('branch_id', branchId);
      const { data, error } = await query;
      if (error) throw error;
      return (data ?? []) as CourseRecord[];
    },

    async createCourse(instituteId: string, input: CreateCourseInput): Promise<CourseRecord> {
      const { data, error } = await db
        .from('courses')
        .insert({
          institute_id: instituteId,
          branch_id: input.branchId ?? null,
          name: input.name,
          code: input.code ?? null,
          description: input.description ?? null,
          status: 'active',
        })
        .select('*')
        .single();

      if (error) throw error;
      return data as CourseRecord;
    },

    async getCourseById(instituteId: string, id: string): Promise<CourseRecord | null> {
      const { data, error } = await db
        .from('courses')
        .select('*')
        .eq('institute_id', instituteId)
        .eq('id', id)
        .maybeSingle();

      if (error) throw error;
      return (data as CourseRecord) ?? null;
    },

    async listBatches(
      instituteId: string,
      filters: { courseId?: string; academicYearId?: string; branchId?: string },
    ): Promise<BatchRecord[]> {
      let query = db
        .from('batches')
        .select('*')
        .eq('institute_id', instituteId)
        .order('name', { ascending: true });

      if (filters.courseId) query = query.eq('course_id', filters.courseId);
      if (filters.academicYearId) query = query.eq('academic_year_id', filters.academicYearId);
      if (filters.branchId) query = query.eq('branch_id', filters.branchId);

      const { data, error } = await query;
      if (error) throw error;
      return (data ?? []) as BatchRecord[];
    },

    async createBatch(instituteId: string, input: CreateBatchInput): Promise<BatchRecord> {
      const { data, error } = await db
        .from('batches')
        .insert({
          institute_id: instituteId,
          course_id: input.courseId,
          academic_year_id: input.academicYearId,
          branch_id: input.branchId ?? null,
          name: input.name,
          code: input.code ?? null,
          start_time: input.startTime ?? null,
          end_time: input.endTime ?? null,
          max_capacity: input.maxCapacity,
          status: 'active',
        })
        .select('*')
        .single();

      if (error) throw error;
      return data as BatchRecord;
    },

    async getBatchById(instituteId: string, id: string): Promise<BatchRecord | null> {
      const { data, error } = await db
        .from('batches')
        .select('*')
        .eq('institute_id', instituteId)
        .eq('id', id)
        .maybeSingle();

      if (error) throw error;
      return (data as BatchRecord) ?? null;
    },

    async admitStudent(instituteId: string, input: AdmitStudentInput): Promise<StudentRecord> {
      const { data, error } = await db
        .from('students')
        .insert({
          institute_id: instituteId,
          branch_id: input.branchId ?? null,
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
          admission_date: input.admissionDate ?? new Date().toISOString().slice(0, 10),
          status: 'active',
        })
        .select('*')
        .single();

      if (error) throw error;
      return data as StudentRecord;
    },

    async enrollInBatch(
      instituteId: string,
      studentId: string,
      batchId: string,
    ): Promise<EnrollmentRecord> {
      const { data, error } = await db
        .from('batch_enrollments')
        .insert({
          institute_id: instituteId,
          student_id: studentId,
          batch_id: batchId,
          status: 'active',
        })
        .select('*')
        .single();

      if (error) throw error;
      return data as EnrollmentRecord;
    },

    async unenrollFromBatch(instituteId: string, studentId: string, batchId: string): Promise<void> {
      const { error } = await db
        .from('batch_enrollments')
        .delete()
        .eq('institute_id', instituteId)
        .eq('student_id', studentId)
        .eq('batch_id', batchId);

      if (error) throw error;
    },

    async listStudents(
      instituteId: string,
      query: ListStudentsQuery,
    ): Promise<{ students: StudentRecord[]; total: number }> {
      const offset = (query.page - 1) * query.limit;

      let baseQuery = db
        .from('students')
        .select('*', { count: 'exact' })
        .eq('institute_id', instituteId);

      if (query.branchId) baseQuery = baseQuery.eq('branch_id', query.branchId);
      if (query.status) baseQuery = baseQuery.eq('status', query.status);
      if (query.search) {
        baseQuery = baseQuery.or(
          `first_name.ilike.%${query.search}%,last_name.ilike.%${query.search}%,admission_number.ilike.%${query.search}%`,
        );
      }

      const { data, error, count } = await baseQuery
        .order('created_at', { ascending: false })
        .range(offset, offset + query.limit - 1);

      if (error) throw error;

      return {
        students: (data ?? []) as StudentRecord[],
        total: count ?? 0,
      };
    },

    async getStudentById(instituteId: string, id: string): Promise<StudentRecord | null> {
      const { data, error } = await db
        .from('students')
        .select('*')
        .eq('institute_id', instituteId)
        .eq('id', id)
        .maybeSingle();

      if (error) throw error;
      return (data as StudentRecord) ?? null;
    },

    async updateStudent(
      instituteId: string,
      id: string,
      input: UpdateStudentInput,
    ): Promise<StudentRecord> {
      const updates: Record<string, unknown> = {
        updated_at: new Date().toISOString(),
      };
      if (input.firstName !== undefined) updates.first_name = input.firstName;
      if (input.lastName !== undefined) updates.last_name = input.lastName;
      if (input.rollNumber !== undefined) updates.roll_number = input.rollNumber;
      if (input.email !== undefined) updates.email = input.email;
      if (input.phone !== undefined) updates.phone = input.phone;
      if (input.dateOfBirth !== undefined) updates.date_of_birth = input.dateOfBirth;
      if (input.gender !== undefined) updates.gender = input.gender;
      if (input.bloodGroup !== undefined) updates.blood_group = input.bloodGroup;
      if (input.address !== undefined) updates.address = input.address;
      if (input.guardianName !== undefined) updates.guardian_name = input.guardianName;
      if (input.guardianRelation !== undefined) updates.guardian_relation = input.guardianRelation;
      if (input.guardianPhone !== undefined) updates.guardian_phone = input.guardianPhone;
      if (input.guardianEmail !== undefined) updates.guardian_email = input.guardianEmail;
      if (input.status !== undefined) updates.status = input.status;

      const { data, error } = await db
        .from('students')
        .update(updates)
        .eq('institute_id', instituteId)
        .eq('id', id)
        .select('*')
        .single();

      if (error) throw error;
      return data as StudentRecord;
    },

    async getStudentEnrollments(instituteId: string, studentId: string): Promise<EnrollmentRecord[]> {
      const { data, error } = await db
        .from('batch_enrollments')
        .select('*, batch:batches(*)')
        .eq('institute_id', instituteId)
        .eq('student_id', studentId)
        .eq('status', 'active');

      if (error) throw error;
      return (data ?? []) as EnrollmentRecord[];
    },
  };
}

export type StudentsRepository = ReturnType<typeof createStudentsRepository>;
