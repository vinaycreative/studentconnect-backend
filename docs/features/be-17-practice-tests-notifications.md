# BE-17 — Practice Tests & Examination Notifications

- **Status:** Practice discovery/progress/attempt lifecycle and notification foundation are implemented. Notification scheduling/filter extensions remain out of this task.
- **Goal:** Add practice discovery/progress, question attempt analytics, and reusable in-app exam notifications using the shared exam and attempt tables.

## Implemented so far

- Migration `20261217200003_be17_exam_notifications.sql` adds `institute_notifications`, tenant-aware student/member recipients, stable event-key deduplication, unread indexes, student-owned read RLS, and an idempotent exam publication notification RPC.
- Migration `20261217200004_be17_exam_notification_triggers.sql` generates publication notifications in the same transaction as exam scheduling and results-published notifications in the same transaction as result publication.
- Student APIs: `GET /v1/student/institutes/:instituteId/practice-tests`, `GET /v1/student/institutes/:instituteId/practice-progress`, and `GET /v1/student/notifications`, `/unread-count`, `PATCH /:notificationId/read`, `POST /read`, `/read-all`.
- Student practice write APIs: `POST /v1/student/institutes/:instituteId/practice-tests/:examId/attempts`, `GET .../attempts/:attemptId`, `PUT .../attempts/:attemptId/answers/:questionId`, and `POST .../attempts/:attemptId/submit`. These use separate practice scoring and do not create official examination records; see `docs/features/sp-be-15-practice-test-lifecycle.md`.
- CRM question attempt analytics: `GET /v1/institutes/:instituteId/academic-exams/:examId/question-analytics?attempts=all|first|latest`, using snapshots and distinguishing unique students from attempt rows.
- Generated Supabase types synchronized from local DB.

## Metric definitions

- `practice_test_count`: distinct practice exams with evaluated or expired attempts.
- `attempt_count`: all stored attempts, including in-progress attempts.
- `completed_attempt_count`: evaluated or expired attempts.
- `average_percentage`: arithmetic mean of completed attempt percentages (each attempt is normalized to its own maximum).
- `accuracy_percentage`: total correct answers divided by total attempted questions (correct + incorrect); unanswered answers are excluded. Null when no question was attempted.
- Question analytics defaults to all completed attempts; optional `first`/`latest` basis selects one completed attempt per student. Option selections are counted across selected attempt rows; unique student count is reported separately.

## Remaining work

- Reminder scheduling, reschedule/cancel notifications, broader notification pagination/filter regression tests, and additional recipient eligibility cases remain incomplete. No scheduler/worker is present; reminder delivery must wait for an approved existing scheduling mechanism.
- Practice lifecycle integration is verified through the registered HTTP endpoints and local Supabase; see the SP-BE-15 report for evidence and constraints.

BE-20 audit note: the read-only practice discovery/history/progress/review gap was closed by SP-BE-15. Completed practice attempts provide immediate score and answer feedback, preserve isolated attempt history and remain separate from official results/rankings/rewards. Practice answer disclosure still cannot be reconciled with later reuse of the same question in a competitive exam; the reuse policy remains unresolved.

## Verification

Local migrations `20261217200003`–`20261217200005` applied without database reset. Generated types, typecheck, lint and build pass. Full unit suite passed (33 files / 158 tests); existing BE-11/12 local integration regressions passed (7 tests). Local database lint completed with existing warnings in unrelated functions and no BE-17 warnings. New BE-17 route-specific and notification-recipient integration coverage is still pending. No remote database operations were performed.
