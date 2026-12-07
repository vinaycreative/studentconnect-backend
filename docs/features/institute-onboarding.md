# Feature: institute-onboarding

- **Status:** Complete
- **Branch:** refactor/clean-backend-foundation
- **Owner/session:** Task 03 — Adjusted Self-Service Registration, Activation & Institute Setup

## Goal & scope
- Outcome: Implement public institute registration (`POST /v1/institutes/register`) without passwords/branch forms, single-use hashed email activation with password setup (`POST /v1/institutes/activate`), prefilled post-activation setup (`POST /v1/institutes/:instituteId/setup`), backend subscription gating (`requireActiveSubscription`), and entitlement-gated additional institute creation (`POST /v1/institutes`).
- In scope:
  - Migration `supabase/migrations/20261201114544_institute_onboarding_rpc.sql`:
    - Makes `institute_auth.password_hash` nullable while `pending` (required when `active`), adds `activation_token_hash`, `activation_token_expires_at`, and `activation_sent_at`.
    - Seeds the 6 Foundation RLS permission keys into `institute_permissions`.
    - Defines `public.register_institute(...)` (atomically creates `pending` auth + `pending` institute with unique `INST-XXXXXXXX` code & slug + owner membership `branch_access_type = 'all'` + default `MAIN` branch + 5 predefined `institute_roles` + `administrator` `institute_role_permissions`).
    - Defines `public.create_additional_institute(...)` for existing active owners.
  - Endpoints under `/v1/institutes`:
    - Public: `POST /register` (`201`, strict 7-field contract and minimal confirmation message), `POST /activate` (`200`, verifies token + sets `argon2id` password + activates account + issues session), `POST /resend-activation` (`200`, cooldown + rate-limited token rotation).
    - Authenticated (`requireInstituteAuth`): `GET /onboarding/status` (`200`, prefilled pending institute & setup flag), `POST /:instituteId/setup` (`200`, owner completes optional setup fields & activates institute), `POST /` (`201` when entitled, `403 SUBSCRIPTION_ENTITLEMENT_REQUIRED` by default), `GET /` (`200`), `GET /:instituteId` (`200`).
  - Subscription enforcement: `requireActiveSubscription` middleware (`403 SUBSCRIPTION_REQUIRED` until active subscription exists) and unsubscribed `workspace_state` (`subscription_status: 'unsubscribed'`, `crm_dashboard_access: true`, `business_operations_enabled: false`).
  - Hardened auth endpoints: standalone `/v1/auth/institute/register` removed; `/v1/auth/institute/verify` rejects `pending` accounts (`403 ACTIVATION_REQUIRED`).
- Out of scope:
  - Payment gateways, `platform_plans` / `platform_subscriptions` tables, and domain-level RBAC permission keys beyond Foundation RLS.

## Acceptance criteria & verification

### Current discovery contract

`GET /v1/institutes` returns `{ data: { institutes: InstituteWithMembership[] }, pagination: { total, limit, offset } }`. Exact fields and query validation are maintained in `src/modules/institutes/institutes.types.ts` and `institutes.schema.ts`. Institute-scoped access tokens narrow discovery via RLS; use `/v1/auth/institute/switch` for a different workspace. `GET /v1/institutes/:instituteId` now enforces institute context and rejects foreign scoped tokens with `403 CROSS_TENANT_ACCESS_DENIED`, and absent active membership with `403 INSTITUTE_ACCESS_DENIED`.

| ID | Observable result | Test / evidence | Status |
| --- | --- | --- | --- |
| AC-01 | Public registration accepts only the 7 required fields (no password/branch config) and atomically creates pending auth/institute, owner, branch, roles, and permissions | `tests/institutes.unit.test.ts`, `tests/institutes.integration.test.ts` (applied & verified on `ghgspbdhbwkqrkcagtvo`) | Verified |
| AC-02 | Activation link stores only SHA-256 hash, expires, enforces resend cooldown, is single-use, sets password, verifies email, and issues CRM session | `tests/institutes.integration.test.ts`, `tests/institute-auth.integration.test.ts` | Verified |
| AC-03 | Post-activation setup prefills registration data and activates institute; unsubscribed business ops blocked by `requireActiveSubscription`; additional institutes entitlement-gated | `tests/institutes.unit.test.ts`, `tests/institutes.integration.test.ts` | Verified |
| AC-04 | Typecheck, lint, build, and full unit + live integration test suite pass | `npm run typecheck`, `npm run lint`, `npm run build`, `npm test` (5/5 files, 22/22 pass) | Verified |

## Plan / checkpoints
- [x] Author `supabase/migrations/20261201114544_institute_onboarding_rpc.sql`
- [x] Reconcile `src/modules/auth/institute/` (nullable pending password, hashed activation, restrict `/verify` to active accounts)
- [x] Implement adjusted `src/modules/institutes/` and `src/middleware/subscription.middleware.ts`
- [x] Verify typecheck, lint, build, and unit tests (`19/19` passing)
- [x] Apply remote migration `20261201114544_institute_onboarding_rpc.sql` to `ghgspbdhbwkqrkcagtvo` (with explicit approval) and run live integration suites (`22/22` passing)
