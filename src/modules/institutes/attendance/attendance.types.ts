export type InstituteAttendanceVisitStatus = 'open' | 'closed' | 'voided';
export type InstituteAttendanceVisitSource = 'card_scan' | 'manual';
export type InstituteAttendanceVisitEventType = 'checked_in' | 'checked_out' | 'manually_recorded' | 'corrected' | 'voided';

export interface InstituteAttendanceVisit {
  id: string;
  institute_id: string;
  branch_id: string;
  student_id: string;
  attendance_date: string;
  checked_in_at: string;
  checked_out_at: string | null;
  status: InstituteAttendanceVisitStatus;
  source: InstituteAttendanceVisitSource;
  checked_in_by: string;
  checked_out_by: string | null;
  voided_at: string | null;
  voided_by: string | null;
  void_reason: string | null;
  created_at: string;
  updated_at: string;
}

export interface InstituteAttendanceVisitResult {
  visit: InstituteAttendanceVisit;
  student: { id: string; student_code: string; name: string; photo_url: string | null };
  branch: { id: string; code: string; name: string };
}

export interface PaginatedInstituteAttendanceVisits {
  visits: InstituteAttendanceVisitResult[];
  total: number;
}

export interface InstituteAttendanceVisitEvent {
  id: string;
  institute_id: string;
  visit_id: string;
  actor_member_id: string;
  event_type: InstituteAttendanceVisitEventType;
  reason: string | null;
  before_state: Record<string, unknown>;
  after_state: Record<string, unknown>;
  created_at: string;
}
