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

export interface ReceptionDailyAttendanceResult {
  outcome: 'marked' | 'already_marked' | 'skipped';
  reason: 'no_effective_batch' | 'multiple_effective_batches' | 'finalized_session' |
    'session_not_draft' | 'existing_manual_marks' | null;
  attendance_date: string;
  batch_id: string | null;
  attendance_session_id: string | null;
  marked_count: number;
  unchanged_count: number;
}

export interface ReceptionCheckInResult {
  visit: InstituteAttendanceVisit;
  student: InstituteAttendanceVisitResult['student'];
  branch: InstituteAttendanceVisitResult['branch'];
  daily_attendance: ReceptionDailyAttendanceResult;
}

export interface InstituteAttendanceScanResult {
  outcome: 'recorded' | 'already_recorded' | 'lecture_selection_required' | 'enrollment_selection_required' |
    'attendance_window_restricted' | 'no_applicable_lecture' | 'fee_approval_required' | 'attendance_finalized' | 'attendance_denied';
  reception?: { outcome: 'checked_in' | 'existing_visit_reused'; visit_created: boolean };
  visit?: InstituteAttendanceVisit;
  student?: InstituteAttendanceVisitResult['student'];
  branch?: InstituteAttendanceVisitResult['branch'];
  lecture?: Record<string, unknown>;
  lecture_candidates?: Array<Record<string, unknown>>;
  enrollment_candidates?: Array<Record<string, unknown>>;
  fee_eligibility?: {
    eligibility: 'clear' | 'overdue'; fee_agreement_id: string | null; currency: string | null;
    overdue_amount: string | number; installments: Array<Record<string, unknown>>; evaluated_on: string;
  };
  attendance?: { recorded: boolean; session_id?: string; record_id?: string; status?: string };
  daily_attendance?: Record<string, unknown>;
  approval_request?: { required: true; visit_id: string; lecture_id: string; enrollment_id: string };
  approval?: { decision: 'approved' | 'denied'; reason: string; event_id?: string } | null;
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
