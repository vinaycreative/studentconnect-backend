# SUB-QA-05 — Cross-Application Subscription Lifecycle Verification

- **Status:** PARTIAL. The isolated backend and catalog were inspected, repository checks were run, and the normal development database baseline remained intact. Coordinated authenticated CRM, Student Portal, and public website lifecycle scenarios were not established.
- **Branch:** `feat/sub-qa-05-cross-app-verification`
- **Scope:** Verification and documentation only. No frontend or backend application source was changed.

## A. Executive summary

Repositories reviewed: backend, CRM, Student Portal, and Public Institute Website. The isolated backend reported the approved four-plan catalog. Backend unit tests, all three production builds, Student and Website typechecks, and Student and Website lint passed. Backend isolated integration tests finished with 5 failed and 146 passed; CRM lint also fails on an existing fees dialog rule. These results do not verify a coordinated cross-application lifecycle. Release readiness is **not established**; complete the blockers in sections H, I, and K before marking SUB-QA-05 complete.

## B. Environment verification

| Application | Repository | Existing local origin | Verification status |
|---|---|---|---|
| Backend | `/Users/vinay/Workspace/vinaycreative/Student-Connect/studentconnect-backend` | `http://localhost:4000` | Existing process uses normal development Supabase. A temporary isolated backend was started at `http://127.0.0.1:4010`. |
| CRM | `/Users/vinay/Workspace/vinaycreative/Student-Connect/studentconnect-crm` | `http://localhost:3000` | Existing environment points to port 4000 / development DB. No authenticated isolated app session was established. |
| Student Portal | `/Users/vinay/Workspace/vinaycreative/Student-Connect/studentconnect-student` | `http://localhost:3001` | Existing environment points to port 4000 / development DB. No authenticated isolated app session was established. |
| Public Website | `/Users/vinay/Workspace/vinaycreative/Student-Connect/studentconnect-website` | `http://localhost:3002` | Existing environment points to port 4000 / development DB. No published isolated tenant was available. |

The isolated Supabase project `studentconnect-backend-integration` was verified at API `127.0.0.1:55321` / PostgreSQL `127.0.0.1:55322`, with the expected test marker. Process-only runtime configuration used those isolated endpoints; provider credentials were blank and payment/provider delivery was disabled. A coordinated four-app runtime was not brought up. No development DB reset, external communication, or payment occurred. Existing env files were not edited.

The isolated database had 153 institute rows on read-only inspection, but no validated cross-application lifecycle fixture set was available. This verification did not create or mutate owner, student, branch, academic, file, or website fixtures.

## C. Commercial catalog verification

`GET /v1/plans` on the temporary isolated backend returned exactly four plan identities. Each published version contained 37 entitlement entries; paid offers are annual and GST-exclusive.

| Plan | Version | Price | Interval | Trial | Verified allowance / storage entitlements |
|---|---:|---:|---|---:|---|
| Trial | 8 | INR 0.00 | trial | 30 days | 100 email recipients for the trial; 5,000,000,000 bytes storage |
| Starter | 6 | INR 14,999.00 | annual | 0 | 500 email recipients/month; 50,000,000,000 bytes storage |
| Growth | 6 | INR 29,999.00 | annual | 0 | 1,000 email recipients/month; 100,000,000,000 bytes storage |
| Professional | 6 | INR 59,999.00 | annual | 0 | 2,000 email recipients/month; 200,000,000,000 bytes storage |

Catalog shape and selected limits were inspected from the actual isolated response. CRM rendered catalog comparison, all individual resource values, historical subscription preservation, and allowance accounting were not cross-verified. Authoritative synchronized contract references: CRM `docs/api/subscriptions.md`, backend subscription feature records, and Student/Website subscription docs.

## D. Cross-application lifecycle matrix

