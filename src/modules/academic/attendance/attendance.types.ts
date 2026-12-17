export interface AcademicAttendanceSession {
  id: string;
  institute_id: string;
  batch_id: string;
  lecture_id: string | null;
  attendance_date: string;
  attendance_type: 'daily' | 'lecture';
  status: 'draft' | 'finalized' | 'cancelled';
  marked_by: string;
  finalized_by: string | null;
  finalized_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface AcademicAttendanceRecord {
  id: string;
  institute_id: string;
  attendance_session_id: string;
  batch_assignment_id: string;
  status: 'present' | 'absent' | 'late' | 'excused';
  remarks: string | null;
  marked_by: string;
  marked_at: string;
  updated_at: string;
}

export interface AcademicAttendanceRosterEntry {
  batch_assignment_id: string;
  enrollment_id: string;
  student_id: string;
  student_code: string;
  first_name: string;
  last_name: string | null;
  photo_url: string | null;
  roll_number: string | null;
  attendance: Pick<AcademicAttendanceRecord, 'id' | 'status' | 'remarks' | 'marked_by' | 'marked_at' | 'updated_at'> | null;
}

export interface AcademicAttendanceEventsPage {
  events: Record<string, unknown>[];
  total: number;
}

export interface AcademicAttendanceListPage {
  sessions: Record<string, unknown>[];
  total: number;
}
