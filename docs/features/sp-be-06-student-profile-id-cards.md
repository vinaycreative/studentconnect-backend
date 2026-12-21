# SP-BE-06 — Student Profile & Digital ID Card APIs

## Scope

Read-only, authenticated, institute-scoped retrieval of a student's own profile and active digital ID card. Uses SP-BE-05's shared Student Portal context authorization. No schema migration or frontend change is required.

## API

- `GET /v1/student/institutes/:instituteId/profile` returns safe profile fields, filtered institute branding, and branches represented by active/on-hold enrollments. Administrative notes and operational fields are excluded.
- `GET /v1/student/institutes/:instituteId/id-card` returns the active persisted card with its exact scanner identifier, or `card: null` if no card is active. Revoked history/credentials are not returned.
- `/v1/student/institutes/:instituteId/context` remains authoritative for enrollment, course, branch and batch summaries.

## Format configuration

The existing card table persists the scanner identifier but no barcode-format setting. The API reports the existing default `code128`; QR and combined formats are not advertised. The smallest future selectable-format change is a validated field in institute `settings`, once the product decides its permitted value set and whether selection is shared across cards. No separate format system is introduced here.

## Verification

- [x] Own profile and institute-specific membership resolution.
- [x] Profile excludes administrative notes and includes guardian/education data.
- [x] Multi-institute profile isolation and enrollment-derived branch summary.
- [x] Active card uses the persisted scanner token and Code 128 default.
- [x] Missing and revoked card return `card: null`.
- [x] Focused Student Portal integration tests (4 tests).
- [x] CRM ID card issuance and scanner-token compatibility covered by integration tests; full suite CRM regression tests passed.
- [x] Typecheck, lint and build.
- [ ] Full backend suite: 66 files / 220 tests passed; one pre-existing platform plans public catalog assertion fails (same baseline issue recorded for SP-BE-04).
