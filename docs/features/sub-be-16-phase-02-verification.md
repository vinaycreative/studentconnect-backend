# SUB-BE-16 — Backend Subscription Integration Verification (Phase 02 Closure)

- **Status:** **PARTIAL / READY WITH DOCUMENTED NON-BLOCKING LIMITATIONS** (all implemented backend code, migrations, typecheck, build, 68/68 unit files, 8/8 `sub-be-*` integration files, and `platform-plans` / `platform-subscriptions` integration suites pass; commercial/external blockers remain explicitly documented below)
- **Branch:** `feat/sub-be-16-phase-02-verification`
- **No DB migration, no DB reset, no remote DB operation, no frontend edits, no real emails/payments.**

## Commercial Plan Catalog (Verified Live in Local Postgres)

| Code | Name | Status | Version | Price | Currency | Interval | Trial Days | Entitlements |
|---|---|---|---:|---:|---|---|---:|---:|
| `trial` | 30-Day Free Trial | active | v8 (published) | 0.00 | INR | annual | 30 | 37 |
| `starter` | Starter | active | v6 (published) | 14999.00 | INR | annual | 0 | 37 |
| `growth` | Growth | active | v6 (published) | 29999.00 | INR | annual | 0 | 37 |
| `professional` | Professional | active | v6 (published) | 59999.00 | INR | annual | 0 | 37 |

All 22 numeric limits across all 4 published versions match the approved specification (including `storage.bytes.limit` in decimal GB: 5B / 50B / 100B / 200B bytes, and `communication.email.trial_allowance` = 100 across the entire 30-day trial).

## Automated Verification Evidence

- `npm run typecheck && npm run build` — **PASS** (exit 0)
- `npx vitest run tests/*.unit.test.ts` — **PASS** (**68/68 files, 354/354 tests**)
- `REQUIRE_LIVE_SUPABASE=true npx vitest run tests/sub-be-*.integration.test.ts` — **PASS** (**8/8 files, 14/14 tests**)
- `REQUIRE_LIVE_SUPABASE=true npx vitest run tests/platform-plans.integration.test.ts tests/platform-subscriptions.integration.test.ts` — **PASS** (**2/2 files, 5/5 tests**)
- `npx supabase migration list --local` — **PASS** (all migrations through `20261230170000` applied and in local parity)

## Local Database Audit Findings

- **Test fixture contamination (pre-existing local DB only):** `26,335` archived non-commercial test plans and `12` active non-commercial test plans exist in local `platform_plans`; `43` active features exist (`37` commercial + `6` test fixture features). None were deleted. Public catalog APIs exclude archived/unentitled fixtures.

## Phase 03 Readiness (SaaS Billing & Payments)

- **Verdict:** **READY WITH DOCUMENTED NON-BLOCKING LIMITATIONS**
- **Missing schema (design-only in `docs/database/07-platform.md`):** `platform_subscription_invoices`, `platform_subscription_payments`, `platform_subscription_payment_allocations`, and `platform_subscription_refunds` do not yet exist in `supabase/migrations/`.
- **Existing foundations ready for Phase 03:** Owner-level `platform_subscriptions`, immutable `platform_plan_versions`, `activate_owner_subscription` / `renew_owner_subscription` / `cancel_owner_subscription` RPCs, `payment_confirmed` + `payment_reference` parameters, `subscription_type` / `is_trial` / `remaining_days`, and `access_mode` (`full` | `read_only` | `denied`).

## Unresolved Product Decisions & External Dependencies

1. **`staff_accounts.limit` counting policy (SUB-BE-06):** Catalog-only (`used: null, tracked: false`) pending product decision on owner/invitation/inactive/dual-login counting.
2. **Employee vs Professor capacity conflict (SUB-BE-06):** Professional allows 30 professors and 20 active employees; confirm relationship policy.
3. **Lifecycle counting confirmations (SUB-BE-07/08/09):** Completed sessions/batches/exams, closed assignments, converted/lost enquiries, system templates, and managed sender assignments.
4. **Communication allowance policies (SUB-BE-11):** Trial extension allowance grant, mid-month proration/rollover, timezone-change policy.
5. **Student Portal read-only policies (SUB-BE-13):** Historical entitlement resolution on expired snapshots, in-progress exam/practice attempts, in-progress assignment uploads, notification preference exception.
6. **Public Website external dependencies (SUB-BE-14):** Frontend/CDN must render HTTP `503` + `no-store` suspension page without serving stale ISR/static copies; short-lived signed storage URLs persist until TTL; custom domain DNS/TLS readiness depends on Vercel/DNS configuration.
