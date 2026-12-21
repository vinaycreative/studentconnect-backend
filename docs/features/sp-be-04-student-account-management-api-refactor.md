# SP-BE-04 — Student Account Management API Refactoring

## API ownership

Student-facing credential, login, session, identity, and institute-context routes remain under `/v1/auth/student` and `/v1/student`. Institute-authorized account management is owned by the existing institute student router under `/v1/institutes/:instituteId/students`.

| Method | Canonical path suffix |
| --- | --- |
| GET | `/:studentId/access` |
| POST | `/:studentId/access/activate` |
| POST | `/:studentId/access/activation/regenerate` |
| PATCH | `/:studentId/access/restriction` |
| POST | `/:studentId/access/recovery` |

All five endpoints use the existing institute authentication, context, active-subscription, and `student.profiles.manage` middleware chain. Profile reads and writes resolve the supplied student ID within `req.instituteContext.instituteId`. Account creation reuses the service-only atomic activation RPC; the other account lifecycle behavior and response shapes remain unchanged.

## Runtime routing diagnosis

The CRM URL and `GET` method matched the former route definition, but the local process on port 4000 had been running for about 39 hours and returned the app-level `NOT_FOUND` for both student login and account status. Restarting through `npm run dev` with Supabase CLI telemetry disabled loaded the current backend checkout. The canonical path then reached institute authentication (`401 UNAUTHENTICATED` without credentials), while the removed auth-namespace path returned `404 NOT_FOUND`.

## Verification

- Student auth/account lifecycle integration suite: 4/4 tests passed against local Supabase. Coverage verifies activation, status, credential regeneration, restriction/restoration, assisted recovery, shared-identity protection, permission denial, subscription denial, student-token rejection, cross-institute isolation, and the removed legacy route.
- Running backend: port 4000 process is the current checkout launched with `npm run dev`. Canonical route without credentials reaches institute auth and returns `401 UNAUTHENTICATED`; the old auth-namespace URL returns `404 NOT_FOUND`.
- Typecheck, lint, and production build pass. Full suite: 66 files passed, 1 failed (220/221 tests). The single failure is the pre-existing `tests/platform-plans.integration.test.ts` public catalog assertion, reproduced on pre-SP-BE-02 baseline `9317d7d` during SP-BE-03.
- No database migration or frontend code change is part of SP-BE-04.
