# BE-05 — Lecture Attendance Management APIs

## Status

Original BE-05 implementation is integrated in `dev`; unified scanner integration is implemented locally on `codex/reception-daily-attendance-enhancement` and remains unmerged.

## API

All routes are under `/v1/institutes/:instituteId` and use existing institute authentication, RBAC, branch authorization, subscription, and `academic.enabled` entitlement middleware.

| Method | Path | Purpose |
| --- | --- | --- |
| POST | `/lectures/:lectureId/attendance-session` | Idempotently create or return a lecture attendance session |
| GET | `/attendance-sessions` | Filter and paginate attendance sessions |
| GET | `/attendance-sessions/:sessionId` | Retrieve a session |
| GET | `/attendance-sessions/:sessionId/roster` | Retrieve the date-effective batch roster and marks |
| GET | `/attendance-sessions/:sessionId/events` | Read immutable session event history |
| PUT | `/attendance-sessions/:sessionId/records/:batchAssignmentId` | Mark one student |
| PUT | `/attendance-sessions/:sessionId/records` | Atomically mark up to 500 students |
| POST | `/attendance-sessions/:sessionId/finalize` | Finalize after every eligible student is marked |
| POST | `/attendance-sessions/:sessionId/reopen` | Reopen a finalized session with an authorized reason |
| PATCH | `/attendance-sessions/:sessionId/records/correction` | Correct a finalized record with an authorized reason |
| GET | `/students/:studentId/attendance-history` | Read finalized lecture attendance history |
| GET | `/batches/:batchId/attendance-summary` | Read finalized batch summary |
| GET | `/subjects/:subjectId/attendance-summary` | Read finalized subject summary |

## Approved behavior

- One lecture session is created per lecture. Cancelled lectures cannot receive sessions. A session can be prepared for a scheduled lecture, but marks and finalization require an in-progress or completed lecture.
- The roster uses effective-dated `student_batch_assignments` and enrollment start/admission dates on the lecture's institute-local calendar date. Current enrollment status does not erase historical eligibility. The roster stays dynamic while draft.
- Finalization requires a mark for every eligible student. Missing rows never become absences automatically. Attendance history is anchored to the effective-dated assignment; finalized assignment dates and batch identity cannot be rewritten.
- `present`, `late`, and `excused` are supported alongside `absent`. Late counts as attended. Excused is excluded from the attendance-percentage denominator. Percentage is `(present + late) / (present + late + absent)`, and is null when the denominator is zero. Reports include finalized sessions only.
- Administrators and authorized non-professor academic staff can manage attendance. Professors have read access only. Only the `academic.attendance.correct` permission can correct finalized marks or reopen a session. Corrections and reopen actions require a reason and are recorded in append-only, purpose-specific attendance events.
- Rescheduling a lecture is blocked after marks exist or the session is finalized. An unmarked draft session follows a rescheduled lecture date. Cancelling a lecture cancels its draft session and retains any draft rows; a finalized session remains finalized. Cancelled sessions are excluded from attendance reports.
- Reception scanning records one explicitly selected lecture; checkout only changes the reception visit.

## Reception scanner integration (DEC-2026-040)

Reception is the primary attendance operator. A card scan (or the equivalent authorized manual attendance request) must identify one lecture and one course enrollment, either explicitly with `lecture_id` and `enrollment_id` or through a unique eligible lecture match at the selected branch and institute-local date. When multiple lectures match, the API returns `lecture_selection_required` with candidates; when multiple enrollments match the selected lecture, it returns `enrollment_selection_required`. It never silently chooses among multiple eligible lectures.

Each lecture requires its own scan. If two eligible lectures overlap in time, each may be recorded through its own explicitly selected scan. A scan records only the selected lecture and then attempts to mark the selected batch assignment present in that date's daily session. Other lecture sessions and assignments are untouched. Existing daily marks and finalized sessions remain unchanged; reception succeeds and includes the daily skip outcome. An open reception visit is reused so it does not block a later lecture scan; visit lifecycle still allows optional checkout and later-day arrivals.

