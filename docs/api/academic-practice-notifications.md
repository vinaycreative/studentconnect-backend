# Practice Learning & Examination Notifications (BE-17, in progress)

Student endpoints require a student-scoped bearer token. Institute-scoped student endpoints resolve the active profile from that token and institute; callers cannot provide a student ID.

## Student practice endpoints

| Method | Path | Purpose |
|---|---|---|
| GET | `/v1/student/institutes/:instituteId/practice-tests` | Eligible online practice tests; filters `subject_id`, `search`, `status` (`available`, `in_progress`, `completed`, `unattempted`), `limit`, `offset` |
| GET | `/v1/student/institutes/:instituteId/practice-progress` | Whole-dataset attempt counts, distinct completed tests, average percentage, accuracy, answer counts and recent attempts |
| GET | `/v1/student/institutes/:instituteId/practice-tests/:examId/attempts` | This student's attempt history for an authorized practice test |
| GET | `/v1/student/institutes/:instituteId/practice-tests/:examId/attempts/:attemptId/review` | Completed practice attempt result, saved answers, correct answers and explanations |

Progress uses completed attempt percentage as a per-attempt normalized value. Accuracy is `correct / (correct + incorrect)`; unanswered questions do not count as attempted. Empty denominators return `null`. Attempt history pages through the full attempt set before aggregating; recent activity is capped to 20 items in the response.

Practice discovery is scoped by the frozen BE-11 roster, active profile and active/on-hold enrollment. It returns no answer keys. Practice review verifies the attempt belongs to the authenticated student's profile and that the exam purpose is `practice` before returning answer keys.

Scores and answer keys follow the exam's configured `result_visibility` and `answer_visibility` policies. Until released, score fields in discovery/history/progress are `null`, and answer review returns `403 PRACTICE_REVIEW_NOT_AVAILABLE`. Practice review can reveal correct answers and explanations. The question bank does not prevent reuse of a disclosed practice question in a competitive exam; that reuse integrity policy remains unresolved and such reuse carries an inherent disclosure risk.

## Student notifications

| Method | Path | Purpose |
|---|---|---|
| GET | `/v1/student/notifications` | Paginated own notifications; optional `unread_only=true|false` |
| GET | `/v1/student/notifications/unread-count` | Own unread count |
| PATCH | `/v1/student/notifications/:notificationId/read` | Mark one own notification read |
| POST | `/v1/student/notifications/read` | Mark up to 100 own notification IDs read |
| POST | `/v1/student/notifications/read-all` | Mark all own notifications read |

Database RLS scopes reads and `read_at` writes to linked profiles. Notification navigation data is a resource pointer and does not grant access.

## CRM analytics endpoint

`GET /v1/institutes/:instituteId/academic-exams/:examId/question-analytics?attempts=all|first|latest` requires `academic.exams.read` or `academic.exams.manage` and existing exam RLS scope. It reports distinct students separately from attempt counts, question correctness/unanswered counts, accuracy and option-selection counts. Default is all completed attempts; first/latest choose one completed attempt per student. Question analytics reads immutable snapshots, not current question-bank content.

## Notifications implemented

Scheduling an exam creates one in-app event per active linked student in the frozen eligible roster. Practice publication uses `practice_test_available`; online competitive uses `online_exam_published`; offline uses `exam_scheduled`. Official result publication emits `results_published`. Stable per-student event keys and unique partial indexes make retries idempotent; notification insertion shares the schedule/result transaction.

Reminders, reschedule/cancel notices and practice attempt completion notices are not implemented yet. Student sign-in/token issuance and transactional attempt start/answer/submit APIs are still required for end-to-end Student Portal use.
