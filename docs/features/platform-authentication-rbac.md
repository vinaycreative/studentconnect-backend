# Feature: platform-authentication-rbac

- **Status:** Complete
- **Branch:** feat/platform-auth-rbac
- **Owner/session:** Task 05 — Platform Admin Authentication and RBAC

## Goal & scope
- Outcome: Implement independent internal StudentConnect platform authentication and RBAC across the database schema (`07-platform.md` Part A), `src/modules/auth/platform/`, and reusable Express authorization middleware.
- In scope:
  - Migration `supabase/migrations/20261203150500_platform_auth_and_rbac.sql` for `platform_auth`, `platform_auth_sessions`, `platform_roles`, `platform_permissions`, `platform_role_permissions`, and `platform_auth_roles` with constraints, indexes, protected system-role triggers, RLS helpers (`private.current_platform_auth_id()`, `private.has_platform_permission()`), least-privilege grants, and RLS policies.
  - Seeded predefined `platform_roles` (`super_admin`, `sales`, `support`, `finance`, `operations`), initial `platform_permissions` (`platform.auth.manage`, `platform.roles.manage`), full `super_admin` grants, and a pre-configured `pending` `super_admin` `platform_auth` seed (zero plaintext credentials in SQL) plus controlled server-side superadmin bootstrap (`npm run platform:bootstrap`).
  - Independent platform auth under `/v1/auth/platform`: controlled onboarding completion, mandatory TOTP MFA enrollment/verification, login (`mfa_token` challenge -> `mfa/verify`), access/refresh token rotation (`sc_pr_` prefix, `sc_platform_refresh` cookie), session listing/revocation, logout, password change, and `GET /me` with resolved roles and permissions. No public registration.
  - Platform RBAC middleware (`requirePlatformAuth`, `requirePlatformPermission`, `requireAnyPlatformPermission`) and internal RBAC management endpoints under `/v1/platform/rbac`.
- Out of scope:
  - Customer management (`platform_customer_notes`), subscription plans/entitlements, SaaS billing, customer support, and audit log tables (`07-platform.md` Parts B–F).
  - Commercial/support permission keys beyond `platform.auth.manage` and `platform.roles.manage`.

## Contracts (only applicable entries)
- API:
  - Prefix `/v1/auth/platform`:
    - Public/token-gated: `POST /onboarding/complete` (200), `POST /mfa/enroll/confirm` (200), `POST /login` (200, `{ mfa_required: true, mfa_token, expires_in }`), `POST /mfa/verify` (200), `POST /refresh` (200).
    - Authenticated (`requirePlatformAuth`): `POST /logout` (204), `GET /me` (200, account + active roles + effective permissions), `GET /sessions` (200), `DELETE /sessions/:sessionId` (204), `DELETE /sessions` (204), `POST /change-password` (204).
  - Prefix `/v1/platform/rbac` (`requirePlatformAuth` + `requirePlatformPermission` / `requireAnyPlatformPermission`):
    - `GET /permissions`, `GET /roles`, `POST /roles`, `PATCH /roles/:roleId`, `PUT /roles/:roleId/permissions`, `POST /accounts` (controlled staff creation, no public registration), `GET /accounts/:authId/roles`, `PUT /accounts/:authId/roles`.
- Auth/authorization:
  - JWT claims: `sub = platform_auth.id`, `role = 'authenticated'`, `aud = 'authenticated'`, `iss = 'studentconnect:platform-auth'`, `session_id = platform_auth_sessions.id`, `app_metadata: { actor_type: 'platform' }`.
  - Complete isolation from institute auth (`actor_type = 'institute'`) and zero automatic access to private institute data.
  - Access TTL: 15m (`900s`); Refresh TTL: 7d (`604800s`); MFA challenge/enroll token TTL: 5m (`300s`); Onboarding token TTL: 24h (`86400s`).
- Data:
  - 6 tables in `public` (`platform_auth`, `platform_auth_sessions`, `platform_roles`, `platform_permissions`, `platform_role_permissions`, `platform_auth_roles`).
  - `platform_auth` includes nullable `password_hash` while `pending`, hashed `activation_token_hash`/`activation_token_expires_at`, and `mfa_secret_encrypted`/`mfa_enabled_at`, with DB `CHECK` requiring password + verified email + enabled MFA when `status = 'active'`.
  - Protected system-role triggers prevent deleting/archiving system roles, mutating `system_key`, stripping `super_admin` core permissions, or disabling/unassigning the last active `super_admin`.

## Acceptance criteria & verification
| ID | Observable result | Test / evidence | Status |
| --- | --- | --- | --- |
| AC-01 | Platform schema, constraints, triggers, seed, and RLS policies apply cleanly to target DB | Applied `20261203150500_platform_auth_and_rbac.sql` to `ghgspbdhbwkqrkcagtvo` + rolled-back `psql` constraint/trigger/anon checks | Verified |
| AC-02 | Controlled initial superadmin provisioning & onboarding works with zero public `/register` endpoint | `tests/platform-auth.unit.test.ts`, `tests/platform-auth.integration.test.ts` | Verified |
| AC-03 | Login requires valid password + active/verified/MFA-enrolled account and enforces TOTP MFA before issuing session | `tests/platform-auth.unit.test.ts`, `tests/platform-auth.integration.test.ts` | Verified |
| AC-04 | Refresh rotation, replay denial, session listing/revocation, logout, password change, and `/me` work via RLS | `tests/platform-auth.integration.test.ts` | Verified |
| AC-05 | `requirePlatformAuth`, `requirePlatformPermission`, and protected system-role safeguards enforce authorization and isolate from institute boundary | `tests/platform-auth.unit.test.ts`, `tests/platform-auth.integration.test.ts` | Verified |
| AC-06 | `typecheck`, `lint`, `build`, and `vitest` pass | `npm run typecheck`, `npm run lint`, `npm run build`, `npm test` (`7/7` files, `32/32` tests pass) | Verified |

## Plan / checkpoints
- [x] Author feature spec and `DEC-2026-009`
- [x] Author and verify platform auth & RBAC migration + regenerate `src/types/supabase.ts`
- [x] Implement shared crypto/TOTP/HTTP helpers and `requirePlatformAuth` / `requirePlatformPermission` middleware
- [x] Implement `src/modules/auth/platform/` (auth, MFA, RBAC, bootstrap) and mount routes in `src/app.ts`
- [x] Write unit + live Supabase integration tests and run `typecheck`, `lint`, `build`, `test`
- [x] Update `docs/database/07-platform.md`, `docs/STATE.md`, `docs/CHANGELOG.md`, and this feature spec
