# BE-08 — Daily Attendance Management APIs

- **Status:** Needs review
- **Branch:** `codex/be-08-daily-attendance`
- **Decision:** `DEC-2026-035`

## Scope

Add date-based batch attendance to the existing academic attendance module. Reuse `academic_attendance_sessions`, `academic_student_attendance`, `academic_attendance_events`, the academic attendance permissions, and the existing transactional attendance workflow. Reception visits and lecture attendance remain independent.

Daily session cancellation, attendance synchronization, new attendance tables, and frontend work are out of scope.

## Approved behavior

- There is one daily session per institute, batch, and institute-local date. Repeated create requests return that existing session.
- The API accepts a calendar date (`YYYY-MM-DD`) in the institute timezone. Authorized past dates are allowed; future dates are rejected. Explicit daily sessions are allowed on configured academic holidays.
- Roster eligibility uses inclusive effective batch assignment dates and enrollment start/admission date. Current enrollment status does not erase historical eligibility; draft rosters remain dynamic.
- Administrators and authorized staff use `academic.attendance.manage`; professors also require an effective batch teaching assignment on the attendance date. Branch authorization, active subscription, and `academic.enabled` remain enforced.
- `present`, `absent`, `late`, and `excused` are supported. Every eligible student must have a mark before finalization. Corrections and reopening require `academic.attendance.correct`, a reason, and append-only event history.
- Finalized daily reports use `(present + late) / (present + late + absent)`. Excused marks are excluded; a zero denominator yields null. Summaries are batch-scoped. No student-level cross-batch percentage is calculated.
- Reception visits never imply daily attendance. Daily and lecture attendance are returned separately by `attendance_type`.

## API

Base: `/v1/institutes/:instituteId`

| Method | Route | Behavior |
|---|---|---|
| POST | `/batches/:batchId/daily-attendance-sessions` | Create or retrieve a daily session; body `{ attendance_date }`; returns 201 when created, 200 when already present |
| GET | `/attendance-sessions?attendance_type=daily` | List daily sessions with existing batch/date/status filters and pagination |
| GET | `/attendance-sessions/:sessionId` | Retrieve either session type |
| GET | `/attendance-sessions/:sessionId/roster` | Retrieve date-effective students and current marks |
| PUT | `/attendance-sessions/:sessionId/records/:batchAssignmentId` | Mark or update one eligible student |
| PUT | `/attendance-sessions/:sessionId/records` | Atomically mark up to 500 students |
| POST | `/attendance-sessions/:sessionId/finalize` | Finalize after every eligible student is marked |
| POST | `/attendance-sessions/:sessionId/reopen` | Reopen with correction permission and reason |
| PATCH | `/attendance-sessions/:sessionId/records/correction` | Correct a finalized mark with permission and reason |
| GET | `/attendance-sessions/:sessionId/events` | Read immutable event history |
| GET | `/students/:studentId/attendance-history?attendance_type=daily` | Read finalized daily history; default remains lecture for compatibility |
| GET | `/batches/:batchId/attendance-summary?attendance_type=daily` | Read finalized batch daily summary |

The subject-summary route remains lecture-only. The shared session list and student history default to lecture to preserve existing response behavior; clients select daily attendance explicitly.

## Storage and integrity

Migration `20261216200012_be08_daily_attendance.sql` extends transactional RPCs, professor scope checks, and attendance projections. The existing daily-session unique index and tenant-aware relationships are reused. No new table or attendance-type synchronization is added. BE-07 assignment-history protections remain applicable to finalized daily attendance.

## Verification

Automated coverage includes duplicate creation, historical/future date rules, holiday handling, date-effective roster, bulk marking, finalization, corrections, type-specific history and summaries, tenant isolation, and existing lecture attendance regressions.

- Focused attendance unit and authenticated integration tests: 2 files / 8 tests passed.
- Full suite: 54 files / 180 tests passed.
- Typecheck, lint, production build, migration application, `git diff --check`, and local database lint completed without errors. Database lint reported existing warnings in unrelated routines; no BE-08 function warnings remain.
- Migration `20261216200012` is applied on the existing local stack without reset. No remote database operation was performed.
