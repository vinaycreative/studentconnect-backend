# SUB-QA-06C.1A — Backend Subscription Overview Response Contract Correction

- **Status:** PASS for backend implementation and automated verification; full cross-application browser handover remains pending.
- **Branch:** `fix/sub-qa-06c1-owner-overview-usage-access-mode`
- **Date:** 2027-01-02.

## A. Overall status

The owner current-subscription response now includes the required nested `usage.access_mode` field. It is derived from exactly the same authoritative value as the top-level `access_mode`; no subscription policy or access calculation changed.

## B. Confirmed root cause

The affected endpoint is `GET /v1/subscriptions/current`. Before correction, `resolveOverviewWithClient()` in `src/modules/platform/subscriptions/subscriptions.repository.ts` built usage metrics with `buildOwnerUsageReport()` and returned the result without `access_mode`. `getOwnerCurrentSubscription()` returned that overview unchanged. The separate `getOwnerUsage()` service method already appended `overview.access_mode`, so its response had the field.

The CRM’s prior browser reported a Zod `invalid_value` at `data.usage.access_mode`. Its raw HTTP body was not captured during SUB-QA-06C. The before shape is confirmed by the response producer: nested usage had `owner_auth_id`, `subscription_status`, `owner_limits`, and `institutes`, but no `access_mode`.

## C. Implementation

Files changed:

- `src/modules/platform/subscriptions/subscriptions.repository.ts`
- `src/modules/platform/subscriptions/subscriptions.types.ts`
- `tests/sub-be-12-subscription-expiration-readonly.integration.test.ts`
- `tests/sub-be-15-subscription-entitlement-usage-apis.unit.test.ts`
- `tests/platform-subscriptions.unit.test.ts`
- `docs/STATE.md`
- `docs/CHANGELOG.md`
- This report.

`resolveOverviewWithClient()` computes `accessMode` once and uses it for both the top-level overview and nested usage. `OwnerUsageReport.access_mode` is now required. The internal `buildOwnerUsageReport()` metric aggregation returns `Omit<OwnerUsageReport, 'access_mode'>`, preserving its internal separation from access resolution. `getOwnerUsage()` continues adding the same authoritative value.

No migration, API route, response envelope, authorization, subscription classification, entitlement calculation, pricing, or quota policy changed.

## D. API response verification

The guarded isolated integration test sends HTTP requests through the current route using a newly activated synthetic owner and the isolated test database. Assertions confirm these sanitized response excerpts:

| State | `GET /v1/subscriptions/current` | `GET /v1/subscriptions/usage` | Evidence |
|---|---|---|---|
| Active trial | `data.access_mode = full`; `data.usage.access_mode = full`; `current_subscription.subscription_type = trial`; `is_trial = true` | `data.access_mode = full` | Live isolated HTTP integration |
| Active paid | Top-level and nested usage access are both `full`; subscription type is `paid`; `is_trial = false` | `data.access_mode = full` | Live isolated HTTP integration using service activation fixture, no payment transaction |
| Expired paid | Top-level and nested usage access are both `read_only` | `data.access_mode = read_only` | Live isolated HTTP integration after supported fixture status transition |
| Restored paid | Top-level and nested usage access return to `full` | `data.access_mode = full` | Live isolated HTTP integration after a new active fixture subscription |
| Denied | Top-level and nested usage access are both `denied` | — | HTTP route serialization unit test using a denied service fixture; existing policy unit test also verifies the `unsubscribed → denied` mapping |

Owner endpoints were requested with the synthetic owner’s activation session. The test also retains institute entitlements and usage assertions. The denied case is not backed by a live no-subscription owner in the isolated DB; this remains a limitation of the fixture used here.

The standalone owner usage endpoint retains its response shape and metric data; it still returns the existing authoritative access mode. The CRM’s existing Zod contract (`full | read_only | denied`) can consume the corrected current response without a CRM code change.

## E. Automated verification

| Command | Result |
|---|---|
| Focused guarded isolated integration test for `tests/sub-be-12-subscription-expiration-readonly.integration.test.ts` | PASS — 1 file / 1 test |
| `npm run test:unit` | PASS — 71 files / 371 tests |
| `npm run typecheck` | PASS — exit 0 |
| `npm run lint` | PASS — exit 0 |
| `npm run build` | PASS — exit 0 |
| `npm test` after guarded isolated database reset | PASS — 149 files / 522 tests, 0 failed, 0 skipped |

The existing live test validates active trial, active paid, expired read-only, and restored access through the serialized HTTP responses. Unit coverage validates the `denied` policy mapping and all three mode values in the owner route response envelope.

## F. Development database preservation

The normal development database was only queried inside read-only transactions. Before and after counts were identical:

| Dataset | Before | After |
|---|---:|---:|
| Plans / versions / entitlements | 4 / 4 / 148 | 4 / 4 / 148 |
| Subscriptions / trial claims / overrides | 2 / 2 / 0 | 2 / 2 / 0 |
| Institutes / branches / memberships | 12,730 / 15,744 / 19,342 | 12,730 / 15,744 / 19,342 |
| Students / shared files / communication credit ledger | 6,391 / 560 / 104 | 6,391 / 560 / 104 |
| Institute websites / domains | 375 / 74 | 375 / 74 |

Only `studentconnect-backend-integration` was reset for the clean full-suite run. No normal development subscription or business record was modified.

## G. CRM handover

CRM can keep its existing strict schema and API client unchanged. The fixed owner overview response now satisfies the documented nested usage contract for full, read-only, and denied modes. The isolated CRM browser check still needs to be repeated after this backend branch is available to the CRM runtime. It must verify that the subscription overview card renders without a Zod error for the active owner.

SUB-QA-06C overall cross-application release readiness remains PARTIAL. No CRM runtime, Student Portal, or Website code was changed.
