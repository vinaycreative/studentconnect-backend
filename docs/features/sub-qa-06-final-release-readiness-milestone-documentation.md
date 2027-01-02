# SUB-QA-06 — Final Release Readiness & Milestone Documentation

- **Status at SUB-QA-06 completion:** PARTIAL — approved subscription/entitlement features are implemented and documented, but release verification was incomplete. The six backend failures were later corrected or investigated in [`SUB-QA-06A`](sub-qa-06a-backend-regression-test-stability-correction.md); two clean full-suite runs and one no-reset repeat now pass 149/149 files and 521/521 tests. Overall Milestone 07 remains PARTIAL due to CRM lint and cross-app lifecycle verification.
- **Milestone 07:** Do not close yet. Billing and Platform Administration remain explicitly deferred.
- **Repositories:** Backend, CRM, Student Portal, Public Institute Website. No application source, migration, commercial configuration, or production environment was changed.

## A. Executive summary

At the time of SUB-QA-06, the approved subscription and entitlement scope had a substantial implementation base: the four-plan catalog, owner trial lifecycle, entitlement/usage APIs, backend quota and accounting enforcement, CRM subscription UX, Student Portal access restrictions, and public website availability restrictions were present in their owning repositories. Historical backend stabilization passed 148/148 files and 520/520 tests twice on clean isolated resets (SUB-QA-01B); the then-latest run failed 6 of 148 files / 6 of 520 tests. SUB-QA-05 could not establish authenticated shared lifecycle scenarios across apps. Backend test failures are superseded by SUB-QA-06A; CRM lint and cross-app verification remain open. **Release readiness is PARTIAL; do not close Milestone 07 or claim production readiness.**

## B. Milestone phase status

| Phase | Scope | Status | Evidence / boundary |
|---|---|---|---|
| 01 | Commercial subscription specification | COMPLETE | Approved plan/pricing, entitlement, trial, expiry and deferred-scope specification in `sub-be-01-approved-subscription-specification.md`. |
| 02 | Backend subscription and entitlement implementation | IMPLEMENTED; CURRENT VERIFICATION PARTIAL | SUB-BE-01 and SUB-BE-03–16 records cover catalog, trial, entitlements, quotas, read-only access, allowance/storage and APIs. SUB-QA-01B historical clean suite passed twice; latest `npm test` failed 6/148 files. |
| 03 | Backend billing and payment management | INTENTIONALLY DEFERRED | No SaaS checkout, gateway/payment processing, billing/invoice workflow, renewal payments, proration execution, refunds, reconciliation or payment webhooks. |
| 04 | Platform Administration application | INTENTIONALLY DEFERRED | Backend administrative APIs do not mean a Platform Administration UI/application exists. |
| 05 | CRM subscription experience | IMPLEMENTED; VERIFICATION PARTIAL | SUB-FE-01–10 implementation is summarized in CRM `docs/STATE.md`; historical SUB-FE-10 had 14/15 isolated suites pass. Latest CRM typecheck and build passed; latest full lint has one error and one warning. Browser lifecycle verification remains open. |
| 06 | Cross-application verification and release readiness | PARTIAL | SUB-QA-01–05 reports are present in backend; SUB-QA-05 did not establish shared authenticated browser lifecycle coverage. This report consolidates current evidence and blockers. |

## C. Final implementation inventory

**Backend:** Owner-scoped plans, versions, subscriptions, trial claims and overrides; effective entitlement resolution; plan catalog and subscription/usage APIs; institute-scoped resource guards; communication allowance/credit accounting; storage reservations/accounting; student-safe access and website availability contracts. Isolated integration guard and fixture runner are documented in `LOCAL_DEVELOPMENT.md` and SUB-QA-01A/01B.

**CRM:** Public plan/catalog and owner subscription views, trial presentation, subscription history, usage/quota indicators, communication and storage usage, read-only presentation and operation-specific error handling, and website management restrictions are implemented per SUB-FE-01–10. Live cross-application transitions are not proven. Full lint currently reports an issue in the fees collection dialog.

**Student Portal:** Student-safe institute access/context, full/read-only/denied access states, authorized reads, assignment/examination/practice mutation guards, communication preference exception, notifications and account-security behavior are implemented per SUB-QA-02/03. Shared authenticated transitions, multi-institute switching and privacy response inspection remain unverified.

**Public Institute Website:** Trusted-host resolution, stored publication plus effective availability, fail-closed unknown/unavailable states, no-store public requests, public enquiry/assets, and preview restrictions are documented in WEB-FE-02–10 and SUB-QA-04. No eligible published test tenant or production CDN was available for positive suspension/restoration verification.

## D. Commercial configuration

