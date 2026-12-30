# SUB-QA-01 — Backend Subscription Final Integration Verification

- **Status:** PARTIAL. The live public catalog, current plan versions, entitlement values, runtime process, API documentation, database constraints, typecheck, lint, build and focused unit tests passed. Full database-backed integration verification is blocked because the repository points those tests at the shared development database and has no isolated integration database configured.
- **Branch:** `feat/sub-qa-01-backend-final-verification`
- **Scope:** Backend review only. No payment functionality, frontend code or subscription records were changed during this QA task.

## Environment and catalog

- Supabase API and PostgreSQL are loopback local (`127.0.0.1:54321` / `127.0.0.1:54322`). The listener on port 4000 is PID 83588, started from this backend repository and running `node --import tsx src/server.ts`.
- The live API returned HTTP 200 for `/v1/plans` and all four `/v1/plans/:planCode` lookups. Current responses match the CRM contract.
- Final database read: 4 plan identities, 0 archived identities, 4 published versions, 148 plan entitlements (37 per version), 38 feature definitions, 0 `custom.test_cap_*` features, 2 subscriptions, 2 claims, 0 overrides, and 0 subscriptions referring to noncanonical plans.

| Code | Public type / interval | Price | Current version | Trial days | GST included |
|---|---|---:|---:|---:|---|
| `trial` | trial / trial | INR 0.00 | v8 | 30 | false |
| `starter` | paid / annual | INR 14,999.00 | v6 | 0 | false |
| `growth` | paid / annual | INR 29,999.00 | v6 | 0 | false |
| `professional` | paid / annual | INR 59,999.00 | v6 | 0 | false |

The trial database interval remains `annual` for subscription compatibility; the public API correctly serializes it as `trial`. No monthly commercial plan is present. The DB has one current published version for each identity; no duplicate catalog identities remain.

**Snapshot note:** An earlier read during this task saw 5,895 plan identities. A later read saw the clean four-plan catalog. No catalog cleanup transaction committed during SUB-QA-01, so the change occurred outside this QA run and its attribution is unknown. The prior SUB-BE-MNT-02 authorized operation had already removed the audited `be07_scale_*` fixtures.

## Database integrity and trials

- Published plan version, published entitlement, subscription-history, trial-claim and communication-credit-ledger deletion guards were exercised with caught failures. All six relevant triggers are enabled; all foreign keys are validated.
- Existing claims and subscriptions remain owner scoped. The database contains two trial subscriptions and two claims. Both rows have a 30-day interval: `2026-12-30 15:47:53.736749+00` through `2027-01-29 15:47:53.736749+00`; remaining days at verification were 30.
- Trial activation code requires an active account with verified email, locks the owner row, checks the one-time owner claim and refuses existing subscription history. Existing trial claims are unique by owner. Concurrency coverage exists in prior integration tests, but was not rerun against this shared database.
- The available `active-academic` local seed login succeeds, but its current subscription API response is `unsubscribed` / `denied`; the institute is active. It cannot serve as a live active-subscription fixture. Credentials for the two owners with stored trial claims were not available in the authorized local seed file, so trial DTO fields were verified in database state and public serialization, not through those owners' authenticated API sessions.

| Lifecycle scenario | Evidence in this QA run | Result |
|---|---|---|
| Active 30-day trial | Two current DB rows, both exact 30 days | PARTIAL; authenticated owner DTO not available |
| Expired trial | Existing lifecycle unit/integration coverage in repository | BLOCKED for fresh live DB test |
| Active paid / expired paid | No active paid subscription in current DB; payment lifecycle is deferred | BLOCKED live; payment activation remains deferred |
| Cancelled with remaining access / scheduled | Existing access-mode code and prior tests; no safe live fixture | PARTIAL, prior evidence only |
| Missing subscription | Authenticated seed owner returned HTTP 200 with `unsubscribed` / `denied` | PASS |
| Override precedence | Repository unit tests pass; no live override rows | PARTIAL, unit evidence only |

## Entitlements and resource quota configuration

The live published plan entitlements match the approved values. All 15 Boolean feature groups are enabled across all four plans. Enabled `null` numeric limits represent unlimited capacity; SMS and WhatsApp have zero included capacity while their Boolean features remain enabled.

