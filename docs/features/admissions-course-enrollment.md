# Milestone 02 — BE-03: Admissions & Course Enrollment

**Task:** STU-30
**Status:** Implemented locally

## Contract

Authenticated, subscription-gated institute members use:

- `POST /v1/institutes/:instituteId/admissions` — atomically create or reuse a student profile, create one course enrollment and fee agreement, create the applicable installment schedule, optionally assign an initial batch, and convert the selected enquiry.
- `GET /v1/institutes/:instituteId/enrollments` — deterministic, tenant- and branch-authorized enrollment queries with student, course, branch, session and lifecycle filters.
- `GET /v1/institutes/:instituteId/enrollments/:enrollmentId` — enrollment detail with its fee agreement, installments and historical batch assignments.

Admission requires an `idempotency_key`. Direct admission requires `student`; profile reuse uses `student_id`. Enquiry conversion may be partial: one request admits one interested course, and the enquiry is marked converted after the first successful admission while its other interests remain available for later admissions.

## Resolved decisions

- Active duplicate prevention blocks overlapping active/on-hold enrollments for the same student, course and branch when session IDs match; a null session conflicts with any active enrollment in that course and branch. Completed/cancelled history supports readmission.
- Effective fee is the branch override when present, otherwise the course base fee. Discount, scholarship and additional charges are calculated using two-decimal decimal arithmetic and snapshotted into the agreement. When no schedule is supplied, a positive agreement receives one full-payment installment due on the admission date; zero-fee agreements receive none.
- Initial batch assignment requires an active/upcoming batch with matching course and branch. Capacity and overlapping roll numbers are checked while the batch row is locked. Batch assignment remains optional.
- Idempotent retries return the original enrollment and never recreate the student, agreement, installments, batch assignment or enquiry conversion.

Admission never requires a payment, initial batch assignment or Student Portal activation. Batch transfers, enrollment lifecycle management and broader finance operations remain BE-04/BE-05 scope.

## Verification

Local Supabase migration replay, generated database types, typecheck and focused admission contract tests pass. Database replay verifies the tables, RLS policies, permissions and transactional RPC are installable; deeper authenticated concurrency/E2E verification remains the next local test pass.