Read-only `GET /v1/plans` from the normal development API and the isolated backend catalog both returned exactly the approved four identities. The versions below are the current published versions observed; paid prices are annual and GST-exclusive.

| Plan | Version | Price | Term | Description |
|---|---:|---:|---|---|
| `trial` | 8 | INR 0.00 | Independent 30 days | 30-Day Free Trial; no payment method required |
| `starter` | 6 | INR 14,999.00 | Annual | One small coaching institute, one branch |
| `growth` | 6 | INR 29,999.00 | Annual | One growing coaching institute, up to two branches |
| `professional` | 6 | INR 59,999.00 | Annual | One established coaching institute, up to three branches |

All four published versions exposed 37 entitlement entries. Enabled numeric entitlement with `limit_value: null` means unlimited under the current projection. The complete resource-limit matrix observed from the catalog is:

| Resource (institute scope unless specified) | Trial | Starter | Growth | Professional |
|---|---:|---:|---:|---:|
| Institutes | 1 | 1 | 1 | 1 |
| Branches | 1 | 1 | 2 | 3 |
| Active students | 100 | 200 | 400 | 500 |
| Employees | 3 | 5 | 10 | 20 |
| Professors | 3 | 10 | 20 | 30 |
| Staff accounts (configured only; not enforced) | 3 | 10 | 20 | 20 |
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
| File storage (decimal bytes) | 5 GB | 50 GB | 100 GB | 200 GB |

Managed email is 100 recipients across the whole trial, then 500 / 1,000 / 2,000 recipients per institute per local calendar month for Starter / Growth / Professional. Included SMS and WhatsApp allowances are zero. Their provider feature entitlements remain enabled; zero included allowance does not itself disable a channel. In-app notifications are not limited by the managed external message allowance. Do not present configured staff account caps as enforcement.

Published plan versions are immutable by existing database protections; changes require new versions. Existing subscriptions retain their stored version/terms; this task did not rewrite historical data. Trial ownership and one-time claim protections are backed by existing owner-unique claim/RPC behavior. Those rules are supported by backend test coverage and schema documentation, not a new production migration here.

## E. Cross-application lifecycle matrix

| Scenario | Backend evidence | CRM | Student Portal | Public Website | Final status |
|---|---|---|---|---|---|
| Active trial | Catalog and backend activation/claim suites cover supported contracts; no shared QA-05 fixture | No authenticated screen | No authenticated screen | No eligible published tenant | NOT VERIFIED ACROSS APPS |
| Active paid | Plan and subscription integration coverage; no shared QA-05 fixture | No authenticated screen | No authenticated screen | No eligible published tenant | NOT VERIFIED ACROSS APPS |
| Expired trial | SUB-BE-12 integration test passed in latest full run | No transition observed | No transition observed | No shared tenant/status response | NOT VERIFIED ACROSS APPS |
| Expired paid | Backend access contract exists; no shared QA-05 scenario | No transition observed | No transition observed | No shared tenant/status response | NOT VERIFIED ACROSS APPS |
| Cancelled with remaining access | Existing lifecycle contract/test coverage; no coordinated browser session | Not observed | Not observed | Not observed | NOT VERIFIED ACROSS APPS |
| Missing subscription | Backend missing-subscription tests/reports exist | Not observed | Not observed | Not observed | NOT VERIFIED ACROSS APPS |
| Restored subscription | Restoration contract documented; no active-session transition run | Not observed | Not observed | Not observed | NOT VERIFIED ACROSS APPS |
| Effective entitlement override | Backend override coverage exists | Presentation not observed | Not observed | Not applicable to public pricing/privacy | NOT VERIFIED ACROSS APPS |

Expected behavior remains the authoritative backend state: full access for active trial/paid time and cancellation with paid time remaining; read-only after an ended subscription for active institutes; denied where owner/institute eligibility requires it; website availability also requires publication and website entitlement. Student and public clients must not expose private subscription identifiers, prices, renewal/payment data, overrides or balances. QA-05 captured no authenticated browser evidence, so these expectations are not reported as observed cross-app results.

## F. Automated verification

Commands and results below reflect the latest executions available across QA-05/QA-06. Documentation-only changes do not alter the tested application source.

