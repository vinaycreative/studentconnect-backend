# COM-BE-30 — Automatic Fee & Examination Reminders

## Summary

Completes the existing fee installment and examination reminder handlers so both existing and newly registered institutes receive automatic in-app reminders without manual configuration, using authoritative domain eligibility, transactional revalidation, and explicit terminal occurrence states.

Reuses the existing `CommunicationScheduler`, `ReminderHandlerRegistry`, `shared_outbox_events`, `CommunicationWorker`, COM-BE-27 effective policy resolution, and COM-BE-29 student/guardian recipient intent policies. No new tables, APIs, workers, or dependencies were introduced.

## Default Reminder Schedules

Defined in `src/modules/communication/settings/policy.ts` (`DEFAULT_REMINDER_POLICIES`) and mirrored in SQL via `private.default_reminder_policy(text)`:

| Category | Default | Max automatic reminders | Channels |
|---|---|---|---|
| `fee_upcoming` | `days_before: [3, 0]` (3 days before & on due date) | 2 per installment | `['in_app']` |
| `fee_overdue` | `days_after: [3, 6, 9, 12, 15]` | 5 per installment (stops after day 15) | `['in_app']` |
| `exam_schedule` | `hours_before: 24` | 1 per scheduled revision | `['in_app']` |

- Under default schedules, a single fee installment generates at most **7 automatic reminders**.
- `enquiry_follow_up`, `assignment_deadline`, and `subscription_expiry` remain disabled/unimplemented for subsequent tasks.
- Existing explicit institute overrides (`communication_settings.reminders`) remain respected; missing keys fall back to defaults.

## Effective Configuration & Unconfigured Institutes

- `resolveEffectivePolicy(stored)` merges `DEFAULT_REMINDER_POLICIES` with `stored.reminders`.
- `policyRestriction()` falls back to `DEFAULT_REMINDER_POLICIES[purpose.reminder]`.
- `service_list_fee_installment_reminder_candidates` and `service_list_exam_reminder_candidates` now use `LEFT JOIN communication_settings` instead of `INNER JOIN`, so institutes with no saved settings row are discovered automatically.
- No settings backfill is performed.

## Candidate Starvation & Duplicate Prevention

- Migration `20261227232000_com_be_30_candidate_starvation_fix.sql` excludes already-evaluated non-`deferred` occurrences (`queued`, `dispatched`, `suppressed`, `expired`, `failed`) from candidate queries, preventing older installments/exams from starving newer reminders when matching rows exceed `batchSize`.
- `deferred` occurrences remain eligible for retry after quiet hours.
- Fee candidate queries match only exact institute-local calendar day offsets (`due_date - today = d` / `today - due_date = d`), preventing historical reminder floods on rollout.

## Eligibility & Revalidation

### Fee Installments

- Authoritative agreement balance helper `private.fee_agreement_open_balance()` computes `greatest(round(agreed_amount + signed adjustments - signed allocations, 2), 0)`.
- Checks enrollment status (`active`/`on_hold`), student status (`active`), `superseded_at IS NULL`, `deadline_revision` (`updated_at`), institute `channels.in_app` & `categories.fees`, installment open balance `> 0`, and agreement open balance `> 0`.
- Partial payments continue reminders using `least(installment_open, agreement_open)`.
- Full settlement (`INSTALLMENT_SETTLED`), decrease adjustment settling the agreement (`AGREEMENT_SETTLED`), due-date change (`INSTALLMENT_RESCHEDULED`), superseding (`INSTALLMENT_SUPERSEDED`), and cancelled/inactive enrollment (`ENROLLMENT_INACTIVE` / `STUDENT_INACTIVE`) suppress obsolete reminders both before queueing and before dispatch.

### Examinations

