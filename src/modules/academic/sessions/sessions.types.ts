export type AcademicSessionStatus = 'upcoming' | 'active' | 'completed' | 'archived';

export interface AcademicSession {
  id: string;
  institute_id: string;
  name: string;
  start_date: string;
  end_date: string;
  status: AcademicSessionStatus;
  created_at: string;
  updated_at: string;
}

export interface PaginatedAcademicSessions {
  sessions: AcademicSession[];
  pagination: {
    total: number;
    limit: number;
    offset: number;
  };
}
