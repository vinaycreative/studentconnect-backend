# SP-BE-19 — Student Notifications & Event Integration

- **Status:** Needs review
- **Branch:** `feat/sp-be-19-student-notifications-events`

## Goal & scope

- Complete the existing multi-institute student notification APIs and connect existing academic/financial state transitions to the current in-app notification table.
- Reuse `institute_notifications`, SP-BE-05 context/RLS, the existing academic target and roster records, and existing fee lifecycle records.
- No announcement model, delivery provider, external queue or reminder scheduler is introduced.

## Contracts

- Listing accepts `institute_id`, `category`, `read_status=all|read|unread`, legacy `unread_only`, `limit`, and `offset`. Filtering and expiry exclusion happen before pagination.
- Unread count accepts optional institute/category and returns aggregate and per-institute counts. Read-one, bulk-read, and read-all exclude expired records and can be institute scoped.
- Student data operations run with the authenticated student's Supabase token and are scoped to each resolved institute profile. Academic/financial categories are filtered by academic/fees entitlement.
- Migration `20261222100000_sp_be_19_student_notification_events.sql` adds idempotent trigger events for existing persisted transitions. `20261222110000_sp_be_19_notification_event_order_fix.sql` ensures ranking notices are emitted after ranking entries are stored and does not treat initial scheduling as a schedule change.

## Acceptance criteria & verification

| ID | Observable result | Test / evidence | Status |
| --- | --- | --- | --- |
| AC-01 | Notification list/count/read routes support institute/category/read-state filtering, pagination, multi-institute scope and expiry exclusion. | `tests/student-auth.integration.test.ts` passed in the full run | Passed |
| AC-02 | Material publication notifies existing eligible enrolled students once. | `tests/academic-materials.integration.test.ts`: 2 tests passed | Passed |
| AC-03 | Academic and fee lifecycle triggers create tenant/student-scoped idempotent notifications with non-sensitive content. | Payment and receipt events verified by `tests/student-fees-portal.integration.test.ts`; material event verified above | Partial: remaining trigger transitions need direct assertions |
| AC-04 | Student RLS ownership and existing CRM workflows remain intact. | Full suite: 69/70 files and 226/227 tests passed; student auth and examination coverage passed | Partial: established platform catalog assertion failed |
| AC-05 | Announcement and reminder limitations are recorded without inventing products/policies. | API and feature documentation | Passed |

## Planning findings

- Existing exam schedule/result notifications and achievement verification events already use transactional database triggers.
- No institute announcement storage/publication path or background notification worker exists. Institute reminder fields are configuration only. Reminder timing and scheduling ownership remain unresolved, so no reminders are generated.
- Trigger delivery is transactional with the underlying event. A notification insert constraint/database failure can fail the same transaction; durable asynchronous retry without affecting business operations would require an outbox/worker that is not present and is outside this task's dependency scope.

## Handoff

- Local migrations applied forward without reset: `20261222100000`, `20261222110000`.
- Focused: student-auth and student-examination tests passed in the 3-file run; academic materials 2/2 and student fees portal 1/1 passed. Typecheck, lint, build and `git diff --check` passed.
- Full suite: 69/70 files and 226/227 tests passed. The sole failure is the established `tests/platform-plans.integration.test.ts:317` catalog lookup assertion (`publicMatch` undefined), unrelated to notification changes.
