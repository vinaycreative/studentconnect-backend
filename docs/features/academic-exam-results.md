# BE-12 — Student Results & Grading

- **Status:** Implemented; locally verified
- **Branch:** `feat/be-12-student-results-grading` (branched from `feat/be-11-exam-hardening`)
- **Decision:** `DEC-2026-042`

## Scope

- Examination result roster hydration using the frozen BE-11 roster snapshots.
- Individual, subject-wise, and all-or-nothing bulk marks entry (max 200 rows).
- Authoritative derived calculations (totals, percentage with half-up 2-decimal rounding, per-paper outcome, overall pass/fail/excused/incomplete) with no letter grades, GPA, rank, or grace marks.
- Optional review step, exam-wide publication (`results_published_at`/`results_published_by`), and authorized post-publication corrections with append-only `academic_exam_result_events` audit history.
- CRM-authenticated published student result history (`GET /students/:studentId/exam-results*`). Student Portal self-service auth (`student_auth`) remains deferred.
- Excludes ranking, analytics, comparative batch reports, and PDF report cards (BE-13).

## Approved rules (`DEC-2026-042`)

- Marks entry allowed only when `status IN ('in_progress', 'completed')` and `results_published_at IS NULL`.
- `pending` and ungraded `present` (`marks_obtained IS NULL`) are `incomplete` and suppress final totals/percentage.
- `absent` counts as `0 / max_marks` and fails both paper and overall exam; `excused` is excluded from denominator (all-excused yields `percentage: null`, `result_status: 'excused'`).
- Student must pass every paper with `passing_marks` defined; papers with `passing_marks = null` are scored without failing.
- Bulk entry is atomic all-or-nothing (max 200 entries); duplicates and invalid marks roll back the entire call.
- Publication is exam-wide only, requires `status = 'completed'`, >= 1 roster row, and zero `pending` or ungraded `present` rows. Review is optional.
- Corrections after publication require a non-empty `reason`, update the row in place while keeping the exam published, and append an immutable `corrected` event with `previous_state`/`new_state`.
- Permissions: `academic.exams.manage` for marks entry/review (professors scoped to taught batches and matching subject when subject-scoped); `academic.exams.publish` and `academic.exams.correct` granted to `administrator` only by default.
- BE-11 roster stays strictly frozen after scheduling.

## Implementation checkpoints

- [x] Forward migration `20261216200031_be12_academic_exam_results.sql` (permissions, `initialize_institute_roles` chain, `academic_exam_result_events`, identity-protection trigger, RLS, `manage_academic_exam_results` RPC).
- [x] Shared integer-hundredths calculator, Zod validation, repository hydration, routes, error mappings, and regenerated `src/types/supabase.ts`.
- [x] Unit and local Supabase integration tests, API/feature/domain/DB documentation, and full verification.
