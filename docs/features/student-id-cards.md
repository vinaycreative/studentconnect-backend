# Student ID Card Management APIs (Milestone 03)

- **Status:** Implemented and verified on feature branch; pending integration approval
- **Decision:** `DEC-2026-031`

## Scope

Manage printed/digital card identifiers and return card-ready student/institute data. Clients own card layout, barcode rendering and printing. The feature does not create attendance records or change student codes, enrollment history, branding infrastructure or photo storage.

## API

Base: `/v1/institutes/:instituteId`

- `POST /student-id-cards/issue` accepts `cards` with 1–100 entries: `{ student_id, external_identifier? }`. Missing `external_identifier` generates a StudentConnect token. The request is atomic; existing active cards and duplicate IDs reject the full request.
- `GET /students/:studentId/id-cards` returns card history and card-ready student/institute data. Revoked token values are redacted.
- `POST /student-id-cards/:cardId/replace` atomically revokes the active card and issues a generated or supplied external identifier.
- `POST /student-id-cards/:cardId/revoke` revokes the active card with a required reason.
- `POST /student-id-cards/resolve` resolves an exact identifier within the authenticated institute and returns only student ID, name, permanent code and photo URL. Inactive or archived students and revoked cards do not resolve.

Card-ready data includes student name, permanent student code, photo URL, card token, institute name/logo and institute email/phone/address/city/state. It omits unrelated personal information.

## Data and security

- Reuses `students`, `institutes.branding`, and existing student profile RBAC/subscription controls.
- Adds only `student_id_cards`; source is `studentconnect` or `external`, state is `active` or `revoked`.
- Tenant-aware foreign keys, RLS reads, restricted direct authenticated writes, authenticated transaction RPC mutations, unique institute token (including revoked history) and a partial one-active-card-per-student index protect card data.
- Replacement and revocation are atomic. Student archival revokes an active card in the archival transaction. Inactive students cannot resolve identifiers. Transfers, enrollment completion and card age do not automatically invalidate cards.
- StudentConnect card tokens use a prefix plus a database-generated unpredictable UUID. External identifiers are preserved exactly; neither token type can be reused after revocation.
- No attendance writing, backend PDF generation, card expiration, or ID-specific entitlement is included.

## Verification

Focused verification passed (2 files / 4 tests), as did typecheck, lint, build and local migration status. The full suite had 166 passing tests and one unrelated failure in `tests/platform-plans.integration.test.ts`: its public `GET /v1/plans` request returned 500. No database reset or remote database operation was performed. Integration into `dev` requires separate approval.
