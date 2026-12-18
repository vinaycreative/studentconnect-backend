# Academic Exam Results API (BE-12)

All endpoints are institute scoped under `/v1/institutes/:instituteId`.

## Authorization

- Reads (`GET`) require `academic.exams.read` or `academic.exams.manage`.
- Marks entry and review require active subscription, `academic.enabled`, and `academic.exams.manage` (professors are restricted to taught batches and matching `subject_id` when their teaching assignment is subject-scoped).
- Publication requires active subscription, `academic.enabled`, and `academic.exams.publish` (`administrator` default only).
- Post-publication corrections require active subscription, `academic.enabled`, and `academic.exams.correct` (`administrator` default only).
- All endpoints enforce institute, branch, and examination scope via PostgreSQL RLS and `SECURITY DEFINER` RPC checks.

## Endpoints

| Method | Path | Purpose |
| --- | --- | --- |
| GET | `/academic-exams/:examId/results` | Paginated result roster with derived totals/percentage/status; filters: `branch_id`, `course_id`, `batch_id`, `subject_id`, `exam_subject_id`, `enrollment_id`, `student_id`, `attendance_status`, `result_status`, `limit`, `offset` |
| GET | `/academic-exams/:examId/results/summary` | Derived exam-level and paper-level result counts and `can_publish` status |
| GET | `/academic-exams/:examId/results/events` | Paginated immutable audit events (`marks_entered`, `reviewed`, `corrected`, `published`); filters: `result_id`, `event_type`, `limit`, `offset` |
| PUT | `/academic-exams/:examId/results/marks` | Bulk all-or-nothing marks/attendance entry across papers (1–200 entries) |
| PUT | `/academic-exams/:examId/papers/:paperId/results` | Subject-wise bulk marks entry for one paper (1–200 entries) |
| PUT | `/academic-exams/:examId/papers/:paperId/results/:enrollmentId` | Individual student marks entry for one paper |
| POST | `/academic-exams/:examId/results/review` | Optional review marker (`result_ids` optional; defaults to all resolved rows) |
| POST | `/academic-exams/:examId/results/publish` | Exam-wide result publication (`academic.exams.publish`) |
| POST | `/academic-exams/:examId/results/:resultId/correct` | Post-publication correction with required `reason` (`academic.exams.correct`) |
| GET | `/students/:studentId/exam-results` | CRM-authenticated student history of **published** exams only (`course_id`, `enrollment_id`, `exam_type`, `limit`, `offset`) |
| GET | `/students/:studentId/exam-results/:examId` | Single **published** exam result for a student (returns `404` if unpublished or cancelled) |

## Calculation rules (`DEC-2026-042`)

- Numeric marks accept `0 <= marks_obtained <= max_marks` with at most 2 decimal places when `attendance_status = 'present'`. For `pending`, `absent`, and `excused`, `marks_obtained` must be `null`.
- `pending` and ungraded `present` (`marks_obtained = null`) produce `result_status = 'incomplete'` and `null` totals/percentage.
- `absent` counts as `0 / max_marks` and fails the paper and overall exam.
- `excused` is excluded from `total_max_marks`, `total_obtained_marks`, and percentage denominator (all excused produces `percentage: null`, `result_status: 'excused'`).
- Students must pass every paper that defines `passing_marks`. Papers with `passing_marks = null` are scored without a pass/fail threshold.
- Percentages use exact integer half-up rounding to 2 decimal places. No letter grades, GPA, CGPA, rank, or grace marks are returned.

## Common error codes

`EXAM_NOT_FOUND`, `EXAM_PAPER_NOT_FOUND`, `EXAM_RESULT_NOT_FOUND`, `STUDENT_NOT_IN_EXAM_ROSTER`, `EXAM_NOT_GRADABLE`, `EXAM_NOT_COMPLETED`, `EXAM_RESULTS_INCOMPLETE`, `EXAM_ROSTER_EMPTY`, `EXAM_RESULTS_ALREADY_PUBLISHED`, `EXAM_RESULTS_NOT_PUBLISHED`, `DUPLICATE_RESULT_ENTRY`, `INVALID_MARKS`, `MARKS_NOT_ALLOWED_FOR_STATUS`, `CORRECTION_REASON_REQUIRED`, `PROFESSOR_SUBJECT_SCOPE_DENIED`, `PUBLISHED_EXAM_RESULT_NOT_FOUND`.
