# SP-BE-03 — Student Auth Integration & Security Verification

## Scope and result

Verified the SP-BE-01 and SP-BE-02 APIs against local Supabase records. Student identity resolution, institute switching, profile membership checks, subscription/portal entitlement checks, and supported response fields are documented in [student-institute-context.md](./student-institute-context.md) and [student-authentication.md](./student-authentication.md).

## Security checks

- Student bearer tokens are rejected by institute and platform endpoints. Validly signed institute and platform issuer tokens are rejected by student middleware.
- Context resolution derives the student profile from the authenticated `auth_id` and selected institute; unknown institutes and cross-institute CRM lookups fail closed.
- Restricting one student profile blocks context for that institute while another membership remains usable. Restoring the profile restores context. Suspending the institute or removing its effective subscription blocks context.
- Refresh rotation is conditional; concurrent consumption cannot produce two rotated sessions. Reuse revokes active sessions.
- Activation and password reset credentials are hashed, expire, and are consumed once. Recovery revokes prior sessions.
- Institute-assisted recovery refuses an identity linked to multiple institutes, including when no verified email exists. The student must recover through verified email or another approved proof/recovery channel; no multi-institute administrative recovery is implemented.
- Login, activation, reset, and refresh routes use the existing per-IP limiter. Refresh cookies are HttpOnly, SameSite=Lax, path-scoped, Secure in production, and require an allowed `Origin` when used as the credential. CORS origins remain deployment configuration.
- API logs record request method/path/status/timing and do not include request bodies, cookies, or authorization headers. Student context omits private institute settings and account secrets.

## Database and transaction checks

Forward migrations `20261220120000_student_auth_lifecycle.sql`, `20261220130000_sp_be_02_student_membership_uniqueness.sql`, and `20261220140000_sp_be_03_student_auth_atomicity.sql` replayed from a clean isolated local Supabase project. Verified authentication credential columns, audit table, global case-insensitive login/email indexes, partial unique `(institute_id, auth_id)` index, and service-only execution grants on account lifecycle RPCs. The existing local database was not reset. Concurrent CRM activation produced one account/profile link and one conflict response; no duplicate membership remained.

CRM activation now locks the institute student row and creates/links the student identity plus audit event in one service-only database transaction. Password reset consumes its credential, updates the password, revokes sessions, and writes the audit event transactionally. Password change similarly updates the password and revokes other sessions in one transaction. Student credentials and password hashes are still computed in the API process before calling these service-only RPCs.

## Baseline regression

`tests/platform-plans.integration.test.ts` fails at its public list assertion (`publicMatch` is undefined) on current `dev` and on the pre-SP-BE-02 baseline commit `9317d7d`, using the same local Supabase project. SP-BE-02 did not modify platform plan files or that test. The failure predates SP-BE-02; its assertion was not weakened and platform business logic was not changed.

## Student Portal API readiness

- Authentication and session: login, activation, refresh/rotation, logout, session listing/revocation, password change, email recovery, and reset are mounted under `/v1/auth/student`.
- CRM lifecycle: institute-authorized activation, activation regeneration, account status, restriction/restoration, and institute-assisted recovery are part of the institute student-management API at `/v1/institutes/:instituteId/students/:studentId/access`.
- Membership/context: `/v1/student/institutes` and `/v1/student/institutes/:instituteId/context` discover and switch only to authorized memberships; context returns institute branding and the institute-specific student record.
- CRM account management and Student Portal integration have no API contract blocker found in this verification. The documented recovery limitation remains: institute-assisted recovery is blocked for shared identities; when such an identity has no verified email, the student needs a separately approved proof/recovery channel.

## Verification run

- Focused student auth/security integration: passed (4 tests).
- Existing email activation, institute auth, and platform auth regressions: passed (4 files, 7 tests, including student suite in the combined run).
- Full backend suite: 66 files passed, 1 failed; 220/221 tests. The only failure is the baseline platform plans catalog assertion above.
- Typecheck, lint, and production build: passed.
