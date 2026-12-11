import type {
  EmployeeStatus,
  EmploymentType,
  InstituteEmployee,
  ProfessorStatus,
} from '../institutes.types.js';
import type { StaffMemberSummary } from '../staff-member.helper.js';

export interface LinkedProfessorSummary {
  id: string;
  professor_code: string;
  qualifications: string | null;
  teaching_experience_months: number | null;
  status: ProfessorStatus;
}

export interface InstituteEmployeeDetail extends InstituteEmployee {
  employment_type: EmploymentType;
  status: EmployeeStatus;
  member: StaffMemberSummary;
  professor_profile: LinkedProfessorSummary | null;
}

export interface PaginatedEmployees {
  employees: InstituteEmployeeDetail[];
  pagination: {
    total: number;
    limit: number;
    offset: number;
  };
}