| Scenario | Backend | CRM | Student Portal | Public Website | Expected / observed evidence | Status |
|---|---|---|---|---|---|---|
| Active trial | Catalog only | Not exercised | Not exercised | Not exercised | Isolated public catalog exposes the 30-day plan; no owner activation fixture/session | NOT VERIFIED |
| Active paid | Plan catalog only | Not exercised | Not exercised | Not exercised | Annual plans present; no paid-access lifecycle fixture | NOT VERIFIED |
| Expired trial | Subscription expiry unit/integration coverage exists | Not exercised | Not exercised | Not exercised | `sub-be-12` integration passed within the backend run; no shared cross-app institute | NOT VERIFIED |
| Expired paid | Backend generic expiry coverage only | Not exercised | Not exercised | Not exercised | No shared lifecycle fixture | NOT VERIFIED |
| Cancelled with remaining access | Not exercised here | Not exercised | Not exercised | Not exercised | Contract documented; no runtime scenario | NOT VERIFIED |
| Missing subscription | Existing backend tests/reports cover response contract | Not exercised | Not exercised | Not exercised | No cross-app identity/session | NOT VERIFIED |
| Restored subscription | Not exercised | Not exercised | Not exercised | Not exercised | No shared fixture or existing-session transition | NOT VERIFIED |
| Entitlement override | Existing backend tests cover override behavior | Not exercised | Not exercised | Not exercised | No UI or cross-tenant scenario | NOT VERIFIED |

No row above should be read as a full lifecycle PASS. No browser screenshots or HTTP evidence from CRM/Student/Website were captured.

## E. Resource and allowance verification

The isolated catalog response exposed the approved byte limits and email allowance values shown in section C. Zero included SMS and WhatsApp monthly allowances were also present. No boundary, over-limit, concurrent create, local calendar rollover, provider-owned communication, upload reservation, upload release, deletion accounting, or cross-app usage presentation scenario was executed. `staff_accounts.limit` remains configured but untracked and unenforced pending an approved counting policy; it is not PASS. Decimal-byte storage contract remains as documented.

## F. Authorization and privacy

Cross-institute switching, student membership authorization, delayed response/cache isolation, owner-scoped subscription access, and public website hostname isolation were not exercised in browsers. No Student Portal or public website response was inspected for private subscription information in this run. Existing API docs define these privacy boundaries, but source/documentation inspection is not runtime proof.

## G. Automated verification

Commands were run in each repository. A dash means the repository has no corresponding package script (CRM has no test or typecheck script).

| Repository | Command | Result |
|---|---|---|
| Backend | `npm run test:unit` | PASS — 70 files, 369 passed, 0 failed/skipped |
| Backend | `npm run test:integration` | FAIL — 78 files, 146 passed, 5 failed; no skipped tests reported. Failures listed in section I. |
| Backend | `npm run typecheck` | PASS, exit 0 |
| Backend | `npm run lint` | PASS, exit 0 |
| Backend | `npm run build` | PASS, exit 0 |
| CRM | `npm test` | N/A — no test script |
| CRM | `npx tsc --noEmit` | NOT RUN — no typecheck script; prior state documents a TypeScript check, but this run did not invoke it |
| CRM | `npm run lint` | FAIL — one error and one warning in `features/fees/components/collect-payment-dialog.tsx` |
| CRM | `npm run build` | PASS, exit 0 |
| Student Portal | `npm test` | N/A — no test script |
| Student Portal | `npm run lint` | PASS, exit 0 |
| Student Portal | `npm run typecheck` | PASS, exit 0 on sequential rerun. An initial parallel invocation raced Next-generated `.next` route types and failed; rerun passed. |
| Student Portal | `npm run build` | PASS, exit 0 |
| Public Website | `npm test` | PASS — 11 files, 87 passed, 0 failed/skipped |
| Public Website | `npm run lint` | PASS, exit 0 |
| Public Website | `npm run typecheck` | PASS, exit 0 |
| Public Website | `npm run build` | PASS, exit 0 |

The integration run used the guarded runner and verified isolated marker. It reported these five failures: three receipt-number assertions hard-coded to `RCP-2026-` while runtime generated `RCP-2027-`; communication delivery expected one uncertain record but observed two; institute expenses expected two records but observed one. These are automated-suite failures, not confirmed subscription runtime defects.

## H. Browser verification

