# SUB-QA-06C.4 — Final Cross-Application Subscription Lifecycle Verification

- **Status:** BLOCKED at fixture handover; lifecycle scenarios were not run.
- **Date:** 2027-01-02.
- **Scope:** Read-only environment and fixture readiness checks. No subscription transition, application mutation, database reset, provider operation, or payment was performed.

## A. Executive summary

The required SUB-QA-06C.3 baseline is incomplete. The primary synthetic owner and active trial exist in the isolated fixture, but there is no staff login, student login, admission/enrollment and student-facing content set, secondary tenant, or published website. In addition, CRM and Student Portal are currently bundled to call `:4010` while the user's requested backend is `:4000`. SUB-QA-06C.4 §1 directs stopping when mandatory prerequisites are absent. No lifecycle result is claimed PASS.

## B. Environment and fixture readiness

| Component | Actual origin / revision | Read-only result |
|---|---|---|
| Backend requested by user | API `http://localhost:4000/v1` | `/health` and `/v1/plans` returned 200. CORS preflights from origins `http://localhost:3000` and `http://localhost:3001` returned 204 with matching `Access-Control-Allow-Origin`. Origin `http://localhost:3002` was not allowed by this API's browser CORS response. |
| CRM | `http://localhost:3000`, repo `d4393d3` | Root returned 200. Its loaded JavaScript bundles reference `http://localhost:4010/v1`, not the requested `:4000`. Prior owner authentication was verified against isolated C3 backend; no new authenticated C4 scenario was run against `:4000`. |
| Student Portal | `http://localhost:3001`, repo `fa63b6e` | Root returned 200. Its loaded JavaScript bundles also reference `http://localhost:4010/v1`; no authenticated student session exists. |
| Public Website | `http://localhost:3002`, repo `e77351f` | Root returned 404 without a tenant hostname. The website uses server-side backend configuration; no published tenant host was available for verification. |
| Prior isolated backend | API `http://localhost:4010/v1`; runtime source `3970940` | `/health` and `/v1/plans` returned 200. Supabase API `127.0.0.1:55321`, database `127.0.0.1:55322`, integration marker documented as `studentconnect-backend-integration-v1`. This is not the backend port requested for current app verification. |

Apps remain on user-selected ports 3000–3002. No app was restarted in this task. The CRM and Student Portal bundles still contain the prior process override to isolated port 4010; this does not verify their integration with the requested backend at 4000. Backend 4000 permits CORS from CRM and Student origins. Landing origin 3002 is not allowed by that API CORS response; the website's server-side request path was not verified. C3's isolated provider keys and payment processing were disabled.

Fixture handover is accurately recorded in [SUB-QA-06C.3](sub-qa-06c3-complete-shared-test-fixtures.md): institute `8e069c03-1699-4268-b176-2bc57c94aaca`, owner `sub-be-11.2ab7a048@example.com`, active trial/full access, session `SUB-QA-06C.3 Fixture Session 2026-27`, and student `STU-6012339A`. Branch usage is 1/1. CRM displayed 1/1 CRM access and disabled Add member, but its relationship to the configured, untracked `staff_accounts.limit` remains unresolved. There is no staff account, student auth, enrollment, fee record, assignment/exam/attendance/material fixture, secondary tenant, or published website.

## C. Lifecycle verification matrix

| Scenario | Backend | CRM | Student Portal | Public Website | Result |
|---|---|---|---|---|---|
| Active trial baseline | C3 owner API showed active trial/full access; current health/catalog read-only checks pass | C3 owner login and subscription/entitlement requests succeeded | No student identity or authenticated session | No published site | PARTIAL historical evidence only |
| Trial expiry | Not executed | Not executed | Not executed | Not executed | BLOCKED |
| Restoration | Not executed | Not executed | Not executed | Not executed | BLOCKED |
| Active/expired/restored paid | Not executed | Not executed | Not executed | Not executed | BLOCKED |
| Cancellation with remaining access | Not executed | Not executed | Not executed | Not executed | BLOCKED |
| Missing subscription / entitlement restriction | Not executed | Not executed | Not executed | Not executed | BLOCKED |
| Membership revocation / tenant switching / secondary tenant | Not executed | Not executed | Not executed | Not executed | BLOCKED |
| Published website suspension/restoration | Not executed; no website fixture | Not executed | N/A | Root returned 404 without tenant host; this is not suspension evidence | BLOCKED |

## D. Authenticated browser evidence

Only the synthetic owner CRM login was authenticated in the prior C3 task. It is not represented as a current C4 lifecycle check. Staff and student authenticated sessions are unavailable. No trial-expiry or restoration browser action was performed.

## E. Website HTTP verification

The generic local website root returned HTTP 404. No published synthetic hostname, nested page or enquiry form exists to test. Active-site HTTP 200, expired-site HTTP 503, cache headers, private preview and restoration were not tested.

## F. Quota, authorization and privacy verification

The prior C3 CRM evidence showed one active student used of 100 and the owner as the sole CRM member; branch usage was 1/1. CRM displayed 1/1 CRM access, but staff account counting semantics remain unresolved. No further quota or authorization mutations were made. Staff/student authorization, tenant isolation and private subscription-data exposure were not exercised in this task.

## G. Data preservation

No lifecycle fixture or database write was performed in C4. A fresh read-only PostgreSQL transaction on the normal development project returned plans/versions/entitlements `4/4/148`; subscriptions/trial claims/overrides `2/2/0`; institutes/branches/memberships `12,730/15,744/19,342`; students/shared files/communication ledger `6,391/560/104`; websites/domains `375/74`. These match the C3 before/after counts. The transaction was rolled back; no reset was run.

## H. Confirmed defects

No application defect was confirmed. Required fixtures are missing; the CRM access counter’s relationship to the untracked staff limit remains unresolved and was not classified as a defect. Website 404 is consistent with no published tenant host.

## I. Files changed

Documentation only: this C4 blocker report, `docs/STATE.md`, and `docs/CHANGELOG.md`. No source, tests, fixtures or schema changed.

## J. Remaining limitations

The staff/student sessions, academic and financial records, student-facing content, secondary tenant and published website must be prepared before lifecycle verification. Do not change plan limits or create overrides outside the approved task scope. Deployment CDN, DNS and TLS were not involved.

## K. Final readiness

SUB-QA-06C.4 is **BLOCKED** and all lifecycle checks remain outstanding. Resolve the frontend API target mismatch, then prepare the missing fixtures through approved supported flows while preserving the primary owner’s active trial. SUB-QA-06D final milestone closure cannot begin.
