export type AdmissionDraftEntryType = 'direct' | 'enquiry' | 'existing_student';
export type AdmissionDraftStatus = 'draft' | 'completed' | 'discarded';

export interface AdmissionDraftRecord {
  id: string;
  institute_id: string;
  branch_id: string | null;
  entry_type: AdmissionDraftEntryType;
  enquiry_id: string | null;
  student_id: string | null;
  course_id: string | null;
  session_id: string | null;
  batch_id: string | null;
  admission_date: string | null;
  start_date: string | null;
  expected_end_date: string | null;
  roll_number: string | null;
  notes: string | null;
  student_payload: Record<string, unknown>;
  fee_payload: Record<string, unknown>;
  intended_payment_payload: Record<string, unknown>;
  observed_base_amount: number | string | null;
  current_step: number;
  status: AdmissionDraftStatus;
  revision: number;
  idempotency_key: string | null;
  completed_enrollment_id: string | null;
  completed_student_id: string | null;
  completed_fee_agreement_id: string | null;
  completion_idempotency_key: string | null;
  completed_by: string | null;
  completed_at: string | null;
  discarded_by: string | null;
  discarded_at: string | null;
  discard_reason: string | null;
  created_by: string;
  updated_by: string;
  created_at: string;
  updated_at: string;
}

export interface AdmissionDraftLiveStatus {
  current_base_amount: string | null;
  observed_base_amount: string | null;
  price_changed: boolean;
  course_active: boolean | null;
  branch_active: boolean | null;
  batch_assignable: boolean | null;
}

export interface HydratedAdmissionDraft extends AdmissionDraftRecord {
  branch?: Record<string, unknown> | null;
  course?: Record<string, unknown> | null;
  session?: Record<string, unknown> | null;
  batch?: Record<string, unknown> | null;
  student?: Record<string, unknown> | null;
  enquiry?: Record<string, unknown> | null;
  live_status?: AdmissionDraftLiveStatus;
}