- Requires `academic_exams.status = 'scheduled'`, `scheduled_at IS NOT NULL`, future `starts_at > clock_timestamp()`, and at least one eligible participant (`active`/`on_hold` enrollment, `active` student).
- `service_handle_academic_communication_event` now revalidates queued `exam.approaching` occurrences via `service_revalidate_exam_reminder` before sending notifications.
- Cancellation (`EXAM_NOT_SCHEDULED`), rescheduling (`EXAM_SCHEDULE_CHANGED`), and already-started exams (`EXAM_STARTED`) suppress obsolete occurrences.
- Migration `20261227231000_com_be_30_exam_reminder_revision_cast.sql` casts `p_deadline_revision` to `bigint` in the `exam.approaching` outbox payload so it satisfies `chk_shared_outbox_events_payload_contract` (previously failed with SQLSTATE `23514`).

## Occurrence Lifecycle

`chk_reminder_occurrences_status` now includes terminal `'dispatched'`:

`pending | queued | dispatched | suppressed | deferred | expired | failed`

- Successful in-app dispatch updates the occurrence atomically with notification creation to `status = 'dispatched'` (`DISPATCHED_IN_APP` or `DISPATCHED_IN_APP_ONLY` when external channels are also listed).
- Suppression records `status = 'suppressed'` with an explicit reason code (`INSTALLMENT_SETTLED`, `AGREEMENT_SETTLED`, `INSTALLMENT_RESCHEDULED`, `INSTALLMENT_SUPERSEDED`, `ENROLLMENT_INACTIVE`, `STUDENT_INACTIVE`, `CHANNEL_OR_CATEGORY_DISABLED`, `REMINDER_DISABLED`, `PREFERENCE_DISABLED`, `RECIPIENT_UNAVAILABLE`, `EXAM_NOT_SCHEDULED`, `EXAM_SCHEDULE_CHANGED`, `EXAM_STARTED`, `REMINDER_NOT_DUE`).
- External-only policies (no `in_app`) continue raising `FEE_EXTERNAL_DELIVERY_NOT_IMPLEMENTED` / `ACADEMIC_EXTERNAL_DELIVERY_NOT_IMPLEMENTED` without marking `'dispatched'`.

## Timezone & Quiet Hours

- Fee offsets use institute-local calendar dates (`institutes.timezone`, IANA DST-safe via `zonedCalendarDate`).
- Exam reminders use authoritative `starts_at` (minimum `academic_exam_subjects.starts_at`, fallback `academic_exams.scheduled_at`) and format the reminder message in `institutes.timezone`.
- In-app reminders are never delayed by quiet hours; external channels continue respecting quiet hours.

## Deployment & Operational Requirements

Default policy activation does **not** run reminders automatically unless the worker process runs with:

- `COMMUNICATION_WORKER_ENABLED=true`
- `COMMUNICATION_SCHEDULER_ENABLED=true`

Both default to `false` in `src/modules/communication/worker/config.ts` and `src/modules/communication/scheduler/config.ts`. Both `registerFeeInstallmentReminderHandlers` and `registerExamScheduleReminderHandler` are already registered in `src/modules/communication/worker/main.ts`.

## External Delivery & Guardian Limitations

- `DEFAULT_EVENT_RECIPIENT_INTENT` resolves guardian intent for `fees.installment_reminder_due` and `exam.approaching`.
- External channels remain disabled by default; existing guardian delivery remains outside the COM-BE-45A student-only scope.
- COM-BE-45A adds opt-in managed email for `fees.installment_reminder_due` only, reuses reminder occurrence identity and current fee revalidation, and leaves fee reminder schedules and the in-app path unchanged. See [`com-be-45a-automatic-fee-reminder-email.md`](com-be-45a-automatic-fee-reminder-email.md).


## Migrations

- `supabase/migrations/20261227230000_com_be_30_fee_exam_reminders.sql`
- `supabase/migrations/20261227231000_com_be_30_exam_reminder_revision_cast.sql`
- `supabase/migrations/20261227232000_com_be_30_candidate_starvation_fix.sql`
