# Institute Attendance Schema

**Version:** 1.0
**Status:** Approved logical schema
**Tables:** 2
**Business requirements:** [Institute Attendance Domain](../domains/institute-attendance.md)
**Standards:** [Database Standards](./STANDARDS.md)

## Conventions

- All columns are NOT NULL unless marked nullable.
- Tenant-owned relationships use `(institute_id, id)` composite keys.
- Timestamps are absolute `TIMESTAMPTZ`; `attendance_date` is captured using the institute IANA timezone at check-in.
- These tables are separate from batch and lecture attendance in [Academic Operations](./05-academic-operations.md).

## 1. institute_attendance_visits

One physical visit by a student to a reception branch.

| Column          | Type        | Constraint / Default |
| --------------- | ----------- | -------------------- |
| id              | UUID        | PK                   |
| institute_id    | UUID        | FK → institutes.id   |
| branch_id       | UUID        | FK → institute_branches.id |
| student_id      | UUID        | FK → students.id     |
| attendance_date | DATE        | Institute-local check-in date |
| checked_in_at   | TIMESTAMPTZ | Default: now()       |
| checked_out_at  | TIMESTAMPTZ | Nullable             |
| status          | TEXT        | Default: open        |
| source          | TEXT        | `card_scan` or `manual` |
| checked_in_by   | UUID        | FK → institute_members.id |
| checked_out_by  | UUID        | Nullable, FK → institute_members.id |
| voided_at       | TIMESTAMPTZ | Nullable             |
| voided_by       | UUID        | Nullable, FK → institute_members.id |
| void_reason     | TEXT        | Nullable             |
| created_at      | TIMESTAMPTZ | Default: now()       |
| updated_at      | TIMESTAMPTZ | Default: now()       |

**Statuses:** `open`, `closed`, `voided`.

**Constraints and indexes:**

- Tenant-aware foreign keys bind the student, branch and responsible members to the same institute.
- `checked_out_at` must be later than `checked_in_at`.
- A partial unique index permits one open visit per student per institute.
- A GiST exclusion constraint prevents overlapping non-voided visits for the same student.
- `(institute_id, branch_id, attendance_date, checked_in_at DESC)` supports daily branch listing.
- `(institute_id, student_id, checked_in_at DESC)` supports student history.
- A partial `(institute_id, branch_id, checked_in_at)` index supports current on-premises queries.
- Repeated visits on one local date are valid. Open visits are not auto-closed at midnight.
- Visits store `student_id` and do not depend on card status or identifier after creation.

## 2. institute_attendance_visit_events

Append-only visit lifecycle and correction history.

| Column          | Type        | Constraint / Default |
| --------------- | ----------- | -------------------- |
| id              | UUID        | PK                   |
| institute_id    | UUID        | FK → institutes.id   |
| visit_id        | UUID        | FK → institute_attendance_visits.id |
| actor_member_id | UUID        | FK → institute_members.id |
| event_type      | TEXT        |                      |
| reason          | TEXT        | Nullable             |
| before_state    | JSONB       | Default: {}          |
| after_state     | JSONB       | Default: {}          |
| created_at      | TIMESTAMPTZ | Default: now()       |

**Event types:** `checked_in`, `checked_out`, `manually_recorded`, `corrected`, `voided`.

Authenticated actors may read events within their authorized branch scope. Writes are permitted only through the transactional attendance RPC; normal application operations cannot modify or delete event history.

## 3. Relationships

| Parent                      | Child                           | Cardinality |
| --------------------------- | ------------------------------ | ----------- |
| institutes                  | institute_attendance_visits   | 1:N         |
| students                    | institute_attendance_visits   | 1:N         |
| institute_branches          | institute_attendance_visits   | 1:N         |
| institute_attendance_visits | institute_attendance_visit_events | 1:N      |

No relationship to academic attendance sessions, lectures, batches or card identifiers is required.
