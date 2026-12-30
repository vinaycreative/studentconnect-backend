# SUB-BE-08 — Enquiry & Enrollment Quota Enforcement

- **Status:** Implemented; local migration and focused integration verification passed
- **Branch:** `feat/sub-be-08-enquiry-enrollment-quotas`
- **Policy authority:** [Approved subscription specification](sub-be-01-approved-subscription-specification.md)
- **Migration:** `supabase/migrations/20261230140000_sub_be_08_enquiry_enrollment_quotas.sql` (applied locally without reset)

## Approved plan limits

Both entitlements are numeric (`feature_type = 'limit'`), institute-scoped (`entitlement_scope = 'institute'`), and use `null` (`is_enabled = true`) for unlimited capacity.

| Resource | Entitlement key | Counted statuses | Trial (30d) | Starter | Growth | Professional |
|---|---|---|---:|---:|---:|---:|
| Enquiries | `enquiries.limit` | `new`, `contacted`, `interested`, `follow_up` | 100 | Unlimited | Unlimited | Unlimited |
| Enrollments | `enrollments.limit` | `active`, `on_hold` | 100 | Unlimited | Unlimited | Unlimited |

## Architecture & authoritative counting rules

- **`enquiries.limit` (`public.student_enquiries`):** Counts open pipeline enquiries (`new`, `contacted`, `interested`, `follow_up`). Excludes terminal `converted` and `lost` enquiries, follow-ups, notes, and course interest associations.
  - Converting an enquiry transitions it to `converted` and never consumes an additional enquiry unit.
  - Institutes at full enquiry capacity can still convert existing enquiries (subject to `students.limit` and `enrollments.limit`).
- **`enrollments.limit` (`public.student_enrollments`):** Counts `active` and `on_hold` enrollments. Excludes `completed` and `cancelled` enrollments, student profiles, batch allocations, fee agreements, installments, attendance, and examinations.
  - `admission_drafts` does not insert into `student_enrollments` until completion, so drafts do not consume enrollment quota.
- **Student vs. enrollment independence:** `students.limit` and `enrollments.limit` are independent limits.
  - Enrolling an existing student into another course consumes 1 `enrollments.limit` and 0 `students.limit`.
  - Creating a student profile without an enrollment consumes 1 `students.limit` and 0 `enrollments.limit`.

## Enforcement, concurrency & rollback safety

- Reuses the shared `SECURITY DEFINER` trigger function `private.enforce_academic_resource_entitlement_limit()` attached `BEFORE INSERT OR UPDATE OF status, institute_id` on `public.student_enquiries` and `public.student_enrollments`.
- Both `trg_students_enforce_entitlement_limit` and `trg_student_enrollments_enforce_limit` lock the same parent `public.institutes` row `FOR UPDATE`, preventing lock-upgrade deadlocks.
- In `create_student_admission`, exhausting either `students.limit` or `enrollments.limit` aborts the transaction atomically (no orphan student, enrollment, fee agreement, or installment rows; enquiry remains unconverted; draft remains uncompleted; no success notification emitted).
- Status-neutral edits skip quota checks.

## Error contracts & public website safety

- **Authenticated CRM enquiries (`enquiries.repository.ts`):** `ENTITLEMENT_LIMIT_EXCEEDED` (403), `ENTITLEMENT_DISABLED` (403), `SUBSCRIPTION_REQUIRED` (403).
- **Public website enquiries (`submitPublicEnquiry` & `submitWebsitePublicEnquiry`):** Maps all entitlement/quota failures to a safe `503 PUBLIC_ENQUIRY_UNAVAILABLE` (`"Enquiry form is temporarily unavailable"`), exposing zero subscription status, plan names, or quota usage to anonymous visitors.
- **Admissions & enrollments (`admissions.repository.ts`):** Checks `SUBSCRIPTION_REQUIRED` (403) and `ENTITLEMENT_DISABLED` (403) before mapping `enrollments.limit` / `ENTITLEMENT_LIMIT_EXCEEDED` to HTTP `409 ENTITLEMENT_LIMIT_EXCEEDED`.

## Usage API integration

- `GET /v1/institutes/:instituteId/usage` and `GET /v1/subscriptions/usage` both return `enquiries.limit` and `enrollments.limit` with `used`, `limit_value`, `remaining`, `unlimited`, `exceeded`, and `tracked: true`.
- Existing over-quota data is never automatically deleted, cancelled, or modified.

## Product confirmations noted

1. Whether `converted` and `lost` enquiries should release capacity (currently excluded) or count historically.
2. Whether `on_hold`, `completed`, and `cancelled` enrollments match product intent (currently `active` + `on_hold` counted; `completed` + `cancelled` excluded).
3. Pending from SUB-BE-06: `staff_accounts.limit` counting policy.
