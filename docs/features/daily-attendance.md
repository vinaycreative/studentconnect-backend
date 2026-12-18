# BE-08 — Daily Attendance Management APIs

- **Status:** Integrated in `dev`; scanner integration implemented locally and unmerged
- **Branch:** `codex/reception-daily-attendance-enhancement`
- **Decision:** `DEC-2026-035`

## Scope

Add date-based batch attendance to the existing academic attendance module. Reuse `academic_attendance_sessions`, `academic_student_attendance`, `academic_attendance_events`, the academic attendance permissions, and the existing transactional attendance workflow. The unified reception scanner marks daily attendance only as a consequence of successful attendance for a specifically selected lecture.

Daily session cancellation, attendance synchronization, new attendance tables, and frontend work are out of scope.

## Approved behavior

- There is one daily session per institute, batch, and institute-local date. Repeated create requests return that existing session.
- The API accepts a calendar date (`YYYY-MM-DD`) in the institute timezone. Authorized past dates are allowed; future dates are rejected. Explicit daily sessions are allowed on configured academic holidays.
- Roster eligibility uses inclusive effective batch assignment dates and enrollment start/admission date. Current enrollment status does not erase historical eligibility; draft rosters remain dynamic.
- Administrators and authorized non-professor staff use `academic.attendance.manage`; professors have attendance read access only. Branch authorization, active subscription, and `academic.enabled` remain enforced.
- `present`, `absent`, `late`, and `excused` are supported. Every eligible student must have a mark before finalization. Corrections and reopening require `academic.attendance.correct`, a reason, and append-only event history.
- Finalized daily reports use `(present + late) / (present + late + absent)`. Excused marks are excluded; a zero denominator yields null. Summaries are batch-scoped. No student-level cross-batch percentage is calculated.
- Daily and lecture attendance remain separate types and are returned separately by `attendance_type`; reception integration only applies to daily attendance under the rule below.

## Lecture scanner integration (DEC-2026-040)

After the selected lecture attendance record is inserted, the same transaction creates or reuses the selected lecture batch's daily session for the lecture's institute-local start date and marks the enrollment's effective batch assignment present if no mark exists. This resolves batch scope from the lecture; other batches or lectures are not marked. If the matching daily session is finalized, not draft, or already contains a mark, that daily mark stays unchanged and the scanner result reports `daily_attendance.outcome: skipped` or `already_marked` with a reason. Lecture attendance and reception remain recorded. A transaction failure rolls back both academic writes and the reception mutation.

Daily attendance remains a separate session type and reporting denominator. Session finalization is explicit. Unmarked students are not automatically marked absent; missing roster marks prevent finalization under the existing rule, so institutes need an authorized manual attendance workflow to complete the roster before reports include absences. No background finalization was added.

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

Migration `20261216200012_be08_daily_attendance.sql` extends transactional RPCs, teaching-scope checks, and attendance projections. The existing daily-session unique index and tenant-aware relationships are reused. No new table or attendance-type synchronization is added. BE-07 assignment-history protections remain applicable to finalized daily attendance. The unified attendance migration removes professor attendance-write access; see `DEC-2026-040`.

## Verification

Automated coverage includes duplicate creation, historical/future date rules, holiday handling, date-effective roster, bulk marking, finalization, corrections, type-specific history and summaries, tenant isolation, and existing lecture attendance regressions.

- Focused attendance unit and authenticated integration tests: 2 files / 8 tests passed.
- Full suite: 54 files / 180 tests passed.
- Typecheck, lint, production build, migration application, `git diff --check`, and local database lint completed without errors. Database lint reported existing warnings in unrelated routines; no BE-08 function warnings remain.
- Migration `20261216200012` is applied on the existing local stack without reset. No remote database operation was performed.
