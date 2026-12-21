# SP-BE-16 — Student Examination Results & Answer Review

- **Status:** Implemented; locally verified
- **Branch:** `feat/sp-be-16-student-exam-results`

## Scope and contracts

- `GET /v1/student/institutes/:instituteId/exam-results` lists the authenticated student's published offline results and online competitive scores allowed by the persisted result visibility policy. Supports course, subject, exam type, date, limit and offset filters.
- `GET /v1/student/institutes/:instituteId/exam-results/:examId` returns authorized result details across the student's own enrollments or attempts. Offline calculations reuse the BE-12 `evaluateEnrollmentResult`; competitive attempt totals reuse the evaluated attempt and linked official paper rows.
- `GET /v1/student/institutes/:instituteId/exams/:examId/attempts/:attemptId/review` returns a finalized competitive attempt and immutable snapshot review only after exam closure and the configured answer visibility policy permit release.
- Practice history, immediate feedback and review remain on existing practice endpoints.
- Student academic context enforces Student Portal and academic entitlements, membership, institute, subscription, and authenticated institute identity. Result and attempt queries are scoped to the resolved student and institute. Student database RLS continues to deny direct official result and private snapshot reads.

## Existing policy boundaries

- Offline results require completed exam status and `results_published_at`. Corrections are reflected from current authoritative result rows; unpublished/withdrawn results are hidden.
- Online competitive scores use `isResultVisible` and remain individual attempt scores unless the exam is published. Correct answers use the existing answer policy plus the competitive exam closed gate.
- The BE-12 schema explicitly defines no letter grade or GPA scale. `grade` is returned as `null`; official pass/fail state uses the existing calculator.
- No migration or grading/publication policy change is introduced.

## Acceptance and verification

| ID | Observable result | Evidence | Status |
| --- | --- | --- | --- |
| AC-01 | Published offline results reuse official calculations and obey publication | Student examination integration | Passed |
| AC-02 | Competitive scores use individual visibility, own attempt, and roster ownership | Student examination integration | Passed |
| AC-03 | Competitive review denies active/unreleased review and protects answers until exam closure | Student examination integration | Passed |
| AC-04 | Practice routes, RLS isolation, and CRM result workflows remain intact | Existing practice routes unchanged; full regression suite | Passed |
| AC-05 | Full suite, typecheck, lint and build | Full suite: 69/70 files and 226/227 tests; typecheck/lint/build pass | Passed with existing platform catalog failure |

## Checkpoints

- [x] Inspect BE-12 result calculation/publication, SP-BE-14 attempt snapshots and visibility, SP-BE-05 context and RLS.
- [x] Add student result list/detail and competitive review route using existing policy helpers.
- [x] Complete integration coverage and full regression/static verification.
- [x] Update state and changelog with actual results.
