export type AcademicBatchStatus = 'upcoming' | 'active' | 'completed' | 'cancelled' | 'archived';

export interface BatchBranchSummary {
  id: string;
  code: string;
  name: string;
  status: 'active' | 'inactive' | 'archived';
}

export interface BatchCourseSummary {
  id: string;
  code: string;
  name: string;
  status: 'active' | 'inactive' | 'archived';
}

export interface BatchSessionSummary {
  id: string;
  name: string;
  start_date: string;
  end_date: string;
  status: 'upcoming' | 'active' | 'completed' | 'archived';
}

export interface AcademicBatch {
  id: string;
  institute_id: string;
  branch_id: string;
  course_id: string;
  session_id: string | null;
  code: string;
  name: string;
  description: string | null;
  capacity: number | null;
  start_date: string | null;
  end_date: string | null;
  status: AcademicBatchStatus;
  created_at: string;
  updated_at: string;
  branch: BatchBranchSummary;
  course: BatchCourseSummary;
  session: BatchSessionSummary | null;
}

export interface PaginatedAcademicBatches {
  batches: AcademicBatch[];
  pagination: {
    total: number;
    limit: number;
    offset: number;
  };
}