| Resource | Trial | Starter | Growth | Professional |
|---|---:|---:|---:|---:|
| Institutes | 1 | 1 | 1 | 1 |
| Branches | 1 | 1 | 2 | 3 |
| Students | 100 | 200 | 400 | 500 |
| Employees | 3 | 5 | 10 | 20 |
| Staff accounts | 3 | 10 | 20 | 20 |
| Professors | 3 | 10 | 20 | 30 |
| Custom roles | 3 | 20 | 30 | 40 |
| Academic sessions | 10 | 20 | 30 | 40 |
| Courses | 3 | Unlimited | Unlimited | Unlimited |
| Subjects | 3 | Unlimited | Unlimited | Unlimited |
| Batches | 1 | 10 | Unlimited | Unlimited |
| Classrooms | 1 | 10 | Unlimited | Unlimited |
| Enquiries | 100 | Unlimited | Unlimited | Unlimited |
| Enrollments | 100 | Unlimited | Unlimited | Unlimited |
| Assignments | 5 | Unlimited | Unlimited | Unlimited |
| Examinations | 1 | Unlimited | Unlimited | Unlimited |
| Communication templates | 5 | Unlimited | Unlimited | Unlimited |
| Communication senders | 5 | Unlimited | Unlimited | Unlimited |
| File storage | 5,000,000,000 B | 50,000,000,000 B | 100,000,000,000 B | 200,000,000,000 B |

The quota modules use the existing database-side counter and transaction paths documented in SUB-BE-05 through SUB-BE-10. Their live concurrency, bulk-operation and exact-boundary integration suites were not rerun because they would write to shared development data. Existing over-quota resources are not deleted or deactivated by subscription resolution.

### Staff account limitation

`staff_accounts.limit` is configured at the values above but is not tracked or enforced. Owner usage reports it with `used: null`, `tracked: false`; institute snapshots omit it. The counting rule for owners, pending invitations, inactive memberships and dual employee/professor logins is still unapproved. Do not present it as enforced until that policy is decided.

## Access enforcement and application contracts

### CRM

- `full` permits operations subject to existing RBAC, branch authorization, entitlements and quotas.
- `read_only` allows authorized reads and rejects restricted mutations with HTTP 403 `SUBSCRIPTION_READ_ONLY`.
- `denied` rejects subscription-required operations with HTTP 403 `SUBSCRIPTION_REQUIRED`.
- Existing account/security and safety/takedown exceptions remain documented in SUB-BE-12 and SUB-BE-14.
- SUB-FE-10's latest CRM state reports 14/15 automated suites passing, TypeScript and focused lint passing, and 85/85 production routes built. Its one failing suite is a website-preview environment test. Live browser verification remains pending.

| CRM operation group | `full` | `read_only` | `denied` | Evidence status |
|---|---|---|---|---|
| Institute, branch, employee, professor, staff/role and academic management | Existing auth/RBAC/branch/entitlement/quota checks apply | Reads allowed; business writes return `403 SUBSCRIPTION_READ_ONLY` | Subscription-required operations return `403 SUBSCRIPTION_REQUIRED` | Policy/source and unit evidence; not live integration-tested here |
| Enquiries, students, admissions, enrollments and fees | Existing domain authorization and quota checks apply | Reads allowed; restricted business writes blocked | Business operations blocked | Policy/source evidence; no per-domain live matrix run |
| Expenses, attendance, assignments and examinations | Existing domain authorization and entitlements apply | Reads allowed; restricted business writes blocked | Business operations blocked | Policy/source evidence; no per-domain live matrix run |
| Communication and website management | Existing feature/permission checks apply | Reads allowed; restricted changes blocked | Subscription-required operations blocked | Policy/source evidence; external delivery/site app not verified |
| Account and security operations | Existing authenticated security exceptions remain available | Existing approved self-service/security exceptions remain available | Existing account/security exceptions remain available | Source/docs review; no exhaustive endpoint exercise |

This task did not claim each CRM route was exercised at runtime. Cross-domain mutation and branch-scoped authorization integration tests remain blocked by the shared DB constraint.

### Student Portal

`GET /v1/student/institutes` and `GET /v1/student/institutes/:instituteId/context` are the existing student-safe access contracts. Student authentication is required. Responses expose `access_mode`, `restriction_reason` and portal eligibility/context only; they do not expose owner prices, subscription IDs, history, overrides, provider credentials or credit balances.

| Access state | Reads | Business mutations |
|---|---|---|
| `full` | Allowed within student membership and existing permissions | Allowed within existing student permissions and entitlements |
| `read_only` | Existing profile, academic, fee, receipt, materials, assignment, exam, result and notification reads allowed | Assignment submissions/files and exam/practice attempts rejected with `403 SUBSCRIPTION_READ_ONLY` |
| `denied` | Rejected with `SUBSCRIPTION_REQUIRED` or institute-unavailable error | Rejected |

