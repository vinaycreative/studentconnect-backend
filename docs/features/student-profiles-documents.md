# Milestone 02 — BE-02: Student Profiles & Guardian Information

**Task:** STU-29  
**Status:** Implemented locally

## Contract

Authenticated, subscription-gated institute CRM members use:

- `GET /v1/institutes/:instituteId/students` — deterministic search, status/contact filters and offset pagination.
- `GET /v1/institutes/:instituteId/students/:studentId` — profile detail.
- `GET /v1/institutes/:instituteId/students/:studentId/overview` — permission- and branch-scoped profile overview combining `student`, `enrollment_summary`, consolidated `financial_summary` (`total_original_fee`, `total_discount_amount`, `total_scholarship_amount`, `total_additional_charges`, `total_agreed_fee`, `total_adjustment_net`, `total_effective_fee`, `total_paid_amount`, `total_refunded_amount`, `total_outstanding_balance`, `total_overdue_amount`, `total_unallocated_credit`, `next_due_date` — `null` if `fees.enabled` is false or `student.fees.read`/`manage` is absent), `document_summary`, and linked `enquiries` conversion history (`null` when the section permission is absent).
- `POST /v1/institutes/:instituteId/students` and `PATCH .../:studentId` — profile lifecycle management.
- `POST /v1/institutes/:instituteId/students/import` — bounded bulk JSON import (up to 1,000 validated rows).
- `GET /v1/institutes/:instituteId/students/export` — CSV export of the authorized profile list.
- `GET .../:studentId/documents`, `POST .../:studentId/documents`, and `PATCH .../:studentId/documents/:documentId` — private document metadata (list hydrates linked `shared_files` `file` metadata in a batched lookup), upload references and verification/rejection. Note: `shared_files` and `student_documents` store private metadata and storage key references only; an object-storage upload/download adapter and signed URL issuance remain unimplemented.

Responses use the existing `{ data }` and `{ data, pagination }` contracts. Profile and document permissions are separate (`student.profiles.*`, `student.documents.*`). Existing institute authentication, subscription enforcement, tenant RLS and role initialization are reused.

## Data and invariants

- `students` uses the approved institute-level identity, `STU-XXXXXXXX` generated code, optional `auth_id`, guardian array, education object and notification object.
- Student contact data is not globally unique. A likely duplicate is rejected only when active profiles match normalized name, date of birth and an email or phone; shared guardian contacts do not merge profiles.
- Profile states are `active`, `inactive`, and `archived`; historical records are retained.
- `student_enquiries.student_id` now has the approved tenant-aware foreign key. Admission conversion remains BE-03.
- `shared_files` stores private metadata only; object storage remains responsible for binary content. `student_documents` stores verification state and responsible members, never binary content or permanent public URLs.
- Guardian validation allows multiple guardians and at most one `is_primary`; education validation follows the approved JSONB shape.

## Decisions resolved

- BE-02 uses bounded synchronous JSON import and CSV export because no approved worker/storage adapter exists yet. The shared background-job infrastructure remains a future extension when imports need asynchronous processing.
- Profile duplicate detection is conservative and advisory-as-blocking only for a strong exact match; contact-only matches are allowed to preserve legitimate shared-family contacts.
- Student profiles are currently institute-wide resources. Branch-restricted visibility through enrollment relationships is deferred with enrollments because `students` intentionally has no branch column.

## Verification

Local Supabase migration replay, generated database types, typecheck, lint and build pass. Existing full-suite failures remain in pre-existing subscription/trial and password-reset integration expectations; focused BE-02 tests cover profile validation, route authorization wiring and migration/catalog/RLS checks.
