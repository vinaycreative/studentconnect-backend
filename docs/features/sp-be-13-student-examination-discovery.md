# SP-BE-13 — Student Examination Discovery APIs

- **Status:** Implemented and locally verified
- **Branch:** `feat/sp-be-13-student-exam-discovery`

## Goal and scope

- Provide student-authenticated discovery and details for rostered offline and online competitive examinations.
- Keep the existing `/practice-tests` discovery contract as the practice-test API; do not add practice rows to the new exam list.
- Reuse SP-BE-05 student context and existing examination roster, lifecycle, result publication, and online availability configuration.
- No attempt creation, question delivery, result calculation, schema change, or frontend work.

## Eligibility and visibility

- Exclude draft exams. A student sees an examination only when at least one frozen `academic_student_exam_results` roster row belongs to one of their enrollments.
- Keep historical roster visibility after enrollment completion, cancellation, or batch transfer while the student's institute access remains authorized.
- Deduplicate exams across papers and simultaneous enrollments; return the student's own eligible course/batch/paper participation only.
- `cancelled` exams are visible only when they already have the student's roster record.
- Results are marked published only from `academic_exams.results_published_at`; no unpublished marks are returned.

## Availability derivation

- Persisted `cancelled` and `completed` statuses map to those student-facing states.
- For online competitive exams, use persisted availability timestamps. Before the window is `upcoming`; after it ends without completion is `missed`; within it is `available`, or `in_progress` for the student's active attempt.
- For offline exams, compare institute-local dates, including the end date. Before the exam period is `upcoming`; within it is `available`; after it ends without completion is `missed`. Persisted `in_progress` takes precedence.
- Online attempt availability uses the existing configured attempt limit and the student's own attempts. Offline exams do not expose an online attempt action.

## API contracts

- `GET /v1/student/institutes/:instituteId/exams`: rostered offline and online competitive exams, with type/purpose, course, subject, derived status, and date filters plus limit/offset.
- `GET /v1/student/institutes/:instituteId/exams/:examId`: the same eligibility boundary with schedule, papers, instructions, marks, online configuration, participation, attempt availability, result publication, and question count only.
- Practice discovery remains `GET /v1/student/institutes/:instituteId/practice-tests`; practice attempt history/review stays under existing practice routes.
- All new routes use student auth/institute context and `academic.enabled`. Responses never include question snapshots, answer keys, private question bank records, awarded student marks, or other students' attempts. Exam maximum marks remain visible as required for exam discovery.

## Acceptance criteria and verification

| ID | Result | Verification | Status |
| --- | --- | --- | --- |
| AC-01 | Own rostered offline/competitive discovery, filters and pagination | Student examination integration | Passed |
| AC-02 | Details derive participation, availability, and attempt eligibility from existing data | Student examination integration | Passed |
| AC-03 | Practice discovery remains on the existing API | Practice route regression | Passed |
| AC-04 | Draft/unrostered/cross-institute exams and private question data stay hidden | Student token and RLS integration | Passed |
| AC-05 | Existing CRM exam management, lifecycle and results remain unchanged | Full backend suite | Passed |
| AC-06 | Full suite, typecheck, lint and build complete | Verification commands | Passed with one pre-existing platform catalog failure |

## Checkpoints

- [x] Inspect BE-11 exam lifecycle/roster, BE-12 result publication, BE-16 online config, BE-17 practice discovery and SP-BE-05 context.
- [x] Implement read-only student exam routes and safe availability projection.
- [x] Add integration coverage for roster scope, filtering, lifecycle states and confidentiality.
- [x] Run focused tests, full suite, typecheck, lint and build; update project status.
