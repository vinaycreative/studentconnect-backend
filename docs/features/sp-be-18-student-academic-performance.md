# SP-BE-18 — Student Academic Performance & Progress

- **Status:** Implemented; locally verified
- **Branch:** `feat/sp-be-18-student-academic-performance`

## Scope and contracts

- `GET /v1/student/institutes/:instituteId/academic-performance` returns overall summary, enrollment-specific course data, recent activity and attendance, assignment, examination and practice trends. Optional `course_id`, `from_date`, and `to_date` filters are inclusive and validated.
- `GET /v1/student/institutes/:instituteId/academic-performance/courses/:courseId` returns the student's own enrollment performance and effective batch assignment history for that course.
- `GET /v1/student/institutes/:instituteId/academic-performance/subjects/:subjectId` returns subject attendance, assignment and examination data only through the student's enrolled courses and their course-subject associations.
- Every route uses `requireStudentAcademicContext`. Reads scope by the authenticated student's resolved institute profile and its enrollment IDs. No student ID is accepted from the request.
- The CRM-only BE-13 reporting RPC remains staff-permission protected. Student responses use existing student attendance calculations, assignment lifecycle data, BE-12 examination calculator/visibility rules and SP-BE-15 practice visibility rules.
- Attendance, assignment completion/evaluation, official examination results and practice progress remain separate metrics. Trend dates use the institute timezone. Empty metrics remain `null` where no eligible denominator exists.
- No migrations, new tables, materialized views, frontend changes or calculation engines.

## Acceptance and verification

| ID | Observable result | Evidence | Status |
| --- | --- | --- | --- |
| AC-01 | Overall, course and subject summaries use own enrollments and existing academic rules | `tests/student-examinations.integration.test.ts` | Passed |
| AC-02 | Filters, multiple enrollments, historical batch associations, trends and empty metrics work | Student examination integration | Passed |
| AC-03 | Unpublished exam results and unauthorized courses remain hidden | Student examination integration | Passed |
| AC-04 | Membership restrictions and academic entitlement checks apply | Shared student context middleware and integration | Passed |
| AC-05 | Full suite, typecheck, lint and build | Full suite: 69/70 files and 226/227 tests; typecheck/lint/build pass | Passed with established platform catalog failure |

## Checkpoints

- [x] Review BE-13 reporting rules, SP-BE-08 attendance, SP-BE-12 assignments, SP-BE-16 results and SP-BE-15 practice progress.
- [x] Implement student-scoped performance and trend reads; add multi-enrollment integration coverage.
- [x] Complete verification and update API/state documentation.
