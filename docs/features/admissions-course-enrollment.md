# Milestone 02 — BE-03 / BE-10: Admissions & Course Enrollment

**Tasks:** STU-30 (BE-03), BE-10 (Complete Admission API Contract)
**Status:** Implemented locally

## Contract

Authenticated, subscription-gated institute members use:

- `POST /v1/institutes/:instituteId/admissions` — atomically create or reuse a student profile, create one course enrollment and fee agreement, create the applicable installment schedule, optionally assign an initial batch, and convert the selected enquiry.
- `GET /v1/institutes/:instituteId/enrollments` — deterministic, tenant- and branch-authorized enrollment queries with student, course, branch, session and lifecycle filters, hydrated in batch with `course`, `branch`, `session`, `current_batch_assignment` (with nested `batch`), and `batch_assignments` history.
- `GET /v1/institutes/:instituteId/enrollments/:enrollmentId` — enrollment detail with `fee_agreement_id`, `fee_agreement`, `installments`, hydrated `course`/`branch`/`session`, `current_batch_assignment`, and historical `batch_assignments`.

### BE-10 Unified Registration & Initial Payment Integration

- `student` payload on `POST /v1/institutes/:instituteId/admissions` reuses the `students` profile validation rules (`profiles.schema.ts`): `first_name`, `last_name`, `date_of_birth`, `gender`, `email`, `phone`, `photo_url`, `blood_group`, `address`, `city`, `state`, `postal_code`, `notes`, `notification_preferences`, `guardian_details` (max 10, at most one `is_primary`), and `education_details` (`school_name`, `board`, `qualification`, `passing_year`, `percentage`).
- Direct admission requires `student` with non-empty `first_name`; enquiry conversion (`enquiry_id`) and existing-profile admission (`student_id`) allow `student` to supply only missing fields (with `first_name` optional) and complete blank/null profile attributes without overwriting existing student data or enquiry history.
- Admission response returns `{ enrollment, student_id, student, fee_agreement_id, fee_agreement, installments, batch_assignment, replayed }` consistently on both initial creation (`replayed: false`) and idempotent replay (`replayed: true`), enabling immediate independent initial payment collection (`POST /v1/institutes/:instituteId/fee-agreements/:agreementId/payments`) and receipt retrieval (`GET /v1/institutes/:instituteId/payments/:paymentId/receipt` or `GET /v1/institutes/:instituteId/receipts/:receiptId`) with separate idempotency keys.

## Resolved decisions

- Active duplicate prevention blocks overlapping active/on-hold enrollments for the same student, course and branch when session IDs match; a null session conflicts with any active enrollment in that course and branch. Completed/cancelled history supports readmission. Duplicate student checks align with `create_student_profile` (normalized `first_name`, optional `last_name`, `date_of_birth`, and `phone` or `email`).
- Effective fee is the branch override when present, otherwise the course base fee. Discount, scholarship and additional charges are calculated using two-decimal arithmetic and snapshotted into the agreement. When no schedule is supplied, a positive agreement receives one full-payment installment due on the admission date; zero-fee agreements accept `null` or `[]` and reject non-empty schedules.
- Initial batch assignment requires an active/upcoming batch with matching course, branch, and compatible session (`BATCH_SESSION_MISMATCH` if batch specifies a different session). Capacity and overlapping roll numbers are checked across overlapping effective periods (`end_date is null or end_date >= start_date`) while the batch row is locked. Batch assignment remains optional.
- Idempotent retries return the full admission payload (`enrollment`, `student_id`, `student`, `fee_agreement_id`, `fee_agreement`, `installments`, `batch_assignment`, `replayed: true`) and never recreate records. Incompatible key reuse (including mismatched `session_id`) returns `409 IDEMPOTENCY_KEY_REUSE`.
- Enquiry conversion preserves existing enquiry metadata and first `converted_at` timestamp across partial course conversions and enforces branch access on the referenced enquiry.

Admission never requires a payment, initial batch assignment or Student Portal activation.

## Verification

Migration `20261216170000_complete_admission_api_contract.sql` applied locally, catalog security checks (`milestone_01_security.sql`) pass, and unit + live local Supabase integration tests (`tests/student-admissions.unit.test.ts`, `tests/student-admissions.integration.test.ts`), typecheck, lint and build pass. No remote migration was applied.
