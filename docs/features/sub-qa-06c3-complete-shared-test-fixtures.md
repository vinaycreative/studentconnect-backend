# SUB-QA-06C.3 — Complete Shared Test Fixtures

- **Status:** PARTIAL.
- **Date:** 2027-01-02.
- **Scope:** Isolated environment and fixture preparation only. No application source, schema, subscription policy, normal development data, real provider, or payment operation was changed.

## A. Overall status

The isolated stack is reachable, its owner can authenticate through CRM, and its active trial returns full access. One academic session and one synthetic student profile with guardian details were created in the isolated database. The plan allows only one branch and one CRM member, already consumed by the main branch and owner. No staff or student authentication, academic enrollment/finance/content, secondary tenant, or published website was prepared. The acceptance criteria are not met.

## B. Environment

| Component | Runtime | Evidence |
|---|---|---|
| Backend | `http://localhost:4010/v1`, source revision `3970940` | Health and plan catalog returned HTTP 200. Dedicated Supabase API `127.0.0.1:55321`, PostgreSQL `127.0.0.1:55322`, marker `studentconnect-backend-integration-v1`. |
| CRM | `http://localhost:3000` | Root returned HTTP 200. Process-only `NEXT_PUBLIC_API_BASE_URL=http://localhost:4010/v1`; owner login succeeded and isolated subscription/session/student API requests returned 200. |
| Student Portal | `http://localhost:3001` | Root returned HTTP 200. Process-only API origin targets `http://localhost:4010/v1`; no authenticated student session was verified. |
| Public Website | `http://localhost:3002` | Root returned HTTP 404 without a published synthetic tenant hostname. Process-only backend origin targets `http://localhost:4010/v1`; host base is `localtest.me`. |
| Normal backend | `http://localhost:4000` | Left running against normal local Supabase. No fixture writes were directed to it. |

The CRM, Student Portal and Website remain on the user’s requested ports `3000`, `3001`, and `3002`. After explicit user approval, their existing processes were restarted on those same ports with process-only API overrides. No `.env` file was edited. Isolated provider key lengths were zero; worker and payment provider activity remained disabled. No database reset was run.

## C. Fixture inventory

| Fixture | Identifier / relationship | Result |
|---|---|---|
| Primary institute | `8e069c03-1699-4268-b176-2bc57c94aaca`, `Allowance Institute 2ab7a048` | Existing synthetic active institute; retained its existing active trial. |
| Owner | `sub-be-11.2ab7a048@example.com` | Isolated API login succeeded. Secret is stored only in ignored `.local/sub-qa-06c3.credentials` (mode 0600); it is not included here. |
| Trial/access | Existing owner trial, ends `2027-02-01T04:45:05Z` | Current subscription, entitlement and usage endpoints returned 200; effective access was full; 38 entitlement entries were returned. |
| Branch | Existing default `MAIN` / `Main Branch` | Active. Branch usage is 1/1; no additional branch can be created within current plan limits. |
| CRM membership | Existing owner membership | Active. The CRM UI displayed `1 / 1` CRM access and disabled Add member. Staff account counting is unresolved and `staff_accounts.limit` is untracked, so this UI result does not establish the approved staff account cap. No quota override or bypass was added. |
| Academic session | `SUB-QA-06C.3 Fixture Session 2026-27` | Created and visible in CRM, dates 2026-06-01 through 2027-05-31, status Upcoming. |
| Student | `SUBQA06C3 Fixture Student`, `STU-6012339A` | Created active in CRM with one synthetic guardian and education details. Active student usage rose to 1/100. No portal account, admission, course/batch enrollment, fee agreement, installment, or receipt exists. |

The prior isolated student rows from SUB-QA-06C.2 remain archived. No secondary institute or website was created or published during this run.

## D. Authentication verification

- **Owner:** PASS. Login through CRM `localhost:3000` reached the isolated backend. Subscription, institute, entitlement and usage requests returned 200.
- **Staff:** NOT PREPARED. The CRM UI displayed 1/1 CRM access and disabled Add member. The approved staff account limit is configured but untracked, and its counting/enforcement semantics remain unresolved; no extra membership was inserted and no inference was made that the approved cap is 1.
- **Student:** NOT VERIFIED. The created profile has no linked Student Portal authentication account. Creating the profile alone does not meet this criterion.

## E. Application baseline verification

