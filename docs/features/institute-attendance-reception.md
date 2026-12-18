# BE-04 — Institute Attendance & Reception Check-in APIs

- **Status:** BE-04 enhancement implemented and verified on `codex/reception-daily-attendance-enhancement`; not yet merged
- **Decisions:** `DEC-2026-032`, `DEC-2026-038`, `DEC-2026-040`

## Scope and approved behavior

Record physical student arrivals and use reception scanning as the primary academic attendance mechanism. Card scans use BE-03 card validation. A scanner request identifies the branch and selected lecture; academic eligibility requires a matching active course enrollment, an effective batch assignment to the lecture's batch, and branch alignment. Check-out is optional. At most one open visit per student per institute-local date is allowed; a prior-day open visit does not block a new arrival. Further lecture scans reuse the same open visit. After explicit checkout, another visit may be recorded. Checkout must occur at the branch where the selected open visit began.

Academic holidays do not suppress visit capture. Missing check-outs remain open across local dates and are not fabricated. The on-premises endpoint returns today's open arrivals only; because checkout is optional, this is not a reliable measure of physical occupancy. Reception visit history does not imply academic absence.

## API

Base: `/v1/institutes/:instituteId/attendance`

- `POST /check-in` accepts `{ branch_id, card_token, lecture_id?, enrollment_id? }` and resolves identity through BE-03 inside the transaction. `lecture_id` should be supplied by the terminal when it knows the current session; if omitted, the server resolves only a unique eligible lecture on that branch and institute-local date or returns candidate lectures for receptionist selection.
- `POST /check-out` accepts `{ branch_id, card_token }` and resolves identity through BE-03 inside the transaction.
- Check-in requires an active branch. Checkout remains available to an authorized member if the visit's branch becomes inactive after arrival.
- `POST /manual` creates/reuses an authorized manual reception visit and applies the same lecture, enrollment, fee, and daily-attendance rules as a card scan. Body: `{ branch_id, student_id, checked_in_at?, checked_out_at?, reason, lecture_id?, enrollment_id? }`.
- `POST /fee-decisions` accepts `{ branch_id, card_token | student_id, visit_id, lecture_id, enrollment_id, decision, reason, idempotency_key }` for a one-lecture overdue-fee decision. Exactly one student identifier is required; `decision` is `approve` or `deny`; reason is required (1–1,000 chars); idempotency key is a UUID.
- `GET /visits?attendance_date=YYYY-MM-DD&branch_id=...` lists daily visits.
- `GET /on-premises?branch_id=...` lists today's open visits in the institute timezone. Older unclosed visits remain in history but are excluded from this current-day arrival view.
- `GET /students/:studentId/visits` lists student history.
- `PATCH /visits/:visitId/correction` corrects timestamps or voids a visit with a reason.
- `GET /visits/:visitId/events` returns immutable visit event history.

### Check-in and manual-entry response

Card check-in and manual reception entry retain the existing `data.visit` object and add student, branch, lecture, fee eligibility, lecture attendance, daily attendance, and approval details for immediate scanner feedback. Checkout and correction keep their existing `{ data: { visit } }` response. A normal scan that identifies one eligible lecture and has no overdue balance records both lecture and daily attendance in one transaction. Repeated scans for the same lecture return `already_recorded`; scanning another lecture requires that lecture's identifier and creates a separate lecture mark while reusing the open reception visit.

```json
{
  "data": {
    "visit": { "id": "...", "student_id": "...", "attendance_date": "2026-12-18", "status": "open", "source": "card_scan" },
    "student": { "id": "...", "student_code": "ST-1042", "name": "Asha Rao", "photo_url": null },
    "branch": { "id": "...", "code": "MAIN", "name": "Main Branch" },
    "outcome": "recorded",
    "lecture": { "id": "...", "course_id": "...", "batch_id": "...", "status": "in_progress" },
    "fee_eligibility": { "eligibility": "clear", "overdue_amount": 0, "installments": [] },
    "attendance": { "recorded": true, "session_id": "...", "record_id": "...", "status": "present" },
    "daily_attendance": { "outcome": "marked", "reason": null, "attendance_session_id": "...", "record_id": "...", "status": "present" }
  }
}
```

`data.outcome` is `recorded`, `already_recorded`, `lecture_selection_required`, `enrollment_selection_required`, `attendance_window_restricted`, `no_applicable_lecture`, `fee_approval_required`, `attendance_finalized`, or `attendance_denied`. A selection-required response includes candidate lecture/enrollment records. Invalid card, inactive student, wrong branch/course/batch, cancelled lecture, permission, subscription, and entitlement conditions return structured errors. `daily_attendance` returns `marked`, `already_marked`, or `skipped`; existing marks and finalized sessions stay unchanged, while lecture and reception attendance remain recorded.

