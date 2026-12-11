# Milestone 02 — BE-01: Enquiry Management & Follow-ups

**Task:** STU-28
**Status:** Implemented locally
**Scope:** `student_enquiries`, `student_enquiry_courses`, and `student_enquiry_followups`

## Contract

Authenticated institute CRM members use the following subscription-gated routes:

- `GET /v1/institutes/:instituteId/enquiries` — deterministic, filtered pagination by search, status, branch, assignee, or source.
- `GET /v1/institutes/:instituteId/enquiries/:enquiryId` — enquiry detail and course-interest IDs.
- `POST /v1/institutes/:instituteId/enquiries` — create an enquiry and atomically attach optional course interests.
- `PATCH /v1/institutes/:instituteId/enquiries/:enquiryId` — update enquiry fields, lifecycle status, assignment, branch, and course interests.
- `GET /v1/institutes/:instituteId/enquiries/:enquiryId/followups` — historical interactions and scheduled activities.
- `POST /v1/institutes/:instituteId/enquiries/:enquiryId/followups` — create an interaction or scheduled follow-up.
- `PATCH /v1/institutes/:instituteId/enquiries/:enquiryId/followups/:followupId` — complete, cancel, or revise a follow-up.

Responses follow the existing `{ data }` and `{ data, pagination }` contracts. `student.enquiries.read` is granted to the predefined read roles and `student.enquiries.manage` to administrators, receptionists, and counselors. Branch scope is checked by request middleware and PostgreSQL RLS/RPC authorization.

## Invariants

- Contact information must include email, phone, or guardian phone.
- Enquiry and course/member/branch references are tenant-contained.
- Lost enquiries require a loss reason.
- Pending follow-ups require `followup_at`; completed follow-ups require `completed_at`.
- Follow-up history is append-preserving; upcoming work is derived from pending rows.
- Enquiry conversion and admission creation are intentionally excluded and remain BE-03.

## Migration dependency decision

The `student_id` column is nullable now but has no foreign key in this migration because `students` is the next dependency in the approved Student Lifecycle order. The future student-profile migration must add the tenant-aware `(institute_id, student_id)` foreign key and conversion invariants. This keeps the current migration replayable without introducing a placeholder table.

## Verification

Local migration replay, generated database types, typecheck, lint, and focused database catalog/RLS checks are required before closure. No remote migration is applied.
