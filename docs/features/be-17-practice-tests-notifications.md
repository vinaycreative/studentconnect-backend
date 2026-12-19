# BE-17 — Practice Tests & Examination Notifications

- **Status:** In progress on the existing BE-16 branch, per user direction.
- **Goal:** Add practice discovery/progress, question attempt analytics, and reusable in-app exam notifications using the shared exam and attempt tables.

## Implemented so far

- Migration `20261217200003_be17_exam_notifications.sql` adds `institute_notifications`, tenant-aware student/member recipients, stable event-key deduplication, unread indexes, student-owned read RLS, and an idempotent exam publication notification RPC.
- Migration `20261217200004_be17_exam_notification_triggers.sql` generates publication notifications in the same transaction as exam scheduling and results-published notifications in the same transaction as result publication.
- Student APIs: `GET /v1/student/institutes/:instituteId/practice-tests`, `GET /v1/student/institutes/:instituteId/practice-progress`, and `GET /v1/student/notifications`, `/unread-count`, `PATCH /:notificationId/read`, `POST /read`, `/read-all`.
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

- BE-16 attempt start/save/submit/history runtime APIs and student credential issuance are still incomplete in this branch, so discovery/progress currently read the attempt schema but a complete student flow cannot be exercised.
- The attempt review route returns correct keys/explanations only when configured release policies permit it. End-to-end review remains blocked by missing attempt start/save/submit APIs; date-range filters are not available.
- Practice lifecycle creation/duplication endpoints and participation reporting remain incomplete.
- Reminder scheduling, reschedule/cancel notifications, notification pagination/filter regression tests, and recipient eligibility cases remain incomplete. No scheduler/worker is present; reminder delivery must wait for an approved existing scheduling mechanism.
- Validate notification publication triggers and the new routes with local integration fixtures, including RLS and isolation tests.

BE-20 audit note: the existing read-only practice discovery/history/progress/review routes do not have a supported attempt creation or submission flow. Their score and answer fields now honor configured result/answer visibility. Practice answer disclosure still cannot be reconciled with later reuse of the same question in a competitive exam; the reuse policy is unresolved.

## Verification

Local migrations `20261217200003`–`20261217200005` applied without database reset. Generated types, typecheck, lint and build pass. Full unit suite passed (33 files / 158 tests); existing BE-11/12 local integration regressions passed (7 tests). Local database lint completed with existing warnings in unrelated functions and no BE-17 warnings. New BE-17 route-specific and notification-recipient integration coverage is still pending. No remote database operations were performed.
