# SUB-QA-06D — Final Milestone Closure

- **Status:** BLOCKED — the implemented subscription scope cannot be formally closed because the required cross-application lifecycle evidence is missing.
- **Date:** 2027-01-02.
- **Scope:** Consolidated evidence and documentation only. No application source, database, subscription policy, commercial catalog or production configuration was changed.

## A. Executive summary

The approved plan catalog and substantial subscription functionality are implemented. Backend automated verification is green at the latest recorded source revision. CRM, Student Portal and Website have recorded implementation and quality-gate evidence, but mandatory authenticated cross-application lifecycle verification is incomplete. SUB-QA-06C.4 stopped at fixture handover because staff/student auth, enrollment/content, secondary tenant and published website fixtures were absent. The live CRM and Student bundles also still target `localhost:4010`; the user’s intended backend is `localhost:4000`. No expiry/restoration scenario was run in C4.

The formal Milestone 07 subscription management scope is **not closed**. SaaS billing/payment processing and the Platform Administration application remain deferred by design.

## B. Milestone phase status

| Phase | Scope | Current status | Evidence / boundary |
|---|---|---|---|
| 01 | Approved commercial subscription specification | COMPLETE | Product-approved spec `sub-be-01-approved-subscription-specification.md` is authoritative. |
| 02 | Backend subscription and entitlement implementation | IMPLEMENTED; automated verification PASS; product limitations remain | SUB-BE-03–16 records and latest backend suite at source `3970940`; staff-account counting remains untracked, plus documented product decisions. |
| 03 | SaaS billing and payment management | DEFERRED | No SaaS checkout, payment gateway, invoices, tax calculation, payment reconciliation, refund or payment-driven renewal implementation. |
| 04 | Platform Administration application | DEFERRED | Backend platform APIs exist; no Platform Administration application/UI exists. |
| 05 | CRM subscription experience | IMPLEMENTED; VERIFICATION PARTIAL | SUB-FE-01–10 and SUB-QA-06B/C1B/C2. Targeted checks pass; full CRM test run recorded three existing website-suite failures. |
| 06 | Cross-application verification and release readiness | BLOCKED | C3 fixture handover is incomplete and C4 lifecycle execution did not occur. |

## C. Implemented functionality

- **Backend:** Versioned owner subscription catalog, independent trial claim, entitlement resolution, usage APIs, resource quota enforcement, subscription read-only contracts, communication allowance/accounting, storage quota reservation/accounting and website availability contracts. Detailed status and limits are in the SUB-BE feature reports.
- **CRM:** Trial and subscription views, plan presentation, subscription history, usage indicators, read-only experience and operation-specific subscription errors. C1B authenticated owner overview passed; C2 authenticated student quota invalidation passed. The shared expiry/restoration browser lifecycle is not verified.
- **Student Portal:** Student-safe institute context, full/read-only/denied access handling, retained reads, restricted assignment/exam/practice mutations, communication preference exception and security operations. SUB-QA-03 automated checks pass; live authenticated transition verification is absent.
- **Public Website:** Trusted-host resolution, publication and effective availability handling, fail-closed unknown/unavailable responses, no-store public requests, public content/enquiry and preview controls. WEB-FE-10 local production checks passed for unknown-host/fail-closed behavior; no published tenant was available for active/expired/restored lifecycle proof.

Implementation existence does not establish cross-application lifecycle success.

## D. Commercial configuration

Read-only `GET http://localhost:4000/v1/plans` returned four identities. Each current published version exposes 37 entitlement entries. Paid prices are annual and GST-exclusive. The trial is a separate 30-day offer.

| Plan | Current version | Price | Customer term |
|---|---:|---:|---|
| Free Trial | 8 | ₹0 | 30 days, independent |
| Starter | 6 | ₹14,999 | Annual |
| Growth | 6 | ₹29,999 | Annual |
| Professional | 6 | ₹59,999 | Annual |

| Resource | Trial | Starter | Growth | Professional |
|---|---:|---:|---:|---:|
| Institutes per owner | 1 | 1 | 1 | 1 |
| Active branches | 1 | 1 | 2 | 3 |
| Active students | 100 | 200 | 400 | 500 |
| Employees | 3 | 5 | 10 | 20 |
| Professors | 3 | 10 | 20 | 30 |
| Staff accounts (configured; untracked, not enforced) | 3 | 10 | 20 | 20 |
| Custom roles | 3 | 20 | 30 | 40 |
| Academic sessions | 10 | 20 | 30 | 40 |
| Courses / subjects | 3 / 3 | Unlimited | Unlimited | Unlimited |
| Batches / classrooms | 1 / 1 | 10 / 10 | Unlimited | Unlimited |
| Enquiries / enrollments | 100 / 100 | Unlimited | Unlimited | Unlimited |
| Assignments / examinations | 5 / 1 | Unlimited | Unlimited | Unlimited |
| Communication templates / senders | 5 / 5 | Unlimited | Unlimited | Unlimited |
| File storage (decimal GB) | 5 | 50 | 100 | 200 |
| Managed email allowance | 100 total for trial | 500/month | 1,000/month | 2,000/month |
| Included SMS / WhatsApp allowance | 0 / 0 | 0 / 0 | 0 / 0 | 0 / 0 |

