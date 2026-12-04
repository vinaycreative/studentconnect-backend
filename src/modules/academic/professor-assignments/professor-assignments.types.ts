import type { AcademicBatchStatus } from '../batches/batches.types.js';
import type { AcademicSubjectStatus } from '../subjects/subjects.types.js';

export type ProfessorAssignmentStatus = 'active' | 'inactive' | 'completed' | 'cancelled';

export interface AcademicProfessorSummary {
  id: string;
  professor_code: string;
  member_id: string;
  first_name: string;
  last_name: string | null;
  status: 'active' | 'inactive' | 'archived';
}

export interface ProfessorSubjectItem {
  subject_id: string;
  code: string;
  name: string;
  description: string | null;
  status: AcademicSubjectStatus;
}

export interface ProfessorSubjectMapping {
  institute_id: string;
  professor_id: string;
  subject_id: string;
  professor: AcademicProfessorSummary | null;
  subject: {
    id: string;
    code: string;
    name: string;
    description: string | null;
    status: AcademicSubjectStatus;
  };
}

export interface PaginatedProfessorSubjects {
  professor_subjects: ProfessorSubjectMapping[];
  pagination: {
    total: number;
    limit: number;
    offset: number;
  };
}

export interface AssignmentBatchSummary {
  id: string;
  branch_id: string;
  course_id: string;
  code: string;
  name: string;
  status: AcademicBatchStatus;
}

export interface AssignmentSubjectSummary {
  id: string;
  code: string;
  name: string;
  status: AcademicSubjectStatus;
}

export interface ProfessorBatchAssignment {
  id: string;
  institute_id: string;
  professor_id: string;
  batch_id: string;
  subject_id: string | null;
  start_date: string;
  end_date: string | null;
  status: ProfessorAssignmentStatus;
  created_at: string;
  updated_at: string;
  professor: AcademicProfessorSummary | null;
  batch: AssignmentBatchSummary;
  subject: AssignmentSubjectSummary | null;
}

export interface PaginatedProfessorBatchAssignments {
  assignments: ProfessorBatchAssignment[];
  pagination: {
    total: number;
    limit: number;
    offset: number;
  };
}
