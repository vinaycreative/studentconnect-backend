# SP-BE-07 — Student Courses, Batches & Lecture Schedule APIs

## Scope

Read-only student academic APIs built on `requireStudentAcademicContext`. Identity is resolved from the student token and selected institute. No schema or frontend changes are required.

## API

- `GET /v1/student/institutes/:instituteId/courses` lists the authenticated student's enrollments and batch assignments.
- `GET /v1/student/institutes/:instituteId/courses/:courseId` returns owned course enrollment details, subjects and faculty/batch assignment history.
- `GET /v1/student/institutes/:instituteId/batches[?course_id=:courseId]` and `GET /v1/student/institutes/:instituteId/batches/:batchId` expose only batches attached to the student's own enrollments.
- `GET /v1/student/institutes/:instituteId/timetables` returns active recurring timetable records. `GET /v1/student/institutes/:instituteId/lectures` returns existing lecture occurrences. Both require inclusive `from_date` and `to_date`; `course_id` and `batch_id` are optional filters.
- `GET /v1/student/institutes/:instituteId/holidays` returns institute-wide and enrolled-branch holidays with optional inclusive date and course filters.

## Authorization and date behavior

- Every route uses student authentication, institute context, subscription checks, Student Portal entitlement and `academic.enabled`.
- Course, batch and lecture IDs are constrained by the student's own institute enrollment and effective dated batch assignments. Historical lecture access follows the assignment and enrollment date windows.
- Local schedule date filtering uses the institute timezone. Timetables and actual lectures remain separate projections. Reads never call lecture generation or mutate academic records.
- Responses omit internal lecture notes/cancellation reasons, student lists and administrative batch fields.

## Verification

- [x] Multiple course enrollments and course subjects.
- [x] Current and historical batch assignments and batch-specific faculty.
- [x] Actual lectures, recurring timetable distinction, cancelled and rescheduled records.
- [x] Date range, course and batch filters; empty schedules; institute/branch holidays.
- [x] Restricted membership, subscription and academic entitlement rejection.
- [x] Cross-student batch and lecture isolation.
- [x] Focused student integration coverage (4 tests), full CRM regression suite, typecheck, lint and build.
- [ ] Full suite: 66 files / 220 tests passed; one existing platform plan public catalog assertion failed.
