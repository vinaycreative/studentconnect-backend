export type CourseStatus = 'active' | 'inactive' | 'archived';
export type CourseDurationUnit = 'days' | 'weeks' | 'months' | 'years';
export type CourseBranchAvailabilityType = 'all' | 'selected';

export interface CourseBranchPricing {
  branch_id: string;
  fee_override: string | null;
  effective_fee: string;
  is_fee_overridden: boolean;
}

export interface CourseBranchAvailability extends CourseBranchPricing {
  branch_code: string;
  branch_name: string;
  is_default: boolean;
  branch_status: 'active' | 'inactive' | 'archived';
}

export interface CourseSubjectItem {
  subject_id: string;
  code: string;
  name: string;
  description: string | null;
  status: 'active' | 'inactive' | 'archived';
  sort_order: number;
}

export interface AcademicCourse {
  id: string;
  institute_id: string;
  code: string;
  name: string;
  description: string | null;
  duration_value: number | null;
  duration_unit: CourseDurationUnit | null;
  base_fee: string;
  branch_availability_type: CourseBranchAvailabilityType;
  status: CourseStatus;
  created_at: string;
  updated_at: string;
  branch_pricing?: CourseBranchPricing;
}

export interface AcademicCourseDetail extends AcademicCourse {
  branches: CourseBranchAvailability[];
  subjects: CourseSubjectItem[];
}

export interface CourseBranchesResponse {
  course_id: string;
  branch_availability_type: CourseBranchAvailabilityType;
  base_fee: string;
  branches: CourseBranchAvailability[];
}

export interface PaginatedAcademicCourses {
  courses: AcademicCourse[];
  pagination: {
    total: number;
    limit: number;
    offset: number;
  };
}