The unified scan RPC reuses the existing session and mark tables. It accepts marks only when the lecture status is `in_progress` or `completed`, and the lecture start date must match the institute-local scan date. There is no additional clock-based early/late window. Finalization remains an explicit authorized operation. Missing roster marks are not generated as absences, and reports continue to include finalized sessions only. The operational owner for closing sessions and absence corrections remains an explicit institute workflow; no background finalizer is introduced.

Teachers/professors have attendance read access only. Receptionists perform scanner and manual attendance through `institute.attendance.manage`; this permission is the authorization boundary for the unified transaction. Fee approval is a separate explicit action available to that same authorized attendance operator and is scoped to one student, enrollment, branch, and lecture.

## Unified scanner contracts

The existing reception routes are extended without adding another scanner endpoint:

| Method | Path | Purpose |
|---|---|---|
| POST | `/attendance/check-in` | Resolve active card, capture/reuse reception visit, validate selected lecture/enrollment and fees, then record lecture and daily attendance atomically |
| POST | `/attendance/manual` | Same validation and attendance transaction for an authorized manual student lookup; reason required |
| POST | `/attendance/fee-decisions` | Revalidate and audit an explicit overdue-fee approval or denial for one pending visit/lecture/enrollment |

Check-in accepts `{ branch_id, card_token, lecture_id?, enrollment_id? }`. Manual accepts `{ branch_id, student_id, checked_in_at?, checked_out_at?, reason, lecture_id?, enrollment_id? }`. To avoid a follow-up request in the common case, terminals should send the known `lecture_id`; send `enrollment_id` when a student has more than one active enrollment in that lecture's course and branch.

The response `data.outcome` is one of `recorded`, `already_recorded`, `lecture_selection_required`, `enrollment_selection_required`, `attendance_window_restricted`, `no_applicable_lecture`, `fee_approval_required`, `attendance_finalized`, or `attendance_denied`. Domain-level invalid card, inactive student, branch mismatch, enrollment mismatch, batch mismatch, cancelled lecture, permission, subscription, and entitlement failures remain structured HTTP errors. Successful and non-error outcomes include the reception visit when one exists, student identity/photo, selected lecture or candidates, fee eligibility snapshot when evaluated, and lecture/daily attendance result.

Fee approval requests use `{ branch_id, card_token | student_id, visit_id, lecture_id, enrollment_id, decision, reason, idempotency_key }`. Exactly one identity field is required; decision is `approve` or `deny`; reason is required and limited to 1,000 characters; the UUID idempotency key prevents replay under another decision or scope. Approval records only the selected lecture and applicable daily mark. Denial records an immutable audited event and leaves attendance unmarked. Both decisions store actor, database timestamp, reason and the overdue installment snapshot. Every subsequent lecture scan recalculates current fees; the approval never waives a balance.

The fee gate is applied only when `fees.enabled` is enabled and only to the selected enrollment's effective fee agreement and installments. Effective installments are overdue under the finance domain's strict UTC date rule (`due_date < current UTC date`); paid/reversed allocation ledger entries and superseded installments are accounted for. A future installment is not an attendance restriction. Institute subscription and `academic.enabled` checks remain separate hard access gates.

## Storage

Migration `20261216200010_be05_lecture_attendance.sql` materializes the approved `academic_attendance_sessions` and `academic_student_attendance` specifications because these tables were logical specifications only on `dev`. It also adds `academic_attendance_events` for the approved attendance correction/reopen history, tenant-aware foreign keys, branch-aware RLS, indexes, and transaction-backed RPCs. Forward migration `20261216200011_be07_attendance_history_integrity.sql` fixes session/history listing and keeps finalized participation intact while allowing valid future batch-transfer and enrollment-completion boundaries. Existing institute-attendance visit tables are untouched.

BE-07 adds authenticated API integration coverage for session listing and history projections, including non-empty and empty results, filters and pagination, attendance lifecycle, atomic bulk rollback, concurrency, tenant isolation, reports, correction/reopen, and effective-dated lifecycle changes. See the BE-07 entry in `CHANGELOG.md` and current verification in `STATE.md`.

## Verification status

See `STATE.md` for the current test and migration verification results. No database reset or remote database operation is authorized by this task.
