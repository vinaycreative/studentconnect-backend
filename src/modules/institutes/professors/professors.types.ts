import type {
  EmployeeStatus,
  EmploymentType,
  InstituteProfessor,
  ProfessorStatus,
} from '../institutes.types.js';
import type { StaffMemberSummary } from '../staff-member.helper.js';

export interface LinkedEmployeeSummary {
  id: string;
  employee_code: string;
  designation: string;
  employment_type: EmploymentType;
  joining_date: string | null;
  leaving_date: string | null;
  status: EmployeeStatus;
}

export interface InstituteProfessorDetail extends InstituteProfessor {
  status: ProfessorStatus;
  member: StaffMemberSummary;
  employee_profile: LinkedEmployeeSummary | null;
}

export interface PaginatedProfessors {
  professors: InstituteProfessorDetail[];
  pagination: {
    total: number;
    limit: number;
    offset: number;
  };
}

