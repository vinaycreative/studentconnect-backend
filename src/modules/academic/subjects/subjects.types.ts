export type AcademicSubjectStatus = 'active' | 'inactive' | 'archived';

export interface AcademicSubject {
  id: string;
  institute_id: string;
  code: string;
  name: string;
  description: string | null;
  status: AcademicSubjectStatus;
  created_at: string;
  updated_at: string;
}

export interface PaginatedAcademicSubjects {
  subjects: AcademicSubject[];
  pagination: {
    total: number;
    limit: number;
    offset: number;
  };
}