| Student Portal contract / operation group | Authentication and scope | Expected access policy | Verification status |
|---|---|---|---|
| `GET /v1/student/institutes` | Student session; memberships resolved for that student | Returns only the student's institute membership/access projection | Contract/source reviewed; no student session for live test |
| `GET /v1/student/institutes/:instituteId/context` | Student session plus institute membership | Returns student-safe institute context and effective access fields | Contract/source reviewed; no student session for live test |
| Dashboard, profile, courses/batches, timetable, attendance, fees/receipts, materials, submissions, exams/results, notifications/announcements | Student session, own-student scope and existing membership/academic permissions | Reads remain available under `read_only`; `denied` follows subscription-required or unavailable contract | Existing route/policy review; endpoint-by-endpoint live test BLOCKED |
| Assignment submission and attachment upload; exam/practice attempt mutations | Student session, own-student scope and existing operation permissions | `read_only` rejects with `403 SUBSCRIPTION_READ_ONLY`; `denied` rejects | Unit/source evidence; no authenticated student runtime test |
| `PATCH /communication-preferences` | Student session; own preferences | Explicit self-service exception remains available during `read_only` | Policy/source evidence |

`PATCH /communication-preferences` remains an explicit student self-service exception in read-only mode. Existing in-progress exam attempts and assignment uploads do not receive a grace period; their product decisions remain open. No authenticated student session was available for live cross-tenant verification.

### Public institute website

- The resolver `/v1/public/websites/resolve?hostname=...` covers default and custom hostnames. Published websites under an expired subscription return HTTP 503 `WEBSITE_TEMPORARILY_UNAVAILABLE` with `Cache-Control: no-store, max-age=0`.
- Public website, page, sitemap, course, asset and enquiry routes use the same effective availability check. Unsubscribed, unpublished, disabled-entitlement or unavailable-institute cases return the public-safe 404 contract.
- Expiry suspends effective availability without changing stored publication status, website content, media or domain configuration. Preview routes use the private preview access-revoked contract.
- Backend unit tests cover the availability mapping. The separate website app/CDN behavior, stale ISR/static cache suppression, DNS/TLS and already issued signed-URL TTL were not verified here and remain SUB-QA-04 integration work.

| Website state | Public route/resolver result | Stored content/domain state | Evidence |
|---|---|---|---|
| Active subscription + published site + enabled website entitlement | Public content/resolution allowed | Published snapshot retained | Unit/source contract; not live DB scenario |
| Active subscription + unpublished site | Public-safe 404 | Draft remains unpublished | Unit/source contract |
| Expired subscription + previously published site | HTTP 503 `WEBSITE_TEMPORARILY_UNAVAILABLE`, `Cache-Control: no-store, max-age=0` | Publication, pages, media and domain config preserved | Unit/source contract; backend response path reviewed |
| Expired subscription + unpublished site | Public-safe 404 | Draft remains unchanged | Unit/source contract |
| Restored full access | Availability can resume only according to existing publication state; draft is not auto-published | Stored publish state retained | Source/policy review; no live restoration fixture |
| Website entitlement disabled / unavailable institute | Public-safe 404 | No destructive state change | Unit/source contract |
| Default and custom hostname resolution | Both pass through effective availability resolution | DNS/provider configuration unchanged | Resolver source reviewed; no DNS operation |
| Preview after access revocation | Private access-revoked response; no public subscription details | Preview content remains stored | Source/docs reviewed; CRM preview environment suite has known env failure |

Custom-domain entitlement and verification requirements follow existing website domain rules; this QA made no DNS changes. Static/CDN stale-content suppression requires SUB-QA-04 application verification.

## Communication and storage

| Allowance | Trial | Starter | Growth | Professional |
|---|---:|---:|---:|---:|
| Managed email recipients | 100 per trial | 500 per month | 1,000 per month | 2,000 per month |
| Managed SMS segments | 0 | 0 | 0 | 0 |
| Managed WhatsApp messages | 0 | 0 | 0 | 0 |
| In-app notifications | Unlimited; no external allowance | Unlimited; no external allowance | Unlimited; no external allowance | Unlimited; no external allowance |

Trial email is a whole-trial period. Paid allowances use institute-local calendar months. Existing accounting uses reservations, settlement and release RPCs; managed sends use included allowance then eligible prepaid credit, while institute-owned provider sends do not consume managed allowance. No real communication or credit purchase was performed. Current trial allowance periods and concurrency were not exercised live.

Storage is represented in decimal bytes. `private.enforce_shared_file_storage_limit()` counts pending and available `shared_files` rows and serializes capacity checks on the institute row; pending uploads reserve capacity. Failed/deleted files release it. Server-mediated academic and website uploads enforce size, MIME/content checks and quota; no large file or deletion test was performed. Existing files and over-quota data remain untouched.