- CRM root: HTTP 200; authenticated owner session and synthetic institute data were visible. CRM sessions showed the newly created session. Student directory showed the synthetic student and `1 / 100` active usage.
- Student Portal root: HTTP 200 for the unauthenticated app shell; no authenticated API request or student dashboard was verified.
- Website root: HTTP 404 without a published tenant hostname. No published homepage, nested page, course content, or public enquiry form was verified.
- Isolated backend health and plan catalog: HTTP 200. Normal backend remained separate on port 4000.

The CRM dashboard displayed aggregate sample values inconsistent with isolated database counts. They were not treated as authoritative fixture evidence. CRM showed no branch or staff capacity beyond the owner’s existing limits.

## F. Lifecycle preparation

The primary institute remains in its active trial/full-access state. No expiry, restoration, paid, cancellation, missing-subscription, or override lifecycle transition was executed. Existing backend integration coverage already exercises active trial, active paid, expired paid and restored paid response states, including service-backed subscription fixture transitions; see [SUB-QA-06C.1A](sub-qa-06c1a-backend-subscription-overview-response-contract-correction.md). Those tests do not prepare reusable browser fixtures. SUB-QA-06C.4 must use the existing guarded isolated integration environment and supported subscription service operations; it must not change the clock or create a permanent runtime endpoint.

## G. Fixture reuse

The dedicated integration environment is managed by the backend’s existing commands:

```sh
cd /Users/vinay/Workspace/vinaycreative/Student-Connect/studentconnect-backend
npm run test:db:start
```

Do not run the reset command for this fixture set; a reset removes it and requires explicit approval under [LOCAL_DEVELOPMENT.md](../LOCAL_DEVELOPMENT.md). The ignored owner credential is in `.local/sub-qa-06c3.credentials`. Start the API on port 4010 using the existing `scripts/integration-test-env.mjs` identity/marker validation and process variables documented in the prior SUB-QA-06C report. Start the existing app workspaces on the same ports, with process-only overrides:

```sh
# CRM workspace
NEXT_PUBLIC_API_BASE_URL=http://localhost:4010/v1 npm run dev -- --port 3000

# Student Portal workspace
NEXT_PUBLIC_API_BASE_URL=http://localhost:4010/v1 npm run dev -- --port 3001

# Public Website workspace
BACKEND_API_BASE_URL=http://localhost:4010 WEBSITE_BASE_DOMAIN=localtest.me npm run dev -- --port 3002
```

Confirm backend marker, API origins and `/health` before mutating any fixture. The primary institute UUID and owner identifier are recorded in section C. No repeatable command currently provisions the full cross-app fixture graph; the existing setup is partial and manual. Staff, student auth, academic/enrollment/content and website setup still need supported flows after their blockers are resolved.

## H. Development database preservation

Read-only before/after counts of normal local Supabase were identical:

| Dataset | Before | After |
|---|---:|---:|
| Plans / versions / entitlements | 4 / 4 / 148 | 4 / 4 / 148 |
| Subscriptions / trial claims / overrides | 2 / 2 / 0 | 2 / 2 / 0 |
| Institutes / branches / memberships | 12,730 / 15,744 / 19,342 | 12,730 / 15,744 / 19,342 |
| Students / shared files / communication ledger | 6,391 / 560 / 104 | 6,391 / 560 / 104 |
| Websites / domains | 375 / 74 | 375 / 74 |

All mutations in this run were sent through CRM to isolated API `localhost:4010`. The normal database was not reset or mutated.

## I. Files changed

Backend repository documentation only: this report, `docs/STATE.md`, and `docs/CHANGELOG.md`. No application source or test code changed. The local credentials file is ignored and is not tracked.

## J. Remaining blockers

- The CRM UI blocked Add member at 1/1 CRM access. The relationship between that UI counter and the configured, untracked `staff_accounts.limit` remains unresolved; supported staff fixture creation was not available in this run.
- A second branch is blocked by the current 1/1 branch limit.
- Student authentication, enrollment, academic content, financial records, student-visible notices, and attendance/exam/assignment fixtures remain absent.
- No secondary tenant or published institute website exists.
- Student Portal authenticated behavior, published website HTTP 200, additional public page, course content and enquiry form remain unverified.
- No reusable full fixture preparation command exists yet.

No confirmed application defect was established by this partial preparation. A plan quota limit is a fixture constraint, not a defect.

## K. Final readiness

**SUB-QA-06C.4 cannot begin its cross-application scenarios with the required baseline yet.** Resolve the fixture constraints through an approved plan/fixture choice, then create and verify staff and student authentication, required academic/financial/content records, a secondary tenant, and a published website. Keep the primary owner’s active trial/full-access state intact. Milestone 07 remains open.
