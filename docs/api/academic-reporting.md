# Academic Performance & Reporting API (BE-13)

All endpoints are institute scoped under `/v1/institutes/:instituteId/academic-reports`.

## Authorization

- Read-only endpoints enforce institute membership, any academic read/manage permission (`academic.attendance.read/manage`, `academic.assignments.read/manage`, `academic.exams.read/manage`, `academic.courses.read`, `academic.batches.read`), branch scope (`private.authorized_branch_ids`), professor teaching-batch scope (`private.restricted_academic_professor_id`), and published-only exam visibility (`status = 'completed' AND results_published_at IS NOT NULL`).
- Historical read access remains available during inactive/unsubscribed workspace states, matching `DEC-2026-016`.

## Endpoints

| Method | Path | Filters |
| --- | --- | --- |
| GET | `/academic-reports/overview` | `branch_id`, `from_date`, `to_date` |
| GET | `/academic-reports/students/:studentId` | `course_id`, `batch_id`, `subject_id`, `from_date`, `to_date` |
| GET | `/academic-reports/batches/:batchId` | `exam_id`, `subject_id`, `from_date`, `to_date`, `limit`, `offset` |
| GET | `/academic-reports/courses/:courseId` | `subject_id`, `from_date`, `to_date` |
| GET | `/academic-reports/subjects/:subjectId` | `course_id`, `batch_id`, `from_date`, `to_date` |

## Metric definitions

- **Daily / Lecture attendance (separate; reception visits excluded; finalized sessions only):**
  - `attended = present + late`, `eligible_marks = present + late + absent` (`excused` excluded).
  - `attendance_percentage = round(100.0 * attended / eligible_marks, 2)` or `null` when `eligible_marks = 0`.
  - Cancelled lectures, holidays without finalized sessions, draft sessions, and future unmarked records are excluded.
- **Assignment completion (separate from grading):**
  - Eligible set: `published`/`closed` assignments effective for the enrollment on the institute-local publication date (deduplicated).
  - `pending`: no submission and (`due_at IS NULL OR due_at >= now()`). `overdue`: no submission and `due_at < now()`.
  - `completion_percentage = round(100.0 * submitted / eligible, 2)` or `null` when `eligible = 0`.
- **Assignment grading (separate from exams):**
  - Uses `status = 'evaluated'` submissions on graded assignments (`max_marks IS NOT NULL`) only; unevaluated submissions are never treated as zero.
  - `grading_percentage = round(100.0 * sum(marks_obtained) / sum(max_marks), 2)` or `null` when `sum(max_marks) = 0`.
- **Examinations (published completed exams only; reuses BE-12 rules):**
  - `absent` counts as `0 / max_marks` and fails; `excused` excluded from denominators.
  - Weighted aggregation sums `effective_marks` and `max_marks` across eligible paper rows before dividing (`null` when denominator is `0`).
  - No letter grades, GPA, CGPA, ranking, percentiles, or cross-course combined scores.
- **Pagination independence:** `GET /academic-reports/batches/:batchId` computes all batch aggregates over the full eligible dataset; `limit`/`offset` slices only `students[]`.

## Example response (`GET /academic-reports/overview`)

```json
{
  "data": {
    "branch_id": null,
    "active_courses": 2,
    "active_batches": 2,
    "eligible_students": 3,
    "lectures": { "scheduled": 0, "in_progress": 0, "completed": 0, "cancelled": 0 },
    "daily_attendance": { "sessions": 1, "present": 1, "late": 0, "absent": 1, "excused": 0, "attended": 1, "eligible_marks": 2, "attendance_percentage": 50 },
    "lecture_attendance": { "sessions": 0, "present": 0, "late": 0, "absent": 0, "excused": 0, "attended": 0, "eligible_marks": 0, "attendance_percentage": null },
    "assignments": { "published": 1, "closed": 0, "pending_evaluations": 0 },
    "examinations": { "draft": 0, "scheduled": 0, "in_progress": 0, "completed": 2, "cancelled": 0, "published": 1 }
  }
}
```
