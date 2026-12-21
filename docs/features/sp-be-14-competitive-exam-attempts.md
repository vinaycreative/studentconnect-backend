# SP-BE-14 — Competitive Examination Attempt Lifecycle

- **Status:** Implemented and locally verified
- **Branch:** `feat/sp-be-14-competitive-exam-attempts`

## Scope and existing decisions

- Add student-only start, resume, answer-save, submit, score and review operations for published online competitive exams. Practice attempts remain out of scope.
- Reuse BE-16 immutable question snapshots and `evaluateExam` semantics: exact option-set match, positive score for correct, configured deduction for incorrect, zero for unanswered, no partial credit. Total score may be negative, matching the existing evaluator.
- Use existing `max_attempts` per eligible enrollment (`0` means unlimited; competitive configuration defaults to one). Require an explicit eligible enrollment when the student has multiple rostered enrollments.
- Persist server start/deadline, question order, option order and answer versions. The deadline is the earlier of configured duration and examination availability end.
- Show the student's individual score according to the persisted result visibility policy. Do not show correct options or explanations before the configured visibility permits them; competitive answer review is also withheld until the examination closes.
- An active attempt remains available until its persisted deadline if staff cancel the exam. No attempt may start after cancellation or outside its published availability window.
- Automatically finalize expired attempts from a minute-level `pg_cron` job and idempotently on student requests. Local Postgres confirms pg_cron is preloaded.
- Write evaluated per-paper scores back to existing roster result rows, linked to the source attempt and recorded in the existing append-only result event history. Keep BE-12 publication/report gates intact.

## Authorization and data boundary

- New routes use `requireStudentAuth` and `requireStudentAcademicContext` (`student_portal.enabled`, active institute/membership/subscription, and `academic.enabled`). The identity comes from the authenticated institute context.
- Transactional start, answer, submit and expiration writes execute through narrowly granted service-role RPCs. Authenticated student database roles receive no attempt/answer write grants; snapshot reads stay blocked by RLS.
- Every RPC verifies institute, student, enrollment, roster, exam and attempt ownership. Answer selection identifiers must be members of the attempt snapshot options.
- Student question payloads contain only snapshot IDs, public question type/content/options and saved answer state. Correct option IDs, explanations and private question bank fields remain server-side until allowed review.

## API outline

- `POST /v1/student/institutes/:instituteId/exams/:examId/attempts` — start or resume the eligible enrollment attempt.
- `GET /v1/student/institutes/:instituteId/exams/:examId/attempts/:attemptId` — current attempt state, safe question payload, saved answers and server-derived remaining time.
- `PUT /v1/student/institutes/:instituteId/exams/:examId/attempts/:attemptId/answers/:questionId` — version-checked autosave.
- `POST /v1/student/institutes/:instituteId/exams/:examId/attempts/:attemptId/submit` — idempotent finalization and score.
- Attempt review is returned only after submission and policy-based answer visibility; no marks are exposed from another attempt.

## Acceptance and verification

| Area | Status |
| --- | --- |
| Attempt lifecycle routes and safe question projection | Passed |
| Transactional concurrency, ownership, limits, deadline and scoring RPCs | Passed |
| Automatic expiration scheduler and official result integration | Passed |
| Direct student-token/RLS and cross-student/institute security | Passed |
| Focused integration, full suite, typecheck, lint and build | Passed with one existing platform catalog failure |

## Checkpoints

- [x] Inspect BE-16 schemas/evaluator, BE-12 official result lifecycle, BE-13 discovery and RLS.
- [x] Confirm active attempts continue to their stored deadline after exam cancellation.
- [x] Implement forward database migration, RPCs and cron finalizer.
- [x] Implement student attempt routes and safe resumable question delivery.
- [x] Verify scoring, concurrency, deadlines, security and CRM regressions; update state.

