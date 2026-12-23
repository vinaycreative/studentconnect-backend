# Milestone 02 — BE-01 / BE-12: Enquiry Management & Public Website Enquiries

**Tasks:** STU-28 (BE-01), BE-12 (Public Website Enquiry Submission)
**Status:** Implemented locally
**Scope:** `student_enquiries`, `student_enquiry_courses`, and `student_enquiry_followups`

## Contract

### Authenticated CRM Routes

Authenticated institute CRM members use the following subscription-gated routes:

- `GET /v1/institutes/:instituteId/enquiries` — deterministic, filtered pagination by search, status, branch, assignee, or source.
- `GET /v1/institutes/:instituteId/enquiries/:enquiryId` — enquiry detail and course-interest IDs.
- `POST /v1/institutes/:instituteId/enquiries` — create an enquiry and atomically attach optional course interests.
- `PATCH /v1/institutes/:instituteId/enquiries/:enquiryId` — update enquiry fields, lifecycle status, assignment, branch, and course interests.
- `GET /v1/institutes/:instituteId/enquiries/:enquiryId/followups` — historical interactions and scheduled activities.
- `POST /v1/institutes/:instituteId/enquiries/:enquiryId/followups` — create an interaction or scheduled follow-up.
- `PATCH /v1/institutes/:instituteId/enquiries/:enquiryId/followups/:followupId` — complete, cancel, or revise a follow-up.

### Public Website Enquiry Route (BE-12)

- `POST /v1/public/institutes/:instituteSlug/enquiries` — unauthenticated public enquiry submission resolved strictly by `:instituteSlug` (unique `institutes.slug` or `institutes.id`), never from `Origin`/`Host` headers or body tenant IDs.
- Accepts `student_name`, optional `email`, `phone`, `guardian_name`, `guardian_phone` (requiring at least one valid email or phone), optional `branch_id`, `course_ids`, `message`, and optional `idempotency_key` (body or `Idempotency-Key` header). Rejects unknown/internal fields (`status`, `source`, `assigned_member_id`, `institute_id`), invalid email/phone formats, control characters, honeypot spam fields, and payloads exceeding 32 KB (`413 PAYLOAD_TOO_LARGE`), and enforces per-IP and per-institute rate limiting (`429 RATE_LIMIT_EXCEEDED` with `Retry-After`).
- Validates `institutes.status = 'active'`, an active owner subscription, and `website.enabled` entitlement (`404 INSTITUTE_NOT_FOUND` when missing; `403 INSTITUTE_UNAVAILABLE` when inactive/unsubscribed/unentitled). Validates selected `branch_id` and `course_ids` belong to the institute, are `active`, and satisfy branch availability (`400 INVALID_BRANCH_SELECTION` / `400 INVALID_COURSE_SELECTION`).
- Inserts into `student_enquiries` with `source = 'website'`, `status = 'new'`, `created_by = null`, and `ENQ-XXXXXXXX` code without creating student profiles, enrollments, or drafts. Protects against network retries (`idempotency_key` replay / `409 IDEMPOTENCY_KEY_REUSE`) and rapid identical double-clicks (5-minute window) without permanently blocking repeat enquiries on shared phone/email contacts.
- Returns minimal confirmation `{ data: { enquiry: { enquiry_code, institute_name, institute_slug, status, submitted_at }, replayed } }`.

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

### WEB-BE-09 Website enquiry extension

`POST /v1/public/websites/:slug/enquiries` routes into the same enquiry service and atomic public intake RPC as the legacy contract. The website wrapper resolves public course slugs and branch codes only from the published snapshot, checks current website availability and form enablement, and stores website attribution, server consent timestamps and a hash reference to the published privacy configuration on the existing `student_enquiries` row. Consent and attribution are not required for historical or CRM-created records.

An initialized website governs website-originated public intake: the legacy route remains contract-compatible but cannot bypass the current website publication, lead-form, branch and course eligibility checks. An institute without an initialized website retains legacy behavior. Website attribution is visible through existing authorized CRM list/detail responses; consent metadata is excluded. Existing follow-ups and admission conversion continue to use the same enquiry records. See [WEB-BE-09 feature details](web-be-09-public-enquiry-integration.md) and [public website API](../api/public-websites.md).