| Repository | Command | Result |
|---|---|---|
| Backend | `npm run test:unit` | PASS — 70 files, 369 passed, 0 failed/skipped |
| Backend | `npm run test:integration` (QA-05) | FAIL — 73 passed / 5 failed files; 146 passed / 5 failed tests, 0 skipped |
| Backend | `npm test` (QA-06, guarded isolated runner, no reset) | FAIL — 142/148 files; 514/520 tests passed, 6 failed, 0 skipped |
| Backend | `npm run typecheck` | PASS, exit 0 (QA-05) |
| Backend | `npm run lint` | PASS, exit 0 (QA-05) |
| Backend | `npm run build` | PASS, exit 0 (QA-05) |
| CRM | `npm test` | N/A — no package test script; historical SUB-FE-10 reports 14/15 isolated suites passed |
| CRM | `npx tsc --noEmit` | PASS, exit 0 (QA-06) |
| CRM | `npm run lint` | FAIL — one error and one warning at `features/fees/components/collect-payment-dialog.tsx:40–41` |
| CRM | `npm run build` | PASS, exit 0 (QA-05) |
| Student Portal | `npm test` | N/A — no package test script |
| Student Portal | `npm run lint` | PASS, exit 0 (QA-05) |
| Student Portal | `npm run typecheck` | PASS, exit 0 on sequential rerun (QA-05) |
| Student Portal | `npm run build` | PASS, exit 0 (QA-05) |
| Public Website | `npm test` | PASS — 11 configured test files, 87 passed, 0 failed/skipped |
| Public Website | `npm run lint` | PASS, exit 0 |
| Public Website | `npm run typecheck` | PASS, exit 0 |
| Public Website | `npm run build` | PASS, exit 0 |

The latest full backend run failed in receipt-number assertions hard-coded to `RCP-2026-` while runtime generated `RCP-2027-` (three suites), a communication delivery count assertion, an institute expense count assertion, and one professor assignment suite assertion. The professor assignment file passed a guarded focused rerun (5/5); its full-run failure is therefore intermittent or order-sensitive, with root cause unconfirmed. Earlier QA-05 integration run recorded the same receipt issue and the communication/expense assertion mismatches. No failures were excluded or suppressed. No backend source correction was made.

The initial Student Portal typecheck overlapped a production build and encountered a generated `.next` route-type race; the sequential rerun passed. Treat that first result as a tooling concurrency race, not as the final typecheck result.

## G. Release readiness checklist

| Prerequisite | Status | Evidence / remaining work |
|---|---|---|
| Approved catalog and entitlement versions | VERIFIED LOCALLY | Four identities/prices/terms confirmed from read-only backend API; no production catalog change. |
| Backend isolated database identity and marker | VERIFIED LOCALLY | `studentconnect-backend-integration`, API 55321 / DB 55322, guarded runner. |
| Database migrations, constraints, trial claims and RLS | VERIFIED LOCALLY WITH LIMITS | SUB-QA-01A/01B documented isolated clean replay, protections and migration parity; production migration execution not tested. |
| Development DB preservation | VERIFIED LOCALLY | Counts before/after match section I; no reset or fixture targeting of normal DB. |
| Backend/CRM/Student/Website builds | VERIFIED LOCALLY | All four production builds passed in QA-05. |
| Backend full suite | BLOCKED | Latest `npm test`: 6 failures / 520 tests. |
| CRM lint | BLOCKED | Existing fees dialog error and dependency warning. |
| CRM/Student/Website shared authenticated lifecycle | BLOCKED | No validated shared isolated lifecycle fixture/browser session. |
| API origins and local environment | VERIFIED LOCALLY | Existing apps point to localhost dev origins; temporary isolated backend was tested separately. Do not reuse normal-app processes for isolated writes. |
| Production secrets/provider credentials | PENDING DEPLOYMENT | No production credentials were inspected or documented. Isolated run had provider/payment delivery disabled. |
| Authentication and production origin configuration | PENDING DEPLOYMENT | Verify issuer, callback/activation URLs, cookie/origin policy and CORS against approved deployed origins. |
| Website base domain, reserved domains and custom domains | PENDING DEPLOYMENT | Local resolver/unknown-host behavior documented; no DNS/TLS/custom hostname was changed or verified. |
| Storage | VERIFIED LOCALLY / PENDING DEPLOYMENT | Isolated storage tests exist; production bucket, CORS, lifecycle and policy must be checked at deploy time. |
| Cache and CDN suspension/restoration | BLOCKED DEPLOYMENT VERIFICATION | Local website uses no-store behavior and has tests; no deployed CDN or signed-URL revocation was verified. |
| Health checks and monitoring | PENDING DEPLOYMENT | Local backend health check exists; production alarms, dashboards and error budgets are not evidenced here. |
| Backup and recovery | PENDING DEPLOYMENT | Production backup schedule, retention, restore drill and recovery objectives require operations evidence. |
| Payment checkout / gateway | NOT APPLICABLE TO THIS SCOPE | Phase 03 intentionally deferred. |
| Platform Administration UI | NOT APPLICABLE TO THIS SCOPE | Phase 04 intentionally deferred. |

## H. Known limitations, deferred functionality and product decisions