## API, authorization, docs and verification

- Current runtime returns HTTP 200 for `/v1/plans`, all four plan detail endpoints, and all six authenticated subscription/entitlement/usage endpoints using the local seed login. The seed account's current state is unsubscribed, so this confirms missing-subscription response shapes, not trial or paid DTO values.
- CRM and backend `docs/api/subscriptions.md` files compare byte-for-byte. Runtime public fields match the documented DTO: `plan_type`, public `billing_interval`, `price_includes_gst`, price, currency and trial days.
- Existing owner endpoints resolve the authenticated owner's records; institute usage requires institute context and permissions. Student contracts remain student-safe; public website responses expose public availability only. Cross-tenant integration tests were not rerun.
- Error contracts in source/docs include `SUBSCRIPTION_READ_ONLY`, `SUBSCRIPTION_REQUIRED`, `ENTITLEMENT_DISABLED`, `ENTITLEMENT_LIMIT_EXCEEDED`, `COMMUNICATION_CREDITS_INSUFFICIENT`, `FILE_SIZE_INVALID` and `FILE_TYPE_NOT_ALLOWED`. `COMMUNICATION_ALLOWANCE_POLICY_CHANGE_UNRESOLVED` is an explicit unresolved policy error, not a payment implementation.
- `npx supabase migration list --local` passed with local/applied migration parity through `20261230170000`.

| Command | Result |
|---|---|
| `npm run typecheck` | PASS, exit 0 |
| `npm run lint` | PASS, exit 0 |
| `npm run build` | PASS, exit 0 |
| Focused subscription/access/storage unit suites | PASS, 7 files / 29 tests |
| `npm run test:unit` | PARTIAL, 68/69 files and 360/361 tests pass; one unrelated SMTP adapter test fails because `SMTP_HOST` is not configured |
| DB-backed integration/full suite | BLOCKED, not run |

`vitest.config.mjs` resolves non-unit tests through `localEnv()`, which points at the normal local development Supabase instance. `tests/platform-plans.integration.test.ts` writes a 1,100-plan fixture. No separate isolated integration database is configured, so running integration suites would violate the clean-catalog requirement. Existing prior integration reports are historical evidence, not a fresh SUB-QA-01 run.

## Readiness and remaining blockers

- **Catalog and runtime:** PASS at final read. The normal development database currently has exactly four approved plan identities and no archived or test identities.
- **Backend subscription code and static verification:** PASS with the staff-account limitation and deferred billing policies noted above.
- **Full release QA:** PARTIAL. No isolated database-backed scenarios were run; the available active-academic seed account is currently unsubscribed; the two trial owners could not be authenticated with the authorized local seed file.
- **Student Portal and public website integrations:** Backend contracts are documented. Student-specific live authorization, website frontend/CDN suspension and stale-cache behavior remain application integration checks.
- **Next:** SUB-QA-02 can begin as a documentation and endpoint audit. Do not describe SUB-QA-01 as a full cross-application release pass until isolated DB-backed verification and the missing authenticated lifecycle cases are available.

### Required completion classifications

| Area | Classification |
|---|---|
| Runtime / approved catalog / public plan contracts | PASS |
| Database integrity guards and migration parity | PASS for read-only checks; lifecycle integration PARTIAL |
| Trial and subscription lifecycle scenarios | PARTIAL / BLOCKED for authenticated and isolated fixtures |
| Entitlement values and quota configuration | PASS; live quota boundary/concurrency enforcement BLOCKED |
| Staff account tracking | PARTIAL; counting policy unresolved and quota not enforced |
| CRM, Student Portal and website access contracts | PARTIAL; source/unit evidence, application integration checks outstanding |
| Communication allowance and storage behavior | PARTIAL; configuration/source reviewed, usage/concurrency/upload integration tests BLOCKED |
| Full automated verification | PARTIAL; one safe unit failure and DB integration suites not run |
| Billing and payment lifecycle | DEFERRED; no payment functionality added |

SUB-QA-02 is ready to start as Student Portal API documentation synchronization and subscription audit. No Student Portal code change is identified from this backend review. SUB-QA-04 must verify website frontend/CDN cache behavior and domain delivery against the backend suspension contract.

## Files changed

- `docs/features/sub-qa-01-backend-final-integration-verification.md` — this verification record.
- `docs/STATE.md` — current phase, task and next action.
- `docs/CHANGELOG.md` — completed verification evidence and remaining limitations.
