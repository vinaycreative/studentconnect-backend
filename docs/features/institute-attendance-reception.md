# BE-04 — Institute Attendance & Reception Check-in APIs

- **Status:** Implemented and verified on `codex/be-04-institute-attendance-reception`; integration pending
- **Decision:** `DEC-2026-032`

## Scope and approved behavior

Record physical student visits independently of academic attendance. Card scans use the BE-03 resolver. Active student profiles with an active institute enrollment may check in at any active, authorized institute branch, regardless of enrollment branch. Multiple daily visits are supported; only one open visit per student institute-wide is allowed. Repeated open check-ins return a conflict. Check-out uses an explicit direction and must occur at the branch where the visit opened.

Academic holidays do not suppress visit capture. Missing check-outs remain open across local dates and are not fabricated. Reception visit history does not imply academic absence.

## API

Base: `/v1/institutes/:instituteId/attendance`

- `POST /check-in` and `POST /check-out` accept `{ branch_id, card_token }` and resolve identity through BE-03 inside the transaction.
- Check-in requires an active branch. Checkout remains available to an authorized member if the visit's branch becomes inactive after arrival.
- `POST /manual` creates an authorized manual visit with a reason and optional historical check-in/out timestamps.
- `GET /visits?attendance_date=YYYY-MM-DD&branch_id=...` lists daily visits.
- `GET /on-premises?branch_id=...` lists open visits.
- `GET /students/:studentId/visits` lists student history.
- `PATCH /visits/:visitId/correction` corrects timestamps or voids a visit with a reason.
- `GET /visits/:visitId/events` returns immutable visit event history.

## Data and security

- Adds `institute_attendance_visits` and `institute_attendance_visit_events`; no academic attendance table is reused.
- RLS and transactional RPCs enforce institute membership, branch access, active subscription and `academic.enabled`.
- `institute.attendance.read`, `.manage` and `.correct` permissions are seeded for administrator, receptionist and accountant roles according to `DEC-2026-032`.
- A partial unique index prevents multiple open visits; a GiST exclusion constraint prevents overlapping non-voided visits for the same student.
- The event table stores before/after snapshots and reasons for manual creation, correction and voiding.
- Attendance records reference the student, not a card token, and remain valid after card replacement/revocation.
- Institute-local `attendance_date` is stored at check-in; holiday changes do not alter visits.

## Verification

Focused tests: 2 files / 4 tests passed. Typecheck, lint and build pass. The complete suite reports 170 passing tests and one unrelated existing failure in `tests/platform-plans.integration.test.ts` (`GET /v1/plans` returns 500 with `URI too long`). BE-04 migrations `20261216200007` through `20261216200009` are applied on the existing local Supabase stack. No reset or remote database operation was performed.
