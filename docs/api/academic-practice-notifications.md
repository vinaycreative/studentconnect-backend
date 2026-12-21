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
| GET | `/v1/student/notifications` | Paginated own notifications; optional `institute_id`, `category`, `read_status=all|read|unread`, and legacy `unread_only=true|false` |
| GET | `/v1/student/notifications/unread-count` | Own unread count; optional `institute_id` and `category`; returns per-institute counts |
| PATCH | `/v1/student/notifications/:notificationId/read?institute_id=...` | Mark one own, unexpired notification read; institute selector is optional for legacy multi-institute callers |
| POST | `/v1/student/notifications/read` | Mark up to 100 own, unexpired notification IDs read; optional `institute_id` in the body |
| POST | `/v1/student/notifications/read-all?institute_id=...` | Mark all own, unexpired notifications read, optionally for one institute |

Notification filtering is applied before pagination. Expired records are excluded from lists, unread counts and read mutations. Academic notifications require the selected institute's academic entitlement; financial notifications require its fees entitlement. All notification reads and writes use the student's RLS-bound token and are scoped to the authenticated student profile in each institute. Notification navigation data is a resource pointer and does not grant access.

## CRM analytics endpoint

`GET /v1/institutes/:instituteId/academic-exams/:examId/question-analytics?attempts=all|first|latest` requires `academic.exams.read` or `academic.exams.manage` and existing exam RLS scope. It reports distinct students separately from attempt counts, question correctness/unanswered counts, accuracy and option-selection counts. Default is all completed attempts; first/latest choose one completed attempt per student. Question analytics reads immutable snapshots, not current question-bank content.

## Notifications implemented

Scheduling an exam creates one in-app event per active linked student in the frozen eligible roster. Practice publication uses `practice_test_available`; online competitive uses `online_exam_published`; offline uses `exam_scheduled`. Official result publication emits `results_published`. SP-BE-19 adds transactional events for material and assignment publication, assignment deadline/evaluation updates, lecture cancellation/rescheduling, exam schedule/cancellation updates, published competitive rankings, reward status changes, fee agreement availability, installment due-date changes, recorded payments, receipts, adjustments and refunds. Student audiences use existing targets, enrollment, batch assignment, exam roster and ranking records. Messages avoid marks, payment amounts, references and private notes. Stable event keys and unique indexes make retries idempotent.

No institute announcement entity or student announcement publication route exists in the current schema. Reminder timing and a general background notification worker remain unavailable; institute reminder settings are configuration only. No reminder scheduler or external delivery provider is added here. Student sign-in/token issuance and transactional attempt start/answer/submit APIs remain outside this notification task.