In-app notifications are not counted against external message allowances. SMS/WhatsApp access entitlements remain distinct from their zero included units. Enabled numeric entitlements with `limit_value: null` represent unlimited. Current publication, versioned catalog design and immutable published-version protections are documented in SUB-BE-02/04; existing subscription rows retain their recorded version and agreed terms. No catalog or subscription record was changed for this report.

## E. Cross-application lifecycle verification

| Scenario | Backend evidence | CRM | Student Portal | Public Website | Overall |
|---|---|---|---|---|---|
| Active trial | Isolated API integration and owner API verification pass | C1B authenticated owner view passed against isolated backend; current bundle targets `:4010` | No authenticated student fixture | No published tenant | PARTIAL; not verified across apps |
| Active paid | Backend isolated HTTP integration passed | Not run in browser | Not run in browser | No eligible published tenant | Backend-only PASS |
| Expired trial | No C4 transition | Not run | Not run | Not run | NOT RUN |
| Expired paid | Backend isolated HTTP integration passed | Not run in browser | Not run in browser | No published tenant | Backend-only PASS |
| Cancellation with remaining access | Contract documented; no C4 transition | Not run | Not run | Not run | NOT VERIFIED across apps |
| Restored subscription | Backend isolated HTTP integration passed for paid restoration | Not run in browser | Not run in browser | No published tenant | Backend-only PASS |
| Missing subscription | Denied policy/route serialization covered by automated tests; no live C4 owner | Not run | Not run | N/A | Automated-only |
| Disabled feature entitlement | Backend entitlement tests cover disabled resolution | Not run in browser | No authenticated fixture | No published tenant | Automated-only |
| Effective entitlement override | Backend override contract/tests exist; no C4 mutation | Not run | Not run | Not run | Automated-only |
| Revoked membership / institute switching | Component/backend authorization tests and documentation exist; no shared C4 scenario | Not run | No second tenant/student | Host isolation only has unit/smoke evidence | Not verified live |
| Unpublished website | Local website unknown/unpublished behavior returned 404 in prior smoke checks | No website management lifecycle | N/A | No tenant-backed unpublished page | PARTIAL |

The active/expired/restored paid rows above refer to backend integration response evidence from SUB-QA-06C.1A, not authenticated cross-app behavior. C3 authenticated owner trial verification used the isolated API on `:4010`. C4 did not run an expiry, restoration, paid, cancellation, override, revocation or tenant-switch transition.

## F. Automated verification

These are the latest recorded checks for the current application source revisions; documentation-only commits followed them. This finalization did not rerun unchanged application suites.

| Repository / source revision | Latest recorded check | Result |
|---|---|---|
| Backend `3970940` | `npm test` | PASS — 149 files, 522 tests, zero failed/skipped (SUB-QA-06C.1A). |
| Backend | `npm run test:unit`, typecheck, lint, build | PASS — 71 files / 371 unit tests; all static/build commands exit 0 (SUB-QA-06C.1A). |
| CRM `d4393d3` | Focused subscription suite / quota suites | PASS — 8/8 and 20/20 tests respectively; C2 authenticated quota update worked without reload. |
| CRM | Lint, TypeScript, production build | PASS in SUB-QA-06B/C2. Full existing CRM test command was PARTIAL: 278/281 passed, with three existing website test failures. |
| Student Portal `fa63b6e` | Subscription access and notification tests | PASS — 60/60 tests. |
| Student Portal | Lint, typecheck, production build | PASS in SUB-QA-03; 57 routes generated. No live cross-app lifecycle scenario was run. |
| Public Website `e77351f` | `npm test`, lint, typecheck, build, npm audits | PASS in WEB-FE-10 — 80 tests, 30 suites; zero reported npm audit vulnerabilities. Browser E2E/Lighthouse not run. |

Backend source has not changed since `3970940`; later backend commits are documentation merges. CRM, Student Portal and Website revisions are on their clean `dev` branches; their latest subscription verification reports record the checks above. Do not interpret automated unit/API checks as browser lifecycle evidence.

## G. Confirmed defects and limitations