**Technical limitations:** Staff account count is configured but untracked and unenforced. Full cross-application browser verification, real published tenant lifecycle, custom DNS, deployed CDN/cache invalidation, previously issued signed URL revocation, mobile accessibility/performance, and production monitoring/recovery are not evidenced. A 503 contract in source/tests is not proof of deployed CDN behavior.

**Pending product decisions:** staff-account counting/enforcement; whether already-started examination attempts or uploads receive any post-expiry continuation; exact upgrade proration calculation/tax rounding; downgrade behavior for existing usage over the new limit; refunds; renewal reminder policy; trial extension; and retention beyond existing preservation behavior. No new grace period or policy is implied by this report.

**Deferred Phase 03 — Billing and payments:** checkout, gateway selection/integration, subscription payment processing, SaaS billing records/invoices, checkout GST calculation, renewal payments, upgrade proration execution, unsupported downgrade scheduling, refund processing, reconciliation and payment webhooks.

**Deferred Phase 04 — Platform Administration:** application/UI, catalog administration, subscription administration, customer override management and billing administration. Existing backend administrative APIs are not a completed Platform Administration product.

Communication prepaid credits belong to existing institute communication accounting and are not SaaS subscription billing. Provider integrations are not all operational merely because adapter/config or simulated accounting tests exist; live provider approvals, credentials, compliance, pricing and safe dispatch gates remain separate.

## I. Development database preservation

Normal development database evidence before the latest full isolated test and after it matched on the available counters:

| Records | Count |
|---|---:|
| Plans / versions / entitlements / features | 4 / 4 / 148 / 38 |
| Subscriptions / trial claims / overrides | 2 / 2 / 0 |
| Institute auth / platform auth | 16,266 / 1,017 |
| Institutes / branches / memberships / students | 12,730 / 15,744 / 19,342 / 6,391 |
| Shared files / storage objects / communication credit ledger | 560 / 0 / 104 |

The latest full tests used the guarded isolated project; the normal DB inspection ran inside a read-only transaction. QA-05 pre-run critical fingerprints are recorded in the SUB-QA-05 report. QA-06 did not recompute the original fingerprint query, so this report does not claim a new hash-to-hash comparison. No isolated fixtures were copied into development; no development data cleanup or catalog cleanup occurred.

## J. Documentation changes

This report is the consolidated milestone handover. Current navigation snapshots were corrected in backend, CRM, Student Portal and Website `docs/STATE.md` files. Backend `docs/CHANGELOG.md` records the partial final handover. Evidence is distributed: SUB-BE-02 is summarized in backend `CHANGELOG.md` but has no standalone feature report; CRM SUB-FE-02–10 are summarized in CRM `STATE.md` (SUB-FE-01 has a standalone report); Student SUB-QA-02/03 have standalone feature reports; website SUB-QA-04 is in its `CHANGELOG.md` and WEB-FE-10 report; catalog maintenance/reset work has no standalone report in the current feature index. A historical state/changelog entry is not additional live verification. Existing detailed sources remain authoritative: backend subscription feature/API/database docs and decisions; CRM `docs/api/subscriptions.md`; Student `docs/features/sub-qa-02-student-portal-subscription-audit.md`, `sub-qa-03-student-portal-readonly-access.md` and `docs/api/`; Website `docs/features/web-fe-10-final-integration-verification.md` and `web-fe-09-vercel-deployment.md`; SUB-QA-05 for cross-app evidence.

## K. Repository readiness

All four repositories were clean on their `dev` branches before this documentation pass. Each now has a local `docs/sub-qa-06-milestone-readiness` branch. Expected changes are limited to documentation: this report, backend `docs/STATE.md` and `docs/CHANGELOG.md`, plus CRM/Student/Website `docs/STATE.md`. No source, migration, generated build output, environment file or credential was added. No commit, push, merge, tag or deployment was performed. No unrelated changes were present at inspection time.

## L. Final milestone closure

- **Milestone 07 closed within approved subscription and entitlement scope:** No, not yet.
- **Reason:** at SUB-QA-06 time the backend full suite had six failures; SUB-QA-06A has since restored backend test stability. CRM lint still fails, required shared authenticated lifecycle verification is absent, and production/CDN prerequisites remain unverified.
- **Next required work:** fix or accurately resolve the backend integration suite failures; correct the CRM lint issue; create/use safe, validated shared isolated fixtures and complete SUB-QA-05 browser/API lifecycle scenarios; capture deployed readiness evidence separately before any production release.
- **Billing and Platform Administration:** remain deferred; this report does not claim the complete SaaS billing system is implemented.
- **Next milestone:** do not start automatically. Reassess closure after the listed approved-scope blockers are resolved and evidence is recorded.
