# Changelog

Track meaningful *completed* user-visible features and notable architectural changes. Do not duplicate Git history, unfinished tasks, or decisions.

## Unreleased
- Initial reusable backend foundation (not a configured product).
- Reset backend to clean foundation: removed outdated business implementations, identity endpoints, legacy auth/tenant/RBAC middleware, obsolete migrations, and domain tests pending updated product and logical database architecture specifications.
- Approved core technical decisions (`DEC-2026-001` through `DEC-2026-004`), implemented and verified the 12-table Institute Foundation database schema (`supabase/migrations/`), generated typed database definitions (`src/types/supabase.ts`), and added typed Supabase client configuration (`src/config/db.ts`).
- Implemented Task 02 — Institute Authentication (`src/modules/auth/institute/`, `/v1/auth/institute/*`) with `argon2id` credential hashing, identifier verification, HS256 Supabase-compatible JWTs, rotating refresh sessions, and reusable `requireInstituteAuth` middleware (`DEC-2026-005`, `DEC-2026-006`).
- Implemented Task 03 — Public Institute Registration, Email Activation with Password Setup, Lightweight Institute Setup, Unsubscribed `requireActiveSubscription` Gating, and Entitlement-Gated Additional Institutes (`src/modules/institutes/`, `src/middleware/subscription.middleware.ts`, `supabase/migrations/20261201114544_institute_onboarding_rpc.sql`, `DEC-2026-008`).
- Completed Institute Switching & Tenant Isolation verification and gaps (`POST /v1/auth/institute/switch`, optional `institute_id` scoping on `POST /v1/auth/institute/refresh`, `requireInstituteContext` middleware in `src/middleware/institute-context.middleware.ts` applied to `POST /v1/institutes/:instituteId/setup`, and unit + live Supabase RLS cross-tenant and membership-revocation tests).
- Implemented Task 05 — Platform Admin Authentication and RBAC (`supabase/migrations/20261203150500_platform_auth_and_rbac.sql`, `src/modules/auth/platform/`, `/v1/auth/platform/*`, `/v1/platform/rbac/*`, `requirePlatformAuth`, `requirePlatformPermission`, `src/utils/totp.ts`, and `npm run platform:bootstrap`) with mandatory TOTP MFA, rotating refresh sessions, protected system-role safeguards, seeded roles/permissions/pending superadmin, and strict cross-boundary isolation (`DEC-2026-009`).
