# COM-BE-29 — Student, Guardian & Faculty Recipient Integration

- **Status:** Implemented and verified locally
- **Branch:** `feat/com-be-29-recipient-integration` (from `features/notification-module`)
- **Decision:** `DEC-2026-064`
- **Migration:** [`supabase/migrations/20261227220000_com_be_29_recipient_integration.sql`](../../supabase/migrations/20261227220000_com_be_29_recipient_integration.sql)
- **Resolver:** [`src/modules/communication/recipients/event-recipients.service.ts`](../../src/modules/communication/recipients/event-recipients.service.ts)

## Summary

Completes business-event recipient integration for students, guardians, and faculty using existing tables and COM-BE-27/28 policy and authorization patterns. Keeps recipient resolution, in-app delivery, external eligibility, and external delivery cleanly separated. No tables, guardian accounts, or new API routes were added, and paid external channels remain disabled by default.

## Default event-recipient matrix

- **`DEFAULT_EVENT_RECIPIENT_INTENT` (`policy.ts`):**
  - Admission confirmation, fee reminder, payment confirmation, attendance absence, holiday declaration/change, exam schedule, exam reminder, exam results → `guardian: true`.
  - Batch assignment change, lecture rescheduling/cancellation, study material, assignment publication/deadline/evaluation → `guardian: false`.
  - Holiday declaration/change, lecture rescheduling, lecture cancellation → `faculty: true`.
  - All 15 events → `student: true`.
- **Active in-app defaults (`DEFAULT_EVENT_POLICIES` & `private.default_in_app_event_policy`):**
  - `academic.lecture_rescheduled`, `academic.lecture_cancelled`, `academic.holiday_changed` default to `recipients: ['student', 'member'], channels: ['in_app']`.
  - All other supported events remain `channels: ['in_app']`. External paid channels remain disabled by default.
- **Category guardian allowlist (`policy.ts`):** `academic` and `exam` now permit `'guardian'` (still requiring at least one external channel in explicit event overrides). `announcement` remains `['student', 'member']`.

## Implementation status by layer

- **Recipient resolution completed:** `resolveBusinessEventRecipients()` resolves students (active; independent of `auth_id` for external eligibility), guardians (existing `guardian_details`, primary targeting, HMAC fingerprinting, deduplicated within each student context only so shared sibling contacts remain separate), and faculty (`institute_professors` → active `institute_members` + `institute_auth` + branch/batch assignments, deduplicated).
- **In-app notification delivery completed:**
  - Faculty receive in-app notifications for `academic.lecture_rescheduled`, `academic.lecture_cancelled` (assigned lecture professor with branch access), and `academic.holiday_changed` (branch-specific or institute-wide active faculty, deduplicated).
  - Admission consolidation suppresses redundant `student.batch_assignment_changed` only when `change_reason = 'Initial admission'`, `student_enrollments.created_at = transaction_timestamp()`, and it is the first assignment for that enrollment; the `student.admission_confirmed` message includes `Initial batch: <name>.` when present. Subsequent independent batch changes still notify normally.
  - Exam recipient filtering excludes `cancelled` enrollments from all exam notices and excludes `completed` enrollments from pre-result notices (keeping `completed` for `exam.results_published` / `exam.results_corrected`).
  - Unsupported external channels listed alongside `'in_app'` no longer roll back eligible in-app notifications.
- **External recipient eligibility completed:** Consent, contact validation, guardian targeting preferences, channel enablement, and category/personal preferences are evaluated in `resolveBusinessEventRecipients()`, returning `EXTERNAL_POLICY_PENDING` when otherwise eligible.
- **External delivery still restricted/incomplete (`COM-BE-37`):** `external_delivery_enabled: false`, `onlySimulated: true`, `EXTERNAL_POLICY_PENDING`, and COM-BE-17 funding reservations remain enforced. No real email, SMS, or WhatsApp messages are sent. Automated event consumers do not yet enqueue external guardian/student/faculty delivery requests.

## Unresolved domain decision

- `academic_student_exam_results` is populated when an exam transitions to `scheduled`. Whether students added to an exam batch *after* scheduling should automatically join existing scheduled exam rosters (and receive exam notifications) is not defined in the existing examination domain and was not changed here.
