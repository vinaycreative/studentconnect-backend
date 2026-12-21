# Student Portal Read APIs

All routes require a Student Portal access token, an institute-specific active student membership, an active institute, eligible subscription and `student_portal.enabled`. Profile and ID-card reads resolve the student from the authenticated identity and selected institute.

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
