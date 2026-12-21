# Student Authentication & Account Lifecycle

Student-facing APIs are mounted under `/v1/auth/student`. CRM account lifecycle APIs are part of institute student management under `/v1/institutes/:instituteId/students`; they require institute authentication, active institute context and subscription, and `student.profiles.manage`.

## Student APIs

| Method | Path | Purpose |
| --- | --- | --- |
| POST | `/login` | Login with `{ identifier, password }`; identifier is a global login code or verified email. Returns a 15-minute student-scoped bearer access token and a 30-day opaque refresh token. |
| POST | `/refresh` | Rotate `{ refresh_token }` (or `sc_student_refresh` cookie when configured by the client). Previous refresh token becomes invalid. |
| POST | `/activate` | Consume `{ token, password }` activation credential and set initial password. |
| POST | `/logout` | Revoke current session. Requires student bearer token. |
| GET | `/me` | Return student identity and active institute profiles. Requires student bearer token. |
| GET | `/sessions` | List session metadata for current identity. Requires student bearer token. |
| DELETE | `/sessions/:sessionId` | Revoke an owned session. Requires student bearer token. |
| POST | `/change-password` | Change password with `{ current_password, new_password }`; revokes other sessions. Requires student bearer token. |
| POST | `/forgot-password` | Request reset with `{ email }`. Always returns `{ sent: true }`; only verified email accounts receive mail. |
| POST | `/reset-password` | Consume `{ token, password }` one-time reset credential and revoke sessions. |

Student JWTs use issuer `studentconnect:student-auth`, audience `authenticated`, and `app_metadata.actor_type = student`; institute and platform JWT issuers are not accepted by student middleware. Refresh tokens are random, stored only as SHA-256 hashes, and expire after 30 days. Passwords use Argon2id. Login and credential endpoints are rate limited.

## CRM account APIs

The paths below are relative to `/v1/institutes/:instituteId/students`.

| Method | Path | Purpose |
| --- | --- | --- |
| POST | `/:studentId/access/activate` | Create a pending account for an active profile, link it, generate a global login code, and send a one-day activation link to the profile email when present. Without email, the authorized CRM response includes the one-time activation credential. |
| POST | `/:studentId/access/activation/regenerate` | Replace an expired/pending activation credential and send it again or return it to authorized CRM when no email exists. |
| GET | `/:studentId/access` | Read profile portal-account status. |
| PATCH | `/:studentId/access/restriction` | Set `{ restricted: boolean }` on the institute profile. Does not disable the global identity. |
| POST | `/:studentId/access/recovery` | Issue one-hour one-use recovery credential when verified email recovery is unavailable. Shared identities across institutes are rejected. |

Activation/reset credentials are stored as SHA-256 hashes and consumed with conditional updates. Institute-assisted recovery revokes sessions and records an event. Institute administrators cannot read password hashes. A shared global auth identity cannot be recovered through an individual institute.

## Errors and configuration

Validation errors use the API validation response. Login uses `INVALID_CREDENTIALS` for unknown, inactive, or incorrect credentials. Credential flows use `ACTIVATION_INVALID`, `RESET_INVALID`, and `SHARED_IDENTITY_RECOVERY_BLOCKED`. Mail uses the existing SMTP configuration in `src/config/env.ts`. Optional `STUDENT_ACTIVATION_URL` and `STUDENT_PASSWORD_RESET_URL` control link destinations; defaults point at localhost development routes.

Refresh tokens may be sent in the JSON body or in the `sc_student_refresh` HttpOnly, SameSite=Lax cookie scoped to `/v1/auth/student`. Production cookies are Secure. Cookie-backed refresh requires an `Origin` exactly listed in `CORS_ORIGINS`; JSON-body token clients do not rely on ambient cookies. Override the cookie name with `STUDENT_REFRESH_COOKIE_NAME`.
