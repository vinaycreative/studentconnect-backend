# Student Portal Read APIs

All routes require a Student Portal access token, an institute-specific active student membership, an active institute, eligible subscription and `student_portal.enabled`. Profile and academic reads resolve the student from the authenticated identity and selected institute. Academic routes also require `academic.enabled`.

## Institute context

- `GET /v1/student/institutes/:instituteId/context` returns the existing institute, enrollment, course, branch and batch summary. Use it for academic context rather than repeating enrollment details in the profile response.

## Student profile

- `GET /v1/student/institutes/:instituteId/profile` returns `{ data: { profile, institute, branches } }`.
- `profile` includes the student's institute-specific ID/code, name, photo, status, date of birth, gender, contact/address, guardian information and education information. It excludes administrative notes and operational fields.
- `branches` lists branches represented by active or on-hold enrollments. Enrollment and batch summaries remain in `/context`.
- This endpoint is read-only. There is no student ID parameter.

## Digital ID card

- `GET /v1/student/institutes/:instituteId/id-card` returns `{ data: { card, student, institute } }`.
- `card` is `null` when no card is active. An active card includes its persisted card ID, exact scanner `card_token`, source, issue time, and `barcode_format: "code128"` with `barcode_value` equal to the scanner token.
- Revoked card identifiers are never returned by this endpoint. Replaced cards are revoked by the existing CRM operation; only the replacement's active token is returned.
- Code 128 is the current default. The database has no persisted barcode-format configuration, so this contract does not advertise QR or “both”. A future selectable format requires a minimal institute settings field and validation contract before those formats are returned.
- `card_token` is the exact value accepted by the existing CRM attendance scanner. Do not derive it from a student ID or code.

## Courses and batches

- `GET /v1/student/institutes/:instituteId/courses` returns the authenticated student's institute-specific enrollment records, course and branch details, and batch assignments. Multiple concurrent enrollments are returned independently.
- `GET /v1/student/institutes/:instituteId/courses/:courseId` returns course details, course subjects, owned enrollment records and their effective dated batch assignment history. A course without an enrollment for this student returns `STUDENT_COURSE_NOT_FOUND`.
- `GET /v1/student/institutes/:instituteId/batches?course_id=:courseId` lists the student's own current, past and future batch assignments. The course filter is optional.
- `GET /v1/student/institutes/:instituteId/batches/:batchId` returns a batch only when at least one of this student's enrollment assignments references it. It includes associated course/branch, assignment date boundaries and faculty assignment history.
- Faculty projections include name, photo, professor code, subject and assignment dates/status. Internal member contact and administrative batch fields are omitted.

## Timetables, lectures and holidays

- `GET /v1/student/institutes/:instituteId/timetables?from_date=YYYY-MM-DD&to_date=YYYY-MM-DD[&course_id=:courseId][&batch_id=:batchId]` returns active recurring weekly timetable records. It does not generate lectures.
- `GET /v1/student/institutes/:instituteId/lectures?from_date=YYYY-MM-DD&to_date=YYYY-MM-DD[&course_id=:courseId][&batch_id=:batchId]` returns actual persisted lecture occurrences, including cancelled and rescheduled records. Both date filters are required and inclusive in the institute timezone. Invalid ranges are rejected.
- `GET /v1/student/institutes/:instituteId/holidays[?from_date=YYYY-MM-DD&to_date=YYYY-MM-DD][&course_id=:courseId]` returns institute-wide holidays plus holidays for the student's enrolled branches. Holiday date filters are inclusive and optional.
- Lecture access is checked against the student's enrollment and batch assignment window at the lecture's institute-local date. Reads only select existing timetable, lecture and holiday records; no academic rows are created or changed.
- Schedule results include the institute timezone. Lecture projections contain subject, faculty, batch, course, branch, location, start/end timestamps and status. Lecture notes and cancellation reasons are omitted.

## Attendance

- `GET /v1/student/institutes/:instituteId/attendance-summary[?from_date=YYYY-MM-DD&to_date=YYYY-MM-DD][&course_id=:courseId]` returns lecture totals, attended/missed counts, attendance percentage, daily counts, and course/subject aggregates for the authenticated student's own effective enrollment and batch history.
- `GET /v1/student/institutes/:instituteId/daily-attendance[?from_date=YYYY-MM-DD&to_date=YYYY-MM-DD][&course_id=:courseId][&limit=50&offset=0]` returns finalized daily attendance marks, including branch and associated non-voided institute visit check-in/check-out times.
- `GET /v1/student/institutes/:instituteId/lecture-attendance[?from_date=YYYY-MM-DD&to_date=YYYY-MM-DD][&course_id=:courseId][&batch_id=:batchId][&subject_id=:subjectId][&limit=50&offset=0]` returns finalized lecture marks with safe course, subject, faculty, batch and location projections.
- Attendance reads require the institute-scoped Student Portal context and `academic.enabled`. Student identity comes from that authorized context; query filters cannot select another student's records.
- Cancelled lectures are excluded. Present and late count as attended; absent counts as missed; excused is reported but excluded from the percentage denominator. Upcoming lectures and unmarked records do not become absences. Percentage is `null` when no eligible marks exist.
- Date filters are inclusive institute-local attendance dates. Empty history returns an empty list and zero counts. Attendance reads do not create or modify attendance sessions, marks or visits.
