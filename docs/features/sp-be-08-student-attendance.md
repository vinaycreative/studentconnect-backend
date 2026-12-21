# SP-BE-08 — Student Attendance Reads

## API contract

Student attendance routes live under `/v1/student/institutes/:instituteId` and use the shared student institute and academic entitlement middleware:

- `GET /attendance-summary` accepts optional `from_date`, `to_date`, and `course_id` filters.
- `GET /daily-attendance` accepts optional `from_date`, `to_date`, and `course_id`, plus `limit` and `offset` pagination.
- `GET /lecture-attendance` accepts optional `from_date`, `to_date`, `course_id`, `batch_id`, and `subject_id`, plus `limit` and `offset` pagination.

Every result is resolved from the student ID in the authenticated institute context. Enrollment and assignment history is checked against each attendance date. The institute timezone is returned with history results and is used when comparing timestamp-based enrollment boundaries.

## Calculation and projection

- Only finalized academic attendance sessions are read.
- Cancelled lectures are excluded from lecture attendance.
- `present` and `late` count as attended, `absent` counts as missed, and `excused` is reported separately and excluded from the attendance percentage denominator.
- The percentage is rounded to two decimal places and is `null` when no present, late, or absent marks exist.
- Missing marks and upcoming lectures are not converted into absences.
- Daily academic marks remain distinct from lecture marks. Non-voided institute visits are projected with the applicable daily record to provide check-in and check-out timestamps.
- Projections omit staff notes, remarks, marker identities, audit events, and correction details.

## Implementation

Read operations reuse the existing attendance tables and existing student effective enrollment/batch window helper. The repository uses the student identity and institute ID from the validated middleware context and scopes every query by tenant and own enrollment/assignment IDs. No migration or write operation is needed.

## Verification

Integration coverage verifies a student's lecture and daily records, summary counts, course and subject aggregates, filtering, visit timestamps, restricted membership rejection, and cross-student isolation. Existing institute attendance flows remain covered by the backend regression suite.
