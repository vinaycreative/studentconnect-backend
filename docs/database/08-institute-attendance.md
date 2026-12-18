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
- A partial unique index permits one open visit per student per institute-local date. The same student may have an older open visit and a current-day open visit.
- A GiST exclusion constraint prevents overlapping closed intervals for the same student. Open visits have no fabricated end timestamp and may span local dates.
- `(institute_id, branch_id, attendance_date, checked_in_at DESC)` supports daily branch listing.
- `(institute_id, student_id, checked_in_at DESC)` supports student history.
- A partial `(institute_id, attendance_date, branch_id, checked_in_at DESC)` index supports current-day on-premises queries.
- Repeated visits on one local date are valid after explicit checkout. Subsequent lecture scans reuse the existing open visit and duplicate marks for the same lecture are idempotent. Open visits are not auto-closed at midnight.
- The on-premises projection includes only open visits whose attendance date is today in the institute timezone. It reports unclosed arrivals, not verified physical occupancy.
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

Reception visits remain distinct from academic attendance tables. The scanner RPC resolves and writes a selected lecture attendance session and the applicable daily session inside the same transaction; the visit table itself does not replace either academic table. See [Institute Attendance](../features/institute-attendance-reception.md) and [Lecture Attendance](../features/lecture-attendance.md).

### Unified academic attendance behavior

Migration `20261216200024` extends `manage_institute_attendance_visit` with explicit lecture/enrollment selection, active branch/course/batch eligibility, fee gate and automatic selected-lecture plus daily attendance writes. It does not change the visit schema. Migration `20261216200025` refines immutable approval/denial audit and locks effective installment rows before evaluating allocations. Fee decisions are recorded in `academic_attendance_events` and scoped to one student, enrollment, branch and lecture by the stored snapshot and idempotency key. Migration `20261216200026` serializes concurrent requests sharing an idempotency key; `20261216200027` grants the receptionist role attendance read access; `20261216200028` removes unused variables from the unified attendance RPC without changing behavior. Receptionists retain `institute.attendance.manage`; professors have `academic.attendance.read` but no default `academic.attendance.manage` permission.