No authenticated browser scenario was executed. No active/expired/restored trial or paid screens, institute switching, public published/suspended/restored tenant pages, or mobile layouts were captured. Website and frontend test suites are automated unit/component-level checks; they do not prove live cross-app lifecycle behavior. The pre-existing development app processes were not used because they point at the normal development database.

## I. Confirmed defect register

| Severity | Owner | Reproduction / actual result | Root cause / affected files | Recommended corrective task |
|---|---|---|---|---|
| Medium (test reliability) | Backend | `npm run test:integration`; three tests expect receipt prefix `RCP-2026-`, runtime returns `RCP-2027-`. | Assertions are calendar-year-specific in `tests/admission-drafts.integration.test.ts`, `tests/student-admissions.integration.test.ts`, and `tests/student-fee-collections.integration.test.ts`. Runtime receipt year behavior was not found defective. | Backend follow-up: make receipt assertions derive from the fixture/runtime year and rerun isolated integration suite. |
| Medium (test reliability) | Backend | Same integration command; communication delivery test expected `{ requeued: 1, marked_uncertain: 1 }`, got `{ requeued: 1, marked_uncertain: 2 }`. | Exact mismatch in `tests/communication-deliveries.integration.test.ts`; root cause not confirmed. | Backend follow-up: inspect fixture state/transition accounting and repair assertion or behavior based on intended contract. |
| Medium (test reliability) | Backend | Same integration command; institute expense test expected 2 rows but observed 1. | Exact mismatch in `tests/institute-expenses.integration.test.ts`; root cause not confirmed. | Backend follow-up: inspect isolated fixture/query scope and intended expense contract. |
| Low (lint) | CRM | `npm run lint` flags synchronous effect state update and missing dependency. | `features/fees/components/collect-payment-dialog.tsx:40-41`; React hooks lint reports one error and one warning. | CRM follow-up: correct effect/state derivation and dependency list; add/adjust focused regression coverage. |

No production subscription defect was confirmed. No runtime source was changed as part of this verification.

## J. Development database preservation

Read-only baseline before and after the isolated run matched for the verified counts: plans 4, versions 4, entitlements 148, features 38, subscriptions 2, trial claims 2, overrides 0, institute auth accounts 16,266, platform auth accounts 1,017, institutes 12,730, branches 15,744, memberships 19,342, students 6,391, shared files 560, and communication ledger 104. Storage objects were 0; website records were 375 and domain records 74 at baseline. Pre-run fingerprints recorded for catalog, subscriptions, trial claims, ledger, and websites were respectively `a8942c23ac8a8ee2c4ee2bc57d2c6307`, `9cab0219ceeec472b6a06f175281d627`, `6f8e5b80c21c6a9f4ee772b1a3447f43`, `45875b64976d2c112a5b8c6170e1b793`, and `9e71da961ff089caf2594e16afc00738`. No isolated fixture entered the normal development database. Counts are the comparison performed after; fingerprints were captured before and not recomputed with the original fingerprint query in this run.

## K. Remaining limitations

- Staff account quota counting/enforcement is unresolved and must not be classified PASS.
- Examination and upload grace-period decisions remain intentionally unspecified.
- SaaS billing, checkout, payment, invoicing, and automatic renewal remain deferred.
- Platform Administration remains outside this task’s application scope.
- Production CDN behavior, signed URL expiry, custom DNS, and deployed website cache invalidation were not tested.
- CRM has no package test/typecheck scripts; its lint fails on the existing fees dialog issue.
- Backend integration suite has five failures; no suppressed or excluded suites were used.
- There was no validated reusable cross-app synthetic fixture set and no authenticated browser access to one. The required owner/trial, paid, expiry, restoration, multi-institute, quota, communication, storage, and privacy scenarios remain unverified.

## L. Final readiness

- **SUB-QA-05 complete:** No.
- **Cross-application subscription lifecycle verified:** No.
- **Corrective tasks required:** Yes — resolve the four automated-check findings in section I, then establish safe shared isolated fixtures and execute authenticated desktop/mobile lifecycle scenarios across the three frontend applications.
- **SUB-QA-06 may begin:** Not as final release readiness. It may begin planning only after the isolated cross-app verification blocker and relevant automated failures are addressed. Do not claim full SaaS billing readiness.
