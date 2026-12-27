# COM-BE-31 — Enquiry Follow-up & Assignment Deadline Reminders

## Summary

Completes the enquiry follow-up and assignment deadline reminder integrations using the existing `CommunicationScheduler`, `ReminderHandlerRegistry`, `shared_outbox_events`, `CommunicationWorker`, COM-BE-27 effective policy resolution, COM-BE-28 enquiry authorization/action-data contracts, COM-BE-29 student recipient rules, and COM-BE-30 occurrence lifecycle. No new tables, APIs, workers, or dependencies were introduced.

## Default Reminder Policies

Defined in `src/modules/communication/settings/policy.ts` (`DEFAULT_REMINDER_POLICIES`) and mirrored in SQL via `private.default_reminder_policy(text)`:

| Category | Default | Recipients | Channels | Outbox Event |
|---|---|---|---|---|
| `enquiry_follow_up` | `at_due: true` | `['member']` | `['in_app']` | `enquiry.follow_up_due` |
| `assignment_deadline` | `hours_before: [24]` | `['student']` | `['in_app']` | `academic.assignment_approaching` |

- Existing and newly registered institutes receive both reminders automatically without saved settings (`LEFT JOIN communication_settings`).
- Explicit disables and custom schedules (e.g., `hours_before: [48]`) remain respected.
- `subscription_expiry` remains disabled/unimplemented for a subsequent task.

## Enquiry Follow-up Reminders

- **Handler:** `src/modules/communication/reminders/enquiry-followup-reminders.ts` (registered in `src/modules/communication/worker/main.ts`).
- **Consumer:** Extended `service_handle_student_lifecycle_notification` for `enquiry.follow_up_due` (`aggregate_type: 'student_enquiry_followup'`). Preserves COM-BE-28 enquiry and COM-BE-29 admission consolidation behavior.
- **Candidate discovery (`service_list_enquiry_followup_reminder_candidates`):**
  - `student_enquiry_followups.status = 'pending'` and `followup_at IS NOT NULL`.
  - `student_enquiries.status NOT IN ('converted', 'lost')`.
  - `followup_at <= clock_timestamp()` and `followup_at >= clock_timestamp() - interval '24 hours'` (bounded catch-up window prevents historical reminder floods).
  - Excludes already-evaluated non-`deferred` occurrences (prevents head-of-line starvation).
- **Recipient resolution (`private.resolve_enquiry_followup_recipients`):**
  - Uses `student_enquiry_followups.member_id` (required active member on creation; immutable via `update_student_enquiry_followup`) when active and authorized via `private.resolve_enquiry_member_authorized`.
  - If `member_id` becomes inactive or unauthorized, falls back to COM-BE-28 rules (authorized `assigned_member_id` + active owner, or active owner + authorized branch staff).
  - Note: `student_enquiry_followups` has no separate reassignment API; updating responsible ownership on an existing follow-up is not supported by the current schema.
- **Revalidation & suppression:** `FOLLOWUP_COMPLETED`, `FOLLOWUP_CANCELLED`, `FOLLOWUP_RESCHEDULED`, `ENQUIRY_CONVERTED`, `ENQUIRY_LOST`, `CHANNEL_OR_CATEGORY_DISABLED`, `REMINDER_DISABLED`, `PREFERENCE_DISABLED`, `RECIPIENT_UNAVAILABLE`, `REMINDER_NOT_DUE`.
- **Action data:** Canonical COM-BE-28 contract `{ resource_type: 'enquiry', resource_id: enquiry_id, action: 'view' }`.
- **Notification content:** Title `Enquiry follow-up due`; message includes student name and follow-up time in `institutes.timezone` (no personal phone/email exposed).

## Assignment Deadline Reminders

- **Handler:** `src/modules/communication/reminders/assignment-deadline-reminders.ts` (registered in `src/modules/communication/worker/main.ts`).
- **New event contract:** `academic.assignment_approaching` (`v1`, payload `{ source: 'system', revision: number }`), kept strictly separate from immediate `academic.assignment_deadline_changed`.
- **Consumer:** Extended `service_handle_academic_communication_event` (preserves COM-BE-29 and COM-BE-30 behavior).
- **Candidate discovery (`service_list_assignment_reminder_candidates`):**
  - `academic_assignments.status = 'published'`, `due_at IS NOT NULL`, `due_at > clock_timestamp()`.
  - Excludes `draft`, `closed`, `cancelled`, `archived`, no-deadline, and past-due assignments.
  - Excludes already-evaluated non-`deferred` occurrences per `(deadline_revision, interval_key)`.
  - Requires at least one eligible targeted student without a qualifying submission.
- **Submission eligibility rules (verified against `manage_academic_assignment_submission`):**
  - `submitted` and `evaluated` are complete qualifying submissions (excluded; resubmission rejected by DB with `SUBMISSION_ALREADY_EXISTS`).
  - `returned` explicitly permits resubmission in PostgreSQL (included in reminders).
  - No submission row is included. No draft submission status exists in the schema.
- **Recipient resolution:** Active/`on_hold` enrollments matching `academic_assignment_targets` (`enrollment_id` or active `student_batch_assignments` as of institute-local today), active student with linked `auth_id`, no qualifying submission, deduplicated per `student_id`. Guardians and faculty are excluded by default.
- **Revalidation:** Assignment revalidated before queueing and processing (`ASSIGNMENT_NOT_PUBLISHED`, `ASSIGNMENT_NO_DEADLINE`, `ASSIGNMENT_PAST_DUE`, `ASSIGNMENT_DEADLINE_CHANGED`, `CHANNEL_OR_CATEGORY_DISABLED`, `REMINDER_DISABLED`, `REMINDER_OFFSET_DISABLED`, `REMINDER_NOT_DUE`). Submissions are rechecked per enrollment at processing time (`ALL_SUBMITTED` when every eligible student submitted after queueing).
- **Notification content:** Title is `Assignment due tomorrow` for `before_24h` and `Assignment deadline reminder` for customized offsets. Message includes assignment title, optional subject name, and deadline formatted in `institutes.timezone`.
- **Action data:** `{ resource_type: 'academic_assignment', resource_id: assignment_id, action: 'view' }`.

## Occurrence Lifecycle, Timezone & Safety

- Reuses COM-BE-30 statuses (`dispatched` / `suppressed` with reason codes).
- Enquiry follow-ups use authoritative `followup_at` (never midnight/fixed UTC).
- Assignment deadlines use authoritative `due_at` and institute timezone formatting.
- In-app reminders are never delayed by quiet hours; external channels stay disabled by default and retain `onlySimulated`, `EXTERNAL_POLICY_PENDING`, consent, and credit safeguards (external delivery remains pending COM-BE-37).
- Baseline `in_app` system templates idempotently seeded for `enquiry.follow_up_due` and `academic.assignment_approaching`.

## Migration

- `supabase/migrations/20261228010000_com_be_31_followup_assignment_reminders.sql`
