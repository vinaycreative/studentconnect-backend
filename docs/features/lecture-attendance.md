# BE-05 — Lecture Attendance Management APIs

## Status

Integrated into `dev` at merge commit `87e3fc3d2601bc7c8aea1bb1dd131b86555be16b`. Product defaults below were approved to proceed after the architecture audit. Institute reception attendance remains independent.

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
- Administrators and authorized academic staff can manage attendance; professors can manage only lectures within an effective teaching assignment. Only the `academic.attendance.correct` permission can correct finalized marks or reopen a session. Corrections and reopen actions require a reason and are recorded in append-only, purpose-specific attendance events.
- Rescheduling a lecture is blocked after marks exist or the session is finalized. An unmarked draft session follows a rescheduled lecture date. Cancelling a lecture cancels its draft session and retains any draft rows; a finalized session remains finalized. Cancelled sessions are excluded from attendance reports.
- Reception check-in/out is contextual only and never creates or implies lecture attendance.

## Storage

Migration `20261216200010_be05_lecture_attendance.sql` materializes the approved `academic_attendance_sessions` and `academic_student_attendance` specifications because these tables were logical specifications only on `dev`. It also adds `academic_attendance_events` for the approved attendance correction/reopen history, tenant-aware foreign keys, branch-aware RLS, indexes, and transaction-backed RPCs. Forward migration `20261216200011_be07_attendance_history_integrity.sql` fixes session/history listing and keeps finalized participation intact while allowing valid future batch-transfer and enrollment-completion boundaries. Existing institute-attendance visit tables are untouched.

BE-07 adds authenticated API integration coverage for session listing and history projections, including non-empty and empty results, filters and pagination, attendance lifecycle, atomic bulk rollback, concurrency, tenant isolation, reports, correction/reopen, and effective-dated lifecycle changes. See the BE-07 entry in `CHANGELOG.md` and current verification in `STATE.md`.

## Verification status

See `STATE.md` for the current test and migration verification results. No database reset or remote database operation is authorized by this task.
