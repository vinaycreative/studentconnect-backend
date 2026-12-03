# Feature: institute-authentication

- **Status:** Complete
- **Branch:** refactor/clean-backend-foundation
- **Owner/session:** Task 02 — Institute Authentication

## Goal & scope
- Outcome: Implement boundary-isolated institute CRM authentication under `src/modules/auth/institute/` with reusable Express middleware, `argon2id` credential hashing, identifier verification, backend-minted Supabase-compatible HS256 JWTs (`DEC-2026-002`, `DEC-2026-005`), and persistent revocable refresh sessions.
- In scope:
  - Secondary identifier verification (`POST /v1/auth/institute/verify`, `POST /v1/auth/institute/resend-verification`) for already-active accounts using HKDF domain-separated HMAC tokens and conditional DB updates (`email_verified_at` / `phone_verified_at`). Standalone `/register` and pending-account activation were superseded by `DEC-2026-008` (`POST /v1/institutes/register` & `POST /v1/institutes/activate`).
  - Login (`POST /v1/auth/institute/login`) enforcing account status and verification of the specific login identifier used.
  - Refresh token rotation with reuse revocation (`POST /v1/auth/institute/refresh`), opaque SHA-256 hashed tokens in `institute_auth_sessions`, `HttpOnly` cookie + JSON response transport.
  - Current account details (`GET /v1/auth/institute/me`), session listing (`GET /v1/auth/institute/sessions`), single/bulk session revocation (`DELETE /v1/auth/institute/sessions/:sessionId`, `DELETE /v1/auth/institute/sessions`), logout (`POST /v1/auth/institute/logout`), and password change (`POST /v1/auth/institute/change-password`).
  - Reusable `requireInstituteAuth` middleware (`src/middleware/institute-auth.middleware.ts`) and auth `rateLimit` middleware (`src/middleware/rate-limit.middleware.ts`).
- Out of scope:
  - Student and platform authentication boundaries.
  - Institute onboarding RPC, workspace selection, and role-based authorization (`institute_members`, `institute_roles`).
  - Password reset/recovery, MFA, and external email/SMS delivery providers.

## Contracts (only applicable entries)
- API:
  - Prefix: `/v1/auth/institute`
  - Public endpoints: `POST /verify` (200, active accounts only), `POST /resend-verification` (200), `POST /login` (200), `POST /refresh` (200)
  - Authenticated endpoints (`requireInstituteAuth`): `POST /logout` (204), `GET /me` (200), `GET /sessions` (200), `DELETE /sessions/:sessionId` (204), `DELETE /sessions` (204), `POST /change-password` (204)
  - Standard `{ data }` and `{ error: { code, message } }` envelopes.
- Auth/authorization:
  - JWT claims: `sub = institute_auth.id`, `role = 'authenticated'`, `aud = 'authenticated'`, `iss = 'studentconnect:institute-auth'`, `session_id = institute_auth_sessions.id`, `app_metadata: { actor_type: 'institute' }`.
  - Tokens minted with `SUPABASE_JWT_SECRET` (HS256); verified in `requireInstituteAuth` and validated against `institute_auth_sessions` via `userDb(accessToken)`.
  - Access TTL: 15m (`900s`); Refresh TTL: 30d (`2592000s`); Verification token TTL: 15m (`900s`).
- Data:
  - Uses `public.institute_auth` and `public.institute_auth_sessions` (extended in `20261201114544_institute_onboarding_rpc.sql` per `DEC-2026-008` for nullable pending `password_hash` and hashed activation tokens).
  - Database-generated primary keys via `gen_random_uuid()` (`DEC-2026-006`).
- Impacted modules and existing patterns to reuse:
  - `src/config/db.ts` (`adminDb`, `userDb`), `src/config/env.ts`, `src/middleware/error.middleware.ts` (`AppError`), `src/app.ts`, `src/shared/express.d.ts`, `src/shared/logger.ts`.

## Acceptance criteria & verification
| ID | Observable result | Test / evidence | Status |
| --- | --- | --- | --- |
| AC-01 | Registration normalizes identifiers, hashes passwords with `argon2id`, enforces uniqueness, and starts `pending` | `tests/institute-auth.unit.test.ts`, `tests/institute-auth.integration.test.ts` | Verified |
| AC-02 | Login rejects unverified identifiers, disabled accounts, and invalid passwords; verified login creates session and mints Supabase-compatible JWT | `tests/institute-auth.integration.test.ts` | Verified |
| AC-03 | `requireInstituteAuth`, `GET /me`, and `GET /sessions` verify live `userDb(accessToken)` + RLS enforcement | `tests/institute-auth.unit.test.ts`, `tests/institute-auth.integration.test.ts` | Verified |
| AC-04 | Refresh rotation issues new tokens and revokes reused/compromised sessions; logout & DELETE sessions revoke access immediately | `tests/institute-auth.integration.test.ts` | Verified |
| AC-05 | Typecheck, lint, build, and full Vitest suite pass | `npm run typecheck`, `npm run lint`, `npm run build`, `npm test` (17/17 pass) | Verified |

## Plan / checkpoints
- [x] Author feature specification and resolve JWT signing secret with live Supabase
- [x] Add env configuration, JWT/HMAC crypto utilities, and Express request types
- [x] Implement `src/middleware/institute-auth.middleware.ts` and `src/middleware/rate-limit.middleware.ts`
- [x] Implement `src/modules/auth/institute/` and mount routes in `src/app.ts`
- [x] Run unit + live Supabase integration verification, `typecheck`, `lint`, `build`, `test`
- [x] Update `docs/DECISIONS.md`, `docs/STATE.md`, `docs/CHANGELOG.md`, `docs/database/01-foundation.md`, and this feature spec