- **No new application defect was confirmed by C4.** C4 stopped before lifecycle mutation because required fixtures were absent.
- **Runtime routing mismatch:** CRM and Student Portal bundles currently reference isolated API `localhost:4010` due the earlier process-only override. The user’s intended backend is `localhost:4000`. The `:4000` API health/catalog respond 200; CORS preflights from CRM `:3000` and Student Portal `:3001` pass. No app was restarted in C4. This is a local runtime configuration mismatch, not a committed source defect.
- **Staff account semantics:** the CRM UI showed 1/1 CRM access and disabled Add member, but approved `staff_accounts.limit` remains untracked and counting/enforcement semantics are unresolved. Do not infer that the approved staff cap is 1 or create an override.
- **CRM full test suite:** three existing website test assertions failed in the recorded 278/281 run; exact failures remain listed in SUB-QA-06B. Targeted subscription/quota tests and lint/typecheck/build passed.
- C3 created one academic session and one synthetic student profile only. No student login, admission/enrollment, fee receipt, attendance, materials, assignment/exam, secondary tenant or published website exists.
- The website’s `localhost:3002/` root 404 without an eligible tenant hostname is expected unknown-host behavior, not evidence of subscription suspension.

## H. Deferred functionality and product decisions

**Deferred:** SaaS checkout, gateway/payment processing, SaaS invoices/tax calculation, payment reconciliation, refunds, payment-driven renewals/upgrades/downgrades and a Platform Administration frontend. Existing backend platform admin APIs do not constitute a completed administration app. Institute fee collection and prepaid communication credits are separate from SaaS billing.

**Unresolved product decisions:** staff account counting/enforcement; exact proration and tax rounding; over-limit downgrade handling; refund policy; trial extension policy; renewal reminder policy; in-progress examination/upload expiry behavior; and long-term retention. No new policy is introduced here.

## I. Production deployment prerequisites

Local functional evidence is not production deployment evidence. Before release, operations must verify production environment secrets, auth callback URLs, approved application origins/CORS, database migration parity, storage buckets/policies/CORS/lifecycle, website base domain, DNS/TLS/custom domains, CDN cache invalidation and signed asset URL behavior, monitoring/error reporting, and backup/recovery drills. No production secret, DNS, infrastructure or deployment action was performed here.

## J. Repository readiness

| Repository | Branch | Revision | Working tree / readiness |
|---|---|---|---|
| Backend | `dev` before this documentation branch | `4867c48` | Clean at task start; docs now being updated on a dedicated task branch. Source at `3970940`. |
| CRM | `dev` | `d4393d3` | Clean; source tests and documented limitations above. |
| Student Portal | `dev` | `fa63b6e` | Clean; latest source changes after SUB-QA-03 were documentation only. |
| Website | `dev` | `e77351f` | Clean; latest source verification is WEB-FE-10; later changes were documentation. |

No application source or migration changes are pending. Current CRM/Student runtime bundle API URLs do not match the user’s requested backend target; that runtime setting must be corrected before renewed browser integration checks. No commit, push, merge, tag or deployment is included in this finalization unless separately requested.

## K. Development database preservation

Read-only normal development DB inspection matches previous before/after evidence: plans/versions/entitlements `4/4/148`; subscriptions/trial claims/overrides `2/2/0`; institutes/branches/memberships `12,730/15,744/19,342`; students/shared files/communication credit ledger `6,391/560/104`; websites/domains `375/74`. No normal DB reset or write was performed. C3 synthetic records remain confined to the isolated `studentconnect-backend-integration` environment. Existing historical subscription version references and agreed prices were not modified.

## L. Documentation changes

This consolidated report updates the prior SUB-QA-06 release readiness document. It is aligned with:

- `sub-qa-06c3-complete-shared-test-fixtures.md` — PARTIAL fixture handover.
- `sub-qa-06c4-final-cross-application-subscription-lifecycle-verification.md` — BLOCKED; no lifecycle transitions executed.
- `sub-qa-06c1a-backend-subscription-overview-response-contract-correction.md` — backend contract/API verification.
- CRM `sub-qa-06c1-subscription-overview-api-contract-correction.md`, `sub-qa-06c2-student-quota-usage-verification.md`, and `sub-qa-06b-crm-lint-correction-final-verification.md`.
- Student Portal `sub-qa-02-student-portal-subscription-audit.md` and `sub-qa-03-student-portal-readonly-access.md`.
- Website `web-fe-10-final-integration-verification.md`.

Backend `STATE.md` and `CHANGELOG.md` are updated with the final PARTIAL/BLOCKED closure result. No frontend documentation or source was changed in this task.

## M. Final milestone decision

- **Outcome:** BLOCKED; do not formally close the implemented Milestone 07 subscription management scope yet.
- **Exact remaining prerequisite:** prepare valid shared staff/student sessions, required student academic/fee/content fixtures, secondary tenant and published website using supported approved flows; resolve the local runtime API target mismatch; then execute and record SUB-QA-06C.4 lifecycle, authorization, privacy, website and preservation scenarios.
- Billing/payment functionality and Platform Administration remain explicitly deferred and are not blockers to this limited subscription management scope.
- **SUB-QA-06D final closure:** not achieved. Do not start the next milestone.