For `fee_approval_required`, the response includes student identity and photograph, course, batch, lecture, total overdue amount, each overdue installment amount and due date, and `approval_request` identifiers. `POST /fee-decisions` revalidates the visit, card/student, branch, lecture, enrollment, effective batch allocation, current status and current fee ledger. Approval records the selected lecture and daily mark; denial records an immutable decision and no academic attendance. Both require a reason, record the staff actor and overdue snapshot, and use an idempotency key. A subsequent lecture scan performs a new fee evaluation. A payment or adjustment that clears the balance before a decision allows attendance based on the revalidated ledger.

## Data and security

- Adds `institute_attendance_visits` and `institute_attendance_visit_events` for reception history. Academic marks continue to use the existing academic attendance tables.
- RLS and transactional RPCs enforce institute membership, branch access, active subscription and `academic.enabled`; the optional student fee gate separately checks `fees.enabled`.
- `institute.attendance.read`, `.manage` and `.correct` permissions are seeded for administrator, receptionist and accountant roles according to `DEC-2026-032`.
- A partial unique index prevents more than one open visit per student and institute-local date. The GiST exclusion constraint prevents overlapping closed intervals; prior-day open visits are preserved without invented checkout timestamps.
- The event table stores before/after snapshots and reasons for manual creation, correction and voiding.
- Attendance records reference the student, not a card token, and remain valid after card replacement/revocation.
- Institute-local `attendance_date` is stored at check-in; holiday changes do not alter visits.
- A successful eligible card or manual scan writes the selected lecture and daily attendance inside one database transaction. If any write fails, reception and academic writes roll back together.
- A scan applies only to the exact lecture. The lecture's batch and date resolve daily scope, so multiple batch enrollments do not cause ambiguity when the selected lecture resolves one effective assignment. A scan never marks a later lecture.
- Lectures accept attendance only in `in_progress` or `completed` status and must have the same institute-local date as the scan. There is no additional clock window. Scheduled lectures return `attendance_window_restricted`; cancelled lectures are rejected.
- Existing daily marks and finalized sessions are preserved. Finalization stays explicit; missing marks are not automatically converted into absences. Checkout does not change academic attendance.
- Professors/teachers have read-only academic attendance permission. Receptionists operate scanner and manual attendance; they do not gain general academic-session management from the scanner permission.
- When `fees.enabled` is active, overdue amounts are calculated per selected enrollment from its effective, non-superseded installment schedule and signed payment-allocation ledger using the finance domain's strict UTC due-date rule. Approval or denial applies only to that lecture and is stored as an append-only academic attendance event with actor, timestamp, reason and overdue snapshot.

## Verification

Unified scanner integration tests pass locally for concurrent duplicate scans, individual lecture marking, separate subsequent lecture scanning, multiple lecture selection, optional checkout, prior-day visit behavior, daily-mark preservation, finalized-session protection, fee-required response, audited approval and denial, repeated fee evaluation, card lifecycle and tenant isolation. Other academic attendance tests pass with professor management removed. Migrations `20261216200022` through `20261216200028` are applied locally without reset. Full suite, typecheck, lint, build and local database lint results are recorded in `STATE.md`. No remote database operation was performed.

### Local scanner load run

The previous reception-only 5,000-arrival baseline was 16.67 requests/second with 48.58 ms average latency, 106.26 ms P95, 263.17 ms P99, and zero sustained-workload failures. The updated local unified run covered two institutes and two courses per institute, with every fifth enrollment overdue and requiring an approval request in addition to the scan. It completed 5,000 paced arrivals in five minutes at 16.67 requests/second with zero sustained failures. Unified-path latency was 75.75 ms average, 196.37 ms P95 and 296.61 ms P99: +56%, +85% and +13% respectively versus the reception-only baseline. Local samples showed 23 maximum database connections, 46.18% peak DB CPU and memory from 694.1 MiB to 714.8 MiB.

The progressive bursts passed at 10/50/100 concurrency. Across seven runs, 250/500 failures were 16/250 + 35/500, 4/250 + 47/500, 48/250 + 147/500, 9/250 + 32/500, 10/250 + 19/500, 11/250 + 21/500, and 5/250 + 56/500. They were returned as `INTERNAL_ERROR` or `ATTENDANCE_OPERATION_FAILED`, not validation rejections. With sanitized transport logging, unmapped failures were identified as Node Undici `UND_ERR_SOCKET`; no corresponding PostgREST requests or PostgreSQL errors were present in local container logs. PostgREST reports a maximum pool of 10 connections and resource sampling observed up to 23 database connections, but the reason the local socket is closed is not confirmed. This reproduced, variable local burst transport failure remains unresolved and blocks a 250/500 concurrency capacity claim. Sustained results are local-only and are not a production-capacity estimate.
