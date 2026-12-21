# SP-BE-15 — Practice Test Lifecycle Completion

- **Status:** Implemented on `feat/sp-be-21-student-portal-final-verification`.
- **Authorization:** Existing student authentication and institute/academic context middleware resolve the student. Start requires an eligible active/on-hold enrollment with an exam roster row. Attempt reads and writes are scoped to the resolved student, institute, exam and attempt. RPC execution is service-role-only; direct student RPC and table writes are denied.

## Registered contracts

All paths below are mounted under `/v1/student` and require student authentication plus authorized academic institute context.

| Method and path | Behavior |
| --- | --- |
| `POST /institutes/:instituteId/practice-tests/:examId/attempts` | Starts an eligible attempt or resumes the active attempt. An `enrollment_id` can be supplied when the student has multiple eligible enrollments. |
| `GET /institutes/:instituteId/practice-tests/:examId/attempts/:attemptId` | Resumes an owned attempt and delivers question/option order from persisted snapshots. Answer keys and explanations are omitted before completion. |
| `PUT /institutes/:instituteId/practice-tests/:examId/attempts/:attemptId/answers/:questionId` | Saves an owned answer with `expected_version`, selected option IDs and `marked_for_review`. Concurrent stale writes return `409`. |
| `POST /institutes/:instituteId/practice-tests/:examId/attempts/:attemptId/submit` | Finalizes and scores idempotently. Completed response includes score and immediate answer feedback. |
| `GET /institutes/:instituteId/practice-tests/:examId/attempts` | Existing attempt history, now populated by the completed lifecycle. |
| `GET /institutes/:instituteId/practice-tests/:examId/attempts/:attemptId/review` | Existing question-wise review for the student's completed practice attempt. |

## Lifecycle and data rules

- Each attempt persists its own ordered question and option snapshots, deadline and answers. Attempt creation is serialized per exam; answers use row locks and optimistic version checks; finalization is transactional and idempotent.
- Eligible retries use the configured `max_attempts`. Expired attempts finalize through the practice-specific scorer and scheduled service function.
- Practice finalization updates only practice attempt and answer records. It does not create official result rows, rankings, rewards or formal grades.
- The scorer uses the same snapshot marks, negative-marking rule, counters and percentage fields as competitive attempts while keeping official competitive reconciliation separate.
- Forward migration `20261223110000_sp_be_15_student_practice_attempt_lifecycle.sql` adds the practice functions and cron finalizer. Focused integration found `min(uuid)` is unsupported by PostgreSQL; migration `20261223120000_sp_be_15_practice_roster_uuid_aggregate_fix.sql` replaces that selection with deterministic ordering. Both migrations applied locally without resetting data and replayed on a clean isolated Supabase project.

## Verification evidence

- Focused local Supabase HTTP integration passed: discovery, start, question delivery, concurrent saves (one success and one version conflict), resume, submit, score/review, independent retry, progress/history, configured attempt limit, expired-deadline finalization, direct student RPC/table write denial, cross-student and cross-institute denial, tampered exam-path denial, finalized immutability and absence of official result/ranking rows.
- Full backend suite passed: 70/70 files and 227/227 tests. The focused integration test was rerun after the final attempt path ownership guard and passed.
- Typecheck, lint, build and the transactional database security assertion script passed.
- Existing local data was retained; `supabase:reset` was not used.

## Remaining constraints

- This backend task does not change Student Portal frontend clients. Integrate the routes above and pass an enrollment ID when a student has more than one eligible enrollment.
