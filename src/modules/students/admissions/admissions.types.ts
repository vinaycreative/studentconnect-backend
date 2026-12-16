export interface EnrollmentSummary {
  id: string;
  institute_id: string;
  student_id: string;
  course_id: string;
  branch_id: string;
  session_id: string | null;
  enquiry_id: string | null;
  enrollment_code: string;
  admission_date: string;
  start_date: string | null;
  expected_end_date: string | null;
  completed_at: string | null;
  cancelled_at: string | null;
  cancellation_reason: string | null;
  status: string;
  notes: string | null;
  admitted_by: string;
  idempotency_key: string;
  created_at: string;
  updated_at: string;
  fee_agreement_id?: string | null;
  fee_agreement?: unknown;
  installments?: unknown[];
  batch_assignments?: unknown[];
}

export interface AdmissionResult {
  enrollment: EnrollmentSummary;
  student_id: string;
  student: unknown;
  fee_agreement_id: string;
  fee_agreement: unknown;
  installments: unknown[];
  batch_assignment: unknown | null;
  replayed: boolean;
}
